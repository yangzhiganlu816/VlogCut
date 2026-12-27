import { SpeedRamp } from './SpeedRamp';
import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Diamond,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import {
  formatTimecode, getProjectDuration, evaluateClipTransformAt,
  type Clip,
  type KeyframeEasing,
  type KeyframePoint,
} from '../types';
import { BezierCurveEditor } from './BezierCurveEditor';
import { AnimatedDisclosure, RippleSwitch, SpringSnapSlider } from './InteractionPrimitives';

type InspectorTab = 'basic' | 'audio' | 'color' | 'text' | 'overrides';

export const InspectorPanel: React.FC = () => {
  const {
    project,
    selectedClipId,
    selectedClipIds,
    playhead,
    filterPresets,
    luts,
    uploadLutFiles,
    setPlayhead,
    setSelectedClips,
    copySelectedClip,
    deleteSelectedClips,
    batchUpdateClips,
    runOp,
    previewAndCommitClip,
    saveProjectLocal,
  } = useEditorStore();
  const lutUploadRef = React.useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<InspectorTab>('basic');
  const [jumpCutLoading, setJumpCutLoading] = useState(false);
  const [bulkVolPreview, setBulkVolPreview] = useState<number | null>(null);
  const projectNameOnFocusRef = React.useRef<string | null>(null);
  const mediaFiles = useEditorStore((s) => s.mediaFiles);

  React.useEffect(() => {
    setBulkVolPreview(null);
  }, [selectedClipIds.join(',')]);

  const selected = useMemo(() => {
    if (!project || !selectedClipId) return null;
    for (const track of project.tracks) {
      const clip = track.clips.find((c) => c.id === selectedClipId);
      if (clip) return { track, clip };
    }
    return null;
  }, [project, selectedClipId]);

  const patchClip = (patch: Partial<Clip>, immediate = false) => {
    if (!selected || selected.track.locked) return;
    previewAndCommitClip(selected.clip.id, patch, immediate ? 0 : 240);
  };

  const handleJumpCut = async () => {
    if (!selected || selected.track.locked) return;
    setJumpCutLoading(true);
    try {
      await runOp({
        type: 'auto_jumpcut',
        clipId: selected.clip.id,
        noiseDb: -32,
        minSilence: 0.42,
      });
    } finally {
      setJumpCutLoading(false);
    }
  };

  if (!project) {
    return <aside className="w-[288px] bg-[var(--bg-elevated)] border-l border-white/[0.08] shrink-0" />;
  }

  if (selectedClipIds.length > 1) {
    const idSet = new Set(selectedClipIds);
    const batchClips: Clip[] = [];
    const unlockedIds: string[] = [];
    const unlockedVisualIds: string[] = [];
    for (const t of project.tracks) {
      for (const c of t.clips) {
        if (idSet.has(c.id)) {
          batchClips.push(c);
          if (!t.locked) {
            unlockedIds.push(c.id);
            if (c.type === 'video' || c.type === 'image' || c.type === 'adjustment') unlockedVisualIds.push(c.id);
          }
        }
      }
    }
    const noUnlocked = unlockedIds.length === 0;
    const allMuted = batchClips.length > 0 && batchClips.every((c) => c.muted);
    const allDisabled = batchClips.length > 0 && batchClips.every((c) => c.disabled);
    const avgVol =
      batchClips.length > 0
        ? batchClips.reduce((acc, c) => acc + c.volume, 0) / batchClips.length
        : 1;

    return (
      <aside className="w-[288px] bg-[var(--bg-elevated)] border-l border-white/[0.08] flex flex-col shrink-0 select-none overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-semibold text-[var(--text-primary)]">
              批量编辑 ({batchClips.length} 个片段)
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">支持时间轴整体拖拽与同步批量操作</div>
          </div>
          <button
            onClick={() => setSelectedClips([])}
            className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer shrink-0"
          >
            取消
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-[12px]">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => copySelectedClip()}
              className="py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-primary)] text-[11px] cursor-pointer"
            >
              批量复制 (Ctrl+C)
            </button>
            <button
              disabled={noUnlocked}
              onClick={() =>
                void batchUpdateClips(
                  unlockedIds,
                  { muted: !allMuted },
                  `${!allMuted ? '批量静音' : '批量取消静音'} ${unlockedIds.length} 个片段`
                )
              }
              className="py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 border border-white/[0.08] text-[var(--text-primary)] text-[11px] cursor-pointer"
            >
              {allMuted ? '批量取消静音' : '批量静音'}
            </button>
            <button
              disabled={noUnlocked}
              onClick={() =>
                void batchUpdateClips(
                  unlockedIds,
                  { disabled: !allDisabled },
                  `${!allDisabled ? '批量停用' : '批量启用'} ${unlockedIds.length} 个片段`
                )
              }
              className="py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 border border-white/[0.08] text-[var(--text-primary)] text-[11px] cursor-pointer"
            >
              {allDisabled ? '批量启用片段' : '批量停用片段'}
            </button>
            <button
              disabled={noUnlocked}
              onClick={() => void deleteSelectedClips()}
              className="py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--error)] disabled:opacity-40 border border-[var(--border-control)] text-[var(--text-primary)] hover:text-white text-[11px] transition-colors cursor-pointer"
            >
              批量删除 (Del)
            </button>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
            <div className="flex justify-between text-[11px]">
              <span className="text-[var(--text-secondary)]">统一音量（&gt;100% 仅导出）</span>
              <span className="text-[var(--text-primary)] tabular-nums">
                {Math.round((bulkVolPreview ?? avgVol) * 100)}%
              </span>
            </div>
            <SpringSnapSlider
              ariaLabel="统一音量"
              disabled={noUnlocked}
              min={0}
              max={2}
              step={0.05}
              defaultValue={1}
              detents={[0, 1]}
              value={bulkVolPreview ?? avgVol}
              onChange={(v) => setBulkVolPreview(v)}
              onCommit={(v) => {
                setBulkVolPreview(null);
                void batchUpdateClips(
                  unlockedIds,
                  { volume: v },
                  `已统一设置 ${unlockedIds.length} 个片段音量`
                );
              }}
            />
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">批量套用滤镜</div>
            <div className="grid grid-cols-2 gap-1.5">
              {filterPresets.map((p) => (
                <button
                  key={p.id}
                  disabled={unlockedVisualIds.length === 0}
                  onClick={() =>
                    void runOp({
                      type: 'batch_edit',
                      ops: unlockedVisualIds.map((clipId) => ({
                        op: 'apply_color_preset',
                        clipId,
                        presetId: p.id,
                      })),
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg text-[11px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 border border-white/[0.06] text-[var(--text-primary)] text-left transition-colors cursor-pointer"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">批量胶片颗粒</span>
              <div className="flex gap-1.5">
                <button
                  disabled={unlockedVisualIds.length === 0}
                  onClick={() =>
                    void batchUpdateClips(
                      unlockedVisualIds,
                      { filter: { grain: 0.25 } },
                      `已为 ${unlockedVisualIds.length} 个片段开启胶片颗粒`
                    )
                  }
                  className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--accent)] disabled:opacity-40 text-[11px] text-[var(--text-primary)] hover:text-[var(--on-action)] cursor-pointer"
                >
                  开启 (25%)
                </button>
                <button
                  disabled={unlockedVisualIds.length === 0}
                  onClick={() =>
                    void batchUpdateClips(
                      unlockedVisualIds,
                      { filter: { grain: 0 } },
                      `已关闭 ${unlockedVisualIds.length} 个片段胶片颗粒`
                    )
                  }
                  className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  关闭
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1 pt-2 border-t border-white/[0.06]">
            <div className="text-[11px] text-[var(--text-muted)]">已选片段列表（点击可取消勾选）</div>
            <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {batchClips.map((c, idx) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedClips(selectedClipIds.filter((id) => id !== c.id))}
                  style={{ ['--stagger-idx' as string]: Math.min(idx, 12) }}
                  className="vc-stagger-item w-full py-1.5 flex items-center justify-between text-[11px] gap-2 hover:bg-white/[0.04] rounded px-1 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="w-3.5 h-3.5 rounded bg-[var(--accent)] text-white flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5" strokeWidth={2.5} />
                    </span>
                    <span className="truncate text-[var(--text-primary)]">{c.name}</span>
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                    {c.at.toFixed(1)}s
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  if (!selected) {
    const tracks=project.tracks.filter(t=>t.clips.length);
    const duration=getProjectDuration(project);
    return (
      <aside className="w-[288px] bg-[var(--bg-elevated)] border-l border-white/[0.08] project-inspector p-4 flex flex-col gap-4 shrink-0 select-none">
        <div className="text-[12px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span>项目属性</span>
        </div>
        <div className="space-y-3.5 text-[12px]">
          <div>
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">项目名称</label>
            <input
              value={project.name}
              onFocus={() => { projectNameOnFocusRef.current = project.name; }}
              onChange={(e) =>
                useEditorStore.setState({ project: { ...project, name: e.target.value } })
              }
              onBlur={() => {
                const latest = useEditorStore.getState().project;
                const prev = projectNameOnFocusRef.current;
                projectNameOnFocusRef.current = null;
                if (latest && prev !== null && latest.name.trim() && latest.name !== prev) {
                  void saveProjectLocal({ ...latest, name: latest.name.trim() }, '重命名项目');
                } else if (latest && prev !== null && !latest.name.trim()) {
                  useEditorStore.setState({ project: { ...latest, name: prev } });
                }
              }}
              className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-[var(--bg-elevated)] rounded-xl p-2.5 border border-white/[0.06]">
              <div className="text-[11px] text-[var(--text-secondary)]">分辨率</div>
              <div className="font-medium text-[var(--text-primary)] tabular-nums mt-0.5">
                {project.width} × {project.height}
              </div>
            </div>
            <div className="bg-[var(--bg-elevated)] rounded-xl p-2.5 border border-white/[0.06]">
              <div className="text-[11px] text-[var(--text-secondary)]">帧率</div>
              <div className="font-medium text-[var(--text-primary)] tabular-nums mt-0.5">{project.fps} fps</div>
            </div>
          </div>
          <div className="project-summary"><span>总时长</span><strong>{formatTimecode(duration,project.fps)}</strong></div>
          <section className="track-overview">
            <h3>轨道概览 <span>{tracks.length}</span></h3>
            {tracks.map(t=>{
              const first=t.clips.reduce((a,b)=>a.at<=b.at?a:b);
              return <button key={t.id} title={`定位到 ${t.name} 的首个片段`} onClick={()=>{const state=useEditorStore.getState();state.setIsPlaying(false);setPlayhead(first.at);state.setSelectedClip(first.id,t.id)}}>
                <i data-kind={first.type}/><span>{t.name}</span><small>{t.clips.length} 个片段</small><ChevronRight size={13}/>
              </button>
            })}
          </section>
          <p className="inspector-hint">{tracks.length?'选择轨道可定位首个片段，或在时间轴中选择片段编辑。':'从左侧导入素材，拖至时间轴开始剪辑。'}</p>
        </div>
      </aside>
    );
  }

  const { clip, track } = selected;
  const ordered = [...track.clips].sort((a,b) => a.at - b.at);
  const following = ordered[ordered.indexOf(clip) + 1];
  const gapMs = following ? Math.round((following.at - clip.at - clip.duration) * 1000) : 0;
  const isText = clip.type === 'text' || clip.type === 'subtitle';
  const isAudioOnly = clip.type === 'audio';
  const isScene = clip.type === 'scene';

  const localT = Number(Math.max(0, Math.min(clip.duration, playhead - clip.at)).toFixed(3));
  const sortedKeyframes = [...(clip.keyframes ?? [])].sort((a, b) => a.time - b.time);
  const activeKeyframe =
    sortedKeyframes.find((k) => Math.abs(k.time - localT) <= 0.04) ?? null;
  const prevKeyframe = [...sortedKeyframes].reverse().find((k) => k.time < localT - 0.04) ?? null;
  const nextKeyframe = sortedKeyframes.find((k) => k.time > localT + 0.04) ?? null;
  const evaluated = evaluateClipTransformAt(clip, localT);

  const upsertKeyframeLocal = (
    override: Partial<Omit<KeyframePoint, 'id' | 'time'>> & { time?: number },
    immediate = false
  ) => {
    const t = Number(Math.max(0, Math.min(clip.duration, override.time ?? localT)).toFixed(3));
    const list = [...(clip.keyframes ?? [])];
    const idx = list.findIndex((k) => Math.abs(k.time - t) <= 0.04);
    const prev = idx >= 0 ? list[idx] : undefined;
    const pt: KeyframePoint = {
      id: prev?.id ?? `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      time: t,
      scale: Number(Math.max(0.1, Math.min(4, override.scale ?? prev?.scale ?? evaluated.scale)).toFixed(3)),
      left: Math.round(override.left ?? prev?.left ?? evaluated.baseLeft),
      top: Math.round(override.top ?? prev?.top ?? evaluated.baseTop),
      rotate: Number((override.rotate ?? prev?.rotate ?? evaluated.rotate).toFixed(1)),
      opacity: Number(Math.max(0, Math.min(1, override.opacity ?? prev?.opacity ?? evaluated.opacity)).toFixed(3)),
      easing: override.easing ?? prev?.easing ?? 'ease-out',
      bezier: override.bezier ?? prev?.bezier,
    };
    if (idx >= 0) list[idx] = pt;
    else list.push(pt);
    list.sort((a, b) => a.time - b.time);
    patchClip({ keyframes: list }, immediate);
  };

  const applyQuickMotionPreset = (kind: 'ken-burns' | 'pop-in' | 'pan-right') => {
    const dur = Math.max(0.4, clip.duration);
    const endT = Number(dur.toFixed(3));
    let kfs: KeyframePoint[];
    if (kind === 'ken-burns') {
      kfs = [
        {
          id: `kf-${Date.now().toString(36)}-a`,
          time: 0,
          scale: 1,
          left: clip.transform.left,
          top: clip.transform.top,
          rotate: clip.transform.rotate,
          opacity: 1,
          easing: 'ease-out',
          bezier: [0.16, 1, 0.3, 1],
        },
        {
          id: `kf-${Date.now().toString(36)}-b`,
          time: endT,
          scale: 1.14,
          left: clip.transform.left,
          top: clip.transform.top,
          rotate: clip.transform.rotate,
          opacity: 1,
          easing: 'ease-out',
          bezier: [0.16, 1, 0.3, 1],
        },
      ];
    } else if (kind === 'pop-in') {
      const popT = Number(Math.min(0.65, dur * 0.45).toFixed(3));
      kfs = [
        {
          id: `kf-${Date.now().toString(36)}-a`,
          time: 0,
          scale: 0.84,
          left: clip.transform.left,
          top: clip.transform.top + 18,
          rotate: clip.transform.rotate,
          opacity: 0.15,
          easing: 'cubic-bezier',
          bezier: [0.34, 1.35, 0.64, 1],
        },
        {
          id: `kf-${Date.now().toString(36)}-b`,
          time: popT,
          scale: 1,
          left: clip.transform.left,
          top: clip.transform.top,
          rotate: clip.transform.rotate,
          opacity: 1,
          easing: 'ease-out',
          bezier: [0.16, 1, 0.3, 1],
        },
      ];
    } else {
      kfs = [
        {
          id: `kf-${Date.now().toString(36)}-a`,
          time: 0,
          scale: 1.12,
          left: clip.transform.left - 36,
          top: clip.transform.top,
          rotate: clip.transform.rotate,
          opacity: 1,
          easing: 'ease-in-out',
          bezier: [0.42, 0, 0.58, 1],
        },
        {
          id: `kf-${Date.now().toString(36)}-b`,
          time: endT,
          scale: 1.12,
          left: clip.transform.left + 36,
          top: clip.transform.top,
          rotate: clip.transform.rotate,
          opacity: 1,
          easing: 'ease-in-out',
          bezier: [0.42, 0, 0.58, 1],
        },
      ];
    }
    patchClip({ keyframes: kfs }, true);
  };

  const availableTabs: Array<{ id: InspectorTab; label: string }> = [
    ...(isText ? [{ id: 'text' as const, label: '文本' }] : []),
    ...(!isAudioOnly && clip.type !== 'adjustment' ? [{ id: 'basic' as const, label: '画面' }] : []),
    ...(clip.type === 'video' || clip.type === 'audio' ? [{ id: 'audio' as const, label: '音频' }] : []),
    ...(!isAudioOnly && !isText ? [{ id: 'color' as const, label: '调色' }] : []),
    ...(isScene ? [{ id: 'overrides' as const, label: 'Overrides' }] : []),
  ];

  const activeTab = availableTabs.some((t) => t.id === tab) ? tab : availableTabs[0]?.id ?? 'basic';

  return (
    <aside className="w-[288px] bg-[var(--bg-elevated)] border-l border-white/[0.08] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Clip Header */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[var(--text-primary)] truncate">{clip.name}</div>
          <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
            {track.name} · {clip.at.toFixed(2)}s – {(clip.at + clip.duration).toFixed(2)}s
          </div>
        </div>
        {clip.overrides && clip.overrides.length > 0 && (
          <span
            title="OpenFilm 非破坏性 Override：AI 重写代码时将保留你的人工修改"
            className="flex items-center gap-1 text-[var(--text-secondary)] text-[11px] shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>已保护</span>
          </span>
        )}
      </div>

      {/* macOS Segmented Tab Strip */}
      <div className="px-3 py-2 border-b border-white/[0.08]">
        <div className="flex bg-[var(--bg-panel)] p-0.5 rounded-lg border border-white/[0.08]">
          {availableTabs.map((t) => (
            <button
              key={t.id} aria-pressed={activeTab===t.id}
              onClick={() => setTab(t.id)}
              className={`flex-1 py-1 text-[11px] rounded-md transition-colors duration-150 cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5 text-[12px]">
        {track.locked && (
          <div className="mb-3 px-2.5 py-1.5 rounded-lg bg-[var(--bg-panel)] border border-[var(--warn)]/50 text-[11px] text-[var(--warn)]">
            当前轨道已锁定，解锁后可修改属性。
          </div>
        )}
        <fieldset disabled={track.locked} className={`space-y-4 min-w-0 border-0 p-0 m-0 ${track.locked ? 'opacity-65' : ''}`}>
        {activeTab === 'basic' && (
          <>
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">时间与时长</div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">起始时间 (秒)</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={Number(clip.at.toFixed(2))}
                    onChange={(e) => patchClip({ at: Math.max(0, Number(e.target.value) || 0) })}
                    className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">持续时长 (秒)</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0.1}
                    value={Number(clip.duration.toFixed(2))}
                    onChange={(e) => patchClip({ duration: Math.max(0.1, Number(e.target.value) || 0.5) })}
                    className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>
              {!isText && !isScene && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">源入点 (秒)</span>
                    <input
                      type="number"
                      aria-label="源入点 (秒)"
                      step={0.1}
                      min={0}
                      max={Math.max(0, Number((clip.outPoint - 0.1).toFixed(2)))}
                      value={Number(clip.inPoint.toFixed(2))}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(clip.outPoint - 0.05, Number(e.target.value) || 0));
                        patchClip({ inPoint: Number(val.toFixed(3)) }, true);
                      }}
                      className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">源出点 (秒)</span>
                    <input
                      type="number"
                      aria-label="源出点 (秒)"
                      step={0.1}
                      min={Number((clip.inPoint + 0.1).toFixed(2))}
                      value={Number(clip.outPoint.toFixed(2))}
                      onChange={(e) => {
                        const val = Math.max(clip.inPoint + 0.05, Number(e.target.value) || clip.inPoint + 0.1);
                        patchClip({ outPoint: Number(val.toFixed(3)) }, true);
                      }}
                      className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">位置与尺寸</span>
                {sortedKeyframes.length > 0 && (
                  <span className="text-[11px] text-[var(--accent)] tabular-nums">
                    关键帧驱动 · {localT.toFixed(2)}s
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['left', 'X', evaluated.baseLeft],
                    ['top', 'Y', evaluated.baseTop],
                    ['width', '宽', clip.transform.width],
                    ['height', '高', clip.transform.height],
                  ] as const
                ).map(([field, label, displayVal]) => (
                  <label key={field} className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
                    <input
                      type="number"
                      value={Math.round(displayVal)}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        const val = field === 'width' || field === 'height' ? Math.max(2, raw) : raw;
                        if (sortedKeyframes.length > 0 && (field === 'left' || field === 'top')) {
                          upsertKeyframeLocal({ [field]: val });
                        } else {
                          patchClip({
                            transform: { ...clip.transform, [field]: val },
                          });
                        }
                      }}
                      className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
              <div className="flex justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">缩放比例 (Scale)</span>
                <span className="text-[var(--text-primary)] tabular-nums">
                  {Math.round(evaluated.scale * 100)}%
                </span>
              </div>
              <SpringSnapSlider
                ariaLabel="缩放比例"
                disabled={track.locked || sortedKeyframes.length === 0}
                min={0.2}
                max={3}
                step={0.02}
                defaultValue={1}
                detents={[1]}
                value={evaluated.scale}
                onChange={(v) => { if (sortedKeyframes.length > 0) upsertKeyframeLocal({ scale: v }); }}
                onCommit={(v) => { if (sortedKeyframes.length > 0) upsertKeyframeLocal({ scale: v }, true); }}
              />
              {sortedKeyframes.length === 0 && (
                <div className="text-[10px] text-[var(--text-muted)]">先点下方「打关键帧」即可按时间缩放，或直接调整宽高。</div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">不透明度</span>
                <span className="text-[var(--text-primary)] tabular-nums">
                  {Math.round(evaluated.opacity * 100)}%
                </span>
              </div>
              <SpringSnapSlider
                ariaLabel="不透明度"
                disabled={track.locked}
                min={0}
                max={1}
                step={0.02}
                defaultValue={1}
                detents={[0, 0.5, 1]}
                value={evaluated.opacity}
                onChange={(v) => {
                  if (sortedKeyframes.length > 0) upsertKeyframeLocal({ opacity: v });
                  else patchClip({ transform: { ...clip.transform, opacity: v } });
                }}
                onCommit={(v) => {
                  if (sortedKeyframes.length > 0) upsertKeyframeLocal({ opacity: v }, true);
                  else patchClip({ transform: { ...clip.transform, opacity: v } }, true);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">旋转角度</span>
                <span className="text-[var(--text-primary)] tabular-nums">{Math.round(evaluated.rotate)}°</span>
              </div>
              <SpringSnapSlider
                ariaLabel="旋转角度"
                disabled={track.locked}
                min={-180}
                max={180}
                step={1}
                defaultValue={0}
                detents={[-90, 0, 90]}
                value={evaluated.rotate}
                onChange={(v) => {
                  if (sortedKeyframes.length > 0) upsertKeyframeLocal({ rotate: v });
                  else patchClip({ transform: { ...clip.transform, rotate: v } });
                }}
                onCommit={(v) => {
                  if (sortedKeyframes.length > 0) upsertKeyframeLocal({ rotate: v }, true);
                  else patchClip({ transform: { ...clip.transform, rotate: v } }, true);
                }}
              />
            </div>

            {/* Keyframe Curve Panel (Jianying Diamond + Interactive Cubic-Bezier Editor) */}
            <div className="space-y-2.5 pt-3 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                  <Diamond className="w-3 h-3 text-[var(--accent)]" />
                  <span>关键帧曲线 ({sortedKeyframes.length})</span>
                </div>
                <div className="flex items-center gap-0.5">
                  <button
                    disabled={!prevKeyframe}
                    onClick={() => prevKeyframe && setPlayhead(clip.at + prevKeyframe.time)}
                    title="跳到上一个关键帧"
                    className="p-1 rounded hover:bg-white/[0.07] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => upsertKeyframeLocal({}, true)}
                    title={activeKeyframe ? '更新当前播放头关键帧' : '在当前播放头打关键帧'}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors duration-150 cursor-pointer ${
                      activeKeyframe
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--bg-hover)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-white/[0.08]'
                    }`}
                  >
                    <Diamond className="w-2.5 h-2.5" />
                    <span>{activeKeyframe ? '已打点' : '打关键帧'}</span>
                  </button>
                  <button
                    disabled={!nextKeyframe}
                    onClick={() => nextKeyframe && setPlayhead(clip.at + nextKeyframe.time)}
                    title="跳到下一个关键帧"
                    className="p-1 rounded hover:bg-white/[0.07] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {sortedKeyframes.length > 0 && (
                    <button
                      onClick={() => {
                        if (!activeKeyframe && !window.confirm(`确定清空全部 ${sortedKeyframes.length} 个关键帧？`)) return;
                        void runOp({
                          type: 'delete_keyframe',
                          clipId: clip.id,
                          keyframeId: activeKeyframe ? activeKeyframe.id : '*',
                        });
                      }}
                      title={activeKeyframe ? '删除当前关键帧' : '清空全部关键帧'}
                      className="p-1 rounded hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--error)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* 1-Click Quick Keyframe Motion Presets */}
              <div className="grid grid-cols-3 gap-1">
                <button
                  onClick={() => applyQuickMotionPreset('ken-burns')}
                  className="py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] text-[11px] text-[var(--text-primary)] cursor-pointer"
                >
                  缓慢推进
                </button>
                <button
                  onClick={() => applyQuickMotionPreset('pop-in')}
                  className="py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] text-[11px] text-[var(--text-primary)] cursor-pointer"
                >
                  弹性缩放
                </button>
                <button
                  onClick={() => applyQuickMotionPreset('pan-right')}
                  className="py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.06] text-[11px] text-[var(--text-primary)] cursor-pointer"
                >
                  平滑推镜
                </button>
              </div>

              {sortedKeyframes.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-1">
                    {sortedKeyframes.map((kf) => {
                      const isCur = activeKeyframe?.id === kf.id;
                      return (
                        <button
                          key={kf.id}
                          onClick={() => setPlayhead(clip.at + kf.time)}
                          className={`px-2 py-0.5 rounded-md text-[11px] tabular-nums border transition-colors cursor-pointer ${
                            isCur
                              ? 'bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--text-primary)] font-medium'
                              : 'bg-[var(--bg-panel)] border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {kf.time.toFixed(2)}s · {Math.round(kf.scale * 100)}%
                        </button>
                      );
                    })}
                  </div>

                  <BezierCurveEditor
                    easing={(activeKeyframe ?? sortedKeyframes[0]).easing}
                    bezier={(activeKeyframe ?? sortedKeyframes[0]).bezier}
                    onChange={(nextEasing: KeyframeEasing, nextBezier: [number, number, number, number], commit) => {
                      const targetKf = activeKeyframe ?? sortedKeyframes[0];
                      upsertKeyframeLocal(
                        { time: targetKf.time, easing: nextEasing, bezier: nextBezier },
                        Boolean(commit)
                      );
                    }}
                  />
                </>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <div className="flex justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">播放倍速 · 保持音调</span> 
                <span className="text-[var(--text-primary)] tabular-nums">{clip.speed.toFixed(2)}x</span>
              </div>
              <SpringSnapSlider
                ariaLabel="播放倍速"
                min={0.25}
                max={4}
                step={0.05}
                defaultValue={1}
                detents={[0.5, 1, 1.5, 2]}
                value={clip.speed}
                onChange={(v) => patchClip({ speed: v })}
                onCommit={(v) => patchClip({ speed: v }, true)}
              />
              <div className="grid grid-cols-5 bg-[var(--bg-panel)] p-0.5 rounded-lg border border-white/[0.08]">
                {[0.5, 1, 1.25, 1.5, 2].map ((sp) => (
                  <button
                    key={sp}
                    onClick={() => patchClip({ speed: sp }, true)}
                    className={`py-1 rounded-md text-[11px] tabular-nums transition-colors duration-150 cursor-pointer ${
                      Math.abs(clip.speed - sp) < 0.01
                        ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {sp}x
                  </button>
                ))}
              </div>
              {clip.type === 'video' && <SpeedRamp key={clip.id} apply={speeds => void runOp({type:'batch_edit', ops:[{op:'speed_ramp',clipId:clip.id,speeds}]})} />}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
              <span className="text-[11px] text-[var(--text-secondary)]">画面填充</span>
              <select
                value={clip.transform.objectFit}
                onChange={(e) =>
                  patchClip(
                    {
                      transform: {
                        ...clip.transform,
                        objectFit: e.target.value as 'contain' | 'cover' | 'fill',
                      },
                    },
                    true
                  )
                }
                className="bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)]"
              >
                <option value="contain">完整适应</option>
                <option value="cover">铺满裁剪</option>
                <option value="fill">拉伸填充</option>
              </select>
            </div>

            <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
              <div className="text-[11px] text-[var(--text-secondary)]">口播构图调度</div>
              <div className="grid grid-cols-3 bg-[var(--bg-panel)] p-0.5 rounded-lg border border-white/[0.08]">
                {(
                  [
                    ['fullscreen', '全屏'],
                    ['pip-bottom-right', '右下小窗'],
                    ['pip-bottom-left', '左下小窗'],
                  ] as const
                ).map(([mode, label]) => {
                  const isFull =
                    Math.abs(clip.transform.left) <= 2 &&
                    Math.abs(clip.transform.top) <= 2 &&
                    Math.abs(clip.transform.width - project.width) <= 2 &&
                    Math.abs(clip.transform.height - project.height) <= 2;
                  const pipW = Math.round(project.width * 0.34);
                  const pipH = Math.round(project.height * 0.34);
                  const margin = Math.round(Math.min(project.width, project.height) * 0.04);
                  const isPipLeft =
                    !isFull &&
                    Math.abs(clip.transform.width - pipW) <= 12 &&
                    Math.abs(clip.transform.height - pipH) <= 12 &&
                    Math.abs(clip.transform.left - margin) <= 16 &&
                    Math.abs(clip.transform.top - (project.height - pipH - margin)) <= 16;
                  const isPipRight =
                    !isFull &&
                    Math.abs(clip.transform.width - pipW) <= 12 &&
                    Math.abs(clip.transform.height - pipH) <= 12 &&
                    Math.abs(clip.transform.left - (project.width - pipW - margin)) <= 16 &&
                    Math.abs(clip.transform.top - (project.height - pipH - margin)) <= 16;
                  const activeMode =
                    (mode === 'fullscreen' && isFull) ||
                    (mode === 'pip-bottom-left' && isPipLeft) ||
                    (mode === 'pip-bottom-right' && isPipRight);
                  return (
                    <button
                      key={mode}
                      onClick={() => void runOp({ type: 'apply_pip_layout', clipId: clip.id, mode })}
                      className={`py-1 rounded-md text-[11px] transition-colors duration-150 cursor-pointer ${
                        activeMode
                          ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <details className="pt-2 border-t border-white/[0.06]" open={Boolean(clip.provenance?.selectId)}>
              <summary className="text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                AI 剪辑决策与来源
              </summary>
              <div className="mt-1.5 space-y-1 text-[11px] text-[var(--text-secondary)]" data-testid="clip-provenance-panel">
                <div>片段 ID：{clip.id}</div>
                <div>源范围：{clip.inPoint.toFixed(2)}s – {clip.outPoint.toFixed(2)}s · 倍速 {clip.speed}x</div>
                {track.kind === 'video' && gapMs > 0 && (
                  <div role="status" className="text-[var(--warn)]">
                    后方空隙 {(gapMs / 1000).toFixed(3)} 秒，可能出现黑场。仅前移本轨后续片段，其他轨道（含音频）不动，请核对同步；不操作则保留。
                    <button disabled={track.locked} className="block underline" onClick={() => void runOp({
                      type: 'close_gap_after', clipId: clip.id, expectedRevision: useEditorStore.getState().revision,
                    })}>闭合本轨此处空隙</button>
                  </div>
                )}
                {clip.provenance?.selectId && <div>精选 ID：{clip.provenance.selectId}</div>}
                {clip.provenance?.assetId && <div>素材 ID：{clip.provenance.assetId}</div>}
                {clip.provenance?.decisionId && <div>决策 ID：{clip.provenance.decisionId}</div>}
                {clip.provenance?.eventId && (
                  <div>事件：{clip.provenance.eventName ?? clip.provenance.eventId} ({clip.provenance.eventId})</div>
                )}
                {clip.provenance?.comparisonGroupId && (
                  <div>比较组：{clip.provenance.comparisonGroupId}</div>
                )}
                {clip.provenance?.role && <div>角色：{clip.provenance.role}</div>}
                {clip.provenance?.reason && <div>依据：{clip.provenance.reason}</div>}
                {clip.shotGroup && <div>镜头组：{clip.shotGroup}</div>}
                {clip.src && <div>来源：{clip.src}</div>}
                {clip.provenance?.alternatives && clip.provenance.alternatives.length > 0 && (
                  <div className="pt-1.5 space-y-1 border-t border-white/[0.06]">
                    <div className="text-[11px] font-medium text-[var(--text-primary)]">
                      替换备选 Take ({clip.provenance.alternatives.length})
                    </div>
                    <select
                      aria-label="替换备选镜头"
                      disabled={track.locked}
                      value=""
                      onChange={(e) => {
                        const altId = e.target.value;
                        const alt = clip.provenance?.alternatives?.find((a) => a.selectId === altId);
                        if (!alt || track.locked) return;
                        if (following && clip.at + (alt.endMs - alt.startMs) / (1000 * clip.speed) > following.at + 0.0005) {
                          useEditorStore.getState().showToast('备选会覆盖下一镜头，请先为它留出空间', 'red');
                          return;
                        }
                        patchClip(
                          {
                            src: alt.sourcePath,
                            name: `${alt.role ?? 'Take'} · ${alt.selectId}`,
                            inPoint: Number((alt.startMs / 1000).toFixed(3)),
                            outPoint: Number((alt.endMs / 1000).toFixed(3)),
                            provenance: {
                              ...clip.provenance,
                              shotId: alt.shotId, decisionId: alt.decisionId, decisionType: alt.decisionType,
                              verificationState: alt.verificationState ?? 'UNVERIFIED', protectedRanges: alt.protectedRanges ?? [],
                              selectId: alt.selectId,
                              assetId: alt.assetId ?? clip.provenance?.assetId,
                              sourceHash: alt.sourceHash ?? clip.provenance?.sourceHash,
                              inMs: alt.startMs,
                              outMs: alt.endMs,
                              role: alt.role ?? clip.provenance?.role,
                              reason: `人工替换为备选 ${alt.selectId}${alt.reason ? ` (${alt.reason})` : ''}`,
                            },
                          },
                          true,
                        );
                      }}
                      className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    >
                      <option value="">选择备选 Take 替换当前片段...</option>
                      {clip.provenance.alternatives.map((alt) => (
                        <option key={alt.selectId} value={alt.selectId}>
                          {alt.selectId} ({(alt.startMs / 1000).toFixed(1)}s–{(alt.endMs / 1000).toFixed(1)}s)
                          {alt.reason ? ` · ${alt.reason.slice(0, 28)}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {!isText && !isScene && mediaFiles.some((m) => m.kind === clip.type) && (
                  <div className="pt-1">
                    <select
                      aria-label="手动替换源素材"
                      disabled={track.locked}
                      value=""
                      onChange={(e) => {
                        const rel = e.target.value;
                        const media = mediaFiles.find((m) => m.relativePath === rel && m.kind === clip.type);
                        if (!media || track.locked) return;
                        const dur = media.duration ?? 0;
                        const neededSrc = clip.duration * clip.speed;
                        const maxOut = dur > 0 ? Math.min(dur, neededSrc) : neededSrc;
                        patchClip(
                          {
                            src: media.relativePath,
                            name: media.name,
                            inPoint: 0,
                            outPoint: Number(Math.max(0.2, maxOut).toFixed(3)),
                          },
                          true,
                        );
                      }}
                      className="w-full bg-[var(--bg-panel)] border border-white/[0.08] rounded-lg px-2 py-1 text-[10px] text-[var(--text-secondary)] focus:outline-none disabled:opacity-45"
                    >
                      <option value="">或从素材库手动替换源...</option>
                      {mediaFiles.filter((m) => m.kind === clip.type).map((m) => (
                        <option key={m.relativePath} value={m.relativePath}>
                          {m.name} ({(m.duration ?? 0).toFixed(1)}s)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="text-[10px] text-[var(--text-muted)]">
                  由 AI 粗剪或局部重剪编译生成的内容可直接在时间轴微调、保护轨道或一键撤销。
                </div>
              </div>
            </details>
          </>
        )}

        {activeTab === 'audio' && (
          <>
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-[var(--text-secondary)]">音量（&gt;100% 仅导出）</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    aria-label="音量百分比"
                    min={0}
                    max={200}
                    step={5}
                    value={Math.round(clip.volume * 100)}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      if (!Number.isFinite(raw)) return;
                      const pct = Math.max(0, Math.min(200, raw));
                      patchClip({ volume: Number((pct / 100).toFixed(2)) });
                    }}
                    className="w-14 bg-[var(--bg-panel)] border border-white/[0.1] rounded px-1.5 py-0.5 text-right text-[var(--text-primary)] tabular-nums"
                  />
                  <span className="text-[var(--text-primary)] tabular-nums">%</span>
                </div>
              </div>
              <SpringSnapSlider
                ariaLabel="音量"
                disabled={track.locked}
                min={0}
                max={2}
                step={0.05}
                defaultValue={1}
                detents={[0, 1]}
                value={clip.volume}
                onChange={(v) => patchClip({ volume: v })}
                onCommit={(v) => patchClip({ volume: v }, true)}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">淡入 (秒)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={Number(clip.duration.toFixed(2))}
                  value={clip.fadeIn ?? 0}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    patchClip({ fadeIn: Number(Math.max(0, Math.min(clip.duration, raw)).toFixed(2)) });
                  }}
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">淡出 (秒)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={Number(clip.duration.toFixed(2))}
                  value={clip.fadeOut ?? 0}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    patchClip({ fadeOut: Number(Math.max(0, Math.min(clip.duration, raw)).toFixed(2)) });
                  }}
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums"
                />
              </label>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-secondary)]">EQ 预设</span>
                <select
                  value={clip.audioEq ?? 'flat'}
                  onChange={(e) => patchClip({ audioEq: e.target.value as Clip['audioEq'] }, true)}
                  className="bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="flat">原声</option>
                  <option value="clear-voice">人声清晰 · 导出</option>
                  <option value="voice-denoise">人声降噪 · 导出</option>
                  <option value="auto-duck">音乐自动闪避人声 · 导出</option>
                  <option value="bgm-duck">背景音压低 · 导出</option>
                  <option value="podcast">播客质感 · 导出</option>
                  <option value="warm-bass">温暖低音 · 导出</option>
                </select>
              </div>
              {clip.audioEq === 'auto-duck' && <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">将对白片段设为人声清晰、人声降噪或播客，导出时音乐会跟随对白音量自动降低。</p>}
            </div>

            {clip.type === 'video' && (
              <button
                onClick={() => void runOp({ type: 'detach_audio', clipId: clip.id })}
                className="w-full py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-primary)] text-[11px] font-medium transition-colors duration-150 cursor-pointer"
              >
                分离音频到独立轨道
              </button>
            )}

            <div className="pt-3 border-t border-white/[0.08] space-y-2">
              <div className="text-[12px] font-medium text-[var(--text-primary)]">智能去气口 (Jump-Cut)</div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                自动检测并裁掉口播中的静音停顿，后续片段自动前移衔接。
              </p>
              <button
                disabled={jumpCutLoading}
                onClick={() => void handleJumpCut()}
                className="w-full py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent)] disabled:opacity-50 text-white font-medium text-[12px] transition-colors duration-150 cursor-pointer"
              >
                {jumpCutLoading ? '正在分析静音...' : '一键智能去气口'}
              </button>
            </div>
          </>
        )}

        {activeTab === 'color' && (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">3D LUT (.cube)</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => lutUploadRef.current?.click()}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--accent)] border border-white/[0.08] text-[11px] text-[var(--text-primary)] hover:text-[var(--on-action)] cursor-pointer"
                  >
                    <Upload className="w-2.5 h-2.5" />
                    <span>导入</span>
                  </button>
                  {clip.filter.lutPath && (
                    <button
                      onClick={() =>
                        void runOp({ type: 'apply_lut', clipId: clip.id, lutPath: '' })
                      }
                      className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                    >
                      清除
                    </button>
                  )}
                </div>
                <input
                  ref={lutUploadRef}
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

              <select
                value={clip.filter.lutPath ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  const found = luts.find((l) => l.relativePath === val);
                  void runOp({
                    type: 'apply_lut',
                    clipId: clip.id,
                    lutPath: val,
                    lutName: found?.name,
                    lutIntensity: clip.filter.lutIntensity ?? 1,
                  });
                }}
                className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="">未使用 .cube LUT</option>
                {clip.filter.lutPath && !luts.some((l) => l.relativePath === clip.filter.lutPath) && (
                  <option value={clip.filter.lutPath}>
                    {clip.filter.lutName ?? clip.filter.lutPath}（文件缺失）
                  </option>
                )}
                {luts.map((lut) => (
                  <option key={lut.relativePath} value={lut.relativePath}>
                    {lut.name} ({lut.relativePath})
                  </option>
                ))}
              </select>

              {clip.filter.lutPath && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-secondary)]">LUT 强度</span>
                    <span className="text-[var(--text-primary)] tabular-nums">
                      {Math.round((clip.filter.lutIntensity ?? 1) * 100)}%
                    </span>
                  </div>
                  <SpringSnapSlider
                    ariaLabel="LUT 强度"
                    min={0}
                    max={1}
                    step={0.02}
                    defaultValue={1}
                    detents={[0, 0.5, 1]}
                    value={clip.filter.lutIntensity ?? 1}
                    onChange={(v) =>
                      patchClip({
                        filter: {
                          ...clip.filter,
                          lutIntensity: v,
                        },
                      })
                    }
                    onCommit={(v) =>
                      patchClip(
                        {
                          filter: {
                            ...clip.filter,
                            lutIntensity: v,
                          },
                        },
                        true
                      )
                    }
                  />
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">胶片颗粒开关 (35mm Grain)</span>
                <RippleSwitch
                  ariaLabel="胶片颗粒开关"
                  checked={(clip.filter.grain ?? 0) > 0.005}
                  onChange={(enabled) =>
                    patchClip(
                      {
                        filter: {
                          ...clip.filter,
                          grain: enabled ? 0.28 : 0,
                        },
                      },
                      true
                    )
                  }
                />
              </div>
              <AnimatedDisclosure open={(clip.filter.grain ?? 0) > 0.005}>
                <div className="space-y-1 pt-0.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-secondary)]">颗粒强度</span>
                    <span className="text-[var(--text-primary)] tabular-nums">
                      {Math.round((clip.filter.grain ?? 0) * 100)}%
                    </span>
                  </div>
                  <SpringSnapSlider
                    ariaLabel="颗粒强度"
                    min={0}
                    max={1}
                    step={0.02}
                    defaultValue={0.28}
                    detents={[0.25, 0.5]}
                    value={clip.filter.grain ?? 0}
                    onChange={(v) =>
                      patchClip({
                        filter: {
                          ...clip.filter,
                          grain: v,
                        },
                      })
                    }
                    onCommit={(v) =>
                      patchClip(
                        {
                          filter: {
                            ...clip.filter,
                            grain: v,
                          },
                        },
                        true
                      )
                    }
                  />
                </div>
              </AnimatedDisclosure>
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">预设滤镜</div>
              <div className="grid grid-cols-2 gap-1.5">
                {filterPresets.map((p) => (
                  <button
                    key={p.id}
                    onClick={() =>
                      void runOp({ type: 'apply_color_preset', clipId: clip.id, presetId: p.id })
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] border text-left transition-colors duration-150 cursor-pointer ${
                      clip.filter.presetId === p.id
                        ? 'bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--text-primary)] font-medium'
                        : 'bg-[var(--bg-elevated)] border-white/[0.06] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              {(
                [
                  ['brightness', '亮度', -0.4, 0.4, 0.02, 0],
                  ['contrast', '对比度', 0.5, 1.8, 0.02, 1],
                  ['saturation', '饱和度', 0, 2.2, 0.02, 1],
                  ['warmth', '色温', -0.8, 0.8, 0.05, 0],
                ] as const
              ).map(([key, label, min, max, step, defVal]) => (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-secondary)]">{label}</span>
                    <span className="text-[var(--text-primary)] tabular-nums">{clip.filter[key].toFixed(2)}</span>
                  </div>
                  <SpringSnapSlider
                    ariaLabel={label}
                    min={min}
                    max={max}
                    step={step}
                    defaultValue={defVal}
                    detents={[defVal]}
                    value={clip.filter[key]}
                    onChange={(v) =>
                      patchClip({
                        filter: {
                          ...clip.filter,
                          presetId: 'custom',
                          [key]: v,
                        },
                      })
                    }
                    onCommit={(v) =>
                      patchClip(
                        {
                          filter: {
                            ...clip.filter,
                            presetId: 'custom',
                            [key]: v,
                          },
                        },
                        true
                      )
                    }
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'text' && clip.text && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">起始时间 (秒)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={Number(clip.at.toFixed(2))}
                  onChange={(e) => patchClip({ at: Math.max(0, Number(e.target.value) || 0) })}
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">持续时长 (秒)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  value={Number(clip.duration.toFixed(2))}
                  onChange={(e) => patchClip({ duration: Math.max(0.1, Number(e.target.value) || 0.5) })}
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
                />
              </label>
            </div>

            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">字幕内容</label>
              <textarea
                rows={3}
                value={clip.text.content}
                onChange={(e) => patchClip({ text: { ...clip.text!, content: e.target.value } })}
                className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg p-2.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">字号 (px)</span>
                <input
                  type="number"
                  min={16}
                  max={200}
                  value={clip.text.fontSize}
                  onChange={(e) =>
                    patchClip({ text: { ...clip.text!, fontSize: Number(e.target.value) || 48 } })
                  }
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">描边宽度</span>
                <input
                  type="number"
                  min={0}
                  max={12}
                  value={clip.text.strokeWidth ?? 3}
                  onChange={(e) =>
                    patchClip({
                      text: { ...clip.text!, strokeWidth: Number(e.target.value) || 0 },
                    })
                  }
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[var(--text-primary)] tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between bg-[var(--bg-elevated)] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] text-[var(--text-primary)]">字体色</span>
                <input
                  type="color"
                  value={
                    /^#[0-9a-f]{6}$/i.test(clip.text.color) ? clip.text.color : '#FFFFFF'
                  }
                  onChange={(e) => patchClip({ text: { ...clip.text!, color: e.target.value } })}
                  className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between bg-[var(--bg-elevated)] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] text-[var(--text-primary)]">描边色</span>
                <input
                  type="color"
                  value={clip.text.strokeColor ?? '#000000'}
                  onChange={(e) =>
                    patchClip({ text: { ...clip.text!, strokeColor: e.target.value } })
                  }
                  className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">双语副行 (英文极简字幕)</span>
                <input
                  value={clip.text.secondaryContent ?? ''}
                  placeholder="可选，如 A quiet walk in the city."
                  onChange={(e) =>
                    patchClip({ text: { ...clip.text!, secondaryContent: e.target.value } })
                  }
                  className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">字幕动效</span>
                  <select
                    value={clip.text.animationStyle ?? 'none'}
                    onChange={(e) =>
                      patchClip({
                        text: {
                          ...clip.text!,
                          animationStyle: e.target.value as 'none' | 'karaoke-pop' | 'editorial-fade',
                        },
                      })
                    }
                    className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)]"
                  >
                    <option value="none">静态无动效</option>
                    <option value="karaoke-pop">逐词高亮</option>
                    <option value="editorial-fade">杂志轻盈淡入</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">字间距 (px)</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={clip.text.letterSpacing ?? 0}
                    onChange={(e) =>
                      patchClip({
                        text: { ...clip.text!, letterSpacing: Number(e.target.value) || 0 },
                      })
                    }
                    className="mt-0.5 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)] tabular-nums"
                  />
                </label>
              </div>

              {clip.text.animationStyle === 'karaoke-pop' && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between bg-[var(--bg-elevated)] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                    <span className="text-[11px] text-[var(--text-primary)]">高亮字色</span>
                    <input
                      type="color"
                      value={clip.text.highlightColor ?? '#FFD60A'}
                      onChange={(e) =>
                        patchClip({ text: { ...clip.text!, highlightColor: e.target.value } })
                      }
                      className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between bg-[var(--bg-elevated)] border border-white/[0.06] rounded-lg px-2.5 py-1.5 gap-1">
                    <span className="text-[11px] text-[var(--text-primary)]">高亮底色</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        value={
                          clip.text.highlightBgColor && /^#[0-9a-f]{6}$/i.test(clip.text.highlightBgColor)
                            ? clip.text.highlightBgColor
                            : '#FFD60A'
                        }
                        onChange={(e) =>
                          patchClip({ text: { ...clip.text!, highlightBgColor: e.target.value } })
                        }
                        className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                      />
                      {clip.text.highlightBgColor && clip.text.highlightBgColor !== 'transparent' && (
                        <button
                          type="button"
                          onClick={() => patchClip({ text: { ...clip.text!, highlightBgColor: 'transparent' } })}
                          className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          title="设为透明无底色"
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </label>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'overrides' && (
          <div className="space-y-3">
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              手动修改的标题和样式会保存在 OpenFilm <code className="text-[var(--text-primary)]">overrides</code> 中，AI 重写场景代码时不会覆盖你的调整。
            </p>
            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">覆盖主标题 (#title)</span>
              <input
                value={clip.overrides?.find((o) => o.at === '#title')?.text ?? ''}
                placeholder="留空使用场景默认标题"
                onChange={(e) => {
                  const val = e.target.value;
                  const existing = clip.overrides?.find((o) => o.at === '#title');
                  const others = (clip.overrides ?? []).filter((o) => o.at !== '#title');
                  const nextOverrides = val
                    ? [...others, { ...(existing ?? { at: '#title' }), text: val }]
                    : existing?.style
                    ? [...others, { at: '#title', style: existing.style }]
                    : others;
                  patchClip({ overrides: nextOverrides });
                }}
                className="mt-1 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">覆盖副标题 (#subtitle)</span>
              <input
                value={clip.overrides?.find((o) => o.at === '#subtitle')?.text ?? ''}
                placeholder="留空使用场景默认副标题"
                onChange={(e) => {
                  const val = e.target.value;
                  const existing = clip.overrides?.find((o) => o.at === '#subtitle');
                  const others = (clip.overrides ?? []).filter((o) => o.at !== '#subtitle');
                  const nextOverrides = val
                    ? [...others, { ...(existing ?? { at: '#subtitle' }), text: val }]
                    : existing?.style
                    ? [...others, { at: '#subtitle', style: existing.style }]
                    : others;
                  patchClip({ overrides: nextOverrides });
                }}
                className="mt-1 w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>
        )}
        </fieldset>
      </div>
    </aside>
  );
};
