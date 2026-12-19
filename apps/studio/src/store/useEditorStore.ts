import { create } from 'zustand';
import type {
  AiActivityLogEntry,
  AiAnnotation,
  AiCursorState,
  Clip,
  ColorGradeConfig,
  FilterPreset,
  GpuCapabilities,
  LutFileInfo,
  MediaFileInfo,
  ProjectDocument,
  ProjectSummary,
  QaReviewEntry,
  RenderJobState,
  SfxDefinition,
  ShotbookItem,
  ShotCard,
  TextPreset,
  VlogDurationTier,
  VlogGenreProfile,
} from '../types';

export type LeftTab = 'smart' | 'transcript' | 'vlog' | 'media' | 'audio' | 'text' | 'scenes' | 'shotcards' | 'filters' | 'ai';
export type TimelineTool = 'select' | 'blade';
export type ClipPatch = Omit<Partial<Clip>, 'transform' | 'filter' | 'text'> & {
  transform?: Partial<Clip['transform']>;
  filter?: Partial<Clip['filter']>;
  text?: Partial<NonNullable<Clip['text']>>;
};

interface SnapshotResponse {
  project: ProjectDocument;
  revision: string;
  filmHtml: string;
  mediaFiles: MediaFileInfo[];
  luts: LutFileInfo[];
  annotations: AiAnnotation[];
  activity: AiActivityLogEntry[];
  shotbook: ShotbookItem[];
  qaReviews: QaReviewEntry[];
  canUndo: boolean;
  canRedo: boolean;
}

interface EditorState {
  region?:{x:number;y:number;w:number;h:number;time:number};
  timeRange?:{start:number;end:number};
  projects: ProjectSummary[];
  activeProjectId: string | null;
  project: ProjectDocument | null;
  revision: string;
  filmHtml: string;
  mediaFiles: MediaFileInfo[];
  luts: LutFileInfo[];
  waveforms: Record<string, number[]>;
  annotations: AiAnnotation[];
  activity: AiActivityLogEntry[];
  shotbook: ShotbookItem[];
  qaReviews: QaReviewEntry[];
  aiCursor: AiCursorState | null;
  filterPresets: FilterPreset[];
  textPresets: TextPreset[];
  shotcards: ShotCard[];
  sfxCatalog: SfxDefinition[];
  vlogGenres: VlogGenreProfile[];
  vlogDurations: VlogDurationTier[];
  gpuInfo: GpuCapabilities | null;
  canUndo: boolean;
  canRedo: boolean;

  selectedClipId: string | null;
  selectedClipIds: string[];
  selectedTrackId: string | null;
  playhead: number;
  isPlaying: boolean;
  playbackRate: number;
  zoom: number; // pixels per second
  snapEnabled: boolean;
  mainTrackMagnet: boolean;
  previewAxisEnabled: boolean;
  proxyPreviewEnabled: boolean;
  activeTool: TimelineTool;
  pinMode: boolean;
  activeLeftTab: LeftTab;
  clipboardClips: Array<{ clip: Clip; trackId: string }>;
  copiedGrade: ColorGradeConfig | null;
  editingTextClipId: string | null;

  showAiModal: boolean;
  showExportModal: boolean;
  showFilmHtmlModal: boolean;
  showShortcutsModal: boolean;

  wsConnected: boolean;
  reviewSyncVersion: number;
  selectsSyncVersion: number;
  decisionsSyncVersion: number;
  renderJob: RenderJobState | null;
  toast: { id: number; message: string; accent?: 'cyan' | 'amber' | 'red' } | null;

  flushEdits:()=>Promise<boolean>;
  init: () => Promise<void>;
  connectWs: () => void;
  selectProject: (id: string) => Promise<void>;
  createProject: (name: string, width?: number, height?: number) => Promise<void>;
  saveProjectLocal: (next: ProjectDocument, summary?: string) => Promise<void>;
  saveFilmHtml: (html: string) => Promise<void>;
  runOp: (payload: Record<string, unknown>, options?: { silent?: boolean }) => Promise<unknown>;
  previewAndCommitClip: (clipId: string, patch: ClipPatch, debounceMs?: number) => void;
  uploadFiles: (files: FileList | File[]) => Promise<void>;
  uploadLutFiles: (files: FileList | File[]) => Promise<void>;
  generateDemoMedia: () => Promise<void>;
  generateProxies: (force?: boolean) => Promise<void>;
  loadWaveform: (src: string) => Promise<void>;

