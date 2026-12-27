import { atomicWrite, renameWithRetry, withWriter, mirror, checkpoint, history, recover, revisionOf, versionInfo } from './history.js';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addClip,
  addMarker,
  addTrack,
  applyBatchOps,
  applyColorPreset,
  applyJumpCut,
  applyLutToClip,
  applyPipLayout,
  applyVlogProfile,
  batchAddSubtitles,
  BUILTIN_CUBE_LUTS,
  closeGapAfter,
  closeTrackGaps,
  copyPasteGrade,
  createEmptyProject,
  cutClipToBeats,
  deleteClip,
  deleteMarker,
  deleteTrack,
  duplicateClip,
  findClip,
  generateBuiltinCubeLutContent,
  generateCollageBrollHtml,
  generateOpenFilmSceneHtml,
  generateVlogBlueprint,
  getProjectDuration,
  parseCubeLut,
  parseFilmHtml,
  parseSrt,
  reframeProject,
  serializeFilmHtml,
  setInOutRange,
  SHOTCRAFT_CARDS,
  splitClip,
  splitClipAtPlayhead,
  trimClipToPlayhead,
  updateClip,
  updateTrack,
  upsertClipKeyframe,
  deleteClipKeyframe,
  type ActorSource,
  type AiActivityLogEntry,
  type AiAnnotation,
  type BatchTimelineOp,
  type Clip,
  type ClipType,
  type KeyframeEasing,
  type LutFileInfo,
  type MediaFileInfo,
  type ProjectDocument,
  type QaReviewEntry,
  type SceneTemplateId,
  type SfxId,
  type ShotbookItem,
  type Track,
  type TrackKind,
  type VlogDurationTierId,
} from '@vlogcut/core';
import {
  captureFrame,
  computeSpeechSegments,
  detectBeats,
  detectSilences,
  detachAudioToFile,
  ensureDemoAssets,
  ensureSfxFile,
  generateProxyMedia,
  getProxyStatus,
  probeMedia,
  shouldAutoGenerateProxy,
} from '@vlogcut/media';

function getServerDir(): string {
  if (typeof __dirname === 'string' && __dirname) return __dirname;
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return path.dirname(process.execPath);
}

export function resolveDefaultRepoRoot(): string {
  if (process.env.VLOGCUT_ROOT) {
    return path.resolve(process.env.VLOGCUT_ROOT);
  }
  const devCandidate = path.resolve(getServerDir(), '..', '..', '..');
  if (fs.existsSync(path.join(devCandidate, 'packages', 'mcp'))) {
    return devCandidate;
  }
  const execDir = path.dirname(process.execPath);
  for (const dir of [execDir, path.resolve(execDir, '..')]) {
    if (
      fs.existsSync(path.join(dir, 'app', 'index.html')) ||
      fs.existsSync(path.join(dir, 'bin', 'vlogcut-cli.exe')) ||
      fs.existsSync(path.join(dir, 'integrations'))
    ) {
      return dir;
    }
  }
  return devCandidate;
}

export function resolveDefaultProjectsDir(): string {
  if (process.env.VLOGCUT_PROJECTS_DIR) {
    return path.resolve(process.env.VLOGCUT_PROJECTS_DIR);
  }
  return path.join(resolveDefaultRepoRoot(), 'projects');
}

export interface ProjectSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  aspectRatio: string;
  duration: number;
  clipCount: number;
  updatedAt: string;
  projectDir: string;
}

export interface ProjectSnapshot {
  revision: string;
  project: ProjectDocument;
  filmHtml: string;
  mediaFiles: MediaFileInfo[];
  luts: LutFileInfo[];
  annotations: AiAnnotation[];
  activity: AiActivityLogEntry[];
  shotbook: ShotbookItem[];
  qaReviews: QaReviewEntry[];
  canUndo: boolean;
  canRedo: boolean;
  projectDir: string;
}

export interface ProjectUpdateEvent {
  projectId: string;
  source: ActorSource;
  action: string;
  summary: string;
  snapshot: ProjectSnapshot;
}

export class ProjectStore extends EventEmitter {
  readonly projectsDir: string;
  private undoStacks = new Map<string, string[]>();
  private redoStacks = new Map<string, string[]>();
  private suppressWatchUntil = new Map<string, number>();
  private lastKnownRevisions = new Map<string, string>();
  private watchTimers = new Map<string, NodeJS.Timeout>();
  private watchers = new Map<string, fs.FSWatcher>();
  private writeLocks = new Map<string, Promise<unknown>>();

  constructor(projectsDir = resolveDefaultProjectsDir()) {
    super();
    this.projectsDir = path.resolve(projectsDir);
    fs.mkdirSync(this.projectsDir, { recursive: true });
    for (const dir of fs.readdirSync(this.projectsDir, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(dir.name)) continue;
      try {
        if (recover(this.getFilmHtmlPath(dir.name))) this.appendActivity(dir.name, 'system', 'recovery', '已从校验通过的历史版本恢复工程');
      } catch (err) { console.warn('工程恢复失败', dir.name, err); }
    }
  }

  getProjectDir(projectId: string): string {
    const safe = projectId.replace(/[^a-zA-Z0-9_-]/g, '-');
    return path.join(this.projectsDir, safe);
  }

  hasProject(projectId: string): boolean {
    if (!projectId) return false;
    return fs.existsSync(this.getFilmHtmlPath(projectId));
  }

  resolveSafeProjectFile(projectId: string, relativePath: string): string {
    const projDir = path.resolve(this.getProjectDir(projectId));
    const cleaned = String(relativePath || '').trim().replace(/^[/\\]+/, '');
    if (!cleaned) {
      throw new Error('Missing project file path.');
    }
    if (cleaned.includes(':')) {
      throw new Error(`Forbidden alternate data stream or drive path: ${relativePath}`);
    }
    const target = path.resolve(projDir, cleaned);
    const rel = path.relative(projDir, target);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error(`Forbidden path traversal outside project directory: ${relativePath}`);
    }
    if (fs.existsSync(projDir)) {
      const realProj = fs.realpathSync(projDir);
      let probe = target;
      while (!fs.existsSync(probe)) {
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
      if (fs.existsSync(probe)) {
        const realProbe = fs.realpathSync(probe);
        const realRel = path.relative(realProj, realProbe);
        if (realRel === '..' || realRel.startsWith('..' + path.sep) || path.isAbsolute(realRel)) {
          throw new Error(`Forbidden symlink traversal outside project directory: ${relativePath}`);
        }
      }
    }
    return target;
  }

