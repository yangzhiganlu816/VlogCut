import { updateSelectByHuman } from './intelligence/selects.js';
import { updateDecisionsByHuman } from './intelligence/decisions.js';
import {executeIntelligence,cloudAction,operations} from './intelligence/operations.js';
import { approveReviewByHuman } from './intelligence/review.js';
import { schemas as directorSchemas } from './intelligence/core-schemas.js';
import { clearKnowledgeCache, loadKnowledgeBase, resolveKnowledgeRoot } from './intelligence/knowledge.js';
import {
  applyKnowledgePackUpdate,
  checkKnowledgePackUpdate,
  listKnowledgePackStatus,
  rollbackKnowledgePack,
} from './intelligence/knowledge-packs.js';
import {Vault} from './intelligence/vault.js';
import {mediaFilters} from '@vlogcut/media';
import { compactTimeline, look, perceive } from './agent-api.js';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import {
  AGENT_REGISTRY,
  agentStatus,
  agentTargets,
  buildMcpServerEntry,
  configureAgent,
  configureGenericJson,
  dshPatch,
  formatMcpConfig,
  isAgentTarget,
  probeLocal,
  renderSkillMarkdown,
  type AgentTarget,
  type GenericSetupOptions,
} from './agent-setup.js';
export { AGENT_REGISTRY, agentTargets, isAgentTarget, type AgentTarget, type GenericSetupOptions };
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  FILTER_PRESETS,
  SFX_CATALOG,
  SHOTCRAFT_CARDS,
  TEXT_PRESETS,
  VLOG_DURATION_TIERS,
  VLOG_GENRE_PROFILES,
  type ActorSource,
  type AiCursorState,
  type ExportOptions,
  type ProjectDocument,
  type ShotbookItem,
} from '@vlogcut/core';
import {
  detectBeats,
  detectGpuCapabilities,
  detectSilences,
  ensureDemoAssets,
  exportJianyingDraft,
  extractFilmstrip,
  extractWaveform,
  probeMedia,
  renderProjectToMp4,
  shouldAutoGenerateProxy,
} from '@vlogcut/media';
import {
  ProjectStore,
  resolveDefaultProjectsDir,
  resolveDefaultRepoRoot,
  type ProjectUpdateEvent,
} from './project-store.js';

function getServerModuleDir(): string {
  if (typeof __dirname === 'string' && __dirname) return __dirname;
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return path.dirname(process.execPath);
}

export interface StudioServerOptions {
  port?: number;
  projectsDir?: string;
  staticDir?: string;
}

export interface RenderJobState {
  id: string;
  projectId: string;
  status: 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  outputPath?: string;
  downloadUrl?: string;
  encoderUsed?: string;
  gpuName?: string | null;
  elapsedMs?: number;
  error?: string;
}