  addAnnotation: (input: { time?: number; clipId?: string; point?: { x: number; y: number }; note: string }) => Promise<void>;
  toggleAnnotationStatus: (ann: AiAnnotation) => Promise<void>;
  deleteAnnotation: (annId: string) => Promise<void>;
  updateShotbookGate: (itemId: string, gateStatus: ShotbookItem['gateStatus']) => Promise<void>;

  startRender: (opts?: Record<string, unknown>) => Promise<void>;

  copySelectedClip: () => void;
  pasteClipAtPlayhead: (targetTime?: number, targetTrackId?: string) => Promise<void>;
  copySelectedGrade: () => void;
  pasteGradeToClip: (clipId?: string) => Promise<void>;
  deleteSelectedClips: (forceRipple?: boolean, explicitClipIds?: string[]) => Promise<void>;
  batchUpdateClips: (clipIds: string[], patch: ClipPatch, summary?: string) => Promise<void>;
  selectAllClips: () => void;

  setSelectedClip: (clipId: string | null, trackId?: string | null) => void;
  setSelectedClips: (clipIds: string[], primaryTrackId?: string | null) => void;
  toggleSelectedClip: (clipId: string, trackId?: string | null) => void;
  setEditingTextClipId: (clipId: string | null) => void;
  setPlayhead: (t: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setZoom: (z: number) => void;
  setSnapEnabled: (v: boolean) => void;
  setMainTrackMagnet: (v: boolean) => void;
  setPreviewAxisEnabled: (v: boolean) => void;
  setProxyPreviewEnabled: (v: boolean) => void;
  setActiveTool: (t: TimelineTool) => void;
  setPinMode: (v: boolean) => void;
  setActiveLeftTab: (tab: LeftTab) => void;
  setModal: (modal: 'ai' | 'export' | 'filmHtml' | 'shortcuts', open: boolean) => void;
  showToast: (message: string, accent?: 'cyan' | 'amber' | 'red') => void;
}

let wsInstance: WebSocket | null = null;
let wsHasConnected = false;
let toastCounter = 0;
const pendingClipPatches = new Map<
  string,
  { projectId: string; clipId: string; patch: ClipPatch; timer: ReturnType<typeof setTimeout> }
>();

function pendingKey(projectId: string, clipId: string): string {
  return `${projectId}::${clipId}`;
}

function mergeClipLocally(current: Clip, patch: ClipPatch): Clip {
  const nextSpeed = patch.speed !== undefined ? Math.max(0.1, patch.speed) : current.speed;
  const nextIn = patch.inPoint !== undefined ? Math.max(0, patch.inPoint) : current.inPoint;
  const nextOut =
    patch.outPoint !== undefined
      ? Math.max(nextIn + 0.05, patch.outPoint)
      : patch.duration !== undefined
      ? Number((nextIn + Math.max(0.05, patch.duration) * nextSpeed).toFixed(3))
      : current.outPoint;
  const nextDuration = Number(((nextOut - nextIn) / nextSpeed).toFixed(3));
  return {
    ...current,
    ...patch,
    at: patch.at !== undefined ? Math.max(0, Number(patch.at.toFixed(3))) : current.at,
    inPoint: nextIn,
    outPoint: nextOut,
    speed: nextSpeed,
    duration: nextDuration,
    transform: patch.transform ? { ...current.transform, ...patch.transform } : current.transform,
    filter: patch.filter ? { ...current.filter, ...patch.filter } : current.filter,
    text: patch.text
      ? {
          ...(current.text ?? { content: '', fontFamily: 'sans-serif', fontSize: 48, color: '#fff' }),
          ...patch.text,
        }
      : current.text,
    overrides: patch.overrides !== undefined ? patch.overrides : current.overrides,
  };
}

export const useEditorStore = create<EditorState>((set, get) => {
  let pendingSave: Promise<boolean> | undefined;
  const flushPending = async (): Promise<boolean> => {
    if (pendingSave) return await pendingSave && flushPending();
    if (!pendingClipPatches.size) return true;
    pendingSave = saveEdits();
    try { return await pendingSave; } finally { pendingSave = undefined; }
  };
  const saveEdits = async () => {
    const id = get().activeProjectId;
    if (!id) return true;
    for (const [key, item] of [...pendingClipPatches]) {
      if (item.projectId !== id || pendingClipPatches.get(key) !== item) continue;
      clearTimeout(item.timer);
      try {
        const result = await get().runOp({type:'update_clip', clipId:item.clipId, patch:item.patch}, {silent:true});
        if (!result) return false;
        if (pendingClipPatches.get(key) === item) {
          pendingClipPatches.delete(key);
          const saved = (result as { snapshot?: SnapshotResponse }).snapshot;
          if (saved && get().activeProjectId === id && get().revision === saved.revision) applySnapshot(saved);
        }
      } catch { get().showToast('保存失败，请重试', 'red'); return false; }
    }
    return true;
  };
  const applySnapshot = (snap: SnapshotResponse) => {
    let project = snap.project;
    // Preserve in-flight local previews (slider drags / canvas transforms) across
    // WebSocket echoes and AI syncs so the control doesn't jump mid-drag.
    if (pendingClipPatches.size > 0) {
      project = structuredClone(project);
      for (const { projectId, clipId, patch } of pendingClipPatches.values()) {
        if (projectId !== project.id) continue;
        for (const track of project.tracks) {
          const idx = track.clips.findIndex((c) => c.id === clipId);
          if (idx !== -1) {
            track.clips[idx] = mergeClipLocally(track.clips[idx], patch);
            break;
          }
        }
      }
    }
    const before = get();
    const waveforms: Record<string, number[]> = {};
    if (before.activeProjectId === snap.project.id) {
      const versions = new Map(before.mediaFiles.map(m => [m.relativePath, m.modifiedAtMs]));
      for (const m of snap.mediaFiles) {
        if (before.waveforms[m.relativePath] && versions.get(m.relativePath) === m.modifiedAtMs)
          waveforms[m.relativePath] = before.waveforms[m.relativePath];
      }
    }
    set({
      waveforms,
      project,
      activeProjectId: snap.project.id,
      revision: snap.revision,
      filmHtml: snap.filmHtml,
      mediaFiles: snap.mediaFiles,
      luts: snap.luts ?? [],
      annotations: snap.annotations,
      activity: snap.activity,
      shotbook: snap.shotbook ?? [],
      qaReviews: snap.qaReviews ?? [],
      canUndo: snap.canUndo,
      canRedo: snap.canRedo,
    });
    // Lazily fetch waveforms for audio/video assets
    for (const m of snap.mediaFiles) {
      if ((m.kind === 'audio' || m.kind === 'video') && m.hasAudio && !get().waveforms[m.relativePath]) {
        void get().loadWaveform(m.relativePath);
      }
    }
  };

  return {
    flushEdits:flushPending,
    projects: [],
    activeProjectId: null,
    project: null,
    revision: '',
    filmHtml: '',
    mediaFiles: [],
    luts: [],
    waveforms: {},
    annotations: [],
    activity: [],
    shotbook: [],
    qaReviews: [],
    aiCursor: null,
    filterPresets: [],
    textPresets: [],
    shotcards: [],
    sfxCatalog: [],
    vlogGenres: [],
    vlogDurations: [],
    gpuInfo: null,
    canUndo: false,
    canRedo: false,

    selectedClipId: null,
    selectedClipIds: [],
    selectedTrackId: null,
    playhead: 0,
    isPlaying: false,
    playbackRate: 1,
    zoom: 70,
    snapEnabled: true,
    mainTrackMagnet: true,
    previewAxisEnabled: true,
    proxyPreviewEnabled: true,
    activeTool: 'select',
    pinMode: false,
    activeLeftTab: 'media',
    clipboardClips: [],
    copiedGrade: null,
    editingTextClipId: null,

    showAiModal: false,
    showExportModal: false,
    showFilmHtmlModal: false,
    showShortcutsModal: false,

    wsConnected: false,
    reviewSyncVersion: 0,
    selectsSyncVersion: 0,
    decisionsSyncVersion: 0,
    renderJob: null,
    toast: null,

    showToast: (message, accent = 'cyan') => {
      const id = ++toastCounter;
      set({ toast: { id, message, accent } });
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, 3600);
    },

    init: async () => {
      try {
        const [presetsRes, projectsRes, healthRes, gpuRes] = await Promise.all([
          fetch('/api/presets').then((r) => r.json()),
          fetch('/api/projects').then((r) => r.json()),
          fetch('/api/health').then((r) => r.json()),
          fetch('/api/system/gpu').then((r) => r.json()).catch(() => null),
        ]);
        set({
          filterPresets: presetsRes.filters ?? [],
          textPresets: presetsRes.texts ?? [],
          shotcards: presetsRes.shotcards ?? [],
          sfxCatalog: presetsRes.sfxCatalog ?? [],
          vlogGenres: presetsRes.vlogGenres ?? [],
          vlogDurations: presetsRes.vlogDurations ?? [],
          projects: projectsRes.projects ?? [],
          gpuInfo: gpuRes,
        });
        const targetId =
          healthRes.activeProjectId ?? projectsRes.projects?.[0]?.id;
        if (targetId) {
          await get().selectProject(targetId);
        }
        get().connectWs();
      } catch (err) {
        get().showToast(`连接 Studio 服务失败: ${String(err)}`, 'red');
      }
    },

    connectWs: () => {
      if (wsInstance && (wsInstance.readyState === WebSocket.OPEN || wsInstance.readyState === WebSocket.CONNECTING)) {
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsInstance = ws;

      ws.onopen = () => {
        const reconnected = wsHasConnected;
        wsHasConnected = true;
        set((s) => ({
          wsConnected: true,
          ...(reconnected ? { reviewSyncVersion: s.reviewSyncVersion + 1 } : {}),
        }));
      };
      ws.onclose = () => {
        set({ wsConnected: false });
        setTimeout(() => get().connectWs(), 2000);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
          if (msg.event === 'project:updated') {
            const p = msg.payload as {
              projectId: string;
              source: string;
              summary: string;
              snapshot: SnapshotResponse;
            };
            if (p.projectId === get().activeProjectId && p.snapshot) {
              applySnapshot(p.snapshot);
              set((s) => ({ reviewSyncVersion: s.reviewSyncVersion + 1 }));
              if (p.source === 'antigravity' || p.source === 'codex' || p.source === 'dsh' || p.source === 'claude-code' || p.source === 'system') {
                const tag = p.source === 'antigravity' ? 'Antigravity' : p.source === 'codex' ? 'Codex' : p.source === 'dsh' ? 'DeepSeek Harness' : p.source === 'claude-code' ? 'Claude Code' : 'OpenFilm';
                get().showToast(`${tag} 已同步: ${p.summary}`, 'cyan');
              }
            }
          } else if (msg.event === 'review:updated') {
            const p = msg.payload as { projectId?: string };
            if (p.projectId === get().activeProjectId) {
              set((s) => ({ reviewSyncVersion: s.reviewSyncVersion + 1 }));
            }
          } else if (msg.event === 'selects:updated') {
            const p = msg.payload as { projectId?: string };
            if (p.projectId === get().activeProjectId) {
              set((s) => ({ selectsSyncVersion: s.selectsSyncVersion + 1 }));
            }
          } else if (msg.event === 'decisions:updated') {
            const p = msg.payload as { projectId?: string };
            if (p.projectId === get().activeProjectId) {
              set((s) => ({ decisionsSyncVersion: s.decisionsSyncVersion + 1 }));
            }
          } else if (msg.event === 'render:progress') {
            set({ renderJob: msg.payload as unknown as RenderJobState });
          } else if (msg.event === 'ai:cursor') {
            const p = msg.payload as { projectId: string; cursor: AiCursorState };
            if (p.projectId === get().activeProjectId) {
              set({ aiCursor: p.cursor });
            }
          } else if (msg.event === 'studio:seek') {
            const p = msg.payload as { projectId: string; time: number };
            if (p.projectId === get().activeProjectId) {
              set({ playhead: p.time });
            }
          } else if (msg.event === 'proxy:updated') {
            const p = msg.payload as {
              projectId: string;
              relativePath: string;
              proxyStatus: 'none' | 'generating' | 'ready' | 'failed';
              proxyPath?: string;
              proxyModifiedAtMs?: number;
            };
            if (p.projectId === get().activeProjectId) {
              set((s) => ({
                mediaFiles: s.mediaFiles.map((m) =>
                  m.relativePath === p.relativePath
                    ? { ...m, proxyStatus: p.proxyStatus, proxyPath: p.proxyPath ?? m.proxyPath, proxyModifiedAtMs: p.proxyModifiedAtMs ?? (p.proxyStatus === 'ready' ? Date.now() : m.proxyModifiedAtMs) }
                    : m
                ),
              }));
              if (p.proxyStatus === 'ready') {
                const name = p.relativePath.split('/').pop() ?? p.relativePath;
                get().showToast(`540p 代理流已就绪：${name}`);
              }
            }
          }
        } catch {
          // ignore parse error
        }
      };
    },

    selectProject: async (id) => {
      if (!await flushPending()) return;
      const snap = (await fetch(`/api/projects/${encodeURIComponent(id)}`).then((r) => r.json())) as SnapshotResponse;
      applySnapshot(snap);
      set({ region:undefined,timeRange:undefined,playhead: 0, isPlaying: false, selectedClipId: null, selectedClipIds: [], selectedTrackId: null });
    },

    createProject: async (name, width = 1920, height = 1080) => {
      if (!await flushPending()) return;
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, width, height }),
      });
      const snap = (await res.json()) as SnapshotResponse;
      const listRes = await fetch('/api/projects').then((r) => r.json());
      set({ projects: listRes.projects ?? [] });
      applySnapshot(snap);
      set({ region:undefined,timeRange:undefined,playhead: 0, selectedClipId: null, selectedClipIds: [], selectedTrackId: null });
      get().showToast(`已创建项目「${name}」`);
    },

    saveProjectLocal: async (next, summary = '编辑时间轴') => {
      const id = get().activeProjectId;
      if (!id) return;
      set({ project: next });
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: next, source: 'human', summary, expectedRevision: get().revision }),
      });
      if (!res.ok) {
        const err = await res.json();
        if (get().activeProjectId === id && err.error?.includes('时间轴已更新')) await get().selectProject(id);
        get().showToast(err.error || '保存失败', 'red');
        return;
      }
      const snap = (await res.json()) as SnapshotResponse;
      if (get().activeProjectId === id) applySnapshot(snap);
    },

    saveFilmHtml: async (filmHtml) => {
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/film-html`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filmHtml, source: 'human' }),
      });
      const data = await res.json();
      if (!res.ok) {
        get().showToast(data.error || 'film.html 解析错误', 'red');
        return;
      }
      if (get().activeProjectId !== id) return;
      applySnapshot(data as SnapshotResponse);
      get().showToast('已保存 film.html 并同步时间轴');
    },

    runOp: async (payload, options) => {
      const id = get().activeProjectId;
      if (!id) return null;
      if (payload.type !== 'update_clip' && !await flushPending()) return null;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'human', ...payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        get().showToast(data.error || '操作失败', 'red');
        return null;
      }
      if (id !== get().activeProjectId) return data;
      // Avoid overwriting an active slider drag that still has a pending local patch
      const hasActivePending = Array.from(pendingClipPatches.values()).some((p) => p.projectId === id);
      if (data.snapshot && !(payload.type === 'update_clip' && hasActivePending)) {
        applySnapshot(data.snapshot as SnapshotResponse);
      } else if (data.snapshot) {
        set({
          canUndo: (data.snapshot as SnapshotResponse).canUndo,
          canRedo: (data.snapshot as SnapshotResponse).canRedo,
          revision: (data.snapshot as SnapshotResponse).revision,
          filmHtml: (data.snapshot as SnapshotResponse).filmHtml,
          activity: (data.snapshot as SnapshotResponse).activity,
        });
      }
      if (data.summary && !options?.silent) get().showToast(data.summary);
      return data;
    },

    previewAndCommitClip: (clipId, patch, debounceMs = 240) => {
      const cur = get().project;
      const projectId = get().activeProjectId;
      if (!cur || !projectId) return;
      const next = structuredClone(cur);
      for (const track of next.tracks) {
        const idx = track.clips.findIndex((c) => c.id === clipId);
        if (idx !== -1) {
          track.clips[idx] = mergeClipLocally(track.clips[idx], patch);
          if (patch.at !== undefined) {
            track.clips.sort((a, b) => a.at - b.at);
          }
          break;
        }
      }
      set({ project: next });

      const key = pendingKey(projectId, clipId);
      const prev = pendingClipPatches.get(key);
      if (prev) clearTimeout(prev.timer);
      const mergedPatch: ClipPatch = prev
        ? {
            ...prev.patch,
            ...patch,
            transform:
              prev.patch.transform || patch.transform
                ? ({ ...(prev.patch.transform ?? {}), ...(patch.transform ?? {}) } as Clip['transform'])
                : undefined,
            filter:
              prev.patch.filter || patch.filter
                ? ({ ...(prev.patch.filter ?? {}), ...(patch.filter ?? {}) } as Clip['filter'])
                : undefined,
            text:
              prev.patch.text || patch.text
                ? ({ ...(prev.patch.text ?? {}), ...(patch.text ?? {}) } as Clip['text'])
                : undefined,
          }
        : patch;

      // Strip undefined sub-objects so we don't overwrite unmodified transform/filter/text
      if (!prev?.patch.transform && !patch.transform) delete mergedPatch.transform;
      if (!prev?.patch.filter && !patch.filter) delete mergedPatch.filter;
      if (!prev?.patch.text && !patch.text) delete mergedPatch.text;

      const timer = setTimeout(() => {
        if (get().activeProjectId === projectId) void flushPending();
      }, Math.max(0, debounceMs));

      pendingClipPatches.set(key, { projectId, clipId, patch: mergedPatch, timer });
    },

    uploadFiles: async (files) => {
      const id = get().activeProjectId;
      if (!id || files.length === 0) return;
      const form = new FormData();
      for (const f of Array.from(files)) {
        form.append('files', f);
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/media/upload`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (res.ok && data.mediaFiles) {
        set({ mediaFiles: data.mediaFiles });
        get().showToast(`已导入 ${data.uploaded?.length ?? 0} 个素材文件`);
      }
    },

    uploadLutFiles: async (files) => {
      const id = get().activeProjectId;
      if (!id || !files.length) return;
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append('files', f);
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/luts/upload`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        get().showToast(data.error || 'LUT 导入失败，请确认是有效的 .cube 文件', 'red');
        return;
      }
      set({ luts: data.luts ?? [] });
      get().showToast(`已导入 ${Array.isArray(data.uploaded) ? data.uploaded.length : 1} 个 .cube 3D LUT`);
    },

    generateDemoMedia: async () => {
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/media/generate-demo`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.mediaFiles) {
        set({ mediaFiles: data.mediaFiles });
        get().showToast('演示素材已就绪');
      }
    },

    generateProxies: async (force = false) => {
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/media/generate-proxies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force, async: true }),
      });
      const data = await res.json();
      if (res.ok && data.mediaFiles) {
        set({ mediaFiles: data.mediaFiles });
        const count = Array.isArray(data.queued) ? data.queued.length : 0;
        get().showToast(count > 0 ? `已启动 RTX NVENC 后台生成 ${count} 路 540p 代理流` : '暂无可生成代理的视频素材');
      }
    },

    loadWaveform: async (src) => {
      const version = get().mediaFiles.find(m => m.relativePath === src)?.modifiedAtMs;
      const id = get().activeProjectId;
      if (!id) return;
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(id)}/media/waveform?src=${encodeURIComponent(src)}&bars=90`
        );
        const data = await res.json();
        if (get().activeProjectId === id && get().mediaFiles.some(m => m.relativePath === src && m.modifiedAtMs === version) && Array.isArray(data.peaks)) {
          set((s) => ({ waveforms: { ...s.waveforms, [src]: data.peaks } }));
        }
      } catch {
        // ignore waveform errors
      }
    },

    addAnnotation: async (input) => {
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: 'human', ...input }),
      });
      if (res.ok) {
        const data = await res.json();
        set((s) => ({ annotations: [data.annotation, ...s.annotations], pinMode: false }));
        get().showToast('已钉住批注，Antigravity / Codex 可读取处理');
      }
    },

    toggleAnnotationStatus: async (ann) => {
      const id = get().activeProjectId;
      if (!id) return;
      const nextStatus = ann.status === 'open' ? 'resolved' : 'open';
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/annotations/${encodeURIComponent(ann.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        set((s) => ({
          annotations: s.annotations.map((a) => (a.id === ann.id ? { ...a, status: nextStatus } : a)),
        }));
      }
    },

    deleteAnnotation: async (annId) => {
      const id = get().activeProjectId;
      if (!id) return;
      await fetch(`/api/projects/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annId)}`, {
        method: 'DELETE',
      });
      set((s) => ({ annotations: s.annotations.filter((a) => a.id !== annId) }));
    },

    updateShotbookGate: async (itemId, gateStatus) => {
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(
        `/api/projects/${encodeURIComponent(id)}/shotbook/${encodeURIComponent(itemId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gateStatus, source: 'human' }),
        }
      );
      if (res.ok) {
        set((s) => ({
          shotbook: s.shotbook.map((item) =>
            item.id === itemId ? { ...item, gateStatus } : item
          ),
        }));
        get().showToast(`施工单镜头状态已更新为 ${gateStatus}`);
      }
    },

    startRender: async (opts = {}) => {
      if (!await flushPending()) return;
      const id = get().activeProjectId;
      if (!id) return;
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      });
      const data = await res.json();
      if (res.ok && data.job) {
        set({ renderJob: data.job });
      }
    },

    copySelectedClip: () => {
      const { project, selectedClipIds, selectedClipId } = get();
      const targetIds = selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
      if (!project || targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      const copied: Array<{ clip: Clip; trackId: string }> = [];
      for (const t of project.tracks) {
        for (const c of t.clips) {
          if (targetSet.has(c.id)) {
            copied.push({ clip: structuredClone(c), trackId: t.id });
          }
        }
      }
      if (copied.length === 0) return;
      copied.sort((a, b) => a.clip.at - b.clip.at);
      set({ clipboardClips: copied });
      get().showToast(
        copied.length === 1 ? `已复制片段「${copied[0].clip.name}」` : `已复制 ${copied.length} 个片段`
      );
    },

    pasteClipAtPlayhead: async (targetTime, targetTrackId) => {
      const { clipboardClips, playhead, project, mainTrackMagnet } = get();
      if (clipboardClips.length === 0 || !project) {
        get().showToast('剪贴板暂无片段');
        return;
      }
      const baseAt = Math.max(0, Number((targetTime ?? playhead).toFixed(3)));
      const minOrigAt = Math.min(...clipboardClips.map((item) => item.clip.at));

      if (clipboardClips.length === 1) {
        const item = clipboardClips[0];
        const c = item.clip;
        const destTrackId =
          targetTrackId && project.tracks.some((t) => t.id === targetTrackId && !t.locked)
            ? targetTrackId
            : project.tracks.some((t) => t.id === item.trackId && !t.locked)
            ? item.trackId
            : undefined;
        const isMain = destTrackId === 'track-main';
        const res = (await get().runOp({
          type: 'add_clip',
          clipType: c.type,
          trackId: destTrackId,
          name: c.name,
          src: c.src,
          at: baseAt,
          inPoint: c.inPoint,
          outPoint: c.outPoint,
          duration: c.duration,
          speed: c.speed,
          reverse: c.reverse,
          volume: c.volume,
          muted: c.muted,
          audioEq: c.audioEq,
          fadeIn: c.fadeIn,
          fadeOut: c.fadeOut,
          transform: structuredClone(c.transform),
          keyframes: c.keyframes ? structuredClone(c.keyframes) : undefined,
          filter: structuredClone(c.filter),
          text: c.text ? structuredClone(c.text) : undefined,
          overrides: c.overrides ? structuredClone(c.overrides) : undefined,
          insertRipple: mainTrackMagnet && isMain,
          avoidOverlap: isMain,
        })) as { extra?: { clipIds?: string[] } } | null;
        const newId = res?.extra?.clipIds?.[0];
        if (newId) set({ selectedClipId: newId, selectedClipIds: [newId], selectedTrackId: destTrackId ?? null });
        return;
      }

      const ops = clipboardClips.map((item) => {
        const c = item.clip;
        const destTrackId = project.tracks.some((t) => t.id === item.trackId && !t.locked)
          ? item.trackId
          : undefined;
        const relAt = Number((baseAt + (c.at - minOrigAt)).toFixed(3));
        return {
          op: 'add_clip',
          type: c.type,
          trackId: destTrackId,
          name: c.name,
          src: c.src,
          at: relAt,
          inPoint: c.inPoint,
          outPoint: c.outPoint,
          duration: c.duration,
          speed: c.speed,
          reverse: c.reverse,
          volume: c.volume,
          muted: c.muted,
          audioEq: c.audioEq,
          fadeIn: c.fadeIn,
          fadeOut: c.fadeOut,
          transform: structuredClone(c.transform),
          keyframes: c.keyframes ? structuredClone(c.keyframes) : undefined,
          filter: structuredClone(c.filter),
          text: c.text ? structuredClone(c.text) : undefined,
          overrides: c.overrides ? structuredClone(c.overrides) : undefined,
          avoidOverlap: false,
        };
      });
      await get().runOp({ type: 'batch_edit', ops });
      get().showToast(`已在 ${baseAt.toFixed(2)}s 粘贴 ${clipboardClips.length} 个片段`);
    },

    copySelectedGrade: () => {
      const { project, selectedClipId } = get();
      if (!project || !selectedClipId) return;
      for (const t of project.tracks) {
        const c = t.clips.find((x) => x.id === selectedClipId);
        if (c) {
          set({ copiedGrade: structuredClone(c.filter) });
          get().showToast(`已复制「${c.name}」的调色属性`);
          return;
        }
      }
    },

    pasteGradeToClip: async (clipId) => {
      const { selectedClipIds, selectedClipId, copiedGrade } = get();
      if (!copiedGrade) return;
      const targets =
        selectedClipIds.length > 1 && (!clipId || selectedClipIds.includes(clipId))
          ? selectedClipIds
          : clipId
          ? [clipId]
          : selectedClipId
          ? [selectedClipId]
          : [];
      if (targets.length === 0) return;
      await get().batchUpdateClips(
        targets,
        { filter: structuredClone(copiedGrade) },
        targets.length > 1 ? `已批量粘贴调色到 ${targets.length} 个片段` : undefined
      );
    },

    deleteSelectedClips: async (forceRipple, explicitClipIds) => {
      const { project, selectedClipIds, selectedClipId, mainTrackMagnet } = get();
      if (!project) return;
      const ids =
        explicitClipIds && explicitClipIds.length > 0
          ? explicitClipIds
          : selectedClipIds.length > 0
          ? selectedClipIds
          : selectedClipId
          ? [selectedClipId]
          : [];
      if (ids.length === 0) return;

      const idSet = new Set(ids);
      const targets: Array<{ clipId: string; trackId: string; at: number }> = [];
      for (const t of project.tracks) {
        if (t.locked) continue;
        for (const c of t.clips) {
          if (idSet.has(c.id)) {
            targets.push({ clipId: c.id, trackId: t.id, at: c.at });
          }
        }
      }
      if (targets.length === 0) return;

      if (targets.length === 1) {
        const t = targets[0];
        const ripple = forceRipple !== undefined ? forceRipple : mainTrackMagnet && t.trackId === 'track-main';
        await get().runOp({ type: 'delete_clip', clipId: t.clipId, ripple });
      } else {
        // Delete in descending `at` order so ripple shifts never collide on the same track
        targets.sort((a, b) => b.at - a.at);
        const ops = targets.map((t) => ({
          op: 'delete_clip',
          clipId: t.clipId,
          ripple: forceRipple !== undefined ? forceRipple : mainTrackMagnet && t.trackId === 'track-main',
        }));
        await get().runOp({ type: 'batch_edit', ops }, { silent: true });
        get().showToast(`已批量删除 ${targets.length} 个片段`);
      }
      set({ selectedClipId: null, selectedClipIds: [], selectedTrackId: null });
    },

    batchUpdateClips: async (clipIds, patch, summary) => {
      const { project } = get();
      if (!project || clipIds.length === 0) return;
      if (clipIds.length === 1) {
        await get().runOp({ type: 'update_clip', clipId: clipIds[0], patch });
        return;
      }
      const ops = clipIds.map((clipId) => ({
        op: 'update_clip',
        clipId,
        ...patch,
      }));
      await get().runOp({ type: 'batch_edit', ops }, { silent: Boolean(summary) });
      if (summary) get().showToast(summary);
    },

    selectAllClips: () => {
      const { project } = get();
      if (!project) return;
      const allIds: string[] = [];
      for (const t of project.tracks) {
        if (t.locked || t.hidden) continue;
        for (const c of t.clips) {
          allIds.push(c.id);
        }
      }
      set({
        selectedClipIds: allIds,
        selectedClipId: allIds[0] ?? null,
        selectedTrackId: null,
      });
      if (allIds.length > 0) get().showToast(`已全选 ${allIds.length} 个片段`);
    },

    setSelectedClip: (clipId, trackId = null) =>
      set({
        region:undefined,timeRange:undefined,selectedClipId: clipId,
        selectedClipIds: clipId ? [clipId] : [],
        selectedTrackId: trackId,
      }),
    setSelectedClips: (clipIds, primaryTrackId = null) => {
      const unique = Array.from(new Set(clipIds));
      set({
        region:undefined,timeRange:undefined,selectedClipIds: unique,
        selectedClipId: unique[0] ?? null,
        selectedTrackId: primaryTrackId,
      });
    },
    toggleSelectedClip: (clipId, trackId = null) =>
      set((s) => {
        const exists = s.selectedClipIds.includes(clipId);
        const next = exists
          ? s.selectedClipIds.filter((id) => id !== clipId)
          : [...s.selectedClipIds, clipId];
        return {
          selectedClipIds: next,
          selectedClipId: next[0] ?? null,
          selectedTrackId: next.length === 1 ? trackId : null,
        };
      }),
    setEditingTextClipId: (editingTextClipId) => set({ editingTextClipId }),
    setPlayhead: (t) => set({ playhead: Math.max(0, Number(t.toFixed(3))) }),
    setIsPlaying: (isPlaying) =>
      set((s) => ({ isPlaying, playbackRate: isPlaying ? s.playbackRate : 1 })),
    setPlaybackRate: (playbackRate) => set({ playbackRate }),
    setZoom: (zoom) => set({ zoom: Math.min(260, Math.max(20, zoom)) }),
    setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
    setMainTrackMagnet: (mainTrackMagnet) => set({ mainTrackMagnet }),
    setPreviewAxisEnabled: (previewAxisEnabled) => set({ previewAxisEnabled }),
    setProxyPreviewEnabled: (proxyPreviewEnabled) => set({ proxyPreviewEnabled }),
    setActiveTool: (activeTool) => set({ activeTool }),
    setPinMode: (pinMode) => set({ pinMode }),
    setActiveLeftTab: (activeLeftTab) => set({ activeLeftTab }),
    setModal: (modal, open) =>
      set(
        modal === 'ai'
          ? { showAiModal: open }
          : modal === 'export'
          ? { showExportModal: open }
          : modal === 'shortcuts'
          ? { showShortcutsModal: open }
          : { showFilmHtmlModal: open }
      ),
  };
});
