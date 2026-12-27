import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { parse } from 'smol-toml';
import { parseDocument, stringify } from 'yaml';
import { getFfmpegPath, getFfprobePath } from '@vlogcut/media';
import { renameWithRetry } from './history.js';
import type { getIntegrationInfo } from './server.js';

type Info = ReturnType<typeof getIntegrationInfo>;

export type AgentFormat = 'mcpServers' | 'stdio' | 'servers-stdio' | 'opencode' | 'toml' | 'dsh';
export type AgentKind = 'CLI' | 'IDE' | '桌面';
export type AgentRegion = 'cn' | 'global';
export type GenericServersKey = 'mcpServers' | 'servers' | 'mcp';

export interface GenericSetupOptions {
  configPath: string;
  serversKey?: GenericServersKey;
  skillDir?: string;
  agentSource?: string;
}

export type Roots = {
  home: string;
  platform?: NodeJS.Platform;
  appData?: string;
  xdgConfigHome?: string;
  codexHome?: string;
  dshHome?: string;
  claudeHome?: string;
  cursorHome?: string;
  windsurfHome?: string;
  claudeDesktopDir?: string;
  geminiHome?: string;
  vscodeUserDir?: string;
  vscodeSkillDir?: string;
  opencodeHome?: string;
  traeUserDir?: string;
  traeSkillDir?: string;
  qwenHome?: string;
  kimiHome?: string;
  codebuddyHome?: string;
  qoderHome?: string;
  iflowHome?: string;
};

interface AgentPaths {
  dir: string;
  config: string;
  skill: string;
  receipt: string;
}

interface AgentVariantDef {
  id: string;
  label: string;
  resolvePaths: (roots: Roots) => AgentPaths;
  isDetected?: (p: AgentPaths) => boolean;
}

interface AgentDescriptor {
  id: string;
  label: string;
  region: AgentRegion;
  kind: AgentKind;
  format: AgentFormat;
  source?: string;
  entryOnly?: boolean;
  configHint: string;
  hint: string;
  resolveVariants: (roots: Roots) => readonly AgentVariantDef[];
  resolvePaths?: (roots: Roots) => AgentPaths;
  isDetected?: (p: AgentPaths) => boolean;
}

const defaults = (): Roots => ({
  home: os.homedir(),
  platform: process.platform,
  appData: process.env.APPDATA,
  xdgConfigHome: process.env.XDG_CONFIG_HOME,
  codexHome: process.env.CODEX_HOME,
  dshHome: process.env.DSH_HOME,
  claudeHome: process.env.CLAUDE_CONFIG_DIR,
  cursorHome: process.env.CURSOR_HOME,
  windsurfHome: process.env.WINDSURF_HOME,
  claudeDesktopDir: process.env.CLAUDE_DESKTOP_DIR,
  geminiHome: process.env.GEMINI_HOME,
  vscodeUserDir: process.env.VSCODE_USER_DIR,
  opencodeHome: process.env.OPENCODE_HOME,
  traeUserDir: process.env.TRAE_USER_DIR,
  qwenHome: process.env.QWEN_HOME,
  kimiHome: process.env.KIMI_CODE_HOME,
  codebuddyHome: process.env.CODEBUDDY_HOME,
  qoderHome: process.env.QODER_HOME,
  iflowHome: process.env.IFLOW_HOME,
});

function roamingConfigRoot(roots: Roots): string {
  const plat = roots.platform ?? process.platform;
  if (plat === 'win32') return roots.appData || path.join(roots.home, 'AppData', 'Roaming');
  if (plat === 'darwin') return path.join(roots.home, 'Library', 'Application Support');
  return roots.xdgConfigHome || path.join(roots.home, '.config');
}

function stdPaths(dir: string, configName: string, receiptName = '.vlogcut-install.json', skillDir?: string): AgentPaths {
  const resolved = path.resolve(dir);
  return {
    dir: resolved,
    config: path.join(resolved, configName),
    skill: path.resolve(skillDir || path.join(resolved, 'skills', 'vlogcut')),
    receipt: path.join(resolved, receiptName),
  };
}

function singleVariant(
  id: string,
  label: string,
  resolvePaths: (roots: Roots) => AgentPaths,
  isDetected?: (p: AgentPaths) => boolean
): readonly AgentVariantDef[] {
  return [{ id, label, resolvePaths, isDetected }];
}