export function getIntegrationInfo(port: number, projectsDir = resolveDefaultProjectsDir()) {
  const repoRoot = resolveDefaultRepoRoot();
  const studioUrl = `http://127.0.0.1:${port}`;
  const packagedMcpExe =
    (process.env.VLOGCUT_MCP_BIN && fs.existsSync(process.env.VLOGCUT_MCP_BIN)
      ? process.env.VLOGCUT_MCP_BIN
      : null) ??
    [
      path.join(repoRoot, 'bin', 'vlogcut-mcp.exe'),
      path.join(path.dirname(process.execPath), 'vlogcut-mcp.exe'),
    ].find((p) => fs.existsSync(p));
  const packagedCliExe = [
    path.join(repoRoot, 'bin', 'vlogcut-cli.exe'),
    path.join(path.dirname(process.execPath), 'vlogcut-cli.exe'),
  ].find((p) => fs.existsSync(p));

  const mcpEntry = packagedMcpExe ?? path.join(repoRoot, 'packages', 'mcp', 'dist', 'index.js');
  const command = packagedMcpExe ? packagedMcpExe : 'node';
  const args = packagedMcpExe ? ([] as string[]) : [mcpEntry];

  const agentConfigs = Object.fromEntries(
    agentTargets.map((t) => [t, formatMcpConfig(command, args, projectsDir, studioUrl, t)])
  ) as Record<AgentTarget, string>;

  const genericEnv = {
    VLOGCUT_STUDIO_URL: studioUrl,
    VLOGCUT_PROJECTS_DIR: projectsDir,
    VLOGCUT_AGENT_SOURCE: 'mcp-client',
  };

  const sharedSkillsSrc = path.join(repoRoot, 'integrations', 'shared');
  const genericSkillSrc = path.join(sharedSkillsSrc, 'SKILL.md');
  let genericSkillPrompt = '';
  try {
    if (fs.existsSync(genericSkillSrc)) {
      genericSkillPrompt = renderSkillMarkdown(sharedSkillsSrc, {
        label: '通用 MCP Agent',
        configHint: '标准 MCP stdio 配置（适用于 Cherry Studio、通义灵码、Cline、Roo Code、Continue、ChatWise、LobeChat 等）',
      });
    }
  } catch {
    genericSkillPrompt = '';
  }

  const cliPrefix = packagedCliExe
    ? `"${packagedCliExe}"`
    : `node "${path.join(repoRoot, 'packages', 'cli', 'dist', 'index.js')}"`;

  return {
    studioUrl,
    mcpEntry,
    repoRoot,
    projectsDir,
    command,
    args,
    isPackaged: Boolean(packagedMcpExe),
    antigravityMcpJson: agentConfigs.antigravity,
    codexToml: agentConfigs.codex,
    setupCommand: `${cliPrefix} setup-agents --apply --target codex`,
    genericCliCommand: `${cliPrefix} setup-agents --apply --target generic --config-path "<你的MCP配置文件.json>"`,
    antigravitySkillSrc: genericSkillSrc,
    codexSkillSrc: genericSkillSrc,
    genericSkillSrc,
    genericSkillPrompt,
    sharedSkillsSrc,
    dshMcpYaml: agentConfigs.dsh,
    claudeMcpJson: agentConfigs.claude,
    agentConfigs,
    genericEnv,
    genericMcpJson: JSON.stringify(
      { mcpServers: { vlogcut: buildMcpServerEntry(command, args, projectsDir, studioUrl, 'mcp-client', 'mcpServers') } },
      null,
      2
    ),
    genericVscodeMcpJson: JSON.stringify(
      { servers: { vlogcut: buildMcpServerEntry(command, args, projectsDir, studioUrl, 'mcp-client', 'stdio') } },
      null,
      2
    ),
    genericOpencodeMcpJson: JSON.stringify(
      { mcp: { vlogcut: buildMcpServerEntry(command, args, projectsDir, studioUrl, 'mcp-client', 'opencode') } },
      null,
      2
    ),
    genericToml: [
      '[mcp_servers.vlogcut]',
      'command = ' + JSON.stringify(command),
      'args = ' + JSON.stringify(args),
      '',
      '[mcp_servers.vlogcut.env]',
      'VLOGCUT_STUDIO_URL = ' + JSON.stringify(studioUrl),
      'VLOGCUT_PROJECTS_DIR = ' + JSON.stringify(projectsDir),
      'VLOGCUT_AGENT_SOURCE = "mcp-client"',
    ].join('\n'),
  };
}

export function getAgentDiagnostics(port = 4310, projectsDirOverride?: string) {
  const info = getIntegrationInfo(port, projectsDirOverride);
  const agents = Object.fromEntries(
    agentTargets.map((t) => [t, agentStatus(info, t)])
  ) as Record<AgentTarget, ReturnType<typeof agentStatus>>;
  const schemaSha256 = createHash('sha256').update(JSON.stringify(directorSchemas)).digest('hex');
  return {
    ok: fs.existsSync(info.mcpEntry),
    version: '3.1.0-beta.2',
    mcpEntry: info.mcpEntry,
    mcpExists: fs.existsSync(info.mcpEntry),
    isPackaged: info.isPackaged,
    studioUrl: info.studioUrl,
    projectsDir: projectsDirOverride ?? info.projectsDir,
    schemaCount: directorSchemas.length,
    operationCount: operations.size,
    schemaSha256,
    knowledgeCount: loadKnowledgeBase().length,
    agents,
    antigravityConfigured: agents.antigravity.configured,
    codexConfigured: agents.codex.configured,
    sharedSkillsAvailable: fs.existsSync(info.sharedSkillsSrc),
    clientRestartNote: '更新 MCP Schema 或版本后，如旧宿主未刷新工具列表，请重启宿主进程或重连 MCP',
  };
}

export function applyAgentIntegration(port: number, target: AgentTarget, action: 'install' | 'restore' = 'install', projectsDirOverride?: string) {
  const info = getIntegrationInfo(port, projectsDirOverride);
  const state = agentStatus(info, target);
  if (!state.version) throw Error('配置无法解析，未修改');
  return configureAgent(info, target, action, state.version);
}

export function applyGenericAgentIntegration(
  port: number,
  action: 'install' | 'restore',
  opts: GenericSetupOptions,
  projectsDirOverride?: string
) {
  const info = getIntegrationInfo(port, projectsDirOverride);
  return configureGenericJson(info, action, opts);
}

