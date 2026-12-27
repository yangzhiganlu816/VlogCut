import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type KnowledgeLayer = 'constitution' | 'style' | 'craft' | 'module';
export type OverlayLevel = 'L0' | 'L1' | 'L2' | 'L3';
export type KnowledgeSourceLayer = 'factory' | 'official' | 'custom';

export interface ParsedFrontmatter {
  scalars: Record<string, string>;
  lists: Record<string, string[]>;
  bodyWithoutFrontmatter: string;
  hasFrontmatter: boolean;
}

export interface KnowledgeValidationIssue {
  id: string;
  filePath?: string;
  code:
    | 'invalid_frontmatter'
    | 'id_mismatch'
    | 'invalid_layer'
    | 'invalid_overlay_level'
    | 'self_conflict'
    | 'require_conflict_overlap'
    | 'dead_reference'
    | 'forbidden_contamination'
    | 'unsafe_path'
    | 'hash_mismatch';
  message: string;
}

export interface SkillsManifestEntry {
  id: string;
  path: string;
  sha256: string;
  url?: string;
  layer?: KnowledgeLayer;
  overlayLevel?: OverlayLevel;
}

export interface SkillsPackManifest {
  schemaVersion: number;
  version: string;
  publishedAt?: string;
  changelog?: string[];
  baseUrl?: string;
  files: SkillsManifestEntry[];
}

export const PRECEDENCE_LADDER = [
  'L1: 用户本次对话明确指令（最高裁决权，可覆盖默认风格与偏好）',
  'L2: 用户本地已确认持久偏好记忆（preferences.get / user-preferences.json）',
  'L3: 当前唯一主风格卡（styles/<primary>.md，含 LOOK 量化规格与 BANNED 黑名单）',
  'L4: 通用剪辑工艺卡（craft / visual / sound / pacing / continuity / dialogue）',
  'L5: 可选扩展模块（modules/*.md，平时休眠，仅明确触发时按需加载）',
] as const;

export const ALLOWED_KNOWLEDGE_CATEGORIES = new Set([
  'composition',
  'continuity',
  'creators',
  'dialogue',
  'genre',
  'modules',
  'music',
  'openfilm',
  'pacing',
  'review',
  'sound',
  'storytelling',
  'styles',
  'visual',
]);