/** 唯一声明式宿主注册表：agentTargets、AgentTarget 及所有检测/写入/恢复行为均由此派生。 */
export const AGENT_REGISTRY = [
  {
    id: 'dsh',
    label: 'DeepSeek Harness',
    region: 'cn',
    kind: '桌面',
    format: 'dsh',
    configHint: '~/.dsh/profiles/desktop/cordis.patch.yml',
    hint: '仅适用于桌面配置。请先退出 DeepSeek Harness 后再写入。',
    resolveVariants: (r) =>
      singleVariant(
        'default',
        'DeepSeek Harness',
        () => {
          const dir = path.resolve(r.dshHome || path.join(r.home, '.dsh'));
          return {
            dir,
            config: path.join(dir, 'profiles', 'desktop', 'cordis.patch.yml'),
            skill: path.join(dir, 'skills', 'vlogcut'),
            receipt: path.join(dir, '.vlogcut-install.json'),
          };
        },
        (p) => fs.existsSync(path.dirname(p.config)) || fs.existsSync(p.config)
      ),
  },
  {
    id: 'trae',
    label: 'Trae / Trae CN',
    region: 'cn',
    kind: 'IDE',
    format: 'mcpServers',
    configHint: 'Trae CN/User/mcp.json（或 Trae/User/mcp.json）',
    hint: '支持国内版 Trae CN 与国际版 Trae 并存，独立识别与恢复各自接入记录；也可在 Trae 设置 -> MCP 中手动粘贴 JSON。',
    resolveVariants: (r) => {
      if (r.traeUserDir) {
        return singleVariant('custom', 'Trae', () =>
          stdPaths(r.traeUserDir!, 'mcp.json', '.vlogcut-install.json', r.traeSkillDir || path.join(r.home, '.trae-cn', 'skills', 'vlogcut'))
        );
      }
      const roaming = roamingConfigRoot(r);
      return [
        {
          id: 'cn',
          label: 'Trae CN',
          resolvePaths: () =>
            stdPaths(path.join(roaming, 'Trae CN', 'User'), 'mcp.json', '.vlogcut-install.json', r.traeSkillDir || path.join(r.home, '.trae-cn', 'skills', 'vlogcut')),
        },
        {
          id: 'intl',
          label: 'Trae 国际版',
          resolvePaths: () =>
            stdPaths(path.join(roaming, 'Trae', 'User'), 'mcp.json', '.vlogcut-install.json', r.traeSkillDir || path.join(r.home, '.trae', 'skills', 'vlogcut')),
        },
      ];
    },
  },
  {
    id: 'qwen-code',
    label: 'Qwen Code',
    region: 'cn',
    kind: 'CLI',
    format: 'mcpServers',
    entryOnly: true,
    configHint: '~/.qwen/settings.json（可输入 /mcp 验证）',
    hint: '仅精确添加或移除 vlogcut 条目，不复制整份用户设置文件，也不影响其他配置。',
    resolveVariants: (r) => singleVariant('default', 'Qwen Code', () => stdPaths(r.qwenHome || path.join(r.home, '.qwen'), 'settings.json')),
  },
  {
    id: 'kimi-code',
    label: 'Kimi Code',
    region: 'cn',
    kind: 'CLI',
    format: 'mcpServers',
    configHint: '~/.kimi-code/mcp.json（或旧版 ~/.kimi/mcp.json；可输入 /mcp 验证）',
    hint: '支持 ~/.kimi-code 与旧版 ~/.kimi 并存，各自独立备份与恢复，不会因新目录出现丢失旧版恢复入口。',
    resolveVariants: (r) => {
      if (r.kimiHome) {
        return singleVariant('custom', 'Kimi Code', () => stdPaths(r.kimiHome!, 'mcp.json'));
      }
      return [
        { id: 'current', label: 'Kimi Code', resolvePaths: () => stdPaths(path.join(r.home, '.kimi-code'), 'mcp.json') },
        { id: 'legacy', label: 'Kimi（旧版目录）', resolvePaths: () => stdPaths(path.join(r.home, '.kimi'), 'mcp.json') },
      ];
    },
  },
  {
    id: 'codebuddy',
    label: 'CodeBuddy',
    region: 'cn',
    kind: 'CLI',
    format: 'stdio',
    configHint: '~/.codebuddy/.mcp.json',
    hint: '写入腾讯云 CodeBuddy 优先路径 ~/.codebuddy/.mcp.json 与 skills/vlogcut，已有配置会在原目录备份。',
    resolveVariants: (r) => singleVariant('default', 'CodeBuddy', () => stdPaths(r.codebuddyHome || path.join(r.home, '.codebuddy'), '.mcp.json')),
  },
  {
    id: 'qoder',
    label: 'Qoder',
    region: 'cn',
    kind: 'IDE',
    format: 'mcpServers',
    entryOnly: true,
    configHint: '~/.qoder/settings.json（或 ~/.qoder-cn/settings.json）',
    hint: '支持国际版与国内版并存，各自精确管理 vlogcut 条目，不影响其他设置。',
    resolveVariants: (r) => {
      if (r.qoderHome) {
        return singleVariant('custom', 'Qoder', () => stdPaths(r.qoderHome!, 'settings.json'));
      }
      return [
        { id: 'global', label: 'Qoder', resolvePaths: () => stdPaths(path.join(r.home, '.qoder'), 'settings.json') },
        { id: 'cn', label: 'Qoder CN', resolvePaths: () => stdPaths(path.join(r.home, '.qoder-cn'), 'settings.json') },
      ];
    },
  },
  {
    id: 'iflow',
    label: 'iFlow CLI',
    region: 'cn',
    kind: 'CLI',
    format: 'mcpServers',
    entryOnly: true,
    configHint: '~/.iflow/settings.json',
    hint: '仅精确添加或移除 vlogcut 条目，不复制整份用户设置文件，也不影响其他配置。',
    resolveVariants: (r) => singleVariant('default', 'iFlow CLI', () => stdPaths(r.iflowHome || path.join(r.home, '.iflow'), 'settings.json')),
  },
  {
    id: 'codex',
    label: 'Codex',
    region: 'global',
    kind: 'CLI',
    format: 'toml',
    configHint: '~/.codex/config.toml',
    hint: '只修改 Codex config.toml，已有配置会在原目录备份，支持一键无损恢复。',
    resolveVariants: (r) => singleVariant('default', 'Codex', () => stdPaths(r.codexHome || path.join(r.home, '.codex'), 'config.toml')),
  },
  {
    id: 'claude',
    label: 'Claude Code',
    region: 'global',
    kind: 'CLI',
    format: 'stdio',
    source: 'claude-code',
    entryOnly: true,
    configHint: '~/.claude.json',
    hint: '仅添加或移除 Claude Code 用户级 vlogcut 条目，不复制整个账户文件。',
    resolveVariants: (r) =>
      singleVariant('default', 'Claude Code', () => {
        const dir = path.resolve(r.claudeHome || path.join(r.home, '.claude'));
        return {
          dir,
          config: path.join(r.claudeHome ? dir : r.home, '.claude.json'),
          skill: path.join(dir, 'skills', 'vlogcut'),
          receipt: path.join(dir, '.vlogcut-install.json'),
        };
      }),
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    region: 'global',
    kind: 'CLI',
    format: 'mcpServers',
    entryOnly: true,
    configHint: '~/.gemini/settings.json',
    hint: '仅精确管理 ~/.gemini/settings.json 中的 vlogcut 条目，自动与 Antigravity 配置目录隔离。',
    resolveVariants: (r) =>
      singleVariant(
        'default',
        'Gemini CLI',
        () => stdPaths(r.geminiHome || path.join(r.home, '.gemini'), 'settings.json', '.vlogcut-gemini-cli-install.json'),
        (p) =>
          fs.existsSync(p.config) ||
          fs.existsSync(path.join(p.dir, 'oauth_creds.json')) ||
          fs.existsSync(path.join(p.dir, 'GEMINI.md')) ||
          fs.existsSync(p.receipt)
      ),
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    region: 'global',
    kind: 'CLI',
    format: 'opencode',
    entryOnly: true,
    configHint: '~/.config/opencode/opencode.json',
    hint: '仅精确管理 mcp.vlogcut（type: local）条目，不复制整份用户配置。',
    resolveVariants: (r) =>
      singleVariant('default', 'OpenCode', () => stdPaths(r.opencodeHome || path.join(r.xdgConfigHome || path.join(r.home, '.config'), 'opencode'), 'opencode.json')),
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    region: 'global',
    kind: 'IDE',
    format: 'mcpServers',
    configHint: '~/.gemini/config/mcp_config.json',
    hint: '只修改 Antigravity mcp_config.json，已有配置会在原目录备份，支持一键无损恢复。',
    resolveVariants: (r) => singleVariant('default', 'Antigravity', () => stdPaths(path.join(r.home, '.gemini', 'config'), 'mcp_config.json')),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    region: 'global',
    kind: 'IDE',
    format: 'mcpServers',
    configHint: '~/.cursor/mcp.json',
    hint: '只修改 Cursor mcp.json，已有配置会在原目录备份，支持一键无损恢复。',
    resolveVariants: (r) => singleVariant('default', 'Cursor', () => stdPaths(r.cursorHome || path.join(r.home, '.cursor'), 'mcp.json')),
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    region: 'global',
    kind: 'IDE',
    format: 'mcpServers',
    configHint: '~/.codeium/windsurf/mcp_config.json',
    hint: '只修改 Windsurf mcp_config.json，已有配置会在原目录备份，支持一键无损恢复。',
    resolveVariants: (r) => singleVariant('default', 'Windsurf', () => stdPaths(r.windsurfHome || path.join(r.home, '.codeium', 'windsurf'), 'mcp_config.json')),
  },
  {
    id: 'vscode',
    label: 'VS Code',
    region: 'global',
    kind: 'IDE',
    format: 'servers-stdio',
    configHint: 'VS Code 用户级 mcp.json（servers 字段）',
    hint: '写入 VS Code 用户级 mcp.json（servers 字段），剪辑 Skill 写入 ~/.copilot/skills/vlogcut。',
    resolveVariants: (r) =>
      singleVariant('default', 'VS Code', () => {
        const dir = r.vscodeUserDir || path.join(roamingConfigRoot(r), 'Code', 'User');
        const skill = r.vscodeSkillDir || path.join(r.home, '.copilot', 'skills', 'vlogcut');
        return stdPaths(dir, 'mcp.json', '.vlogcut-install.json', skill);
      }),
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    region: 'global',
    kind: '桌面',
    format: 'mcpServers',
    configHint: 'claude_desktop_config.json',
    hint: '写入 claude_desktop_config.json 并在原目录备份。建议将通用剪辑指令复制到 Claude Project Instructions。',
    resolveVariants: (r) =>
      singleVariant('default', 'Claude Desktop', () => stdPaths(r.claudeDesktopDir || path.join(roamingConfigRoot(r), 'Claude'), 'claude_desktop_config.json')),
  },
] as const satisfies readonly AgentDescriptor[];

