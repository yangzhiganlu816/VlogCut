const TranscriptPane=React.lazy(()=>import('./IntelligenceTools').then(m=>({default:m.TranscriptPane})));
const SmartLibrary=React.lazy(()=>import('./Intelligence').then(m=>({default:m.SmartLibrary})));
import {MediaCover} from './MediaCover';
import {ScanSearch,ScrollText,Search,X,LayoutGrid,List} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  ClipboardCopy,
  Film,
  FolderOpen,
  GripVertical,
  LayoutTemplate,
  Music,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { useEditorStore, type LeftTab } from '../store/useEditorStore';
import { isSubtitlePreset } from '../types';
import type { DraggedAssetPayload } from './Timeline';
import { AnimatedDisclosure, ExpandingTagGroup } from './InteractionPrimitives';

function setDragAsset(e: React.DragEvent, payload: DraggedAssetPayload) {
  e.dataTransfer.setData('application/x-vlogcut-asset', JSON.stringify(payload));
  e.dataTransfer.effectAllowed = 'copy';
}

const TABS: Array<{ id: LeftTab; label: string; icon: React.ReactNode }> = [
  { id: 'vlog', label: 'Vlog', icon: <LayoutTemplate className="w-4 h-4" /> },
  { id: 'media', label: '媒体', icon: <Film className="w-4 h-4" /> },
  {id:'transcript',label:'文稿',icon:<ScrollText size={16}/>},
  {id:'smart',label:'智能素材',icon:<ScanSearch size={16}/>},
  { id: 'audio', label: '音频', icon: <Music className="w-4 h-4" /> },
  { id: 'text', label: '文本', icon: <Type className="w-4 h-4" /> },
  { id: 'shotcards', label: '镜头卡', icon: <Clapperboard className="w-4 h-4" /> },
  { id: 'scenes', label: '动效页', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'filters', label: '滤镜', icon: <Palette className="w-4 h-4" /> },
  { id: 'ai', label: 'AI 协作', icon: <Bot className="w-4 h-4" /> },
];

const SCENE_CARDS = [
  { id: 'vlog-intro', name: 'Vlog 酷炫片头', desc: '渐变光效主标题与进度条', accent: '#0A84FF' },
  { id: 'apple-kinetic-title', name: '发布会大字标题', desc: '极简高反差电影感字效', accent: '#F5F5F7' },
  { id: 'ruler-progress', name: '刻度尺进度条', desc: '机械游标进度指示卡', accent: '#0A84FF' },
  { id: 'terminal-typer', name: '终端打字卡', desc: '命令行逐字打印动效', accent: '#30D158' },
  { id: 'hand-circle-callout', name: '手绘圈选批注', desc: 'SVG 手绘椭圆圈选重点', accent: '#FF453A' },
  { id: 'metric-counter', name: '数字翻倍计数器', desc: '数据里程碑动态滚动卡', accent: '#0A84FF' },
  { id: 'split-reveal-card', name: '双屏对比揭幕', desc: '改造前后对照转场卡', accent: '#98989D' },
  { id: 'collage-broll', name: '半调纸拼贴 B-Roll', desc: '12fps 停格拼贴组装动画', accent: '#3B3459' },
  { id: 'chapter-card', name: '章节转场卡', desc: '极简章节标题与分割线', accent: '#98989D' },
  { id: 'location-badge', name: '打卡地点标签', desc: '左下角磨砂定位胶囊', accent: '#0A84FF' },
  { id: 'kinetic-quote', name: '金句放大动效', desc: '口播核心金句弹入卡', accent: '#F5F5F7' },
  { id: 'polaroid-frame', name: '拍立得相纸边框', desc: '暖白留白边框 + 手写落款', accent: '#F5F2EB' },
  { id: 'film-35mm-frame', name: '35mm 胶卷齿孔边框', desc: '胶片齿孔框 + 琥珀底片编号', accent: '#FFB340' },
  { id: 'rec-timecode-hud', name: 'REC 胶片时间水印', desc: '红点 REC + 时间码 + CCD 日期', accent: '#FF9F0A' },
  { id: 'xhs-editorial-title', name: '小红书杂志留白标题', desc: '极简衬线大字 + 宽字距英文眉标', accent: '#FAF7F2' },
];