function sanitizeWindowsFilename(raw: string): string {
  const cleaned = raw.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return '';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

function encodeProjectFileUrl(projectId: string, relPath: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/files/${relPath.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')}`;
}

export async function startStudioServer(options: StudioServerOptions = {}) {
  const port = options.port ?? Number(process.env.VLOGCUT_PORT || process.env.PORT || 4310);
  const store = new ProjectStore(options.projectsDir);
  const defaultProjectId = await store.ensureDefaultDemoProject();

  const app = express();
  app.use(
    cors({
      origin: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
    })
  );
  app.use(express.json({ limit: '16mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const sockets = new Set<WebSocket>();
  const renderJobs = new Map<string, RenderJobState>();

  const isAllowedStudioOrigin = (origin: string | undefined) =>
    origin === `http://127.0.0.1:${actualPort}` || origin === `http://localhost:${actualPort}`;

  function broadcast(eventName: string, payload: unknown) {
    const msg = JSON.stringify({ event: eventName, payload });
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(msg);
        } catch {
          sockets.delete(ws);
          try { ws.terminate(); } catch { /* ignore */ }
        }
      }
    }
  }

  wss.on('connection', (ws) => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.send(JSON.stringify({ event: 'connected', payload: { ok: true, defaultProjectId } }));
  });

  store.on('project:updated', (evt: ProjectUpdateEvent) => {
    broadcast('project:updated', evt);
  });

  store.on('proxy:updated', (evt: Record<string, unknown>) => {
    broadcast('proxy:updated', evt);
  });

  // Upload setup
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        const id = String(req.params.id);
        if (!store.hasProject(id)) return cb(new Error(`Project "${id}" does not exist.`), '');
        const dir = path.join(store.getProjectDir(id), 'assets');
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (req, file, cb) => {
        const id = String(req.params.id);
        if (!store.hasProject(id)) return cb(new Error(`Project "${id}" does not exist.`), '');
        const safe = sanitizeWindowsFilename(Buffer.from(file.originalname, 'latin1').toString('utf8'));
        const dir=path.join(store.getProjectDir(id),'assets');
        if (!safe) return cb(new Error('文件名无效'),'');
        // 独占预留名称，避免并发上传同名素材时覆盖原片。
        try{fs.closeSync(fs.openSync(path.join(dir,safe),'wx'));cb(null,safe)}
        catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')cb(null,randomUUID()+'-'+safe);else cb(e as Error,'')}
      },
    }),
  });

  const lutUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 10 },
    fileFilter: (_req, file, cb) => {
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
      if (!name.toLowerCase().endsWith('.cube')) {
        cb(new Error('Only .cube 3D LUT files are supported.'));
        return;
      }
      cb(null, true);
    },
  });

  // Health & presets
  void mediaFilters().catch(()=>undefined);
  app.post('/api/projects/:id/intelligence',async(req,res)=>{
    try{
      const {op,args}=req.body;
      const opName=String(op??'');
      const result=await executeIntelligence(store,req.params.id,op,args??{});
      const def=operations.get(opName);
      if(def&&!def.read&&(opName.startsWith('review.')||opName.startsWith('edit.')||opName==='roughcut.apply'||opName==='transcript.edit'||opName==='qa.report'||opName==='director.submit')){
        broadcast('review:updated',{projectId:req.params.id,op:opName,updatedAt:Date.now()});
      }
      if(def&&!def.read&&(opName.startsWith('selects.')||opName==='shots.protect'||opName==='vision.submit'||opName==='director.submit')){
        broadcast('selects:updated',{projectId:req.params.id,op:opName,updatedAt:Date.now()});
      }
      if(def&&!def.read&&(opName.startsWith('decisions.')||opName.startsWith('events.')||opName.startsWith('preferences.')||opName.startsWith('selects.')||opName==='evidence.ack'||opName==='shots.protect'||opName==='vision.submit'||opName==='director.submit')){
        broadcast('decisions:updated',{projectId:req.params.id,op:opName,updatedAt:Date.now()});
      }
      res.json(result);
    }
    catch(e){res.status(400).json({error:e instanceof Error?e.message:'智能任务失败'})}
  });
  app.post('/api/projects/:id/cloud/:action',async(req,res)=>{
    if(!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许本机 Studio 明确授权'});
    try{res.json(await cloudAction(new Vault(store,req.params.id),req.params.action,req.body))}
    catch(e){res.status(400).json({error:e instanceof Error?e.message:'云端请求失败'})}
  });
  app.post('/api/projects/:id/selects/human-update',async(req,res)=>{
    if(!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许 Studio 人工改选'});
    try {
      const result=await updateSelectByHuman(new Vault(store,req.params.id),req.body);
      broadcast('selects:updated',{projectId:req.params.id,op:'selects.human_update',updatedAt:Date.now()});
      broadcast('decisions:updated',{projectId:req.params.id,op:'selects.human_update',updatedAt:Date.now()});
      res.json(result);
    } catch(e){res.status(400).json({error:e instanceof Error?e.message:'人工改选失败'})}
  });
  app.post('/api/projects/:id/decisions/human-update',async(req,res)=>{
    if(!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许 Studio 人工决策修正'});
    try {
      const result=await updateDecisionsByHuman(new Vault(store,req.params.id),req.body);
      broadcast('decisions:updated',{projectId:req.params.id,op:'decisions.human_update',updatedAt:Date.now()});
      broadcast('selects:updated',{projectId:req.params.id,op:'decisions.human_update',updatedAt:Date.now()});
      res.json(result);
    } catch(e){res.status(400).json({error:e instanceof Error?e.message:'人工决策修正失败'})}
  });
  app.post('/api/projects/:id/review/human-approve',(req,res)=>{
    if(!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许本机 Studio 用户确认人工审片放行'});
    try{
      const {planId,note}=(req.body??{}) as {planId?:string;note?:string};
      const result=approveReviewByHuman(new Vault(store,req.params.id),{planId,note,actor:'human'});
      broadcast('review:updated',{projectId:req.params.id,op:'review.human-approve',planId,updatedAt:Date.now()});
      res.json(result);
    }catch(e){res.status(400).json({error:e instanceof Error?e.message:'人工放行失败'})}
  });
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'vlogcut-studio',
      version:'3.1.0-beta.2',
      port: actualPort,
      projectsDir: store.projectsDir,
      activeProjectId: defaultProjectId,
    });
  });

  app.get('/api/presets', (_req, res) => {
    res.json({
      filters: FILTER_PRESETS,
      texts: TEXT_PRESETS,
      shotcards: SHOTCRAFT_CARDS,
      sfxCatalog: SFX_CATALOG,
      vlogGenres: VLOG_GENRE_PROFILES,
      vlogDurations: VLOG_DURATION_TIERS,
    });
  });

  app.get('/api/system/gpu', async (_req, res) => {
    try {
      const gpu = await detectGpuCapabilities();
      res.json(gpu);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/integration-info', (_req, res) => {
    res.json(getIntegrationInfo(actualPort, store.projectsDir));
  });

  app.get('/api/system/agent-diagnostics', (_req, res) => {
    res.json(getAgentDiagnostics(actualPort, store.projectsDir));
  });

  app.post('/api/system/setup-agents', async (req, res) => {
    if (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio') {
      return res.status(403).json({error:'请通过本机 Studio 确认操作'});
    }
    const {action,target,version,variant} = req.body ?? {};
    const info = getIntegrationInfo(actualPort,store.projectsDir);
    try {
      if (action === 'probe') return res.json(await probeLocal(info));
      if (!isAgentTarget(target) || !['install','restore'].includes(action) || typeof version !== 'string') {
        return res.status(400).json({error:'请选择客户端并刷新配置'});
      }
      return res.json(configureAgent(info,target,action,version,undefined,typeof variant==='string'?variant:undefined));
    } catch (err) {
      const message = err instanceof Error && !(err instanceof SyntaxError) && !('code' in err) ? err.message : '操作失败，请检查路径、权限、备份与配置格式';
      return res.status(409).json({error:message});
    }
  });

  // Local 3-tier style & skill packs (offline instant status; manual explicit GitHub update/rollback only)
  app.get('/api/system/skills/status', (_req, res) => {
    const factoryRoot = resolveKnowledgeRoot();
    if (!factoryRoot) return res.status(500).json({ error: '未能定位内置剪辑知识库目录' });
    res.json(listKnowledgePackStatus(factoryRoot));
  });

  app.post('/api/system/skills/check', async (req, res) => {
    if (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio') {
      return res.status(403).json({ error: '请通过本机 Studio 确认操作' });
    }
    const factoryRoot = resolveKnowledgeRoot();
    if (!factoryRoot) return res.status(500).json({ error: '未能定位内置剪辑知识库目录' });
    const { registryUrl, proxyUrl } = req.body ?? {};
    if ((registryUrl !== undefined && typeof registryUrl !== 'string') || (proxyUrl !== undefined && typeof proxyUrl !== 'string')) {
      return res.status(400).json({ error: '无效的清单地址或代理参数' });
    }
    try {
      return res.json(
        await checkKnowledgePackUpdate(factoryRoot, {
          registryUrl: registryUrl?.trim() || undefined,
          proxyUrl: proxyUrl?.trim() || undefined,
        }),
      );
    } catch (err) {
      return res.status(409).json({ error: err instanceof Error ? err.message : '检查风格库更新失败' });
    }
  });

  app.post('/api/system/skills/update', async (req, res) => {
    if (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio') {
      return res.status(403).json({ error: '请通过本机 Studio 确认操作' });
    }
    const factoryRoot = resolveKnowledgeRoot();
    if (!factoryRoot) return res.status(500).json({ error: '未能定位内置剪辑知识库目录' });
    const { registryUrl, proxyUrl } = req.body ?? {};
    if ((registryUrl !== undefined && typeof registryUrl !== 'string') || (proxyUrl !== undefined && typeof proxyUrl !== 'string')) {
      return res.status(400).json({ error: '无效的清单地址或代理参数' });
    }
    try {
      const result = await applyKnowledgePackUpdate(factoryRoot, {
        registryUrl: registryUrl?.trim() || undefined,
        proxyUrl: proxyUrl?.trim() || undefined,
      });
      clearKnowledgeCache();
      return res.json({ ...result, status: listKnowledgePackStatus(factoryRoot) });
    } catch (err) {
      return res.status(409).json({ error: err instanceof Error ? err.message : '更新风格库失败' });
    }
  });

  app.post('/api/system/skills/rollback', (req, res) => {
    if (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio') {
      return res.status(403).json({ error: '请通过本机 Studio 确认操作' });
    }
    const factoryRoot = resolveKnowledgeRoot();
    if (!factoryRoot) return res.status(500).json({ error: '未能定位内置剪辑知识库目录' });
    const { toFactory } = req.body ?? {};
    try {
      const result = rollbackKnowledgePack({ toFactory: Boolean(toFactory) });
      clearKnowledgeCache();
      return res.json({ ...result, status: listKnowledgePackStatus(factoryRoot) });
    } catch (err) {
      return res.status(409).json({ error: err instanceof Error ? err.message : '回滚风格库失败' });
    }
  });

  // Projects
  app.get('/api/projects', (_req, res) => {
    res.json({ projects: store.listProjects() });
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const { id, name, width, height, fps } = req.body ?? {};
      const doc = store.createProject({
        id,
        name: String(name || '新建 Vlog 项目'),
        width: width ? Number(width) : 1920,
        height: height ? Number(height) : 1080,
        fps: fps ? Number(fps) : 30,
      });
      const snapshot = await store.loadProject(doc.id);
      res.status(201).json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    try {
      const snapshot = await store.loadProject(req.params.id);
      res.json(snapshot);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id/history', (req, res) => {
    try { res.json(store.getHistory(req.params.id)); }
    catch (err) { res.status(400).json({ error: String(err) }); }
  });

  app.put('/api/projects/:id', async (req, res) => {
    try {
      const { project, source, action, summary } = req.body as {
        project: ProjectDocument;
        source?: ActorSource;
        action?: string;
        summary?: string;
      };
      const snapshot = await store.saveProject(req.params.id, project, {
        source: source ?? 'human',
        expectedRevision: req.body.expectedRevision,
        action: action ?? 'update_timeline',
        summary: summary ?? '编辑时间轴',
      });
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/projects/:id/film-html', async (req, res) => {
    try {
      const { filmHtml, source, expectedRevision } = (req.body ?? {}) as { filmHtml: string; source?: ActorSource; expectedRevision?: string };
      const snapshot = await store.saveRawFilmHtml(req.params.id, filmHtml, source ?? 'human', expectedRevision);
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/ops', async (req, res) => {
    try {
      const result = await store.executeOp(req.params.id, req.body);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Media management
  app.get('/api/projects/:id/media', async (req, res) => {
    try {
      const mediaFiles = await store.listMediaFiles(req.params.id);
      res.json({ mediaFiles });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/media/upload', upload.array('files', 20), async (req, res) => {
    try {
      const id = String(req.params.id);
      const uploadedNames = (req.files as Express.Multer.File[] | undefined)?.map((f) => f.filename) ?? [];
      const mediaFiles = await store.listMediaFiles(id);
      for (const name of uploadedNames) {
        const rel = `assets/${name}`;
        const info = mediaFiles.find((m) => m.relativePath === rel);
        if (info && shouldAutoGenerateProxy(info)) {
          store.scheduleProxyGeneration(id, rel);
          info.proxyStatus = 'generating';
        }
      }
      res.json({ uploaded: uploadedNames, mediaFiles });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/media/import-local', async (req, res) => {
    if (req.headers.origin && (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio')) {
      return res.status(403).json({ error: '仅允许本机 Studio 或本地 MCP 导入素材' });
    }
    try {
      if (!store.hasProject(req.params.id)) return res.status(404).json({ error: `Project "${req.params.id}" does not exist.` });
      const { filePath, targetName } = (req.body ?? {}) as { filePath: string; targetName?: string };
      if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return res.status(400).json({ error: `Local file not found: ${filePath}` });
      }
      const assetsDir = path.join(store.getProjectDir(req.params.id), 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const name = sanitizeWindowsFilename(targetName?.trim() || path.basename(filePath));
      if (!name) return res.status(400).json({ error: '文件名无效' });
      const dest = store.resolveSafeProjectFile(req.params.id, `assets/${name}`);
      if (path.resolve(filePath) !== path.resolve(dest)) {
        if(fs.existsSync(dest))throw Error('同名素材已存在，请指定不同的 targetName');
        fs.copyFileSync(filePath, dest,fs.constants.COPYFILE_EXCL);
      }
      const relativePath = `assets/${name}`;
      const info = await probeMedia(dest, relativePath);
      if (shouldAutoGenerateProxy(info)) {
        store.scheduleProxyGeneration(req.params.id, relativePath);
        info.proxyStatus = 'generating';
      }
      return res.json({ imported: info });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/media/generate-proxies', async (req, res) => {
    try {
      const id = String(req.params.id);
      const { force, async: runAsync } = (req.body ?? {}) as { force?: boolean; async?: boolean };
      if (runAsync) {
        const files = await store.listMediaFiles(id);
        const queued: string[] = [];
        for (const f of files) {
          if (f.kind === 'video') {
            store.scheduleProxyGeneration(id, f.relativePath, { force: Boolean(force) });
            queued.push(f.relativePath);
          }
        }
        const mediaFiles = await store.listMediaFiles(id);
        return res.status(202).json({ queued, mediaFiles });
      }
      const generated = await store.generateAllProxies(id, { force: Boolean(force) });
      const mediaFiles = await store.listMediaFiles(id);
      return res.json({ generated, mediaFiles });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 3D LUT (.cube) management
  app.get('/api/projects/:id/luts', (req, res) => {
    try {
      if (!store.hasProject(req.params.id)) return res.status(404).json({ error: `Project "${req.params.id}" does not exist.` });
      const luts = store.listLutFiles(req.params.id);
      res.json({ luts });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/luts/upload', lutUpload.array('files', 10), async (req, res) => {
    try {
      const id = String(req.params.id);
      if (!store.hasProject(id)) return res.status(404).json({ error: `Project "${id}" does not exist.` });
      const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (uploaded.length === 0) {
        return res.status(400).json({ error: 'No .cube LUT files uploaded.' });
      }
      const saved: string[] = [];
      for (const f of uploaded) {
        const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
        const content = f.buffer.toString('utf8');
        await store.saveLutContent(id, content, name);
        saved.push(name);
      }
      const luts = store.listLutFiles(id);
      res.json({ uploaded: saved, luts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/luts/import', (req, res) => {
    if (req.headers.origin && (!isAllowedStudioOrigin(req.headers.origin) || req.headers['x-vlogcut-confirm'] !== 'studio')) {
      return res.status(403).json({ error: '仅允许本机 Studio 或本地 MCP 导入 LUT' });
    }
    try {
      if (!store.hasProject(req.params.id)) return res.status(404).json({ error: `Project "${req.params.id}" does not exist.` });
      const { filePath, targetName } = (req.body ?? {}) as { filePath: string; targetName?: string };
      const lut = store.importLocalLut(req.params.id, filePath, targetName);
      const luts = store.listLutFiles(req.params.id);
      res.json({ lut, luts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/media/generate-demo', async (req, res) => {
    try {
      if (!store.hasProject(req.params.id)) return res.status(404).json({ error: `Project "${req.params.id}" does not exist.` });
      const created = await ensureDemoAssets(store.getProjectDir(req.params.id));
      const mediaFiles = await store.listMediaFiles(req.params.id);
      res.json({ created, mediaFiles });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id/media/probe', async (req, res) => {
    try {
      const rel = String(req.query.src || '');
      const abs = store.resolveSafeProjectFile(req.params.id, rel);
      const info = await probeMedia(abs, rel);
      res.json(info);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id/media/waveform', async (req, res) => {
    try {
      const rel = String(req.query.src || '');
      const bars = Number(req.query.bars ?? 100);
      if (!Number.isInteger(bars) || bars < 1 || bars > 4096) throw new Error('bars 必须为 1–4096 的整数');
      const projDir = store.getProjectDir(req.params.id);
      const abs = store.resolveSafeProjectFile(req.params.id, rel);
      const stat = fs.statSync(abs);
      const cacheKey = createHash('sha256').update(JSON.stringify([rel, stat.size, stat.mtimeMs, bars])).digest('hex') + '.json';
      const cacheFile = path.join(projDir, '.vlogcut', 'cache', 'waveforms', cacheKey);
      if (fs.existsSync(cacheFile)) {
        return res.json({ peaks: JSON.parse(fs.readFileSync(cacheFile, 'utf8')) });
      }
      const peaks = await extractWaveform(abs, bars);
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(peaks), 'utf8');
      return res.json({ peaks });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id/media/filmstrip', async (req, res) => {
    try {
      const rel = String(req.query.src || '');
      const count = Math.min(16, Math.max(2, Number(req.query.count || 6)));
      const projDir = store.getProjectDir(req.params.id);
      const abs = store.resolveSafeProjectFile(req.params.id, rel);
      const stat = fs.statSync(abs);
      const stripKey = createHash('sha256').update(JSON.stringify([rel, stat.size, stat.mtimeMs, count])).digest('hex').slice(0, 24);
      const outDir = path.join(projDir, '.vlogcut', 'cache', 'filmstrip', stripKey);
      let files: string[] = [];
      if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
        files = fs.readdirSync(outDir).sort().map((f) => path.join(outDir, f));
      } else {
        files = await extractFilmstrip(abs, outDir, count);
      }
      const urls = files.map((f) => encodeProjectFileUrl(req.params.id, `.vlogcut/cache/filmstrip/${stripKey}/${path.basename(f)}`));
      res.json({ urls });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/media/detect-silences', async (req, res) => {
    try {
      const { src, noiseDb, minDuration } = req.body as { src: string; noiseDb?: number; minDuration?: number };
      const abs = store.resolveSafeProjectFile(req.params.id, src);
      const silences = await detectSilences(abs, { noiseDb, minDuration });
      res.json({ silences });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/timeline-digest', (req,res) => {
    try { res.json(compactTimeline(store,req.params.id,req.body)); }
    catch (e) { res.status(400).json({error:String(e)}); }
  });
  app.post('/api/projects/:id/perception', async (req,res) => {
    try { res.json(await perceive(store,req.params.id,req.body)); }
    catch (e) { res.status(400).json({error:String(e)}); }
  });
  app.post('/api/projects/:id/look', async (req,res) => {
    try { res.json(await look(store,req.params.id,req.body)); }
    catch (e) { res.status(400).json({error:String(e)}); }
  });

  app.get('/api/projects/:id/annotations', (req, res) => {
    res.json({ annotations: store.listAnnotations(req.params.id) });
  });

  app.post('/api/projects/:id/annotations', async (req, res) => {
    try {
      const item = await store.addAnnotation(req.params.id, {
        author: req.body.author === 'ai' ? 'ai' : 'human',
        time: typeof req.body.time === 'number' ? req.body.time : undefined,
        endTime: typeof req.body.endTime === 'number' ? req.body.endTime : undefined,
        clipId: typeof req.body.clipId === 'string' ? req.body.clipId : undefined,
        point: req.body.point,
        note: String(req.body.note || ''),
      });
      res.status(201).json({ annotation: item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/projects/:id/annotations/:annId', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { status?: 'open' | 'resolved'; note?: string; source?: ActorSource };
      const item = await store.updateAnnotation(req.params.id, req.params.annId, body, body.source ?? 'human');
      res.json({ annotation: item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/projects/:id/annotations/:annId', async (req, res) => {
    try {
      await store.deleteAnnotation(req.params.id, req.params.annId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live AI Cursor & Playhead Seek (Editroom-style)
  app.post('/api/projects/:id/ai-cursor', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agent?: string; time?: unknown; label?: unknown };
      const time = Number(body.time ?? 0);
      if (!Number.isFinite(time) || time < 0) return res.status(400).json({ error: '无效的时间参数' });
      const rawAgent = String(body.agent || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
      const cursor: AiCursorState = {
        agent: !rawAgent || ['human', 'system'].includes(rawAgent.toLowerCase()) ? 'mcp-client' : rawAgent,
        time,
        label: String(body.label ?? 'AI 正在编辑...'),
        updatedAt: new Date().toISOString(),
      };
      broadcast('ai:cursor', { projectId: req.params.id, cursor });
      return res.json({ ok: true, cursor });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/playhead', (req, res) => {
    try {
      const body = (req.body ?? {}) as { time?: unknown };
      const raw = Number(body.time ?? 0);
      if (!Number.isFinite(raw)) return res.status(400).json({ error: '无效的时间参数' });
      const time = Math.max(0, raw);
      broadcast('studio:seek', { projectId: req.params.id, time });
      return res.json({ ok: true, time });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Beat detection
  app.post('/api/projects/:id/media/detect-beats', async (req, res) => {
    try {
      const { src, minInterval, sensitivity } = req.body as {
        src: string;
        minInterval?: number;
        sensitivity?: number;
      };
      const abs = store.resolveSafeProjectFile(req.params.id, src);
      const data = await detectBeats(abs, { minInterval, sensitivity });
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // SeeCut Shotbook & 3-Gate Approval
  app.get('/api/projects/:id/shotbook', (req, res) => {
    res.json({ shotbook: store.listShotbook(req.params.id) });
  });

  app.put('/api/projects/:id/shotbook', async (req, res) => {
    try {
      const items = Array.isArray(req.body.shotbook) ? (req.body.shotbook as ShotbookItem[]) : [];
      const saved = await store.saveShotbook(req.params.id, items, req.body.source ?? 'antigravity');
      res.json({ shotbook: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/projects/:id/shotbook/:itemId', async (req, res) => {
    try {
      const item = await store.updateShotbookItem(req.params.id, req.params.itemId, req.body, req.body.source ?? 'human');
      res.json({ item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // See-Cut-Loop QA Reviews
  app.get('/api/projects/:id/qa-reviews', (req, res) => {
    res.json({ qaReviews: store.listQaReviews(req.params.id) });
  });

  app.post('/api/projects/:id/qa-reviews', async (req, res) => {
    try {
      const item = await store.addQaReview(req.params.id, req.body, req.body.source ?? 'antigravity');
      res.status(201).json({ qaReview: item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Render & Export
  app.post('/api/projects/:id/render', async (req, res) => {
    try {
      const snapshot = await store.loadProject(req.params.id);
      const opts = (req.body ?? {}) as ExportOptions;
      const jobId = `job-${randomUUID().slice(0, 12)}`;
      const job: RenderJobState = {
        id: jobId,
        projectId: req.params.id,
        status: 'running',
        progress: 2,
        message: '准备渲染任务...',
      };
      if (renderJobs.size > 50) {
        for (const [k, v] of renderJobs) {
          if (v.status !== 'running') renderJobs.delete(k);
          if (renderJobs.size <= 30) break;
        }
      }
      renderJobs.set(jobId, job);
      broadcast('render:progress', job);

      void renderProjectToMp4(snapshot.projectDir, snapshot.project, opts, (progress, message) => {
        job.progress = progress;
        job.message = message ?? `渲染中 ${progress}%`;
        broadcast('render:progress', job);
      })
        .then((result) => {
          job.status = 'completed';
          job.progress = 100;
          job.message = `渲染导出完成 (${result.encoderUsed})`;
          job.outputPath = result.outputPath;
          const relOut = path.relative(snapshot.projectDir, result.outputPath);
          if (relOut && relOut !== '..' && !relOut.startsWith('..' + path.sep) && !path.isAbsolute(relOut)) {
            job.downloadUrl = encodeProjectFileUrl(req.params.id, relOut);
          }
          job.encoderUsed = result.encoderUsed;
          job.gpuName = result.gpuName;
          job.elapsedMs = result.elapsedMs;
          broadcast('render:progress', job);
        })
        .catch((err) => {
          job.status = 'failed';
          job.error = err instanceof Error ? err.message : String(err);
          job.message = `渲染失败: ${job.error}`;
          broadcast('render:progress', job);
        });

      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id/render/:jobId', (req, res) => {
    const job = renderJobs.get(req.params.jobId);
    if (!job || job.projectId !== req.params.id) return res.status(404).json({ error: 'Render job not found' });
    return res.json({ job });
  });

  app.post('/api/projects/:id/export/jianying', async (req, res) => {
    try {
      const snapshot = await store.loadProject(req.params.id);
      const out = exportJianyingDraft(snapshot.projectDir, snapshot.project);
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Range-capable project file serving (assets/, scenes/, exports/, .vlogcut/)
  app.get('/api/projects/:id/files/*', (req, res) => {
    const rel = (req.params as unknown as Record<string, string>)[0] || '';
    let abs: string;
    try {
      abs = store.resolveSafeProjectFile(req.params.id, rel);
    } catch {
      return res.status(403).send('Forbidden');
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return res.status(404).send('Not Found');
    }

    const stat = fs.statSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.html': 'text/html; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.cube': 'text/plain; charset=utf-8',
    };
    const contentType = mimeMap[ext] ?? 'application/octet-stream';
    const range = req.headers.range;
    const cacheControl = ext === '.cube' ? 'no-cache' : undefined;

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || (match[1] === '' && match[2] === '')) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      let start: number;
      let end: number;
      if (match[1] === '') {
        const suffixLen = Number(match[2]);
        if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0 || stat.size === 0) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        start = Math.max(0, stat.size - suffixLen);
        end = stat.size - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === '' ? stat.size - 1 : Math.min(stat.size - 1, Number(match[2]));
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
      });
      const stream = fs.createReadStream(abs, { start, end });
      stream.on('error', () => { if (!res.headersSent) res.status(500); res.end(); });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
    });
    const stream = fs.createReadStream(abs);
    stream.on('error', () => { if (!res.headersSent) res.status(500); res.end(); });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });

  // Static Studio UI hosting
  const repoRoot = resolveDefaultRepoRoot();
  const candidateStaticDirs = [
    options.staticDir,
    process.env.VLOGCUT_STATIC_DIR,
    path.join(repoRoot, 'app'),
    path.join(repoRoot, 'studio'),
    path.resolve(getServerModuleDir(), '..', '..', '..', 'apps', 'studio', 'dist'),
  ].filter(Boolean) as string[];

  const staticDir = candidateStaticDirs.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (staticDir) {
    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // Return JSON for multer / malformed JSON / unhandled API errors instead of HTML pages
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const e = err as { code?: string; status?: number; message?: string };
    const status = e?.code === 'LIMIT_FILE_SIZE' || e?.code === 'LIMIT_FILE_COUNT' ? 413 : typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 400;
    const message = e?.message || '请求处理失败';
    if (res.headersSent) return;
    if (req.path.startsWith('/api/')) {
      res.status(status).json({ error: message });
    } else {
      res.status(status).type('text/plain').send(message);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = address && typeof address !== 'string' ? address.port : port;

  return {
    app,
    server,
    wss,
    store,
    port: actualPort,
    defaultProjectId,
    url: `http://127.0.0.1:${actualPort}`,
    close: async () => {
      store.closeAllWatchers();
      for (const ws of wss.clients) {
        try { ws.terminate(); } catch { /* ignore */ }
      }
      wss.close();
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