/** 从唯一注册表自动派生，避免重复维护客户端名单。 */
export type AgentTarget = (typeof AGENT_REGISTRY)[number]['id'];
const REGISTRY_MAP = new Map<AgentTarget, AgentDescriptor>(AGENT_REGISTRY.map((d) => [d.id, d]));
export const agentTargets: readonly AgentTarget[] = AGENT_REGISTRY.map((d) => d.id);

export function isAgentTarget(value: unknown): value is AgentTarget {
  return typeof value === 'string' && REGISTRY_MAP.has(value as AgentTarget);
}

function getDescriptor(target: AgentTarget): AgentDescriptor {
  const desc = REGISTRY_MAP.get(target);
  if (!desc) throw Error(`未知客户端：${target}`);
  return desc;
}

export function agentSourceOf(target: AgentTarget): string {
  const d = getDescriptor(target);
  return d.source ?? d.id;
}

const digest = (s: string | null) => createHash('sha256').update(JSON.stringify(s)).digest('hex');

/**
 * 绑定解析后的 config / skill / receipt 三项绝对路径及配置文件内容，
 * 避免确认后优先级目录变化导致写入或恢复错位。
 */
function stateVersion(p: AgentPaths, raw: string | null, scope: 'auto' | 'variant' = 'auto', variantId?: string): string {
  return digest(
    JSON.stringify({
      scope,
      variantId: scope === 'variant' ? variantId : undefined,
      config: path.resolve(p.config),
      skill: path.resolve(p.skill),
      receipt: path.resolve(p.receipt),
      raw,
    })
  );
}