// 静态拦截外部框架命令、运行时污染、付费登录与高危注入片段（纯确定性检查）
export const FORBIDDEN_CONTAMINATION_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp; reason: string }> = [
  { id: 'remotion_cli', pattern: /\bnpx\s+remotion\b|\bremotion\s+studio\b/i, reason: '包含 Remotion CLI 命令，会与 VlogCut 执行层冲突' },
  { id: 'remotion_import', pattern: /from\s+['"]@?remotion\b/i, reason: '包含 Remotion React 源码导入，违反 VlogCut 原生架构' },
  { id: 'hyperframes_cli', pattern: /\bnpx\s+hyperframes\b/i, reason: '包含 HyperFrames CLI 命令，会与 VlogCut MCP 工具打架' },
  { id: 'paid_billing_auth', pattern: /\bbilling\s+subscribe\b|\bhyperframes\s+auth\s+status\b/i, reason: '包含第三方付费订阅或登录认证指令，违反免费开源本地优先宪法' },
  { id: 'python_runtime', pattern: /\bpython3?\s+[^\n]*\.py\b|\bpip\s+install\b|\brequirements\.txt\b/i, reason: '包含 Python 运行时脚本依赖，违反 VlogCut 零 Python 宪法' },
  { id: 'local_ai_runtime', pattern: /\bimport\s+torch\b|\bfaster[-_]?whisper\b|\bwhisper\.load_model\b/i, reason: '包含本地 PyTorch/Whisper 模型依赖，违反零本地模型宪法' },
  { id: 'shell_pipe_exec', pattern: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:bash|sh|pwsh|powershell)\b/i, reason: '包含远程管道执行脚本命令，存在供应链注入风险' },
];

export const DEFAULT_SKILLS_REGISTRY_URL =
  process.env.VLOGCUT_SKILLS_REGISTRY_URL ||
  'https://raw.githubusercontent.com/yangzhiganlu816/VlogCut/main/assets/skills-manifest.json';

export function getKnowledgePacksRoot(customPacksDir?: string): string {
  const dir = customPacksDir || process.env.VLOGCUT_SKILLS_PACK_DIR || path.join(os.homedir(), '.vlogcut', 'knowledge-packs');
  return path.resolve(dir);
}

export function getGlobalUserPreferencesPath(customPath?: string): string {
  const p = customPath || process.env.VLOGCUT_USER_PREFS_PATH || path.join(os.homedir(), '.vlogcut', 'user-preferences.json');
  return path.resolve(p);
}

export interface GlobalUserPreference {
  id: string;
  statement: string;
  scope?: 'long_term' | 'genre';
  genre?: string;
  confirmedByHuman: true;
  updatedAt?: string;
}

export function readGlobalUserPreferences(customPath?: string): {
  path: string;
  exists: boolean;
  preferences: GlobalUserPreference[];
} {
  const filePath = getGlobalUserPreferencesPath(customPath);
  if (!fs.existsSync(filePath)) {
    return { path: filePath, exists: false, preferences: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { preferences?: unknown }).preferences)
        ? (raw as { preferences: unknown[] }).preferences
        : [];
    const preferences: GlobalUserPreference[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (obj.confirmedByHuman !== true) continue;
      const statement = typeof obj.statement === 'string' ? obj.statement.trim() : '';
      if (!statement) continue;
      preferences.push({
        id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `gpref-${preferences.length + 1}`,
        statement,
        scope: obj.scope === 'genre' ? 'genre' : 'long_term',
        genre: typeof obj.genre === 'string' && obj.genre.trim() ? obj.genre.trim() : undefined,
        confirmedByHuman: true,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
      });
    }
    return { path: filePath, exists: true, preferences };
  } catch {
    return { path: filePath, exists: true, preferences: [] };
  }
}