export const AssetPanel: React.FC = () => {
  const {
    activeLeftTab,
    setActiveLeftTab,
    mediaFiles,
    luts,
    textPresets,
    filterPresets,
    shotcards,
    sfxCatalog,
    vlogGenres,
    vlogDurations,
    annotations,
    activity,
    shotbook,
    qaReviews,
    playhead,
    selectedClipId,
    selectedClipIds,
    mainTrackMagnet,
    project,
    uploadFiles,
    uploadLutFiles,
    generateDemoMedia,
    generateProxies,
    runOp,
    setPlayhead,
    toggleAnnotationStatus,
    deleteAnnotation,
    updateShotbookGate,
    showToast,
  } = useEditorStore();

  const [query,setQuery]=useState('');
  const [compact,setCompact]=useState(()=>{try{return localStorage.getItem('vc_media_layout')==='list'}catch{return false}});
  const [importDragOver, setImportDragOver] = useState(false);
  useEffect(()=>setQuery(''),[activeLeftTab,project?.id]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const deleteTimersRef = useRef<Map<string, number>>(new Map());
  useEffect(() => () => {
    for (const t of deleteTimersRef.current.values()) window.clearTimeout(t);
    deleteTimersRef.current.clear();
  }, []);
  const [sceneTitle, setSceneTitle] = useState('DAY 01 · 周末漫步');
  const [sceneSub, setSceneSub] = useState('SHANGHAI VLOG');
  const [customText, setCustomText] = useState('');
  const [cardCat, setCardCat] = useState<string>('全部');
  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const [deletingAnnIds, setDeletingAnnIds] = useState<Set<string>>(() => new Set());
  const [shotbookOrder, setShotbookOrder] = useState<string[]>([]);
  const [dragShotId, setDragShotId] = useState<string | null>(null);
  const [selectedGenreId, setSelectedGenreId] = useState<string>('travel-cinematic');
  const [selectedDurationTier, setSelectedDurationTier] = useState<'short' | 'medium' | 'long'>('medium');

  useEffect(() => {
    setShotbookOrder(shotbook.map((s) => s.id));
  }, [project?.id]);

  useEffect(() => {
    setShotbookOrder((prev) => {
      const ids = shotbook.map((s) => s.id);
      const kept = prev.filter((id) => ids.includes(id));
      const added = ids.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
  }, [shotbook]);

  const orderedShotbook = useMemo(() => {
    const map = new Map(shotbook.map((s) => [s.id, s]));
    const ordered = shotbookOrder.map((id) => map.get(id)).filter((s): s is (typeof shotbook)[number] => Boolean(s));
    return ordered.length === shotbook.length ? ordered : shotbook;
  }, [shotbook, shotbookOrder]);

  const shotCategories = useMemo(() => {
    const cats = ['全部', '2026 潮流视觉', '口播钩子', '网感口播', 'Vlog 节奏', '拼贴 B-Roll', '产品发布动效'];
    return cats.map((cat) => ({
      id: cat,
      label: cat,
      count: cat === '全部' ? shotcards.length : shotcards.filter((c) => c.category === cat).length,
    }));
  }, [shotcards]);

  const handleCurvedDeleteAnnotation = (id: string) => {
    if (deletingAnnIds.has(id)) return;
    const ownerProjectId = project?.id;
    setDeletingAnnIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const timer = window.setTimeout(() => {
      deleteTimersRef.current.delete(id);
      if (useEditorStore.getState().activeProjectId === ownerProjectId) {
        void deleteAnnotation(id);
      }
      setDeletingAnnIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 260);
    deleteTimersRef.current.set(id, timer);
  };

  const handleAddMediaToTimeline = (m: (typeof mediaFiles)[number]) => {
    const clipType =
      m.kind === 'audio' ? 'audio' : m.kind === 'image' ? 'image' : m.kind === 'scene' ? 'scene' : 'video';
    const isMainVideo = clipType === 'video' || clipType === 'image';
    void runOp({
      type: 'add_clip',
      clipType,
      name: m.name,
      src: m.relativePath,
      at: playhead,
      inPoint: 0,
      outPoint: m.duration && m.duration > 0 ? m.duration : 4,
      volume: clipType === 'audio' ? 0.35 : 1,
      insertRipple: mainTrackMagnet && isMainVideo,
      avoidOverlap: isMainVideo,
    });
  };

  const copyAiContext = async () => {
    if (!project) return;
    const openPins = annotations.filter((a) => a.status === 'open');
    const prompt = [
      `请通过 VlogCut MCP 工具协助我剪辑当前 Vlog 项目：`,
      `- 项目 ID: ${project.id} (${project.name}, ${project.width}x${project.height})`,
      `- 先调用 vlog_get_timeline(projectId="${project.id}", view="compact")，按 nextOffset 分页。批量改动先 dryRun，使用同一 expectedRevision 提交；版本冲突时重新读取。`,
      openPins.length > 0
        ? `- 我在时间轴/画面中钉住了 ${openPins.length} 条批注：\n${openPins
            .map((a) => `  * [${(a.time ?? 0).toFixed(2)}s] ${a.note}`)
            .join('\n')}`
        : '- 需要查找未上轨的镜头时再调用 vlog_list_media。',
      `- 帮我：1) 匹配合适 Vlog 题材与时长模板；2) 口播去气口；3) 补齐字幕、镜头卡与调色；4) 检查并导出。`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(prompt);
      showToast('已复制 AI 剪辑上下文 Prompt');
    } catch {
      showToast('复制失败，请检查剪贴板权限', 'red');
    }
  };

  const videoAndImages = mediaFiles.filter((m) => m.kind === 'video' || m.kind === 'image');
  const audioFiles = mediaFiles.filter((m) => m.kind === 'audio');
  const library=activeLeftTab==='media'?videoAndImages:audioFiles;
  const matches=library.filter(m=>m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const sceneFiles = mediaFiles.filter((m) => m.kind === 'scene');
  const openAnnotationsCount = annotations.filter((a) => a.status === 'open').length;

  return (
    <aside className="w-[296px] bg-[var(--bg-elevated)] border-r border-white/[0.08] flex shrink-0 select-none overflow-hidden">
      {/* Slim Left Icon Rail */}
      <nav className="w-[54px] bg-[var(--bg-panel)] border-r border-white/[0.06] flex flex-col items-center py-2.5 gap-1 shrink-0 overflow-y-auto">
        {TABS.map((tab) => {
          const active = activeLeftTab === tab.id;
          const hasOpenPins = tab.id === 'ai' && openAnnotationsCount > 0;
          return (
            <button
              key={tab.id} aria-pressed={active}
              onClick={() => setActiveLeftTab(tab.id)}
              className={`relative w-11 shrink-0 py-2 rounded-lg flex flex-col items-center gap-1 text-[11px] transition-colors duration-150 cursor-pointer ${
                active
                  ? 'bg-white/[0.1] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/[0.04]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {hasOpenPins && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--warn)]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Sidebar Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,audio/*,image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void uploadFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {activeLeftTab==='transcript'&&<React.Suspense fallback={null}><TranscriptPane/></React.Suspense>}
        {activeLeftTab==='smart'&&<React.Suspense fallback={null}><SmartLibrary/></React.Suspense>}
        {activeLeftTab === 'vlog' && (
          <div className="flex flex-col flex-1 overflow-hidden">
            <div className="p-3.5 pb-2.5 flex flex-col gap-3 flex-1 overflow-y-auto">
              <div>
                <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">Vlog 题材与时长模板</h2>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  自动匹配画幅比例、滤镜、人声/配乐 EQ 与分镜施工单。
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">视频时长</div>
                <div className="grid grid-cols-3 bg-[var(--bg-panel)] p-0.5 rounded-lg border border-white/[0.08]">
                  {vlogDurations.map((t) => {
                    const active = selectedDurationTier === t.id;
                    const shortLabel =
                      t.id === 'short'
                        ? '短视频'
                        : t.id === 'medium'
                        ? '标准 Vlog'
                        : '深度长片';
                    return (
                      <button
                        key={t.id}
                        onClick={() => setSelectedDurationTier(t.id)}
                        title={`${t.name} (${t.rangeLabel})`}
                        className={`py-1.5 px-1 rounded-md text-[11px] whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium shadow-sm'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                  {(() => {
                    const tier = vlogDurations.find((d) => d.id === selectedDurationTier);
                    return tier ? `${tier.rangeLabel} · ${tier.strategySummary}` : '';
                  })()}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1">题材风格</div>
                <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
                  {vlogGenres.map((g) => {
                    const active = selectedGenreId === g.id;
                    return (
                      <button
                        key={g.id}
                        onClick={() => setSelectedGenreId(g.id)}
                        className={`w-full py-2 px-2 flex items-start justify-between gap-2 text-left transition-colors duration-150 cursor-pointer ${
                          active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">{g.name}</div>
                          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">{g.tagline}</div>
                        </div>
                        {active && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-3.5 border-t border-white/[0.08] bg-[var(--bg-elevated)] shrink-0">
              <button
                onClick={() =>
                  void runOp({
                    type: 'apply_vlog_profile',
                    genreId: selectedGenreId,
                    durationTier: selectedDurationTier,
                    generateBlueprint: true,
                  })
                }
                className="w-full py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent)] text-white text-[12px] font-medium transition-colors duration-150 cursor-pointer"
              >
                应用方案并生成施工单
              </button>
            </div>
          </div>
        )}

        {(activeLeftTab === 'media' || activeLeftTab === 'audio') && (
          <div className="p-3.5 flex flex-col gap-3 flex-1 overflow-y-auto">
            <div className="media-head flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">
                {activeLeftTab === 'media' ? '媒体素材' : '音频与音效'}
              </h2>
              <div className="flex items-center gap-2.5">
                {activeLeftTab === 'media' && videoAndImages.some((m) => m.kind === 'video') && (
                  <button
                    onClick={() => void generateProxies(false)}
                    title="使用 RTX NVENC 后台生成 540p 低码率预览代理（导出仍用原画）"
                    className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    生成代理
                  </button>
                )}
                <button
                  onClick={() => void generateDemoMedia()}
                  className="text-[11px] text-[var(--text-secondary)] hover:underline cursor-pointer"
                >
                  生成演示素材
                </button>
              </div>
            </div>

            <button
              onClick={() => fileInputRef.current?.click()}
              onDragEnter={(e) => {
                e.preventDefault();
                setImportDragOver(true);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setImportDragOver(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setImportDragOver(false);
                if (e.dataTransfer.files.length > 0) void uploadFiles(e.dataTransfer.files);
              }}
              className={`import-media border border-dashed rounded-xl py-4 px-3 flex flex-col items-center gap-1 transition-colors duration-150 cursor-pointer ${
                importDragOver
                  ? 'border-[var(--accent)] bg-[var(--soft-accent)]'
                  : 'border-white/[0.14] hover:border-white/[0.3] bg-[var(--bg-panel)]/70 hover:bg-[var(--bg-panel)]'
              }`}
            >
              <Upload className="w-4 h-4 text-[var(--text-secondary)]" />
              <span className="text-[12px] text-[var(--text-primary)] font-medium">导入素材</span>
              <span className="text-[11px] text-[var(--text-muted)]">或拖入视频、音频和图片</span>
            </button>

            <div className="library-actions">
              <label><Search size={14}/><input aria-label="搜索素材" placeholder={`搜索 ${library.length} 个素材`} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={(e)=>{if(e.key==='Escape'&&query){e.preventDefault();e.stopPropagation();setQuery('');}}}/>
              {query&&<button aria-label="清空搜索" onClick={()=>setQuery('')}><X size={13}/></button>}</label>
              <button title={compact?'切换到网格':'切换到列表'} aria-label={compact?'切换到网格':'切换到列表'} onClick={()=>{setCompact(!compact);try{localStorage.setItem('vc_media_layout',compact?'grid':'list')}catch{}}}>{compact?<LayoutGrid size={16}/>:<List size={17}/>}</button>
            </div>
            {library.length>0&&!matches.length&&<p role="status" className="library-empty">没有匹配的素材</p>}
            <div className={`media-grid grid grid-cols-2 gap-2 ${compact?'is-list':''}`}>
              {matches.map((m) => (
                <div
                  key={project?.id+':'+m.relativePath}
                  draggable
                  onDragStart={(e) =>
                    setDragAsset(e, {
                      kind: 'media',
                      mediaType: m.kind,
                      name: m.name,
                      src: m.relativePath,
                      duration: m.duration,
                    })
                  }
                  onDoubleClick={() => handleAddMediaToTimeline(m)}
                  title="可拖拽到时间轴或画布（作为画中画），双击快速入轨"
                  className="group bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] rounded-xl p-2.5 flex flex-col justify-between min-h-[78px] transition-colors duration-150 cursor-grab active:cursor-grabbing"
                >
                  <MediaCover media={m} projectId={project?.id??''}/>
                  <div className="media-overlay">
                    <div className="flex items-center gap-1.5">
                      {m.kind === 'video' && m.proxyStatus === 'ready' && (
                        <span
                          title="540p 低码率代理已就绪"
                          className="ready-dot"/>
                      )}
                      {m.kind === 'video' && m.proxyStatus === 'generating' && (
                        <span className="px-1 rounded bg-black/70 text-[9px] text-white">代理中...</span>
                      )}
                      {m.kind === 'video' && m.proxyStatus === 'failed' && (
                        <span className="px-1 rounded bg-[var(--error)] text-[9px] text-white" title="代理生成失败，预览将使用原片">代理失败</span>
                      )}
                    </div>
                    <button
                      aria-label={`将 ${m.name} 添加到播放头`}
                      onDoubleClick={e=>e.stopPropagation()}
                      onClick={() => handleAddMediaToTimeline(m)}
                      title="添加到播放头"
                      className="w-5 h-5 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--accent)] text-[var(--text-primary)] hover:text-[var(--on-action)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="media-info">
                    <div className="text-[11px] font-medium text-[var(--text-primary)] truncate" title={m.name}>
                      {m.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {m.width && m.height ? `${m.width} × ${m.height}` : m.kind === 'audio' ? '音频' : m.kind === 'video' ? '视频' : '图片'}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {(activeLeftTab === 'media' ? videoAndImages : audioFiles).length === 0 && (
              <div className="text-center py-6 text-[12px] text-[var(--text-muted)]">
                <FolderOpen className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                暂无素材
              </div>
            )}

            {activeLeftTab === 'audio' && sfxCatalog.length > 0 && (() => {
              const q = query.trim().toLowerCase();
              const filteredSfx = q
                ? sfxCatalog.filter((s) => `${s.name} ${s.tag} ${s.description}`.toLowerCase().includes(q))
                : sfxCatalog;
              if (!filteredSfx.length) return null;
              return (
              <div className="pt-3 border-t border-white/[0.08] space-y-2">
                <div className="text-[12px] font-medium text-[var(--text-primary)]">内置音效 (SFX)</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {filteredSfx.map((s) => (
                    <button
                      key={s.id}
                      draggable
                      onDragStart={(e) => setDragAsset(e, { kind: 'sfx', sfxId: s.id, name: s.name })}
                      onClick={() => void runOp({ type: 'add_sfx', sfxId: s.id, at: playhead })}
                      title={`${s.description}（可拖拽到时间轴指定位置）`}
                      className="p-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] text-left transition-colors duration-150 cursor-grab active:cursor-grabbing"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-[var(--text-primary)]">{s.name}</span>
                        <Plus className="w-3 h-3 text-[var(--text-secondary)]" />
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 tabular-nums">
                        {s.tag} · {s.duration}s
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              );
            })()}
          </div>
        )}

        {activeLeftTab === 'shotcards' && (
          <div className="flex flex-col flex-1 overflow-hidden">
            <div className="px-3.5 pt-3.5 pb-2.5 border-b border-white/[0.08] space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">镜头卡库 ({shotcards.length})</h2>
              </div>
              <ExpandingTagGroup
                options={shotCategories}
                value={cardCat}
                onChange={setCardCat}
                size="xs"
              />
            </div>

            <div className="flex-1 overflow-y-auto px-3.5 pb-3 divide-y divide-white/[0.07]">
              {shotcards
                .filter((c) => cardCat === '全部' || c.category === cardCat)
                .map((card) => {
                  const isExpanded = expandedCardId === card.id;
                  return (
                    <div
                      key={card.id}
                      draggable
                      onDragStart={(e) =>
                        setDragAsset(e, { kind: 'shotcard', cardId: card.id, name: card.name })
                      }
                      onDoubleClick={() =>
                        void runOp({
                          type: 'apply_shotcard',
                          cardId: card.id,
                          at: playhead,
                          withSfx: true,
                        })
                      }
                      className="py-2 space-y-1 cursor-grab active:cursor-grabbing"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">{card.name}</div>
                        <button
                          type="button"
                          onDoubleClick={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedCardId(isExpanded ? null : card.id);
                          }}
                          className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                        >
                          <span>详情</span>
                          <ChevronDown
                            style={{ transition: 'transform 220ms var(--vc-spring)' }}
                            className={`w-3 h-3 ${isExpanded ? 'rotate-180' : 'rotate-0'}`}
                          />
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] leading-[1.35] line-clamp-2">{card.summary}</div>
                      <AnimatedDisclosure open={isExpanded}>
                        <div className="mt-1 p-2 rounded-lg bg-[var(--bg-panel)] border border-white/[0.08] text-[10.5px] text-[var(--text-primary)] space-y-1">
                          <div className="text-[11px] text-[var(--text-muted)] line-clamp-3 font-mono">
                            {card.motionFacePrompt}
                          </div>
                        </div>
                      </AnimatedDisclosure>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-[var(--text-secondary)] tabular-nums min-w-0 truncate">
                          {card.duration}s · 音效 {card.recommendedSfx}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onDoubleClick={(e) => e.stopPropagation()}
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(card.motionFacePrompt);
                                showToast('已复制 AI 提示词');
                              } catch {
                                showToast('复制失败，请检查剪贴板权限', 'red');
                              }
                            }}
                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ClipboardCopy className="w-3 h-3 shrink-0" />
                            <span>提示词</span>
                          </button>
                          <button
                            onDoubleClick={(e) => e.stopPropagation()}
                            onClick={() =>
                              void runOp({
                                type: 'apply_shotcard',
                                cardId: card.id,
                                at: playhead,
                                withSfx: true,
                              })
                            }
                            className="px-2.5 py-0.5 rounded-md bg-[var(--bg-hover)] hover:bg-[var(--accent)] text-[var(--text-primary)] hover:text-[var(--on-action)] text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
                          >
                            应用
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {activeLeftTab === 'text' && (
          <div className="p-3.5 flex flex-col gap-3 flex-1 overflow-y-auto">
            <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">字幕与标题样式</h2>
            <textarea
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              rows={2}
              className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg p-2.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              placeholder="输入字幕或标题内容..."
            />
            <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
              {textPresets.map((preset) => (
                <button
                  key={preset.id}
                  draggable
                  onDragStart={(e) =>
                    setDragAsset(e, {
                      kind: 'text-preset',
                      textPresetId: preset.id,
                      textCategory: preset.category,
                      name: preset.name,
                      textStyle: { ...preset.style, content: customText || 'VlogCut 字幕' },
                    })
                  }
                  onClick={() =>
                    void runOp({
                      type: 'add_clip',
                      clipType: isSubtitlePreset(preset) ? 'subtitle' : 'text',
                      name: customText.slice(0, 12) || preset.name,
                      at: playhead,
                      inPoint: 0,
                      outPoint: 2.8,
                      text: { ...preset.style, content: customText || 'VlogCut 字幕' },
                    })
                  }
                  className="w-full py-2.5 px-1.5 flex items-center justify-between hover:bg-white/[0.04] text-left transition-colors duration-150 cursor-grab active:cursor-grabbing"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="w-3.5 h-3.5 rounded-sm border border-[var(--border-control)] shrink-0"
                        style={{ background: preset.style.backgroundColor && preset.style.backgroundColor !== 'transparent' ? preset.style.backgroundColor : '#1a1a1d', boxShadow: `inset 0 0 0 2px ${preset.style.color}` }}
                      />
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                        {preset.name}
                      </span>
                      {preset.style.animationStyle === 'karaoke-pop' && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-secondary)] text-[9px] font-medium">
                          逐词高亮
                        </span>
                      )}
                      {preset.style.secondaryContent && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-primary)] text-[9px]">
                          双语
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">{preset.id}</div>
                  </div>
                  <Plus className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                </button>
              ))}
            </div>
          </div>
        )}

        {activeLeftTab === 'scenes' && (
          <div className="p-3.5 flex flex-col gap-3 flex-1 overflow-y-auto">
            <div>
              <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">动态 HTML 场景页</h2>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                基于 OpenFilm 帧协议，支持 AI 编程定制。
              </p>
            </div>
            <div className="space-y-2">
              <input
                value={sceneTitle}
                onChange={(e) => setSceneTitle(e.target.value)}
                placeholder="主标题"
                className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                value={sceneSub}
                onChange={(e) => setSceneSub(e.target.value)}
                placeholder="副标题 / 地点"
                className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
              {SCENE_CARDS.map((card) => (
                <button
                  key={card.id}
                  draggable
                  onDragStart={(e) =>
                    setDragAsset(e, {
                      kind: 'scene-template',
                      templateId: card.id,
                      title: sceneTitle,
                      subtitle: sceneSub,
                      accentColor: card.accent,
                    })
                  }
                  onClick={() =>
                    void runOp({
                      type: 'create_scene_card',
                      template: card.id,
                      title: sceneTitle,
                      subtitle: sceneSub,
                      accentColor: card.accent,
                      at: playhead,
                      duration: 3.0,
                    })
                  }
                  className="w-full py-2.5 px-1.5 flex items-center justify-between hover:bg-white/[0.04] text-left transition-colors duration-150 cursor-grab active:cursor-grabbing"
                >
                  <div>
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">{card.name}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{card.desc}</div>
                  </div>
                  <Plus className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                </button>
              ))}
            </div>

            {sceneFiles.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] text-[var(--text-muted)]">项目内动效文件</div>
                {sceneFiles.map((s) => (
                  <div
                    key={s.relativePath}
                    className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-[var(--bg-elevated)] text-[11px]"
                  >
                    <span className="truncate text-[var(--text-primary)]">{s.name}</span>
                    <button
                      onClick={() => handleAddMediaToTimeline(s)}
                      className="text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      插入
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeLeftTab === 'filters' && (
          <div className="p-3.5 flex flex-col gap-3 flex-1 overflow-y-auto">
            <div className="media-head flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">调色滤镜 & 3D LUT</h2>
              <button
                onClick={() => lutInputRef.current?.click()}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--accent)] border border-white/[0.08] text-[11px] text-[var(--text-primary)] hover:text-[var(--on-action)] transition-colors cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>导入 .cube</span>
              </button>
              <input
                ref={lutInputRef}
                type="file"
                accept=".cube"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void uploadLutFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {!selectedClipId && (
              <div className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-panel)] border border-white/[0.08] rounded-lg p-2.5">
                可直接将滤镜或 .cube LUT 拖拽到时间轴片段/监视器画面上，或先选中片段点击应用。
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">3D LUT (.cube) · 预览与导出</div>
              <div className="grid grid-cols-1 gap-1.5">
                {luts.map((lut) => (
                  <button
                    key={lut.relativePath}
                    draggable
                    onDragStart={(e) =>
                      setDragAsset(e, {
                        kind: 'lut-file',
                        lutPath: lut.relativePath,
                        lutName: lut.name,
                        name: lut.name,
                      })
                    }
                  onClick={() => {
                    const visualIds = selectedClipIds.filter((cid) =>
                      project?.tracks.some((t) => !t.locked && t.clips.some((c) => c.id === cid && (c.type === 'video' || c.type === 'image' || c.type === 'adjustment')))
                    );
                    if (selectedClipIds.length > 1) {
                      if (!visualIds.length) { showToast('所选片段不支持 LUT 调色', 'amber'); return; }
                      void runOp({
                        type: 'batch_edit',
                        ops: visualIds.map((clipId) => ({
                          op: 'apply_lut',
                          clipId,
                          lutPath: lut.relativePath,
                          lutName: lut.name,
                          lutIntensity: 1,
                        })),
                      });
                      } else if (selectedClipId) {
                        void runOp({
                          type: 'apply_lut',
                          clipId: selectedClipId,
                          lutPath: lut.relativePath,
                          lutName: lut.name,
                          lutIntensity: 1,
                        });
                      } else {
                        showToast('请先选中片段，或将 .cube LUT 拖到片段上');
                      }
                    }}
                    className="px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] flex items-center justify-between gap-2 text-left transition-colors duration-150 cursor-grab active:cursor-grabbing"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">{lut.name}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {lut.relativePath} {lut.size ? `· ${lut.size}³` : ''}
                      </div>
                    </div>
                    <span className="px-1.5 py-0.5 rounded bg-[var(--accent)]/15 text-[var(--accent)] text-[11px] font-medium shrink-0">
                      CUBE
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">基础预设滤镜</div>
              <div className="grid grid-cols-2 gap-2">
              {filterPresets.map((f) => (
                <button
                  key={f.id}
                  draggable
                  onDragStart={(e) =>
                    setDragAsset(e, { kind: 'filter-preset', filterPresetId: f.id, name: f.name })
                  }
                  onClick={() => {
                    const visualIds = selectedClipIds.filter((cid) =>
                      project?.tracks.some((t) => !t.locked && t.clips.some((c) => c.id === cid && (c.type === 'video' || c.type === 'image' || c.type === 'adjustment')))
                    );
                    if (selectedClipIds.length > 1) {
                      if (!visualIds.length) { showToast('所选片段不支持滤镜调色', 'amber'); return; }
                      void runOp({
                        type: 'batch_edit',
                        ops: visualIds.map((clipId) => ({
                          op: 'apply_color_preset',
                          clipId,
                          presetId: f.id,
                        })),
                      });
                    } else if (selectedClipId) {
                      void runOp({ type: 'apply_color_preset', clipId: selectedClipId, presetId: f.id });
                    } else {
                      showToast('请先选中一个或多个片段，或直接把滤镜拖拽到片段上');
                    }
                  }}
                  className="p-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] text-left transition-colors duration-150 cursor-grab active:cursor-grabbing"
                >
                  <div
                    className="h-9 rounded-lg mb-1.5 border border-white/[0.08]"
                    style={{
                      background: `linear-gradient(135deg, ${f.badgeColor}44, #141416)`,
                      filter: f.cssFilter,
                    }}
                  />
                  <div className="text-[12px] font-medium text-[var(--text-primary)]">{f.name}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{f.nameEn}</div>
                </button>
              ))}
              </div>
            </div>
          </div>
        )}

        {activeLeftTab === 'ai' && (
          <div className="p-3.5 flex flex-col gap-3.5 flex-1 overflow-y-auto">
            <div className="media-head flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-[var(--text-primary)]">AI 协作中心</h2>
              <button
                onClick={() => void copyAiContext()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-hover)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[11px] border border-white/[0.08] transition-colors duration-150 cursor-pointer"
              >
                <ClipboardCopy className="w-3 h-3 text-[var(--text-secondary)]" />
                <span>复制上下文</span>
              </button>
            </div>

            <div>
              <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                画面与时间轴批注 ({annotations.length})
              </div>
              <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
                {annotations.map((ann) => (
                  <div
                    key={ann.id}
                    className={`py-2 text-[12px] ${ann.status === 'resolved' ? 'opacity-50' : ''} ${
                      deletingAnnIds.has(ann.id) ? 'vc-curved-deleting' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <button
                        onClick={() => ann.time !== undefined && setPlayhead(ann.time)}
                        className="text-[11px] text-[var(--accent)] tabular-nums hover:underline cursor-pointer"
                      >
                        {(ann.time ?? 0).toFixed(2)}s
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => void toggleAnnotationStatus(ann)}
                          title="标记已处理"
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleCurvedDeleteAnnotation(ann.id)}
                          title="删除批注"
                          className="text-[var(--text-secondary)] hover:text-[var(--error)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[var(--text-primary)] leading-snug">{ann.note}</div>
                  </div>
                ))}
                {annotations.length === 0 && (
                  <div className="text-[11px] text-[var(--text-muted)] py-2.5">暂无批注，点击监视器「指点 AI」添加</div>
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                逐镜施工单 ({shotbook.length})
              </div>
              <div className="space-y-1.5">
                {orderedShotbook.map((item, idx) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-vlogcut-shotbook', item.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragShotId(item.id);
                    }}
                    onDragOver={(e) => {
                      if (!dragShotId) return;
                      e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const movingId = dragShotId || e.dataTransfer.getData('application/x-vlogcut-shotbook');
                      setDragShotId(null);
                      if (!movingId || movingId === item.id || !project) return;
                      const base = shotbookOrder.length === shotbook.length ? [...shotbookOrder] : shotbook.map((s) => s.id);
                      const from = base.indexOf(movingId);
                      const to = base.indexOf(item.id);
                      if (from === -1 || to === -1 || from === to) return;
                      const [moved] = base.splice(from, 1);
                      base.splice(to, 0, moved);
                      const map = new Map(shotbook.map((s) => [s.id, s]));
                      const reordered = base.map((id, i) => ({ ...map.get(id)!, index: i + 1 }));
                      setShotbookOrder(base);
                      void fetch(`/api/projects/${encodeURIComponent(project.id)}/shotbook`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ shotbook: reordered, source: 'human' }),
                      }).then((r) => {
                        if (r.ok) showToast('已保存分镜施工单顺序');
                        else showToast('保存分镜顺序失败', 'red');
                      }).catch(() => showToast('保存分镜顺序失败', 'red'));
                    }}
                    onDragEnd={() => setDragShotId(null)}
                    style={{ transition: 'transform 180ms var(--vc-spring), opacity 180ms var(--vc-spring)' }}
                    className={`p-2 rounded-lg bg-[var(--bg-elevated)] border border-white/[0.06] text-[11px] space-y-1 ${
                      dragShotId === item.id ? 'opacity-65 scale-[0.98] ring-1 ring-[var(--accent)]/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-[var(--text-primary)] tabular-nums inline-flex items-center gap-1">
                        <GripVertical className="w-3 h-3 text-[var(--text-muted)] cursor-grab shrink-0" />
                        <span>
                          #{idx + 1} · {item.start.toFixed(1)}s–{item.end.toFixed(1)}s
                        </span>
                      </span>
                      <select
                        value={item.gateStatus}
                        onChange={(e) =>
                          void updateShotbookGate(
                            item.id,
                            e.target.value as 'gate1-metaphor' | 'gate2-still' | 'gate3-approved' | 'applied'
                          )
                        }
                        className="bg-[var(--bg-panel)] border border-white/[0.1] rounded px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                      >
                        <option value="gate1-metaphor">Gate1 隐喻</option>
                        <option value="gate2-still">Gate2 静帧</option>
                        <option value="gate3-approved">Gate3 通过</option>
                        <option value="applied">已上轨</option>
                      </select>
                    </div>
                    <div className="text-[var(--text-primary)]">{item.scriptLine}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{item.visualIdea}</div>
                  </div>
                ))}
                {shotbook.length === 0 && (
                  <div className="text-[11px] text-[var(--text-muted)]">套用 Vlog 模板后自动生成</div>
                )}
              </div>
            </div>

            {qaReviews.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">质检对比日志</div>
                <div className="space-y-1.5">
                  {qaReviews.slice(0, 5).map((q) => (
                    <div key={q.id} className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-white/[0.06] text-[11px]">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--text-primary)] font-medium">v{q.version} · {q.reviewer}</span>
                        <span className={q.passed ? 'text-[var(--ready)]' : 'text-[var(--warn)]'}>
                          {q.passed ? '通过' : '需迭代'}
                        </span>
                      </div>
                      <div className="text-[var(--text-secondary)] mt-0.5">{q.scoreNotes}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">协同记录</div>
              <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                {activity.slice(0, 12).map((item) => (
                  <div key={item.id} className="py-2 text-[11px]">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mb-0.5">
                      <span className="uppercase font-medium text-[var(--text-secondary)]">{item.source}</span>
                      <span className="tabular-nums">{new Date(item.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <div className="text-[var(--text-primary)]">{item.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