  private withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '-');
    const prev = this.writeLocks.get(safeId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => withWriter(this.getMetaDir(projectId), fn));
    const clear = () => { if (this.writeLocks.get(safeId) === run) this.writeLocks.delete(safeId); };
    void run.then(clear, clear);
    this.writeLocks.set(safeId, run);
    return run;
  }

  private getMetaDir(projectId: string): string {
    const dir = path.join(this.getProjectDir(projectId), '.vlogcut');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getFilmHtmlPath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'film.html');
  }

  private getAnnotationsPath(projectId: string): string {
    return path.join(this.getMetaDir(projectId), 'annotations.json');
  }

  private getActivityPath(projectId: string): string {
    return path.join(this.getMetaDir(projectId), 'activity.json');
  }

  private getShotbookPath(projectId: string): string {
    return path.join(this.getMetaDir(projectId), 'shotbook.json');
  }

  private getQaReviewsPath(projectId: string): string {
    return path.join(this.getMetaDir(projectId), 'qa_reviews.json');
  }

  private readJsonFile<T>(filePath: string, fallback: T): T {
    if (!fs.existsSync(filePath)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonFile(filePath: string, data: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    atomicWrite(filePath, JSON.stringify(data, null, 2));
  }

  private appendActivity(projectId: string, source: ActorSource, action: string, summary: string): void {
    const actPath = this.getActivityPath(projectId);
    const list = this.readJsonFile<AiActivityLogEntry[]>(actPath, []);
    list.unshift({
      id: `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      source,
      action,
      summary,
    });
    this.writeJsonFile(actPath, list.slice(0, 80));
  }

  watchProject(projectId: string): void {
    if (this.watchers.has(projectId)) return;
    const filmPath = this.getFilmHtmlPath(projectId);
    if (!fs.existsSync(filmPath)) return;

    let timer: NodeJS.Timeout | null = null;
    try {
      const watcher = fs.watch(path.dirname(filmPath), (_, name) => {
        if (name && name !== 'film.html') return;
        const until = this.suppressWatchUntil.get(projectId) ?? 0;
        if (Date.now() < until) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(async () => {
          this.watchTimers.delete(projectId);
          try {
            const rawHtml = fs.readFileSync(filmPath, 'utf8');
            const nextRev = revisionOf(rawHtml);
            if (this.lastKnownRevisions.get(projectId) === nextRev) return;
            const snapshot = await this.loadProject(projectId);
            this.appendActivity(projectId, 'system', 'external_edit', '检测到外部直接修改了 film.html');
            this.emit('project:updated', {
              projectId,
              source: 'system',
              action: 'external_edit',
              summary: '检测到外部直接修改了 film.html，已同步时间轴',
              snapshot,
            } satisfies ProjectUpdateEvent);
          } catch {
            // ignore transient partial file writes
          }
        }, 180);
        this.watchTimers.set(projectId, timer);
      });
      watcher.on('error', () => {
        if (timer) clearTimeout(timer);
        this.watchTimers.delete(projectId);
        try {
          watcher.close();
        } catch {
          // ignore
        }
        this.watchers.delete(projectId);
      });
      watcher.unref();
      this.watchers.set(projectId, watcher);
    } catch {
      // ignore watch unsupported
    }
  }

  closeAllWatchers(): void {
    for (const t of this.watchTimers.values()) clearTimeout(t);
    this.watchTimers.clear();
    for (const w of this.watchers.values()) {
      w.close();
    }
    this.watchers.clear();
  }

  async ensureDefaultDemoProject(): Promise<string> {
    const existing = this.listProjects();
    if (existing.length > 0) {
      return existing[0].id;
    }

    const id = 'demo-vlog';
    const dir = this.getProjectDir(id);
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'exports'), { recursive: true });

    await ensureDemoAssets(dir);

    const introPath = path.join(dir, 'scenes', 'vlog_intro.html');
    fs.writeFileSync(
      introPath,
      generateOpenFilmSceneHtml({
        template: 'vlog-intro',
        title: '周末城市漫步 VLOG',
        subtitle: 'DAY 01 · SHANGHAI WALK',
        accentColor: '#00e0c6',
        duration: 2.6,
        width: 1280,
        height: 720,
      }),
      'utf8'
    );

    let doc = createEmptyProject(id, '周末城市漫步 Vlog (演示项目)', 1280, 720, 30);
    doc = addTrack(doc, {
      id: 'track-overlay',
      name: '动效叠加轨',
      kind: 'video',
      position: 'top',
    }).project;
    doc = addClip(doc, {
      id: 'scene-intro',
      trackId: 'track-overlay',
      type: 'scene',
      name: '片头动效卡 (OpenFilm)',
      src: 'scenes/vlog_intro.html',
      at: 0,
      inPoint: 0,
      outPoint: 2.6,
      transform: { left: 0, top: 0, width: 1280, height: 720, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'contain' },
    }).project;

    doc = batchAddSubtitles(
      doc,
      [
        { start: 0.4, end: 2.2, text: '哈喽大家好，欢迎来到周末城市漫步！' },
        { start: 3.2, end: 5.0, text: '这段包含气口停顿，可以让 AI 一键去气口' },
        { start: 6.1, end: 7.9, text: '记得点个赞支持一下 VlogCut ~' },
      ],
      'vlog-yellow-sub',
      'track-text'
    ).project;

    doc = addClip(doc, {
      id: 'clip-talk-1',
      trackId: 'track-main',
      type: 'video',
      name: '口播主镜头 (含气口)',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 8,
      volume: 1,
    }).project;

    doc = addClip(doc, {
      id: 'clip-broll-2',
      trackId: 'track-main',
      type: 'video',
      name: '城市街景 B-Roll',
      src: 'assets/vlog_clip_2.mp4',
      at: 8,
      inPoint: 0,
      outPoint: 5,
      volume: 0.5,
    }).project;


    this.writeFilmHtmlInternal(id, serializeFilmHtml(doc));
    this.appendActivity(id, 'system', 'init_demo', '初始化 VlogCut 演示项目（含口播气口视频、OpenFilm 片头与字幕）');
    return id;
  }

  createProject(params: { id?: string; name: string; width?: number; height?: number; fps?: number }): ProjectDocument {
    const rawId =
      params.id?.trim() ||
      params.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `vlog-${Date.now().toString(36)}`;
    const baseId = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^-+|-+$/g, '') || `vlog-${Date.now().toString(36)}`;
    let id = baseId;
    let suffix = 1;
    // Allow initializing in-place when a folder already exists (e.g. pre-populated assets/)
    // without film.html; only suffix when a real film.html project already occupies that ID.
    while (fs.existsSync(this.getFilmHtmlPath(id))) {
      id = `${baseId}-${++suffix}`;
    }
    const dir = this.getProjectDir(id);
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'exports'), { recursive: true });

    const doc = createEmptyProject(id, params.name, params.width ?? 1920, params.height ?? 1080, params.fps ?? 30);
    this.writeFilmHtmlInternal(id, serializeFilmHtml(doc));
    this.appendActivity(id, 'human', 'create_project', `创建新项目 ${params.name}`);
    return doc;
  }

  listProjects(): ProjectSummary[] {
    if (!fs.existsSync(this.projectsDir)) return [];
    const entries = fs.readdirSync(this.projectsDir, { withFileTypes: true });
    const list: ProjectSummary[] = [];

    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const filmPath = path.join(this.projectsDir, ent.name, 'film.html');
      if (!fs.existsSync(filmPath)) continue;
      try {
        const html = fs.readFileSync(filmPath, 'utf8');
        const stat = fs.statSync(filmPath);
        const doc = parseFilmHtml(html, { id: ent.name, updatedAt: stat.mtime.toISOString() });
        const clipCount = doc.tracks.reduce((sum, t) => sum + t.clips.length, 0);
        list.push({
          id: ent.name,
          name: doc.name,
          width: doc.width,
          height: doc.height,
          fps: doc.fps,
          aspectRatio: doc.aspectRatio,
          duration: getProjectDuration(doc),
          clipCount,
          updatedAt: stat.mtime.toISOString(),
          projectDir: path.join(this.projectsDir, ent.name),
        });
      } catch {
        // skip unreadable
      }
    }

    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  private probeCache = new Map<string, { version: string; info: MediaFileInfo }>();

  async listMediaFiles(projectId: string): Promise<MediaFileInfo[]> {
    const dir = this.getProjectDir(projectId);
    const results: MediaFileInfo[] = [];

    for (const folder of ['assets', 'scenes','music','sfx']) {
      const subDir = path.join(dir, folder);
      if (!fs.existsSync(subDir)) continue;
      const files = fs.readdirSync(subDir);
      for (const file of files) {
        const abs = path.join(subDir, file);
        const rel = `${folder}/${file}`;
        let fileSize = 0;
        try {
          const stat = fs.statSync(abs);
          if (!stat.isFile()) continue;
          fileSize = stat.size;
          const version = stat.mtimeMs + ':' + stat.size;
          const cached = this.probeCache.get(abs);
          const info = cached?.version === version ? { ...cached.info } : await probeMedia(abs, rel);
          if (cached?.version !== version) {
            if (this.probeCache.size >= 4096) this.probeCache.delete(this.probeCache.keys().next().value!);
            this.probeCache.set(abs, { version, info: { ...info } });
          }
          if (info.kind === 'video') {
            const pStatus = getProxyStatus(dir, rel);
            info.proxyPath = pStatus.proxyPath;
            info.proxyStatus = pStatus.proxyStatus;
            if (pStatus.proxyStatus === 'ready' && pStatus.proxyPath) {
              try {
                info.proxyModifiedAtMs = fs.statSync(path.join(dir, pStatus.proxyPath)).mtimeMs;
              } catch {
                // proxy file disappeared mid-scan
              }
            }
          }
          results.push(info);
        } catch {
          if (!fs.existsSync(abs)) continue;
          const ext = path.extname(file).toLowerCase();
          const fallbackKind: MediaFileInfo['kind'] =
            folder === 'scenes' || ext === '.html'
              ? 'scene'
              : folder === 'music' || folder === 'sfx' || /\.(mp3|wav|aac|flac|m4a|ogg|opus)$/i.test(ext)
              ? 'audio'
              : /\.(jpe?g|png|webp|gif|avif|heic|bmp)$/i.test(ext)
              ? 'image'
              : 'video';
          results.push({
            name: file,
            relativePath: rel,
            kind: fallbackKind,
            sizeBytes: fileSize,
          });
        }
      }
    }
    return results;
  }

  ensureBuiltinLuts(projectId: string): void {
    const dir = this.getProjectDir(projectId);
    const lutsDir = path.join(dir, 'luts');
    fs.mkdirSync(lutsDir, { recursive: true });
    for (const preset of BUILTIN_CUBE_LUTS) {
      const target = path.join(lutsDir, preset.fileName);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, generateBuiltinCubeLutContent(preset.id), 'utf8');
      }
    }
  }

  listLutFiles(projectId: string): LutFileInfo[] {
    this.ensureBuiltinLuts(projectId);
    const lutsDir = path.join(this.getProjectDir(projectId), 'luts');
    if (!fs.existsSync(lutsDir)) return [];
    const builtinMap = new Map(BUILTIN_CUBE_LUTS.map((b) => [b.fileName, b]));
    const items: LutFileInfo[] = [];

    for (const file of fs.readdirSync(lutsDir)) {
      if (!file.toLowerCase().endsWith('.cube')) continue;
      const abs = path.join(lutsDir, file);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const builtin = builtinMap.get(file);
      let size: number | undefined;
      let title = builtin?.name ?? file.replace(/\.cube$/i, '');
      try {
        const head = fs.readFileSync(abs, 'utf8');
        const parsed = parseCubeLut(head);
        size = parsed.size;
        if (!builtin && parsed.title) title = parsed.title;
      } catch {
        // Skip invalid/corrupt .cube files instead of returning them as selectable LUTs.
        continue;
      }
      items.push({
        name: builtin?.name ?? file.replace(/\.cube$/i, ''),
        relativePath: `luts/${file}`,
        sizeBytes: stat.size,
        size,
        title,
        builtin: Boolean(builtin),
        modifiedAtMs: stat.mtimeMs,
      });
    }

    return items.sort((a, b) => Number(Boolean(b.builtin)) - Number(Boolean(a.builtin)) || a.name.localeCompare(b.name));
  }

  importLocalLut(projectId: string, sourcePath: string, targetName?: string): LutFileInfo {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error(`LUT file not found: ${sourcePath}`);
    }
    if (!fs.statSync(sourcePath).isFile()) {
      throw new Error(`LUT path is not a file: ${sourcePath}`);
    }
    const content = fs.readFileSync(sourcePath, 'utf8');
    const parsed = parseCubeLut(content);
    this.ensureBuiltinLuts(projectId);
    const cleaned = (targetName?.trim() || path.basename(sourcePath))
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/[. ]+$/, '');
    if (!cleaned || cleaned === '.' || cleaned === '..') {
      throw new Error('Invalid LUT filename.');
    }
    const guarded = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
    const finalName = guarded.toLowerCase().endsWith('.cube') ? guarded : `${guarded}.cube`;
    if (BUILTIN_CUBE_LUTS.some((b) => b.fileName.toLowerCase() === finalName.toLowerCase())) {
      throw new Error(`Built-in LUT cannot be overwritten: ${finalName}`);
    }
    const dest = this.resolveSafeProjectFile(projectId, `luts/${finalName}`);
    if (path.resolve(sourcePath) !== path.resolve(dest)) {
      const tmp = `${dest}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(tmp, content, 'utf8');
        renameWithRetry(tmp, dest);
      } catch (err) {
        try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
        throw err;
      }
    }
    const stat = fs.statSync(dest);
    return {
      name: parsed.title || finalName.replace(/\.cube$/i, ''),
      relativePath: `luts/${finalName}`,
      sizeBytes: stat.size,
      size: parsed.size,
      title: parsed.title,
      builtin: false,
      modifiedAtMs: stat.mtimeMs,
    };
  }

  async saveLutContent(projectId: string, content: string, targetName?: string): Promise<LutFileInfo> {
    const parsed = parseCubeLut(content);
    return this.withProjectLock(projectId, async () => {
      this.ensureBuiltinLuts(projectId);
      const rawName = String(targetName || 'custom.cube').trim().replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '');
      if (!rawName || rawName === '.' || rawName === '..') {
        throw new Error('Invalid LUT filename.');
      }
      const guarded = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(rawName) ? `_${rawName}` : rawName;
      const finalName = guarded.toLowerCase().endsWith('.cube') ? guarded : `${guarded}.cube`;
      if (BUILTIN_CUBE_LUTS.some((b) => b.fileName.toLowerCase() === finalName.toLowerCase())) {
        throw new Error(`Built-in LUT cannot be overwritten: ${finalName}`);
      }
      const dest = this.resolveSafeProjectFile(projectId, `luts/${finalName}`);
      const tmp = `${dest}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(tmp, content, 'utf8');
        renameWithRetry(tmp, dest);
      } catch (err) {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          // ignore temp cleanup
        }
        throw err;
      }
      const stat = fs.statSync(dest);
      return {
        name: parsed.title || finalName.replace(/\.cube$/i, ''),
        relativePath: `luts/${finalName}`,
        sizeBytes: stat.size,
        size: parsed.size,
        title: parsed.title,
        builtin: false,
        modifiedAtMs: stat.mtimeMs,
      };
    });
  }

  scheduleProxyGeneration(projectId: string, relativePath: string, options: { force?: boolean } = {}): void {
    const dir = this.getProjectDir(projectId);
    const currentStatus = getProxyStatus(dir, relativePath);
    if (!options.force && (currentStatus.proxyStatus === 'ready' || currentStatus.proxyStatus === 'generating')) {
      return;
    }
    this.emit('proxy:updated', {
      projectId,
      relativePath,
      proxyStatus: 'generating',
      proxyPath: currentStatus.proxyPath,
    });
    void generateProxyMedia(dir, relativePath, options)
      .then((res) => {
        this.emit('proxy:updated', {
          projectId,
          relativePath,
          proxyStatus: 'ready',
          proxyPath: res.proxyPath,
          proxyModifiedAtMs: fs.statSync(res.absPath).mtimeMs,
          encoderUsed: res.encoderUsed,
          elapsedMs: res.elapsedMs,
        });
      })
      .catch(() => {
        this.emit('proxy:updated', {
          projectId,
          relativePath,
          proxyStatus: 'failed',
        });
      });
  }

  async generateAllProxies(
    projectId: string,
    options: { force?: boolean; onlyHighRes?: boolean } = {}
  ): Promise<Array<{ relativePath: string; proxyPath: string; encoderUsed: string; elapsedMs: number; reused: boolean }>> {
    const dir = this.getProjectDir(projectId);
    const files = await this.listMediaFiles(projectId);
    const videos = files.filter(
      (f) => f.kind === 'video' && (!options.onlyHighRes || shouldAutoGenerateProxy(f))
    );
    const out = [];
    for (const v of videos) {
      this.emit('proxy:updated', {
        projectId,
        relativePath: v.relativePath,
        proxyStatus: 'generating',
      });
      try {
        const res = await generateProxyMedia(dir, v.relativePath, { force: options.force });
        this.emit('proxy:updated', {
          projectId,
          relativePath: v.relativePath,
          proxyStatus: 'ready',
          proxyPath: res.proxyPath,
          proxyModifiedAtMs: fs.statSync(res.absPath).mtimeMs,
          encoderUsed: res.encoderUsed,
          elapsedMs: res.elapsedMs,
        });
        out.push({
          relativePath: res.relativePath,
          proxyPath: res.proxyPath,
          encoderUsed: res.encoderUsed,
          elapsedMs: res.elapsedMs,
          reused: res.reused,
        });
      } catch {
        this.emit('proxy:updated', {
          projectId,
          relativePath: v.relativePath,
          proxyStatus: 'failed',
        });
      }
    }
    return out;
  }

  async loadProject(projectId: string): Promise<ProjectSnapshot> {
    const filmPath = this.getFilmHtmlPath(projectId);
    if (!fs.existsSync(filmPath)) {
      const dir = this.getProjectDir(projectId);
      if (fs.existsSync(dir)) {
        throw new Error(
          `Project "${projectId}" directory exists without film.html. Run vlog_create_project with id="${projectId}" (or "vlogcut init") to initialize it in-place without losing existing assets.`
        );
      }
      throw new Error(`Project "${projectId}" does not exist.`);
    }
    const filmHtml = fs.readFileSync(filmPath, 'utf8');
    const stat = fs.statSync(filmPath);
    const project = parseFilmHtml(filmHtml, {
      id: projectId,
      updatedAt: stat.mtime.toISOString(),
    });
    const mediaFiles = await this.listMediaFiles(projectId);
    const luts = this.listLutFiles(projectId);
    const annotations = this.listAnnotations(projectId);
    const activity = this.readJsonFile<AiActivityLogEntry[]>(this.getActivityPath(projectId), []);
    const shotbook = this.listShotbook(projectId);
    const qaReviews = this.listQaReviews(projectId);
    this.watchProject(projectId);

    const rev = revisionOf(filmHtml);
    this.lastKnownRevisions.set(projectId, rev);
    return {
      project,
      revision: rev,
      filmHtml,
      mediaFiles,
      luts,
      annotations,
      activity,
      shotbook,
      qaReviews,
      canUndo: (this.undoStacks.get(projectId)?.length ?? 0) > 0,
      canRedo: (this.redoStacks.get(projectId)?.length ?? 0) > 0,
      projectDir: this.getProjectDir(projectId),
    };
  }

  getHistory(projectId: string) {
    const file = this.getFilmHtmlPath(projectId);
    return { revision: revisionOf(fs.readFileSync(file, 'utf8')), versions: history(file) };
  }

  private writeFilmHtmlInternal(projectId: string, html: string, summary = '工程修改前'): void {
    const filmPath = this.getFilmHtmlPath(projectId);
    fs.mkdirSync(path.dirname(filmPath), { recursive: true });
    this.suppressWatchUntil.set(projectId, Date.now() + 600);
    if (fs.existsSync(filmPath)) {
      const previous = fs.readFileSync(filmPath, 'utf8');
      if (previous === html) return;
      checkpoint(filmPath, previous, summary);
    }
    atomicWrite(filmPath, html);
    this.lastKnownRevisions.set(projectId, revisionOf(html));
    try { mirror(filmPath, html); } catch (err) { console.warn('未能创建最新工程镜像', err); }
  }

  private pushUndo(projectId: string, previousHtml: string): void {
    const stack = this.undoStacks.get(projectId) ?? [];
    if (stack.length > 0 && stack[stack.length - 1] === previousHtml) {
      this.redoStacks.set(projectId, []);
      return;
    }
    stack.push(previousHtml);
    if (stack.length > 50) stack.shift();
    this.undoStacks.set(projectId, stack);
    this.redoStacks.set(projectId, []);
  }

  async saveProject(
    projectId: string,
    doc: ProjectDocument,
    meta: { source?: ActorSource; action?: string; summary?: string; pushUndo?: boolean; expectedRevision?: string } = {}
  ): Promise<ProjectSnapshot> {
    return this.withProjectLock(projectId, () => this.saveProjectUnlocked(projectId, doc, meta));
  }

  private async saveProjectUnlocked(
    projectId: string,
    doc: ProjectDocument,
    meta: { source?: ActorSource; action?: string; summary?: string; pushUndo?: boolean; expectedRevision?: string } = {}
  ): Promise<ProjectSnapshot> {
    const filmPath = this.getFilmHtmlPath(projectId);
    const nextDoc: ProjectDocument = {
      ...doc,
      id: projectId,
      updatedAt: new Date().toISOString(),
    };
    const html = serializeFilmHtml(nextDoc);
    const previous = fs.existsSync(filmPath) ? fs.readFileSync(filmPath, 'utf8') : '';
    if (meta.expectedRevision != null && meta.expectedRevision !== revisionOf(previous)) throw new Error('时间轴已更新，请重新加载工程后再提交');
    if (previous) this.guardLocked(meta.source ?? 'human', previous, html);
    this.writeFilmHtmlInternal(projectId, html, (meta.summary ?? meta.action ?? '编辑时间轴') + ' · 修改前');
    if (meta.pushUndo !== false && previous && previous !== html) this.pushUndo(projectId, previous);

    const source = meta.source ?? 'human';
    const action = meta.action ?? 'update_timeline';
    const summary = meta.summary ?? '更新项目时间轴';
    this.appendActivity(projectId, source, action, summary);

    const snapshot = await this.loadProject(projectId);
    this.emit('project:updated', { projectId, source, action, summary, snapshot } satisfies ProjectUpdateEvent);
    return snapshot;
  }

  async saveRawFilmHtml(projectId: string, html: string, source: ActorSource = 'human', expectedRevision?: string): Promise<ProjectSnapshot> {
    return this.withProjectLock(projectId, async () => {
      if (!html.trim() || (/<html\b/i.test(html) && !/<\/html\s*>/i.test(html))) throw new Error('工程文档不完整');
      const parsed = parseFilmHtml(html, { id: projectId });
      const filmPath = this.getFilmHtmlPath(projectId);
      const prevHtml = fs.readFileSync(filmPath, 'utf8');
      if (expectedRevision != null && expectedRevision !== revisionOf(prevHtml)) {
        throw new Error('时间轴已更新，请重新加载工程后再保存 film.html');
      }
      this.guardLocked(source, prevHtml, html);
      this.writeFilmHtmlInternal(projectId, html);
      if (prevHtml !== html) this.pushUndo(projectId, prevHtml);
      const summary = `更新 film.html (${parsed.tracks.length} 条轨道)`;
      this.appendActivity(projectId, source, 'edit_film_html', summary);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source,
        action: 'edit_film_html',
        summary,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return snapshot;
    });
  }

  private guardLocked(actor: ActorSource, before: string, after: string) {
    if (actor === 'human') return;
    const next = parseFilmHtml(after);
    for (const track of parseFilmHtml(before).tracks) {
      if (track.locked && JSON.stringify(track) !== JSON.stringify(next.tracks.find(t => t.id === track.id)))
        throw new Error('禁止修改锁定轨道：' + track.name);
    }
  }

  async undo(projectId: string, source: ActorSource = 'human'): Promise<ProjectSnapshot> {
    return this.withProjectLock(projectId, () => this.undoUnlocked(projectId, source));
  }

  private async undoUnlocked(projectId: string, source: ActorSource = 'human'): Promise<ProjectSnapshot> {
    const stack = this.undoStacks.get(projectId) ?? [];
    if (stack.length === 0) throw new Error('Nothing to undo.');
    const filmPath = this.getFilmHtmlPath(projectId);
    const currentHtml = fs.readFileSync(filmPath, 'utf8');
    const prevHtml = stack[stack.length - 1];
    this.guardLocked(source, currentHtml, prevHtml);
    this.writeFilmHtmlInternal(projectId, prevHtml, '撤销前');
    stack.pop();
    const redo = this.redoStacks.get(projectId) ?? [];
    redo.push(currentHtml);
    this.redoStacks.set(projectId, redo);
    this.appendActivity(projectId, source, 'undo', '撤销上一步操作');
    const snapshot = await this.loadProject(projectId);
    this.emit('project:updated', {
      projectId,
      source,
      action: 'undo',
      summary: '撤销上一步操作',
      snapshot,
    } satisfies ProjectUpdateEvent);
    return snapshot;
  }

  async redo(projectId: string, source: ActorSource = 'human'): Promise<ProjectSnapshot> {
    return this.withProjectLock(projectId, () => this.redoUnlocked(projectId, source));
  }

  private async redoUnlocked(projectId: string, source: ActorSource = 'human'): Promise<ProjectSnapshot> {
    const stack = this.redoStacks.get(projectId) ?? [];
    if (stack.length === 0) throw new Error('Nothing to redo.');
    const filmPath = this.getFilmHtmlPath(projectId);
    const currentHtml = fs.readFileSync(filmPath, 'utf8');
    const nextHtml = stack[stack.length - 1];
    this.guardLocked(source, currentHtml, nextHtml);
    this.writeFilmHtmlInternal(projectId, nextHtml, '重做前');
    stack.pop();
    const undo = this.undoStacks.get(projectId) ?? [];
    undo.push(currentHtml);
    this.undoStacks.set(projectId, undo);
    this.appendActivity(projectId, source, 'redo', '重做操作');
    const snapshot = await this.loadProject(projectId);
    this.emit('project:updated', {
      projectId,
      source,
      action: 'redo',
      summary: '重做操作',
      snapshot,
    } satisfies ProjectUpdateEvent);
    return snapshot;
  }

  async executeOp(
    projectId: string,
    payload: { type: string; source?: ActorSource; [key: string]: unknown }
  ): Promise<{ snapshot: ProjectSnapshot; summary: string; extra?: unknown }> {
    return this.withProjectLock(projectId, () => this.executeOpUnlocked(projectId, payload));
  }

  private async executeOpUnlocked(
    projectId: string,
    payload: { type: string; source?: ActorSource; [key: string]: unknown }
  ): Promise<{ snapshot: ProjectSnapshot; summary: string; extra?: unknown }> {
    const source: ActorSource = (payload.source as ActorSource) ?? 'human';
    if (payload.type === 'undo') {
      const snapshot = await this.undoUnlocked(projectId, source);
      return { snapshot, summary: '撤销上一步操作' };
    }
    if (payload.type === 'redo') {
      const snapshot = await this.redoUnlocked(projectId, source);
      return { snapshot, summary: '重做操作' };
    }

    const current = await this.loadProject(projectId);
    const doc = current.project;
    const projectDir = current.projectDir;

    const film = this.getFilmHtmlPath(projectId);
    if (payload.expectedRevision != null && payload.expectedRevision !== revisionOf(current.filmHtml))
      throw new Error('工程已变更，请重新读取时间轴后再提交');
    switch (payload.type) {
      case 'restore_version': {
        if (source !== 'human') throw new Error('历史版本恢复需要人工确认');
        const { html } = versionInfo(film, String(payload.versionId));
        parseFilmHtml(html, { id: projectId });
        this.writeFilmHtmlInternal(projectId, html, '恢复历史版本前');
        this.pushUndo(projectId, current.filmHtml);
        const summary = '已恢复历史版本';
        this.appendActivity(projectId, source, payload.type, summary);
        const snapshot = await this.loadProject(projectId);
        this.emit('project:updated', { projectId, snapshot, source, action: payload.type, summary });
        return { snapshot, summary };
      }
      case 'relink_media': {
        const src = String(payload.src);
        const replacement = current.mediaFiles.find(m => m.relativePath === payload.replacement);
        if (!replacement || !fs.existsSync(this.resolveSafeProjectFile(projectId, replacement.relativePath)))
          throw new Error('请先导入替代素材');
        if (fs.existsSync(this.resolveSafeProjectFile(projectId, src))) throw new Error('原素材未丢失');
        let count = 0;
        for (const track of doc.tracks) for (const clip of track.clips) {
          if (clip.src !== src) continue;
          if (track.locked) throw new Error('请先解锁引用该素材的轨道');
          if (replacement.kind !== clip.type && !(clip.type === 'audio' && replacement.hasAudio)) throw new Error('素材类型不匹配');
          if (['audio','video'].includes(clip.type) && (replacement.duration ?? 0) + 0.04 < clip.outPoint) throw new Error('替代素材时长不足');
          clip.src = replacement.relativePath;
          count++;
        }
        if (!count) throw new Error('没有匹配片段');
        const summary = '已重连 ' + count + ' 个片段';
        const snapshot = await this.saveProjectUnlocked(projectId, doc, { source, summary, action: payload.type });
        return { snapshot, summary };
      }
      case 'add_track': {
        const res = addTrack(
          doc,
          {
            id: typeof payload.id === 'string' ? payload.id : undefined,
            name: String(payload.name ?? '新轨道'),
            kind: (payload.kind as TrackKind) ?? 'any',
            position: payload.position === 'top' ? 'top' : 'bottom',
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'add_track', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'update_track': {
        const res = updateTrack(doc, String(payload.trackId), payload as Partial<Track>, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'update_track', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'delete_track': {
        const res = deleteTrack(doc, String(payload.trackId), source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'delete_track', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'add_clip': {
        if (payload.clipType === 'adjustment' && !payload.trackId) {
          const res = applyBatchOps(doc,[{ ...payload, op:'add_adjustment' }],source);
          const snapshot = await this.saveProjectUnlocked(projectId,res.project,{ source, action:'add_adjustment', summary:res.summary });
          return { snapshot, summary:res.summary, extra:{clipIds:res.affectedClipIds} };
        }
        const clipParams = { ...(payload as unknown as Partial<Clip> & { type: ClipType; trackId?: string }) };
        // Fix type conflict: payload.type is 'add_clip', clipType is the actual clip type
        const clipType = (payload.clipType as ClipType) ?? 'video';
        let outPoint = typeof payload.outPoint === 'number' ? payload.outPoint : undefined;
        const inPoint = typeof payload.inPoint === 'number' ? payload.inPoint : 0;
        if (outPoint === undefined && typeof payload.src === 'string') {
          const abs = this.resolveSafeProjectFile(projectId, payload.src);
          if (fs.existsSync(abs)) {
            try {
              const info = await probeMedia(abs, payload.src);
              outPoint = info.duration || 4;
            } catch (err) {
              if (typeof payload.duration !== 'number') throw err;
            }
          }
        }
        const res = addClip(
          doc,
          {
            ...clipParams,
            type: clipType,
            inPoint,
            outPoint: outPoint ?? inPoint + (typeof payload.duration === 'number' ? payload.duration : 4),
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'add_clip', summary: res.summary });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'update_clip': {
        const res = updateClip(doc, String(payload.clipId), payload.patch as Partial<Clip>, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'update_clip', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'split_clip': {
        const res =
          typeof payload.clipId === 'string' && payload.clipId && !payload.autoTarget
            ? splitClip(doc, String(payload.clipId), Number(payload.atTime), source)
            : splitClipAtPlayhead(
                doc,
                Number(payload.atTime),
                typeof payload.clipId === 'string' ? payload.clipId : null,
                source
              );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'split_clip', summary: res.summary });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'trim_to_playhead': {
        const side = payload.side === 'right' ? 'right' : 'left';
        const res = trimClipToPlayhead(
          doc,
          typeof payload.clipId === 'string' ? payload.clipId : null,
          Number(payload.atTime ?? 0),
          side,
          { ripple: Boolean(payload.ripple) },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'trim_to_playhead',
          summary: res.summary,
        });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'delete_clip': {
        const res = deleteClip(doc, String(payload.clipId), { ripple: Boolean(payload.ripple) }, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'delete_clip', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'apply_color_preset': {
        const res = applyColorPreset(doc, String(payload.clipId), String(payload.presetId), source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'apply_color_preset', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'apply_lut': {
        const requestedLutPath =
          payload.lutPath === null ? '' : typeof payload.lutPath === 'string' ? payload.lutPath : undefined;
        let safeLutPath = requestedLutPath;
        if (requestedLutPath) {
          const abs = this.resolveSafeProjectFile(projectId, requestedLutPath);
          const rel = path.relative(projectDir, abs).replace(/\\/g, '/');
          if (!rel.startsWith('luts/') || !rel.toLowerCase().endsWith('.cube')) {
            throw new Error(`LUT must be a .cube file inside luts/: ${requestedLutPath}`);
          }
          if (!fs.existsSync(abs)) throw new Error(`LUT file not found: ${requestedLutPath}`);
          safeLutPath = rel;
        }
        const res = applyLutToClip(
          doc,
          String(payload.clipId),
          {
            lutPath: safeLutPath,
            lutName: typeof payload.lutName === 'string' ? payload.lutName : undefined,
            lutIntensity: typeof payload.lutIntensity === 'number' ? payload.lutIntensity : undefined,
            grain: typeof payload.grain === 'number' ? payload.grain : undefined,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'apply_lut', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'add_subtitles': {
        const items =
          typeof payload.srt === 'string'
            ? parseSrt(payload.srt)
            : ((payload.items as Array<{ start: number; end: number; text: string }>) ?? []);
        const res = batchAddSubtitles(
          doc,
          items,
          typeof payload.stylePresetId === 'string' ? payload.stylePresetId : 'vlog-yellow-sub',
          typeof payload.trackId === 'string' ? payload.trackId : undefined,
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'add_subtitles', summary: res.summary });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'auto_jumpcut': {
        const clipId = String(payload.clipId);
        const found = findClip(doc, clipId);
        if (!found || !found.clip.src) {
          throw new Error(`Clip "${clipId}" not found or has no media source.`);
        }
        const abs = this.resolveSafeProjectFile(projectId, found.clip.src);
        const noiseDb = typeof payload.noiseDb === 'number' ? payload.noiseDb : -32;
        const minSilence = typeof payload.minSilence === 'number' ? payload.minSilence : 0.45;
        const padding = typeof payload.padding === 'number' ? payload.padding : 0.08;
        const silences = await detectSilences(abs, { noiseDb, minDuration: minSilence });
        const speech = computeSpeechSegments(found.clip.outPoint, silences, {
          padding,
          inPoint: found.clip.inPoint,
          outPoint: found.clip.outPoint,
        });
        const res = applyJumpCut(
          doc,
          clipId,
          speech,
          { ripple: payload.ripple !== false },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'auto_jumpcut', summary: res.summary });
        return {
          snapshot,
          summary: res.summary,
          extra: { silencesRemoved: silences.length, keptSegments: speech, clipIds: res.affectedClipIds },
        };
      }

      case 'create_scene_card': {
        const template = (payload.template as SceneTemplateId) ?? 'vlog-intro';
        const duration = typeof payload.duration === 'number' ? payload.duration : 3.2;
        const fileName =
          typeof payload.fileName === 'string' && payload.fileName.trim()
            ? payload.fileName.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')
            : `scene_${Date.now().toString(36)}.html`;
        const finalName = fileName.endsWith('.html') ? fileName : `${fileName}.html`;
        const relPath = `scenes/${finalName}`;
        const absPath = path.join(projectDir, relPath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });

        const html =
          typeof payload.customHtml === 'string' && payload.customHtml.trim()
            ? payload.customHtml
            : generateOpenFilmSceneHtml({
                template,
                title: typeof payload.title === 'string' ? payload.title : 'VLOG MOMENT',
                subtitle: typeof payload.subtitle === 'string' ? payload.subtitle : 'DAILY STORY',
                accentColor: typeof payload.accentColor === 'string' ? payload.accentColor : '#00e0c6',
                duration,
                width: doc.width,
                height: doc.height,
              });
        fs.writeFileSync(absPath, html, 'utf8');

        const res = addClip(
          doc,
          {
            type: 'scene',
            name: typeof payload.title === 'string' ? payload.title : finalName,
            src: relPath,
            at: typeof payload.at === 'number' ? payload.at : 0,
            inPoint: 0,
            outPoint: duration,
            trackId: typeof payload.trackId === 'string' ? payload.trackId : undefined,
            avoidOverlap: payload.avoidOverlap !== false,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'create_scene_card',
          summary: `生成 OpenFilm 动效页 ${relPath} 并加入时间轴`,
        });
        return { snapshot, summary: `生成 OpenFilm 动效页 ${relPath}`, extra: { src: relPath, clipIds: res.affectedClipIds } };
      }

      case 'batch_edit': {
        if (!Array.isArray(payload.ops) || !payload.ops.length || payload.ops.length > 500) throw new Error('批量操作需为 1–500 项');
        const ops = Array.isArray(payload.ops) ? (payload.ops as BatchTimelineOp[]) : [];
        const res = applyBatchOps(doc, ops, source);
        if (payload.dryRun === true) {
          this.guardLocked(source, current.filmHtml, serializeFilmHtml(res.project));
          const previous = new Map(doc.tracks.flatMap(t => t.clips.map(c => [c.id, JSON.stringify(c)] as const)));
          const after = res.project.tracks.flatMap(t => t.clips);
          const added = after.filter(c => !previous.has(c.id)).length;
          const changed = after.filter(c => previous.has(c.id) && previous.get(c.id) !== JSON.stringify(c)).length;
          return { snapshot: current, summary: '预演完成，未写入', extra: {
            added, changed, removed: previous.size + added - after.length, tracks: res.project.tracks.length,
            duration: getProjectDuration(res.project),
          } };
        }
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'batch_edit',
          summary: res.summary || `批量执行 ${ops.length} 项剪辑操作`,
        });
        return { snapshot, summary: res.summary };
      }

      case 'close_gap_after': {
        if (source !== 'human' || !payload.expectedRevision) throw Error('请在当前时间轴确认闭合间隙');
        const res = closeGapAfter(doc, String(payload.clipId));
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'close_gap_after', summary: res.summary });
        return { snapshot, summary: res.summary };
      }
      case 'close_gaps': {
        if (payload.trackId !== undefined && typeof payload.trackId !== 'string') throw Error('轨道 ID 无效');
        const res = closeTrackGaps(doc, typeof payload.trackId === 'string' ? payload.trackId : undefined, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'close_gaps', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'duplicate_clip': {
        const res = duplicateClip(doc, String(payload.clipId), source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'duplicate_clip', summary: res.summary });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'copy_grade': {
        const targetIds = Array.isArray(payload.targetClipIds) ? payload.targetClipIds.map(String) : [];
        const res = copyPasteGrade(doc, String(payload.sourceClipId), targetIds, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'copy_grade', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'add_marker': {
        const res = addMarker(doc, {
          time: Number(payload.time ?? 0),
          label: String(payload.label ?? '标记'),
          color: typeof payload.color === 'string' ? payload.color : undefined,
        });
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'add_marker', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'delete_marker': {
        const res = deleteMarker(doc, String(payload.markerId));
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'delete_marker', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'set_inout_range': {
        const range =
          payload.clear === true
            ? null
            : { inPoint: Number(payload.inPoint ?? 0), outPoint: Number(payload.outPoint ?? 5) };
        const res = setInOutRange(doc, range);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'set_inout_range', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'reframe_project': {
        const w = Number(payload.width ?? 1080);
        const h = Number(payload.height ?? 1920);
        const res = reframeProject(doc, w, h, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'reframe_project', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'apply_pip_layout': {
        const mode = (payload.mode as 'fullscreen' | 'pip-bottom-right' | 'pip-bottom-left' | 'pip-top-right') ?? 'pip-bottom-right';
        const res = applyPipLayout(doc, String(payload.clipId), mode, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, { source, action: 'apply_pip_layout', summary: res.summary });
        return { snapshot, summary: res.summary };
      }

      case 'detach_audio': {
        const clipId = String(payload.clipId);
        const found = findClip(doc, clipId);
        if (!found || !found.clip.src) throw new Error(`Clip "${clipId}" not found or has no media source.`);
        const srcAbs = this.resolveSafeProjectFile(projectId, found.clip.src);
        const safeClipId = clipId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'clip';
        const outName = `detached_${safeClipId}_${Date.now().toString(36)}.mp3`;
        const relOut = `assets/${outName}`;
        const outAbs = path.join(projectDir, relOut);
        await detachAudioToFile(srcAbs, outAbs);

        let nextDoc = updateClip(doc, clipId, { muted: true, volume: 0 }, source).project;
        const added = addClip(
          nextDoc,
          {
            type: 'audio',
            name: `${found.clip.name} (分离音频)`,
            src: relOut,
            at: found.clip.at,
            inPoint: found.clip.inPoint,
            outPoint: found.clip.outPoint,
            speed: found.clip.speed,
            volume: found.clip.volume || 1,
            avoidOverlap: false,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, added.project, {
          source,
          action: 'detach_audio',
          summary: `分离「${found.clip.name}」音轨到独立音频轨道`,
        });
        return { snapshot, summary: `分离音轨完成`, extra: { audioSrc: relOut, clipIds: added.affectedClipIds } };
      }

      case 'freeze_frame': {
        const clipId = String(payload.clipId);
        const found = findClip(doc, clipId);
        if (!found || !found.clip.src) throw new Error(`Clip "${clipId}" not found or has no media source.`);
        const atTime = typeof payload.atTime === 'number' ? payload.atTime : found.clip.at;
        const freezeDur = typeof payload.duration === 'number' ? Math.max(0.5, payload.duration) : 2.5;
        const relSourceT = Math.max(found.clip.inPoint, found.clip.inPoint + Math.max(0, atTime - found.clip.at) * found.clip.speed);
        const outName = `freeze_${Date.now().toString(36)}.png`;
        const relOut = `assets/${outName}`;
        await captureFrame(
          this.resolveSafeProjectFile(projectId, found.clip.src),
          relSourceT,
          path.join(projectDir, relOut)
        );

        const added = addClip(
          doc,
          {
            type: 'image',
            name: `${found.clip.name} (定格)`,
            src: relOut,
            at: atTime,
            inPoint: 0,
            outPoint: freezeDur,
            duration: freezeDur,
            trackId: typeof payload.trackId === 'string' ? payload.trackId : found.track.id,
            avoidOverlap: payload.avoidOverlap !== false,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, added.project, {
          source,
          action: 'freeze_frame',
          summary: `在 ${atTime.toFixed(2)}s 抽取定格帧 (${freezeDur}s)`,
        });
        return { snapshot, summary: `定格帧已插入 (${relOut})`, extra: { src: relOut, clipIds: added.affectedClipIds } };
      }

      case 'add_sfx': {
        const sfxId = (payload.sfxId as SfxId) ?? 'whoosh';
        const sfx = await ensureSfxFile(projectDir, sfxId);
        const at = typeof payload.at === 'number' ? payload.at : 0;
        const volume = typeof payload.volume === 'number' ? payload.volume : 0.85;
        const added = addClip(
          doc,
          {
            type: 'audio',
            name: `SFX · ${sfxId}`,
            src: sfx.relativePath,
            at,
            inPoint: 0,
            outPoint: sfx.duration,
            volume,
            trackId: typeof payload.trackId === 'string' ? payload.trackId : undefined,
            avoidOverlap: false,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, added.project, {
          source,
          action: 'add_sfx',
          summary: `在 ${at.toFixed(2)}s 插入程序化音效 [${sfxId}]`,
        });
        return { snapshot, summary: `已插入音效 ${sfxId}`, extra: { src: sfx.relativePath, clipIds: added.affectedClipIds } };
      }

      case 'cut_to_beat': {
        const clipId = String(payload.clipId);
        let beatSrc = typeof payload.audioSrc === 'string' ? payload.audioSrc : undefined;
        if (!beatSrc) {
          for (const t of doc.tracks) {
            const aud = t.clips.find((c) => c.type === 'audio' && c.src);
            if (aud?.src) {
              beatSrc = aud.src;
              break;
            }
          }
        }
        if (!beatSrc) throw new Error('No audio source specified or found on timeline for beat detection.');
        const beatRes = await detectBeats(this.resolveSafeProjectFile(projectId, beatSrc), {
          minInterval: typeof payload.minInterval === 'number' ? payload.minInterval : 0.45,
        });
        const res = cutClipToBeats(doc, clipId, beatRes.beats, source);
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'cut_to_beat',
          summary: `${res.summary} (≈${beatRes.bpm} BPM)`,
        });
        return { snapshot, summary: res.summary, extra: { bpm: beatRes.bpm, beats: beatRes.beats, clipIds: res.affectedClipIds } };
      }

      case 'generate_collage_broll': {
        const title = typeof payload.title === 'string' ? payload.title : '好流程把灵感十倍放大';
        const subtitle = typeof payload.subtitle === 'string' ? payload.subtitle : 'HALFTONE COLLAGE';
        const bgColor = typeof payload.bgColor === 'string' ? payload.bgColor : '#5b21b6';
        const duration = typeof payload.duration === 'number' ? payload.duration : 4.5;
        const elements = Array.isArray(payload.elements) ? payload.elements.map(String) : undefined;
        const fileName = `collage_${Date.now().toString(36)}.html`;
        const relPath = `scenes/${fileName}`;
        const absPath = path.join(projectDir, relPath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(
          absPath,
          generateCollageBrollHtml({
            title,
            subtitle,
            bgColor,
            duration,
            width: doc.width,
            height: doc.height,
            elements,
          }),
          'utf8'
        );
        const added = addClip(
          doc,
          {
            type: 'scene',
            name: `拼贴 B-Roll · ${title.slice(0, 10)}`,
            src: relPath,
            at: typeof payload.at === 'number' ? payload.at : 0,
            inPoint: 0,
            outPoint: duration,
            trackId: typeof payload.trackId === 'string' ? payload.trackId : undefined,
            avoidOverlap: payload.avoidOverlap !== false,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, added.project, {
          source,
          action: 'generate_collage_broll',
          summary: `生成半调纸拼贴 B-Roll「${title}」`,
        });
        return { snapshot, summary: `已生成拼贴 B-Roll ${relPath}`, extra: { src: relPath, clipIds: added.affectedClipIds } };
      }

      case 'apply_shotcard': {
        const cardId = String(payload.cardId);
        const card = SHOTCRAFT_CARDS.find((c) => c.id === cardId);
        if (!card) throw new Error(`Unknown Shotcraft card: ${cardId}`);
        const at = typeof payload.at === 'number' ? payload.at : 0;
        const title = typeof payload.title === 'string' && payload.title ? payload.title : card.defaultTitle;
        const subtitle = typeof payload.subtitle === 'string' && payload.subtitle ? payload.subtitle : card.defaultSubtitle;
        const duration = typeof payload.duration === 'number' ? payload.duration : card.duration;
        const fileName = `shot_${card.id}_${Date.now().toString(36)}.html`;
        const relPath = `scenes/${fileName}`;
        const absPath = path.join(projectDir, relPath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(
          absPath,
          generateOpenFilmSceneHtml({
            template: card.sceneTemplate,
            title,
            subtitle,
            accentColor: card.accentColor,
            duration,
            width: doc.width,
            height: doc.height,
          }),
          'utf8'
        );

        let nextDoc = addClip(
          doc,
          {
            type: 'scene',
            name: card.name,
            src: relPath,
            at,
            inPoint: 0,
            outPoint: duration,
            trackId: typeof payload.trackId === 'string' ? payload.trackId : undefined,
            avoidOverlap: payload.avoidOverlap !== false,
          },
          source
        ).project;

        if (payload.withSfx !== false) {
          const sfx = await ensureSfxFile(projectDir, card.recommendedSfx);
          nextDoc = addClip(
            nextDoc,
            {
              type: 'audio',
              name: `SFX · ${card.recommendedSfx}`,
              src: sfx.relativePath,
              at,
              inPoint: 0,
              outPoint: sfx.duration,
              volume: 0.75,
              avoidOverlap: false,
            },
            source
          ).project;
        }

        const snapshot = await this.saveProjectUnlocked(projectId, nextDoc, {
          source,
          action: 'apply_shotcard',
          summary: `套用镜头卡「${card.name}」+ 配套音效 [${card.recommendedSfx}]`,
        });
        return { snapshot, summary: `已套用镜头卡「${card.name}」`, extra: { src: relPath, sfx: card.recommendedSfx } };
      }

      case 'apply_vlog_profile': {
        const genreId = typeof payload.genreId === 'string' ? payload.genreId : 'daily-lifestyle';
        const durationTier = (payload.durationTier as VlogDurationTierId) ?? 'medium';
        const applied = applyVlogProfile(doc, genreId, durationTier, source);
        let blueprint: ShotbookItem[] | undefined;
        if (payload.generateBlueprint !== false) {
          const targetSeconds =
            typeof payload.targetSeconds === 'number'
              ? payload.targetSeconds
              : Math.max(15, getProjectDuration(applied.project) || (durationTier === 'short' ? 30 : durationTier === 'medium' ? 180 : 600));
          blueprint = generateVlogBlueprint(
            genreId,
            durationTier,
            targetSeconds,
            typeof payload.topic === 'string' && payload.topic ? payload.topic : doc.name
          );
          this.writeJsonFile(this.getShotbookPath(projectId), blueprint);
        }
        const snapshot = await this.saveProjectUnlocked(projectId, applied.project, {
          source,
          action: 'apply_vlog_profile',
          summary: applied.summary,
        });
        return {
          snapshot,
          summary: applied.summary,
          extra: { genre: applied.genre, tier: applied.tier, blueprintCount: blueprint?.length ?? 0 },
        };
      }

      case 'upsert_keyframe': {
        const res = upsertClipKeyframe(
          doc,
          String(payload.clipId),
          {
            id: typeof payload.id === 'string' ? payload.id : undefined,
            time: Number(payload.time ?? 0),
            scale: typeof payload.scale === 'number' ? payload.scale : undefined,
            left: typeof payload.left === 'number' ? payload.left : undefined,
            top: typeof payload.top === 'number' ? payload.top : undefined,
            rotate: typeof payload.rotate === 'number' ? payload.rotate : undefined,
            opacity: typeof payload.opacity === 'number' ? payload.opacity : undefined,
            easing: typeof payload.easing === 'string' ? (payload.easing as KeyframeEasing) : undefined,
            bezier:
              Array.isArray(payload.bezier) && payload.bezier.length === 4
                ? (payload.bezier.map(Number) as [number, number, number, number])
                : undefined,
          },
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'upsert_keyframe',
          summary: res.summary,
        });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      case 'delete_keyframe': {
        const res = deleteClipKeyframe(
          doc,
          String(payload.clipId),
          String(payload.keyframeId ?? '*'),
          source
        );
        const snapshot = await this.saveProjectUnlocked(projectId, res.project, {
          source,
          action: 'delete_keyframe',
          summary: res.summary,
        });
        return { snapshot, summary: res.summary, extra: { clipIds: res.affectedClipIds } };
      }

      default:
        throw new Error(`Unsupported operation type: ${payload.type}`);
    }
  }

  listAnnotations(projectId: string): AiAnnotation[] {
    if (!this.hasProject(projectId)) return [];
    return this.readJsonFile<AiAnnotation[]>(this.getAnnotationsPath(projectId), []);
  }

  async addAnnotation(
    projectId: string,
    input: Omit<AiAnnotation, 'id' | 'createdAt' | 'status'> & { status?: 'open' | 'resolved' }
  ): Promise<AiAnnotation> {
    return this.withProjectLock(projectId, async () => {
      const list = this.listAnnotations(projectId);
      const item: AiAnnotation = {
        id: `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        createdAt: new Date().toISOString(),
        status: input.status ?? 'open',
        author: input.author,
        time: input.time,
        endTime: input.endTime,
        clipId: input.clipId,
        point: input.point,
        note: input.note,
      };
      list.unshift(item);
      this.writeJsonFile(this.getAnnotationsPath(projectId), list);
      this.appendActivity(projectId, input.author === 'human' ? 'human' : 'antigravity', 'add_annotation', `添加指点批注: ${input.note}`);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source: input.author === 'human' ? 'human' : 'antigravity',
        action: 'add_annotation',
        summary: `新增指点 AI 批注: ${input.note}`,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return item;
    });
  }

  async updateAnnotation(
    projectId: string,
    annotationId: string,
    patch: Partial<Pick<AiAnnotation, 'status' | 'note'>>,
    source: ActorSource = 'human'
  ): Promise<AiAnnotation> {
    return this.withProjectLock(projectId, async () => {
      const list = this.listAnnotations(projectId);
      const target = list.find((a) => a.id === annotationId);
      if (!target) throw new Error(`Annotation not found: ${annotationId}`);
      if (patch.status) target.status = patch.status;
      if (patch.note !== undefined) target.note = patch.note;
      this.writeJsonFile(this.getAnnotationsPath(projectId), list);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source,
        action: 'update_annotation',
        summary: `批注状态更新为 ${target.status}`,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return target;
    });
  }

  async deleteAnnotation(projectId: string, annotationId: string): Promise<void> {
    return this.withProjectLock(projectId, async () => {
      const list = this.listAnnotations(projectId).filter((a) => a.id !== annotationId);
      this.writeJsonFile(this.getAnnotationsPath(projectId), list);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source: 'human',
        action: 'delete_annotation',
        summary: '删除批注',
        snapshot,
      } satisfies ProjectUpdateEvent);
    });
  }

  listShotbook(projectId: string): ShotbookItem[] {
    if (!this.hasProject(projectId)) return [];
    return this.readJsonFile<ShotbookItem[]>(this.getShotbookPath(projectId), []);
  }

  async saveShotbook(projectId: string, items: ShotbookItem[], source: ActorSource = 'antigravity'): Promise<ShotbookItem[]> {
    return this.withProjectLock(projectId, async () => {
      this.writeJsonFile(this.getShotbookPath(projectId), items);
      this.appendActivity(projectId, source, 'save_shotbook', `更新逐镜施工单 (${items.length} 个镜头)`);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source,
        action: 'save_shotbook',
        summary: `更新逐镜施工单 (${items.length} 个镜头)`,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return items;
    });
  }

  async updateShotbookItem(
    projectId: string,
    itemId: string,
    patch: Partial<ShotbookItem>,
    source: ActorSource = 'human'
  ): Promise<ShotbookItem> {
    return this.withProjectLock(projectId, async () => {
      const list = this.listShotbook(projectId);
      const target = list.find((s) => s.id === itemId);
      if (!target) throw new Error(`Shotbook item not found: ${itemId}`);
      Object.assign(target, patch);
      this.writeJsonFile(this.getShotbookPath(projectId), list);
      this.appendActivity(projectId, source, 'update_shotbook', `更新施工单镜头 #${target.index} (${target.gateStatus})`);
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source,
        action: 'update_shotbook',
        summary: `镜头 #${target.index} 状态更新为 ${target.gateStatus}`,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return target;
    });
  }

  listQaReviews(projectId: string): QaReviewEntry[] {
    if (!this.hasProject(projectId)) return [];
    return this.readJsonFile<QaReviewEntry[]>(this.getQaReviewsPath(projectId), []);
  }

  async addQaReview(
    projectId: string,
    entry: Omit<QaReviewEntry, 'id' | 'createdAt'>,
    source: ActorSource = 'antigravity'
  ): Promise<QaReviewEntry> {
    return this.withProjectLock(projectId, async () => {
      const list = this.listQaReviews(projectId);
      const item: QaReviewEntry = {
        id: `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        createdAt: new Date().toISOString(),
        ...entry,
      };
      list.unshift(item);
      this.writeJsonFile(this.getQaReviewsPath(projectId), list.slice(0, 30));
      this.appendActivity(
        projectId,
        source,
        'qa_review',
        `See-Cut-Loop v${item.version} 质检${item.passed ? '通过' : '未通过'}: ${item.scoreNotes}`
      );
      const snapshot = await this.loadProject(projectId);
      this.emit('project:updated', {
        projectId,
        source,
        action: 'qa_review',
        summary: `See-Cut-Loop v${item.version} 质检记录已保存`,
        snapshot,
      } satisfies ProjectUpdateEvent);
      return item;
    });
  }
}
