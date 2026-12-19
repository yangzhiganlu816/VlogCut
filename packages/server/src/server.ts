import { updateSelectByHuman } from './intelligence/selects.js';
import { updateDecisionsByHuman } from './intelligence/decisions.js';
import {executeIntelligence,cloudAction,operations} from './intelligence/operations.js';
import { approveReviewByHuman } from './intelligence/review.js';
import { schemas as directorSchemas } from './intelligence/core-schemas.js';
import { loadKnowledgeBase } from './intelligence/knowledge.js';
import {Vault} from './intelligence/vault.js';
import {mediaFilters} from '@vlogcut/media';
import { compactTimeline, look, perceive } from './agent-api.js';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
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

export function getIntegrationInfo(port: number) {
  const repoRoot = resolveDefaultRepoRoot();
  const projectsDir = resolveDefaultProjectsDir();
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

  const antigravityMcp = {
    mcpServers: {
      vlogcut: {
        command,
        args,
        env: {
          VLOGCUT_STUDIO_URL: studioUrl,
          VLOGCUT_PROJECTS_DIR: projectsDir,
          VLOGCUT_AGENT_SOURCE: 'antigravity',
        },
      },
    },
  };

  const codexBlock = `[mcp_servers.vlogcut]
command = "${command.replace(/\\/g, '\\\\')}"
args = [${args.map((a) => `"${a.replace(/\\/g, '\\\\')}"`).join(', ')}]

[mcp_servers.vlogcut.env]
VLOGCUT_STUDIO_URL = "${studioUrl}"
VLOGCUT_PROJECTS_DIR = "${projectsDir.replace(/\\/g, '\\\\')}"
VLOGCUT_AGENT_SOURCE = "codex"`;

  return {
    studioUrl,
    mcpEntry,
    repoRoot,
    projectsDir,
    command,
    args,
    isPackaged: Boolean(packagedMcpExe),
    antigravityMcpJson: JSON.stringify(antigravityMcp, null, 2),
    codexToml: codexBlock,
    setupCommand: packagedCliExe
      ? `"${packagedCliExe}" setup-agents --apply`
      : `node "${path.join(repoRoot, 'packages', 'cli', 'dist', 'index.js')}" setup-agents --apply`,
    antigravitySkillSrc: path.join(repoRoot, 'integrations', 'antigravity', 'SKILL.md'),
    codexSkillSrc: path.join(repoRoot, 'integrations', 'codex', 'SKILL.md'),
    sharedSkillsSrc: path.join(repoRoot, 'integrations', 'shared'),
    claudeMcpJson: JSON.stringify(
      {
        mcpServers: {
          vlogcut: {
            command,
            args,
            env: {
              VLOGCUT_STUDIO_URL: studioUrl,
              VLOGCUT_PROJECTS_DIR: projectsDir,
              VLOGCUT_AGENT_SOURCE: 'claude-code',
            },
          },
        },
      },
      null,
      2,
    ),
    genericMcpJson: JSON.stringify(
      {
        mcpServers: {
          vlogcut: {
            command,
            args,
            env: {
              VLOGCUT_STUDIO_URL: studioUrl,
              VLOGCUT_PROJECTS_DIR: projectsDir,
              VLOGCUT_AGENT_SOURCE: 'mcp-client',
            },
          },
        },
      },
      null,
      2,
    ),
  };
}

export function getAgentDiagnostics(port = 4310, projectsDirOverride?: string) {
  const info = getIntegrationInfo(port);
  const agyConfigPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const codexTomlPath = path.join(os.homedir(), '.codex', 'config.toml');
  const schemaSha256 = createHash('sha256').update(JSON.stringify(directorSchemas)).digest('hex');
  return {
    ok: fs.existsSync(info.mcpEntry),
    version: '3.1.0-rc.1',
    mcpEntry: info.mcpEntry,
    mcpExists: fs.existsSync(info.mcpEntry),
    isPackaged: info.isPackaged,
    studioUrl: info.studioUrl,
    projectsDir: projectsDirOverride ?? info.projectsDir,
    schemaCount: directorSchemas.length,
    operationCount: operations.size,
    schemaSha256,
    knowledgeCount: loadKnowledgeBase().length,
    antigravityConfigured: fs.existsSync(agyConfigPath) && fs.readFileSync(agyConfigPath, 'utf8').includes('vlogcut'),
    codexConfigured: fs.existsSync(codexTomlPath) && fs.readFileSync(codexTomlPath, 'utf8').includes('vlogcut'),
    sharedSkillsAvailable: fs.existsSync(info.sharedSkillsSrc),
    clientRestartNote: '更新 MCP Schema 或版本后，如旧宿主未刷新工具列表，请重启宿主进程或重连 MCP',
  };
}