const read = (p: string) => {
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isFile()) throw Error(`目标路径不是普通文件：${p}`);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(p));
};

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

export function dshPatch(command: string, args: string[], projectsDir: string, studioUrl: string) {
  const config = {
    serverName: 'vlogcut',
    transport: 'stdio',
    command,
    args,
    env: { VLOGCUT_STUDIO_URL: studioUrl, VLOGCUT_PROJECTS_DIR: projectsDir, VLOGCUT_AGENT_SOURCE: 'dsh' },
  };
  return stringify([{ insert: [{ id: 'mcp-server-vlogcut', name: '@deepseek-ai/dsh-mcp-manager/server', config }] }], { lineWidth: 0 });
}

export function buildMcpServerEntry(
  command: string,
  args: string[],
  projectsDir: string,
  studioUrl: string,
  agentSource: string,
  style: 'mcpServers' | 'stdio' | 'opencode' = 'mcpServers'
) {
  const env = {
    VLOGCUT_STUDIO_URL: studioUrl,
    VLOGCUT_PROJECTS_DIR: projectsDir,
    VLOGCUT_AGENT_SOURCE: agentSource,
  };
  if (style === 'opencode') return { type: 'local', command: [command, ...args], environment: env, enabled: true };
  if (style === 'stdio') return { type: 'stdio', command, args, env };
  return { command, args, env };
}

function formatToml(command: string, args: string[], projectsDir: string, studioUrl: string, source: string): string {
  return [
    '[mcp_servers.vlogcut]',
    'command = ' + JSON.stringify(command),
    'args = ' + JSON.stringify(args),
    '',
    '[mcp_servers.vlogcut.env]',
    'VLOGCUT_STUDIO_URL = ' + JSON.stringify(studioUrl),
    'VLOGCUT_PROJECTS_DIR = ' + JSON.stringify(projectsDir),
    'VLOGCUT_AGENT_SOURCE = ' + JSON.stringify(source),
  ].join('\n');
}

function serversKeyForFormat(format: AgentFormat): string {
  if (format === 'toml') return 'mcp_servers';
  if (format === 'dsh' || format === 'servers-stdio') return 'servers';
  if (format === 'opencode') return 'mcp';
  return 'mcpServers';
}

export function formatMcpConfig(
  command: string,
  args: string[],
  projectsDir: string,
  studioUrl: string,
  target: AgentTarget
): string {
  const desc = getDescriptor(target);
  const source = desc.source ?? desc.id;
  if (desc.format === 'toml') return formatToml(command, args, projectsDir, studioUrl, source);
  if (desc.format === 'dsh') return dshPatch(command, args, projectsDir, studioUrl);
  const key = serversKeyForFormat(desc.format);
  const style = desc.format === 'opencode' ? 'opencode' : desc.format === 'stdio' || desc.format === 'servers-stdio' ? 'stdio' : 'mcpServers';
  return JSON.stringify({ [key]: { vlogcut: buildMcpServerEntry(command, args, projectsDir, studioUrl, source, style) } }, null, 2);
}

function dshServers(text: string): Record<string, unknown> {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length) throw Error('YAML');
  const rows: unknown = doc.toJS({ maxAliasCount: 30 }) ?? [];
  if (!Array.isArray(rows)) throw Error('profile');
  const servers: Record<string, unknown> = {};
  for (const row of rows) {
    if (!isObject(row)) throw Error('row');
    const inserts = Array.isArray(row.insert) ? row.insert : [];
    for (const item of [row, ...inserts]) {
      if (!isObject(item)) continue;
      const cfg = isObject(item.config) ? item.config : {};
      if (item.id === 'mcp-server-vlogcut' || cfg.serverName === 'vlogcut') servers.vlogcut = cfg;
      if (isObject(cfg.servers) && Object.hasOwn(cfg.servers, 'vlogcut')) servers.vlogcut = cfg.servers.vlogcut;
    }
  }
  return servers;
}

function decodeByFormat(format: AgentFormat, raw: string | null) {
  const text = (raw ?? '').replace(/^\uFEFF/, '');
  try {
    if (format === 'dsh') return { doc: {}, servers: dshServers(text), key: 'servers' };
    const doc: unknown = format === 'toml' ? parse(text) : JSON.parse(text.trim() || '{}');
    if (!isObject(doc)) throw Error();
    const key = serversKeyForFormat(format);
    const servers = doc[key] ?? {};
    if (!isObject(servers) || doc[key] === null) throw Error();
    return { doc, servers, key };
  } catch {
    throw Error('现有配置无法安全解析，已停止。请先检查格式或改用手动配置。');
  }
}