export function parseYamlFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = raw.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(normalized);
  if (!match) {
    return { scalars: {}, lists: {}, bodyWithoutFrontmatter: normalized, hasFrontmatter: false };
  }
  const yamlBlock = match[1];
  const bodyWithoutFrontmatter = match[2];
  const scalars: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let currentListKey: string | null = null;

  for (const rawLine of yamlBlock.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^\s*-\s+/.test(rawLine) && currentListKey) {
      const val = rawLine.replace(/^\s*-\s+/, '').trim().replace(/^['"]|['"]$/g, '');
      if (val) lists[currentListKey].push(val);
      continue;
    }
    currentListKey = null;
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const key = kv[1];
    const rest = kv[2].trim();
    if (rest === '' || rest === '[]') {
      lists[key] = [];
      if (rest === '') currentListKey = key;
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      lists[key] = rest
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    } else {
      scalars[key] = rest.replace(/^['"]|['"]$/g, '');
    }
  }

  return { scalars, lists, bodyWithoutFrontmatter, hasFrontmatter: true };
}

export function sha256Text(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function isSafeRelativeKnowledgePath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').trim();
  if (!norm || norm.startsWith('/') || norm.includes('..') || /^[a-zA-Z]:/.test(norm)) return false;
  const parts = norm.split('/');
  if (parts.length !== 2) return false;
  const [cat, file] = parts;
  if (!ALLOWED_KNOWLEDGE_CATEGORIES.has(cat)) return false;
  if (!/^[a-z0-9][a-z0-9._-]*\.md$/i.test(file)) return false;
  return true;
}

export interface RawKnowledgeEntry {
  id: string;
  category: string;
  relPath: string;
  filePath: string;
  rawContent: string;
  sourceLayer: KnowledgeSourceLayer;
}

export function validateSingleKnowledgeEntry(entry: RawKnowledgeEntry): KnowledgeValidationIssue[] {
  const issues: KnowledgeValidationIssue[] = [];
  if (!isSafeRelativeKnowledgePath(entry.relPath)) {
    issues.push({
      id: entry.id,
      filePath: entry.filePath,
      code: 'unsafe_path',
      message: `非法知识库相对路径：${entry.relPath}`,
    });
  }

  for (const rule of FORBIDDEN_CONTAMINATION_PATTERNS) {
    if (rule.pattern.test(entry.rawContent)) {
      issues.push({
        id: entry.id,
        filePath: entry.filePath,
        code: 'forbidden_contamination',
        message: `[${rule.id}] ${rule.reason}`,
      });
    }
  }

  const parsed = parseYamlFrontmatter(entry.rawContent);
  const isStrictCategory = entry.category === 'styles' || entry.category === 'modules';
  if (isStrictCategory && !parsed.hasFrontmatter) {
    issues.push({
      id: entry.id,
      filePath: entry.filePath,
      code: 'invalid_frontmatter',
      message: `${entry.id} 属于 ${entry.category}/，必须包含 YAML Frontmatter 元数据头`,
    });
    return issues;
  }

  if (parsed.hasFrontmatter) {
    const fmId = parsed.scalars.id;
    if (fmId && fmId !== entry.id) {
      issues.push({
        id: entry.id,
        filePath: entry.filePath,
        code: 'id_mismatch',
        message: `Frontmatter id (${fmId}) 与文件路径 ID (${entry.id}) 不一致`,
      });
    }
    const fmLayer = parsed.scalars.layer;
    if (isStrictCategory) {
      const expectedLayer = entry.category === 'styles' ? 'style' : 'module';
      if (fmLayer !== expectedLayer) {
        issues.push({
          id: entry.id,
          filePath: entry.filePath,
          code: 'invalid_layer',
          message: `${entry.id} 的 layer 必须为 ${expectedLayer}，当前为 ${fmLayer ?? '(缺失)'}`,
        });
      }
      const ol = parsed.scalars.overlay_level;
      if (!ol || !['L0', 'L1', 'L2', 'L3'].includes(ol)) {
        issues.push({
          id: entry.id,
          filePath: entry.filePath,
          code: 'invalid_overlay_level',
          message: `${entry.id} 的 overlay_level 必须为 L0/L1/L2/L3`,
        });
      }
    }
    const conflicts = parsed.lists.conflicts_with ?? [];
    const requires = parsed.lists.requires_craft ?? [];
    if (conflicts.includes(entry.id)) {
      issues.push({
        id: entry.id,
        filePath: entry.filePath,
        code: 'self_conflict',
        message: `${entry.id} 的 conflicts_with 不能包含自身`,
      });
    }
    const overlap = conflicts.filter((c) => requires.includes(c));
    if (overlap.length > 0) {
      issues.push({
        id: entry.id,
        filePath: entry.filePath,
        code: 'require_conflict_overlap',
        message: `${entry.id} 同时声明了冲突与依赖：${overlap.join(', ')}`,
      });
    }
  }

  return issues;
}

export function validateKnowledgeCollection(entries: RawKnowledgeEntry[]): KnowledgeValidationIssue[] {
  const issues: KnowledgeValidationIssue[] = [];
  const allIds = new Set(entries.map((e) => e.id));

  for (const entry of entries) {
    issues.push(...validateSingleKnowledgeEntry(entry));
    const parsed = parseYamlFrontmatter(entry.rawContent);
    if (!parsed.hasFrontmatter) continue;
    for (const ref of [...(parsed.lists.conflicts_with ?? []), ...(parsed.lists.requires_craft ?? [])]) {
      if (!allIds.has(ref)) {
        issues.push({
          id: entry.id,
          filePath: entry.filePath,
          code: 'dead_reference',
          message: `${entry.id} 引用了不存在的知识条目：${ref}`,
        });
      }
    }
  }
  return issues;
}

export function scanKnowledgeDirectory(dirRoot: string, sourceLayer: KnowledgeSourceLayer): RawKnowledgeEntry[] {
  if (!dirRoot || !fs.existsSync(dirRoot) || !fs.statSync(dirRoot).isDirectory()) return [];
  const out: RawKnowledgeEntry[] = [];
  for (const cat of fs.readdirSync(dirRoot).sort()) {
    if (!ALLOWED_KNOWLEDGE_CATEGORIES.has(cat)) continue;
    const catDir = path.join(dirRoot, cat);
    if (!fs.statSync(catDir).isDirectory()) continue;
    for (const file of fs.readdirSync(catDir).sort()) {
      if (!file.endsWith('.md')) continue;
      const full = path.join(catDir, file);
      if (!fs.statSync(full).isFile()) continue;
      const relPath = `${cat}/${file}`;
      out.push({
        id: `${cat}/${file.replace(/\.md$/, '')}`,
        category: cat,
        relPath,
        filePath: full,
        rawContent: fs.readFileSync(full, 'utf8'),
        sourceLayer,
      });
    }
  }
  return out;
}

export function loadMergedRawKnowledgeEntries(factoryRoot: string, packsDir?: string): {
  entries: RawKnowledgeEntry[];
  quarantined: Array<{ id: string; sourceLayer: KnowledgeSourceLayer; filePath: string; issues: KnowledgeValidationIssue[] }>;
} {
  const packsRoot = getKnowledgePacksRoot(packsDir);
  const officialRoot = path.join(packsRoot, 'official');
  const customRoot = path.join(packsRoot, 'custom');

  const merged = new Map<string, RawKnowledgeEntry>();
  const quarantined: Array<{ id: string; sourceLayer: KnowledgeSourceLayer; filePath: string; issues: KnowledgeValidationIssue[] }> = [];

  for (const entry of scanKnowledgeDirectory(factoryRoot, 'factory')) {
    merged.set(entry.id, entry);
  }

  for (const [layer, dir] of [
    ['official', officialRoot],
    ['custom', customRoot],
  ] as const) {
    for (const entry of scanKnowledgeDirectory(dir, layer)) {
      const entryIssues = validateSingleKnowledgeEntry(entry);
      if (entryIssues.length > 0) {
        quarantined.push({ id: entry.id, sourceLayer: layer, filePath: entry.filePath, issues: entryIssues });
        continue;
      }
      merged.set(entry.id, entry);
    }
  }

  // Final pass: if any non-factory entry introduces dead references, quarantine it instead of poisoning the merged set.
  const allEntries = [...merged.values()];
  const allIds = new Set(allEntries.map((e) => e.id));
  for (const entry of allEntries) {
    if (entry.sourceLayer === 'factory') continue;
    const parsed = parseYamlFrontmatter(entry.rawContent);
    const deadRefs = [...(parsed.lists.conflicts_with ?? []), ...(parsed.lists.requires_craft ?? [])].filter((r) => !allIds.has(r));
    if (deadRefs.length > 0) {
      merged.delete(entry.id);
      quarantined.push({
        id: entry.id,
        sourceLayer: entry.sourceLayer,
        filePath: entry.filePath,
        issues: deadRefs.map((r) => ({
          id: entry.id,
          filePath: entry.filePath,
          code: 'dead_reference',
          message: `隔离非内置条目：引用了不存在的知识条目 ${r}`,
        })),
      });
    }
  }

  return { entries: [...merged.values()].sort((a, b) => a.id.localeCompare(b.id)), quarantined };
}

async function fetchRemoteText(url: string, opts: { timeoutMs?: number; proxyUrl?: string } = {}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const proxyUrl = opts.proxyUrl || process.env.VLOGCUT_SKILLS_PROXY || '';
  if (proxyUrl) {
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    return execFileSync(curlBin, ['-fsSL', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-x', proxyUrl, url], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: timeoutMs + 2000,
    });
  }
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'VlogCut-Skills-Updater/3.1' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return await res.text();
}

function readInstalledOfficialManifest(packsRoot: string): SkillsPackManifest | null {
  const p = path.join(packsRoot, 'official', 'manifest.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as SkillsPackManifest;
  } catch {
    return null;
  }
}

export function readFactorySkillsManifest(factoryKnowledgeRoot: string): SkillsPackManifest | null {
  const p = path.resolve(factoryKnowledgeRoot, '..', 'skills-manifest.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as SkillsPackManifest;
  } catch {
    return null;
  }
}

export function listKnowledgePackStatus(factoryKnowledgeRoot: string, packsDir?: string) {
  const packsRoot = getKnowledgePacksRoot(packsDir);
  const factoryManifest = readFactorySkillsManifest(factoryKnowledgeRoot);
  const officialManifest = readInstalledOfficialManifest(packsRoot);
  const { entries, quarantined } = loadMergedRawKnowledgeEntries(factoryKnowledgeRoot, packsDir);
  const backupsDir = path.join(packsRoot, 'backups');
  const backups = fs.existsSync(backupsDir)
    ? fs
        .readdirSync(backupsDir)
        .filter((d) => fs.statSync(path.join(backupsDir, d)).isDirectory())
        .sort()
        .reverse()
    : [];
  const customEntries = entries.filter((e) => e.sourceLayer === 'custom');
  const officialEntries = entries.filter((e) => e.sourceLayer === 'official');
  const factoryEntries = entries.filter((e) => e.sourceLayer === 'factory');

  return {
    packsRoot,
    registryUrl: DEFAULT_SKILLS_REGISTRY_URL || null,
    factoryVersion: factoryManifest?.version ?? 'builtin',
    officialVersion: officialManifest?.version ?? null,
    counts: {
      totalActive: entries.length,
      styles: entries.filter((e) => e.category === 'styles').length,
      modules: entries.filter((e) => e.category === 'modules').length,
      factory: factoryEntries.length,
      officialOverrides: officialEntries.length,
      customUserStyles: customEntries.length,
      quarantined: quarantined.length,
    },
    quarantined,
    availableRollbacks: backups,
    globalUserPreferences: readGlobalUserPreferences(),
  };
}

function parseRemoteManifest(rawText: string): SkillsPackManifest {
  const parsed = JSON.parse(rawText) as SkillsPackManifest;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.version !== 'string' || !Array.isArray(parsed.files)) {
    throw new Error('远端 skills-manifest.json 格式无效：缺少 version 或 files 列表');
  }
  for (const f of parsed.files) {
    if (!f || typeof f.path !== 'string' || typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(f.sha256)) {
      throw new Error(`远端清单项缺少有效 path 或 64 位 SHA-256：${JSON.stringify(f)}`);
    }
    if (!isSafeRelativeKnowledgePath(f.path)) {
      throw new Error(`远端清单包含非法路径（已拦截）：${f.path}`);
    }
  }
  return parsed;
}

function resolveEntryDownloadUrl(manifestUrl: string, manifest: SkillsPackManifest, entry: SkillsManifestEntry): string {
  if (entry.url) return entry.url;
  const resolvedBase = manifest.baseUrl
    ? new URL(manifest.baseUrl.endsWith('/') ? manifest.baseUrl : `${manifest.baseUrl}/`, manifestUrl).toString()
    : new URL('./', manifestUrl).toString();
  return new URL(entry.path.replace(/\\/g, '/'), resolvedBase).toString();
}

export async function checkKnowledgePackUpdate(
  factoryKnowledgeRoot: string,
  opts: { registryUrl?: string; proxyUrl?: string; packsDir?: string; timeoutMs?: number } = {},
) {
  const registryUrl = opts.registryUrl || DEFAULT_SKILLS_REGISTRY_URL;
  if (!registryUrl) {
    throw new Error(
      '尚未配置远端技能清单地址（请传入 --url <manifest.json URL> 或设置环境变量 VLOGCUT_SKILLS_REGISTRY_URL，离线模式始终使用内置出厂风格库）。',
    );
  }
  const packsRoot = getKnowledgePacksRoot(opts.packsDir);
  const officialManifest = readInstalledOfficialManifest(packsRoot);
  const factoryManifest = readFactorySkillsManifest(factoryKnowledgeRoot);
  const currentVersion = officialManifest?.version ?? factoryManifest?.version ?? '0.0.0';

  const remoteRaw = await fetchRemoteText(registryUrl, { timeoutMs: opts.timeoutMs, proxyUrl: opts.proxyUrl });
  const remote = parseRemoteManifest(remoteRaw);

  const currentMap = new Map<string, string>();
  const activeEntries = loadMergedRawKnowledgeEntries(factoryKnowledgeRoot, opts.packsDir).entries;
  for (const e of activeEntries) {
    if (e.sourceLayer !== 'custom') currentMap.set(e.relPath, sha256Text(e.rawContent));
  }

  const added: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  for (const f of remote.files) {
    const curHash = currentMap.get(f.path);
    if (!curHash) added.push(f.path);
    else if (curHash.toLowerCase() !== f.sha256.toLowerCase()) updated.push(f.path);
    else unchanged.push(f.path);
  }

  return {
    registryUrl,
    currentVersion,
    remoteVersion: remote.version,
    publishedAt: remote.publishedAt ?? null,
    hasUpdate: remote.version !== currentVersion || added.length > 0 || updated.length > 0,
    changelog: remote.changelog ?? [],
    diff: { added, updated, unchangedCount: unchanged.length },
    note: '仅执行只读清单比对，尚未下载或修改任何本地文件。确认无误后执行 update 即可经 SHA-256 与防冲突闸门安全应用。',
  };
}

export async function applyKnowledgePackUpdate(
  factoryKnowledgeRoot: string,
  opts: { registryUrl?: string; proxyUrl?: string; packsDir?: string; timeoutMs?: number } = {},
) {
  const registryUrl = opts.registryUrl || DEFAULT_SKILLS_REGISTRY_URL;
  if (!registryUrl) {
    throw new Error('缺少远端技能清单地址：请传入 --url 或设置 VLOGCUT_SKILLS_REGISTRY_URL');
  }
  const packsRoot = getKnowledgePacksRoot(opts.packsDir);
  fs.mkdirSync(packsRoot, { recursive: true });
  const stagingDir = path.join(packsRoot, `staging-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);

  try {
    const remoteRaw = await fetchRemoteText(registryUrl, { timeoutMs: opts.timeoutMs, proxyUrl: opts.proxyUrl });
    const remote = parseRemoteManifest(remoteRaw);
    fs.mkdirSync(stagingDir, { recursive: true });

    const stagedEntries: RawKnowledgeEntry[] = [];
    for (const f of remote.files) {
      const fileUrl = resolveEntryDownloadUrl(registryUrl, remote, f);
      const content = await fetchRemoteText(fileUrl, { timeoutMs: opts.timeoutMs, proxyUrl: opts.proxyUrl });
      const actualHash = sha256Text(content);
      if (actualHash.toLowerCase() !== f.sha256.toLowerCase()) {
        throw new Error(`SHA-256 校验失败（已中止更新）：${f.path} 期望 ${f.sha256}，实际 ${actualHash}`);
      }
      const target = path.join(stagingDir, f.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      const [cat, file] = f.path.split('/');
      stagedEntries.push({
        id: `${cat}/${file.replace(/\.md$/, '')}`,
        category: cat,
        relPath: f.path,
        filePath: target,
        rawContent: content,
        sourceLayer: 'official',
      });
    }

    // 模拟出厂库 + 待切换官方包的合并集，切换前强制跑完整防冲突 + 防外部框架污染闸门（不因用户 custom/ 的隔离文件阻塞官方更新）
    const simulatedMap = new Map<string, RawKnowledgeEntry>();
    for (const e of scanKnowledgeDirectory(factoryKnowledgeRoot, 'factory')) simulatedMap.set(e.id, e);
    for (const e of stagedEntries) simulatedMap.set(e.id, e);

    const gateIssues = validateKnowledgeCollection([...simulatedMap.values()]);
    if (gateIssues.length > 0) {
      const summary = gateIssues.map((i) => `[${i.code}] ${i.id}: ${i.message}`).join('；');
      throw new Error(`防冲突与安全闸门拦截（共 ${gateIssues.length} 项，已中止更新，本地旧版未受影响）：${summary}`);
    }

    fs.writeFileSync(
      path.join(stagingDir, 'manifest.json'),
      JSON.stringify({ ...remote, installedAt: new Date().toISOString(), registryUrl }, null, 2),
      'utf8',
    );

    const officialDir = path.join(packsRoot, 'official');
    let backupDir: string | null = null;
    if (fs.existsSync(officialDir)) {
      const prevVer = readInstalledOfficialManifest(packsRoot)?.version ?? 'prev';
      const safeVer = prevVer.replace(/[^a-zA-Z0-9._-]/g, '_');
      backupDir = path.join(packsRoot, 'backups', `${Date.now()}-${safeVer}`);
      fs.mkdirSync(path.dirname(backupDir), { recursive: true });
      fs.renameSync(officialDir, backupDir);
    }
    fs.renameSync(stagingDir, officialDir);

    return {
      updated: true,
      version: remote.version,
      filesApplied: remote.files.length,
      officialDir,
      backupDir,
      customPreserved: true,
    };
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }
}

export function rollbackKnowledgePack(opts: { packsDir?: string; toFactory?: boolean } = {}) {
  const packsRoot = getKnowledgePacksRoot(opts.packsDir);
  const officialDir = path.join(packsRoot, 'official');
  const backupsDir = path.join(packsRoot, 'backups');

  if (opts.toFactory) {
    const hadOfficial = fs.existsSync(officialDir);
    fs.rmSync(officialDir, { recursive: true, force: true });
    return {
      rolledBack: hadOfficial,
      mode: 'factory',
      version: 'builtin',
      customPreserved: true,
      note: hadOfficial ? '已清除官方更新包并回退到出厂内置风格库（custom/ 用户风格保持完好）。' : '当前已处于出厂内置风格库状态。',
    };
  }

  const backups = fs.existsSync(backupsDir)
    ? fs
        .readdirSync(backupsDir)
        .filter((d) => fs.statSync(path.join(backupsDir, d)).isDirectory())
        .sort()
        .reverse()
    : [];

  if (backups.length === 0) {
    if (fs.existsSync(officialDir)) {
      fs.rmSync(officialDir, { recursive: true, force: true });
      return {
        rolledBack: true,
        mode: 'factory',
        version: 'builtin',
        customPreserved: true,
        note: '无更早的官方更新备份，已安全回退至出厂内置风格库（custom/ 保持完好）。',
      };
    }
    return {
      rolledBack: false,
      mode: 'factory',
      version: 'builtin',
      customPreserved: true,
      note: '当前已使用出厂内置风格库，无需回滚。',
    };
  }

  const latestBackup = path.join(backupsDir, backups[0]);
  fs.rmSync(officialDir, { recursive: true, force: true });
  fs.renameSync(latestBackup, officialDir);
  const restoredManifest = readInstalledOfficialManifest(packsRoot);
  return {
    rolledBack: true,
    mode: 'backup',
    version: restoredManifest?.version ?? backups[0],
    restoredFrom: backups[0],
    customPreserved: true,
  };
}