function backupExistingConfig(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const bak = `${filePath}.bak-${Date.now()}`;
  fs.copyFileSync(filePath, bak);
  return bak;
}

export function applyAgentIntegration(port = 4310) {
  const info = getIntegrationInfo(port);
  const agyConfigPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const agySkillDir = path.join(os.homedir(), '.gemini', 'config', 'skills', 'vlogcut');
  const codexTomlPath = path.join(os.homedir(), '.codex', 'config.toml');
  const codexSkillDir = path.join(os.homedir(), '.codex', 'skills', 'vlogcut');

  fs.mkdirSync(path.dirname(agyConfigPath), { recursive: true });
  const agyBackup = backupExistingConfig(agyConfigPath);
  let agyCfg: { mcpServers?: Record<string, unknown> } = {};
  if (fs.existsSync(agyConfigPath)) {
    try {
      agyCfg = JSON.parse(fs.readFileSync(agyConfigPath, 'utf8'));
    } catch {
      agyCfg = {};
    }
  }
  agyCfg.mcpServers = {
    ...(agyCfg.mcpServers ?? {}),
    vlogcut: JSON.parse(info.antigravityMcpJson).mcpServers.vlogcut,
  };
  fs.writeFileSync(agyConfigPath, JSON.stringify(agyCfg, null, 2), 'utf8');

  if (fs.existsSync(info.antigravitySkillSrc)) {
    fs.mkdirSync(agySkillDir, { recursive: true });
    fs.copyFileSync(info.antigravitySkillSrc, path.join(agySkillDir, 'SKILL.md'));
  }
  if (fs.existsSync(info.sharedSkillsSrc)) {
    fs.cpSync(info.sharedSkillsSrc, path.join(agySkillDir, 'shared'), { recursive: true });
  }

  let codexApplied = false;
  let codexBackup: string | null = null;
  if (fs.existsSync(path.dirname(codexTomlPath))) {
    codexBackup = backupExistingConfig(codexTomlPath);
    const existingToml = fs.existsSync(codexTomlPath) ? fs.readFileSync(codexTomlPath, 'utf8') : '';
    const stripped = existingToml
      .replace(/\n?\[mcp_servers\.vlogcut(?:\.[^\]]+)?\][\s\S]*?(?=\n\[|$)/g, '')
      .trimEnd();
    fs.writeFileSync(codexTomlPath, `${stripped ? `${stripped}\n\n` : ''}${info.codexToml}\n`, 'utf8');
    codexApplied = true;
  }
  if (fs.existsSync(info.codexSkillSrc)) {
    fs.mkdirSync(codexSkillDir, { recursive: true });
    fs.copyFileSync(info.codexSkillSrc, path.join(codexSkillDir, 'SKILL.md'));
  }
  if (fs.existsSync(info.sharedSkillsSrc)) {
    fs.cpSync(info.sharedSkillsSrc, path.join(codexSkillDir, 'shared'), { recursive: true });
  }

  return {
    ok: true,
    agyConfigPath,
    agyBackup,
    agySkillPath: path.join(agySkillDir, 'SKILL.md'),
    codexTomlPath: codexApplied ? codexTomlPath : null,
    codexBackup,
    codexSkillPath: path.join(codexSkillDir, 'SKILL.md'),
    info,
  };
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

  function broadcast(eventName: string, payload: unknown) {
    const msg = JSON.stringify({ event: eventName, payload });
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) {
        ws.send(msg);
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
        const dir = path.join(store.getProjectDir(String(req.params.id)), 'assets');
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (req, file, cb) => {
        const safe = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[<>:"/\\|?*]/g, '_');
        const dir=path.join(store.getProjectDir(String(req.params.id)),'assets');
        if (!safe||safe==='.'||safe==='..')return cb(new Error('文件名无效'),'');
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
    if(req.headers.origin!==`http://127.0.0.1:${actualPort}` || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许本机 Studio 明确授权'});
    try{res.json(await cloudAction(new Vault(store,req.params.id),req.params.action,req.body))}
    catch(e){res.status(400).json({error:e instanceof Error?e.message:'云端请求失败'})}
  });
  app.post('/api/projects/:id/selects/human-update',async(req,res)=>{
    if(req.headers.origin!==`http://127.0.0.1:${actualPort}` || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许 Studio 人工改选'});
    try {
      const result=await updateSelectByHuman(new Vault(store,req.params.id),req.body);
      broadcast('selects:updated',{projectId:req.params.id,op:'selects.human_update',updatedAt:Date.now()});
      broadcast('decisions:updated',{projectId:req.params.id,op:'selects.human_update',updatedAt:Date.now()});
      res.json(result);
    } catch(e){res.status(400).json({error:e instanceof Error?e.message:'人工改选失败'})}
  });
  app.post('/api/projects/:id/decisions/human-update',async(req,res)=>{
    if(req.headers.origin!==`http://127.0.0.1:${actualPort}` || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许 Studio 人工决策修正'});
    try {
      const result=await updateDecisionsByHuman(new Vault(store,req.params.id),req.body);
      broadcast('decisions:updated',{projectId:req.params.id,op:'decisions.human_update',updatedAt:Date.now()});
      broadcast('selects:updated',{projectId:req.params.id,op:'decisions.human_update',updatedAt:Date.now()});
      res.json(result);
    } catch(e){res.status(400).json({error:e instanceof Error?e.message:'人工决策修正失败'})}
  });
  app.post('/api/projects/:id/review/human-approve',(req,res)=>{
    if(req.headers.origin!==`http://127.0.0.1:${actualPort}` || req.headers['x-vlogcut-confirm']!=='studio')return res.status(403).json({error:'仅允许本机 Studio 用户确认人工审片放行'});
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
      version:'3.1.0-rc.1',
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
    res.json(getIntegrationInfo(port));
  });

  app.get('/api/system/agent-diagnostics', (_req, res) => {
    res.json(getAgentDiagnostics(actualPort, store.projectsDir));
  });

  app.post('/api/system/setup-agents', (_req, res) => {
    try {
      res.json(applyAgentIntegration(port));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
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
      const { filmHtml, source } = req.body as { filmHtml: string; source?: ActorSource };
      const snapshot = await store.saveRawFilmHtml(req.params.id, filmHtml, source ?? 'human');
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
    try {
      const { filePath, targetName } = req.body as { filePath: string; targetName?: string };
      if (!filePath || !fs.existsSync(filePath)) {
        return res.status(400).json({ error: `Local file not found: ${filePath}` });
      }
      const assetsDir = path.join(store.getProjectDir(req.params.id), 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const name = (targetName?.trim() || path.basename(filePath)).replace(/[<>:"/\\|?*]/g, '_');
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
      const luts = store.listLutFiles(req.params.id);
      res.json({ luts });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/luts/upload', lutUpload.array('files', 10), async (req, res) => {
    try {
      const id = String(req.params.id);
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
    try {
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
      const stripKey = rel.replace(/[^a-zA-Z0-9._-]/g, '_') + `_${count}`;
      const outDir = path.join(projDir, '.vlogcut', 'cache', 'filmstrip', stripKey);
      let files: string[] = [];
      if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
        files = fs.readdirSync(outDir).sort().map((f) => path.join(outDir, f));
      } else {
        files = await extractFilmstrip(abs, outDir, count);
      }
      const urls = files.map(
        (f) => `/api/projects/${req.params.id}/files/.vlogcut/cache/filmstrip/${stripKey}/${path.basename(f)}`
      );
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
      const item = await store.updateAnnotation(req.params.id, req.params.annId, req.body);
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
    const cursor: AiCursorState = {
      agent: req.body.agent === 'codex' ? 'codex' : req.body.agent === 'cli' ? 'cli' : 'antigravity',
      time: Number(req.body.time ?? 0),
      label: String(req.body.label ?? 'AI 正在编辑...'),
      updatedAt: new Date().toISOString(),
    };
    broadcast('ai:cursor', { projectId: req.params.id, cursor });
    res.json({ ok: true, cursor });
  });

  app.post('/api/projects/:id/playhead', (req, res) => {
    const time = Math.max(0, Number(req.body.time ?? 0));
    broadcast('studio:seek', { projectId: req.params.id, time });
    res.json({ ok: true, time });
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
      const jobId = `job-${Date.now().toString(36)}`;
      const job: RenderJobState = {
        id: jobId,
        projectId: req.params.id,
        status: 'running',
        progress: 2,
        message: '准备渲染任务...',
      };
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
          const relOut = path.relative(snapshot.projectDir, result.outputPath).replace(/\\/g, '/');
          if (relOut && !relOut.startsWith('..') && !path.isAbsolute(relOut)) {
            job.downloadUrl = `/api/projects/${encodeURIComponent(req.params.id)}/files/${relOut}`;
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
    if (!job) return res.status(404).json({ error: 'Render job not found' });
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
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0], 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : stat.size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || end >= stat.size || start > end) {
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
      fs.createReadStream(abs, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
    });
    fs.createReadStream(abs).pipe(res);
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