export function renderSkillMarkdown(sharedSkillsSrc: string, meta: { label: string; configHint: string }): string {
  const tplPath = path.join(sharedSkillsSrc, 'SKILL.md');
  const tpl = fs.readFileSync(tplPath, 'utf8');
  return tpl.replaceAll('{{AGENT_LABEL}}', meta.label).replaceAll('{{CONFIG_HINT}}', meta.configHint);
}

function skillFiles(info: Info, meta: { label: string; configHint: string }, dir: string) {
  const files = new Map<string, string>();
  files.set(path.join(dir, 'SKILL.md'), renderSkillMarkdown(info.sharedSkillsSrc, meta));
  for (const name of fs.readdirSync(info.sharedSkillsSrc).filter((n) => n.endsWith('.md') && n !== 'SKILL.md').sort()) {
    files.set(path.join(dir, 'shared', name), fs.readFileSync(path.join(info.sharedSkillsSrc, name), 'utf8'));
  }
  return files;
}

function matchesEntry(info: Info, desc: AgentDescriptor, entry: unknown): boolean {
  if (!isObject(entry) || entry.enabled === false) return false;
  const expectedSource = desc.source ?? desc.id;
  if (desc.format === 'opencode') {
    const env = entry.environment;
    return (
      entry.type === 'local' &&
      Array.isArray(entry.command) &&
      JSON.stringify(entry.command) === JSON.stringify([info.command, ...info.args]) &&
      isObject(env) &&
      env.VLOGCUT_AGENT_SOURCE === expectedSource &&
      env.VLOGCUT_PROJECTS_DIR === info.projectsDir &&
      env.VLOGCUT_STUDIO_URL === info.studioUrl
    );
  }
  const env = entry.env;
  return (
    entry.command === info.command &&
    JSON.stringify(entry.args ?? []) === JSON.stringify(info.args) &&
    isObject(env) &&
    env.VLOGCUT_AGENT_SOURCE === expectedSource &&
    env.VLOGCUT_PROJECTS_DIR === info.projectsDir &&
    env.VLOGCUT_STUDIO_URL === info.studioUrl
  );
}

export interface AgentVariantStatus {
  id: string;
  label: string;
  config: string;
  skill: string;
  receipt: string;
  detected: boolean;
  managed: boolean;
  configured: boolean;
  matches: boolean;
  version: string | null;
  error: string | null;
}

function inspectVariant(info: Info, desc: AgentDescriptor, variant: AgentVariantDef, roots: Roots) {
  const p = variant.resolvePaths(roots);
  const managed = fs.existsSync(p.receipt);
  const detected = variant.isDetected ? variant.isDetected(p) : fs.existsSync(p.dir) || fs.existsSync(p.config) || managed;
  try {
    const raw = read(p.config);
    const { servers } = decodeByFormat(desc.format, raw);
    const configured = Object.hasOwn(servers, 'vlogcut');
    const matches = matchesEntry(info, desc, servers.vlogcut);
    return {
      variant,
      paths: p,
      raw,
      status: {
        id: variant.id,
        label: variant.label,
        config: p.config,
        skill: p.skill,
        receipt: p.receipt,
        detected,
        managed,
        configured,
        matches,
        version: stateVersion(p, raw, 'variant', variant.id),
        error: null,
      } satisfies AgentVariantStatus,
      autoVersion: stateVersion(p, raw, 'auto'),
    };
  } catch {
    return {
      variant,
      paths: p,
      raw: null,
      status: {
        id: variant.id,
        label: variant.label,
        config: p.config,
        skill: p.skill,
        receipt: p.receipt,
        detected,
        managed,
        configured: false,
        matches: false,
        version: null,
        error: '配置无法读取或格式错误，不会覆盖',
      } satisfies AgentVariantStatus,
      autoVersion: null,
    };
  }
}

export function agentStatus(info: Info, target: AgentTarget, roots = defaults()) {
  const desc = getDescriptor(target);
  const defs = desc.resolveVariants(roots);
  const inspected = defs.map((v) => inspectVariant(info, desc, v, roots));
  const defaultEntry = inspected.find((x) => x.status.detected) ?? inspected[0];
  // 优先保留已有接入记录的目录作为顶层状态，避免新增高优先级目录后丢失恢复入口。
  const managedEntry = inspected.find((x) => x.status.managed);
  const active = defaultEntry.status.managed ? defaultEntry : managedEntry ?? defaultEntry;

  return {
    target,
    label: desc.label,
    region: desc.region,
    kind: desc.kind,
    configHint: desc.configHint,
    hint: desc.hint,
    variant: active.status.id,
    config: active.status.config,
    skill: active.status.skill,
    receipt: active.status.receipt,
    detected: inspected.some((x) => x.status.detected),
    managed: active.status.managed,
    configured: active.status.configured,
    matches: active.status.matches,
    version: active.autoVersion,
    error: active.status.error,
    variants: inspected.map((x) => x.status),
  };
}

function replace(file: string, value: string | null) {
  if (value === null) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, value, { flag: 'wx', mode: 0o600, flush: true });
    renameWithRetry(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function isWithin(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function assertNoSymlinkUpTo(file: string, boundary: string) {
  for (let x = file; ; x = path.dirname(x)) {
    if (path.dirname(x) === x || fs.lstatSync(x, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw Error('目标含链接，请改为手动配置');
    }
    if (x === boundary) break;
  }
}

export function configureAgent(
  info: Info,
  target: AgentTarget,
  action: 'install' | 'restore',
  version: string,
  roots = defaults(),
  variantId?: string
) {
  if (!isAgentTarget(target) || !['install', 'restore'].includes(action)) {
    throw Error('请选择一个支持的客户端和操作');
  }
  const desc = getDescriptor(target);
  const defs = desc.resolveVariants(roots);

  let chosenVariant: AgentVariantDef;
  let expectedScope: 'auto' | 'variant';

  if (variantId !== undefined) {
    const found = defs.find((v) => v.id === variantId);
    if (!found) throw Error('未知客户端目录版本，请刷新后重试');
    chosenVariant = found;
    expectedScope = 'variant';
  } else if (action === 'restore') {
    // 恢复时按绑定了 (config, skill, receipt, raw) 的 version 精确匹配对应目录，兼容多版本并存。
    const matched = defs.find((v) => {
      try {
        const vp = v.resolvePaths(roots);
        const vraw = read(vp.config);
        return (
          stateVersion(vp, vraw, 'auto') === version ||
          stateVersion(vp, vraw, 'variant', v.id) === version
        );
      } catch {
        return false;
      }
    });
    if (!matched) {
      throw Error('配置或目标路径已变化，请刷新后重试');
    }
    chosenVariant = matched;
    const mp = matched.resolvePaths(roots);
    const mraw = read(mp.config);
    expectedScope = stateVersion(mp, mraw, 'variant', matched.id) === version ? 'variant' : 'auto';
  } else {
    // 未显式指定 variant 时按当前默认优先级解析，并用 version 强校验目标路径未发生漂移。
    const inspected = defs.map((v) => inspectVariant(info, desc, v, roots));
    chosenVariant = (inspected.find((x) => x.status.detected) ?? inspected[0]).variant;
    expectedScope = 'auto';
  }

  const p = chosenVariant.resolvePaths(roots);
  if (fs.lstatSync(p.dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw Error('目标目录为链接，请手动合并');
  }
  const raw = read(p.config);
  const actualVersion = stateVersion(p, raw, expectedScope, chosenVariant.id);
  if (actualVersion !== version) {
    throw Error('配置或目标路径已变化，请刷新后重试');
  }

  const { servers, doc, key } = decodeByFormat(desc.format, raw);
  const skillLabel = defs.length > 1 ? chosenVariant.label : desc.label;
  const skills = action === 'install' ? skillFiles(info, { label: skillLabel, configHint: desc.configHint }, p.skill) : new Map<string, string>();
  const before = new Map<string, string | null>();
  const writes = new Map<string, string | null>();
  const backup = p.config + '.vlogcut-backup';
  const inspectFiles: string[] = [p.config, p.receipt, backup, ...skills.keys()];
  if (action === 'restore') {
    const rawReceipt = read(p.receipt);
    const parsedReceipt = rawReceipt ? JSON.parse(rawReceipt) : null;
    if (parsedReceipt && isObject(parsedReceipt.created)) {
      for (const rel of Object.keys(parsedReceipt.created)) {
        const resolved = path.resolve(p.skill, rel);
        const relCheck = path.relative(p.skill, resolved);
        if (relCheck && relCheck !== '..' && !relCheck.startsWith('..' + path.sep) && !path.isAbsolute(relCheck)) {
          inspectFiles.push(resolved);
        }
      }
    }
  }
  const skillBoundary = isWithin(p.dir, p.skill) ? p.dir : path.dirname(p.skill);
  for (const f of inspectFiles) {
    const boundary = isWithin(p.skill, f) ? skillBoundary : isWithin(p.dir, f) ? p.dir : path.dirname(p.config);
    assertNoSymlinkUpTo(f, boundary);
    before.set(f, read(f));
  }
  if (before.get(p.config) !== raw) throw Error('配置或目标路径已变化，请刷新后重试');

  const entryOnly = Boolean(desc.entryOnly);

  if (action === 'install') {
    if (!fs.existsSync(info.mcpEntry)) throw Error('本地 MCP 程序缺失，请重新完整解压');
    if (Object.hasOwn(servers, 'vlogcut') || before.get(p.receipt) !== null || before.get(backup) !== null) {
      throw Error('已有同名配置或备份，拒绝覆盖。可先恢复或手动合并。');
    }
    let next: string;
    if (desc.format === 'toml') {
      next = (raw ?? '') + '\n' + info.codexToml + '\n';
    } else if (desc.format === 'dsh') {
      if (!fs.existsSync(path.dirname(p.config))) throw Error('请先启动一次 DeepSeek Harness 桌面版');
      const base = raw ?? '';
      const y = parseDocument(base);
      const isFlowSeq = Boolean(y.contents && 'flow' in y.contents && y.contents.flow && Array.isArray(y.toJS()));
      if (!base.trim()) {
        next = info.dshMcpYaml;
      } else if (isFlowSeq || /\r?\n\.\.\.\s*$/.test(base)) {
        const patch = parseDocument(info.dshMcpYaml).toJS();
        y.add(patch[0]);
        next = y.toString();
      } else {
        next = base.trimEnd() + '\n' + info.dshMcpYaml;
      }
    } else {
      const style = desc.format === 'opencode' ? 'opencode' : desc.format === 'stdio' || desc.format === 'servers-stdio' ? 'stdio' : 'mcpServers';
      const entry = buildMcpServerEntry(info.command, info.args, info.projectsDir, info.studioUrl, desc.source ?? desc.id, style);
      next = JSON.stringify({ ...doc, [key]: { ...servers, vlogcut: entry } }, null, 2) + '\n';
    }
    const installedEntry = decodeByFormat(desc.format, next).servers.vlogcut;
    if (!installedEntry) throw Error('写入前校验失败');
    if (raw !== null && !entryOnly) writes.set(backup, raw);
    const created: Record<string, string> = {};
    for (const [file, body] of skills) {
      const old = before.get(file);
      if (old === body) continue;
      if (old !== null) throw Error('已存在不同版本的 Skill，拒绝覆盖；请手动合并');
      writes.set(file, body);
      created[path.relative(p.skill, file)] = digest(body);
    }
    writes.set(p.config, next);
    writes.set(
      p.receipt,
      JSON.stringify({
        target,
        variant: chosenVariant.id,
        configPath: p.config,
        skillDir: p.skill,
        original: digest(raw),
        installed: digest(next),
        entryHash: digest(JSON.stringify(installedEntry)),
        hadServers: Object.hasOwn(doc, key),
        created,
      })
    );
  } else {
    const record = JSON.parse(before.get(p.receipt) ?? 'null');
    let original = before.get(backup) ?? null;
    if (!record || record.target !== target || !isObject(record.created)) {
      throw Error('找不到可恢复的接入记录');
    }
    if (entryOnly) {
      if (!servers.vlogcut || digest(JSON.stringify(servers.vlogcut)) !== record.entryHash) {
        throw Error('配置已变化，不能自动恢复');
      }
      delete servers.vlogcut;
      if (!record.hadServers && !Object.keys(servers).length) delete doc[key];
      original = record.original === digest(null) && !Object.keys(doc).length ? null : JSON.stringify(doc, null, 2) + '\n';
    } else if (record.installed !== digest(raw) || record.original !== digest(original)) {
      throw Error('配置或备份已变化，不能自动恢复，请手动合并');
    }
    for (const [relKey, hash] of Object.entries(record.created)) {
      const file = path.resolve(p.skill, relKey);
      const relCheck = path.relative(p.skill, file);
      if (
        !relCheck ||
        relCheck === '..' ||
        relCheck.startsWith('..' + path.sep) ||
        path.isAbsolute(relCheck) ||
        !before.has(file) ||
        digest(before.get(file) ?? null) !== hash
      ) {
        throw Error('Skill 已被修改，不能自动移除');
      }
      writes.set(file, null);
    }
    writes.set(p.config, original);
    writes.set(p.receipt, null);
    if (!entryOnly && original !== null) writes.set(backup, null);
  }

  const done: string[] = [];
  try {
    for (const [file, body] of writes) {
      if (read(file) !== before.get(file)) throw Error('检测到并发修改，已停止');
      replace(file, body);
      done.push(file);
    }
  } catch (err) {
    for (const file of done.reverse()) {
      if (read(file) === writes.get(file)) replace(file, before.get(file) ?? null);
    }
    throw err;
  }
  return agentStatus(info, target, roots);
}

/** 通用 MCP JSON 客户端接入（仅本地 CLI 调用）：支持 mcpServers / servers / mcp 三种格式，安全备份与恢复。 */
export function configureGenericJson(info: Info, action: 'install' | 'restore', opts: GenericSetupOptions) {
  const rawConfigPath = String(opts.configPath || '').trim();
  if (!rawConfigPath) throw Error('通用模式需要通过 --config-path 指定目标 MCP JSON 配置文件路径');
  const configPath = path.resolve(rawConfigPath);
  const configDir = path.dirname(configPath);
  const serversKey: GenericServersKey =
    opts.serversKey === 'servers' || opts.serversKey === 'mcp' ? opts.serversKey : 'mcpServers';
  const format: AgentFormat = serversKey === 'mcp' ? 'opencode' : serversKey === 'servers' ? 'servers-stdio' : 'mcpServers';
  const rawSource = String(opts.agentSource || 'mcp-client').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  const agentSource =
    !rawSource || ['human', 'cli', 'system'].includes(rawSource.toLowerCase()) ? 'mcp-client' : rawSource;
  const receipt = configPath + '.vlogcut-install.json';
  const backup = configPath + '.vlogcut-backup';
  const skillDir = opts.skillDir ? path.resolve(opts.skillDir) : null;

  assertNoSymlinkUpTo(configPath, configDir);
  assertNoSymlinkUpTo(receipt, configDir);
  assertNoSymlinkUpTo(backup, configDir);

  const raw = read(configPath);
  const { doc, servers } = decodeByFormat(format, raw);
  const skills =
    action === 'install' && skillDir
      ? skillFiles(info, { label: agentSource === 'mcp-client' ? '通用 MCP Agent' : agentSource, configHint: configPath }, skillDir)
      : new Map<string, string>();
  const before = new Map<string, string | null>();
  const writes = new Map<string, string | null>();
  const inspectFiles: string[] = [configPath, receipt, backup, ...skills.keys()];

  let parsedReceipt: Record<string, unknown> | null = null;
  if (action === 'restore') {
    const rawReceipt = read(receipt);
    parsedReceipt = rawReceipt ? JSON.parse(rawReceipt) : null;
    if (!parsedReceipt || parsedReceipt.target !== 'generic' || !isObject(parsedReceipt.created)) {
      throw Error('找不到可恢复的通用接入记录');
    }
    const recSkillDir = typeof parsedReceipt.skillDir === 'string' ? parsedReceipt.skillDir : skillDir;
    if (recSkillDir) {
      for (const rel of Object.keys(parsedReceipt.created)) {
        const resolved = path.resolve(recSkillDir, rel);
        const relCheck = path.relative(recSkillDir, resolved);
        if (relCheck && relCheck !== '..' && !relCheck.startsWith('..' + path.sep) && !path.isAbsolute(relCheck)) {
          inspectFiles.push(resolved);
        }
      }
    }
  }

  for (const f of inspectFiles) {
    const boundary = isWithin(configDir, f) ? configDir : path.dirname(f);
    assertNoSymlinkUpTo(f, boundary);
    before.set(f, read(f));
  }

  if (action === 'install') {
    if (!fs.existsSync(info.mcpEntry)) throw Error('本地 MCP 程序缺失，请重新完整解压');
    if (Object.hasOwn(servers, 'vlogcut') || before.get(receipt) !== null || before.get(backup) !== null) {
      throw Error('目标文件已包含 vlogcut 配置或备份，拒绝覆盖。可先 --restore 或手动合并。');
    }
    const style = serversKey === 'mcp' ? 'opencode' : serversKey === 'servers' ? 'stdio' : 'mcpServers';
    const entry = buildMcpServerEntry(info.command, info.args, info.projectsDir, info.studioUrl, agentSource, style);
    const next = JSON.stringify({ ...doc, [serversKey]: { ...servers, vlogcut: entry } }, null, 2) + '\n';
    if (raw !== null) writes.set(backup, raw);
    const created: Record<string, string> = {};
    if (skillDir) {
      for (const [file, body] of skills) {
        const old = before.get(file);
        if (old === body) continue;
        if (old !== null) throw Error('目标目录已存在不同版本的 Skill，拒绝覆盖；请手动合并');
        writes.set(file, body);
        created[path.relative(skillDir, file)] = digest(body);
      }
    }
    writes.set(configPath, next);
    writes.set(receipt, JSON.stringify({ target: 'generic', serversKey, agentSource, skillDir, original: digest(raw), installed: digest(next), created }));
  } else {
    const record = parsedReceipt!;
    const original = before.get(backup) ?? null;
    if (record.installed !== digest(raw) || record.original !== digest(original)) {
      throw Error('通用配置或备份已变化，不能自动恢复，请手动合并');
    }
    const recSkillDir = typeof record.skillDir === 'string' ? record.skillDir : skillDir;
    if (recSkillDir && isObject(record.created)) {
      for (const [relKey, hash] of Object.entries(record.created)) {
        const file = path.resolve(recSkillDir, relKey);
        const relCheck = path.relative(recSkillDir, file);
        if (
          !relCheck ||
          relCheck === '..' ||
          relCheck.startsWith('..' + path.sep) ||
          path.isAbsolute(relCheck) ||
          !before.has(file) ||
          digest(before.get(file) ?? null) !== hash
        ) {
          throw Error('Skill 已被修改，不能自动移除');
        }
        writes.set(file, null);
      }
    }
    writes.set(configPath, original);
    writes.set(receipt, null);
    if (original !== null) writes.set(backup, null);
  }

  const done: string[] = [];
  try {
    for (const [file, body] of writes) {
      if (read(file) !== before.get(file)) throw Error('检测到并发修改，已停止');
      replace(file, body);
      done.push(file);
    }
  } catch (err) {
    for (const file of done.reverse()) {
      if (read(file) === writes.get(file)) replace(file, before.get(file) ?? null);
    }
    throw err;
  }

  return {
    target: 'generic' as const,
    config: configPath,
    skill: skillDir,
    serversKey,
    agentSource,
    managed: action === 'install',
    configured: action === 'install',
  };
}

// 只探测随本程序提供的 MCP，不启动目标宿主或运行用户配置中的命令。
export async function probeLocal(info: Info) {
  async function version(cmd: string) {
    return new Promise<boolean>((resolve) => {
      execFile(cmd, ['-version'], { windowsHide: true, timeout: 6000 }, (err, stdout) =>
        resolve(!err && /^ff(mpeg|probe) version/i.test(stdout))
      );
    });
  }
  const request = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vlogcut-check', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list', params: {} },
  ]
    .map((r) => JSON.stringify({ jsonrpc: '2.0', ...r }))
    .join('\n') + '\n';
  const tools = new Promise<number>((resolve) => {
    const child = execFile(
      info.command,
      info.args,
      { windowsHide: true, timeout: 10000, env: { ...process.env, VLOGCUT_HEADLESS: '1', VLOGCUT_PROJECTS_DIR: info.projectsDir } },
      (err, stdout) => {
        try {
          const messages = stdout
            .trim()
            .split(/\r?\n/)
            .flatMap((l) => {
              try {
                return [JSON.parse(l)];
              } catch {
                return [];
              }
            });
          const list = messages.find((m) => m?.id === 2)?.result?.tools;
          resolve(!err && Array.isArray(list) && list.some((t) => t.name === 'vlog_discover_tools') ? list.length : 0);
        } catch {
          resolve(0);
        }
      }
    );
    child.stdin?.on('error', () => resolve(0));
    child.stdin?.end(request);
  });
  const check = async (resolve: () => string) => {
    try {
      return await version(resolve());
    } catch {
      return false;
    }
  };
  const [ffmpeg, ffprobe, toolCount] = await Promise.all([check(getFfmpegPath), check(getFfprobePath), tools]);
  return { ffmpeg, ffprobe, toolCount };
}
