import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Camera,
  Clipboard,
  Copy,
  Eye,
  EyeOff,
  Film,
  Flag,
  FoldHorizontal,
  Link2,
  Lock,
  Magnet,
  MapPin,
  MousePointer,
  Music,
  Palette,
  Plus,
  ScanLine,
  Scissors,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { formatTimecode, getProjectDuration, isSubtitlePreset, type Clip, type Track } from '../types';

import {ClipCover} from './MediaCover';
const TRACK_HEADER_W = 212;

export interface DraggedAssetPayload {
  kind: 'media' | 'sfx' | 'shotcard' | 'scene-template' | 'text-preset' | 'filter-preset' | 'lut-file';
  mediaType?: 'video' | 'audio' | 'image' | 'scene';
  name?: string;
  src?: string;
  duration?: number;
  sfxId?: string;
  cardId?: string;
  templateId?: string;
  title?: string;
  subtitle?: string;
  accentColor?: string;
  textPresetId?: string;
  textCategory?: 'subtitle' | 'title';
  textStyle?: Clip['text'];
  filterPresetId?: string;
  lutPath?: string;
  lutName?: string;
}

function isTrackCompatibleWithClip(track: Track, clipType: Clip['type']): boolean {
  if (track.locked) return false;
  if (clipType === 'audio') return track.kind === 'audio' || track.kind === 'any';
  if (clipType === 'text' || clipType === 'subtitle') {
    return track.kind === 'text' || track.kind === 'overlay' || track.kind === 'video' || track.kind === 'any';
  }
  return track.kind === 'video' || track.kind === 'overlay' || track.kind === 'any';
}

function packMainTrackClips(track: Track): void {
  track.clips.sort((a, b) => a.at - b.at);
  let cursor = 0;
  for (const c of track.clips) {
    c.at = Number(cursor.toFixed(3));
    cursor += c.duration;
  }
}

function nearestEdge(start: number, duration: number, targets: number[], limit: number) {
  let target: number | null = null;
  let best = start;
  for (const t of targets) {
    for (const candidate of [t, t - duration]) {
      const distance = Math.abs(candidate - start);
      if (candidate >= 0 && distance < limit) {
        limit = distance;
        target = t;
        best = candidate;
      }
    }
  }
  return { start: best, target };
}

export const Timeline: React.FC = () => {
  const {
    project,
    playhead,
    isPlaying,
    zoom,
    snapEnabled,
    mainTrackMagnet,
    previewAxisEnabled,
    activeTool,
    selectedClipId,
    selectedClipIds,
    clipboardClips,
    copiedGrade,
    waveforms,
    annotations,
    aiCursor,
    setPlayhead,
    setZoom,
    setSnapEnabled,
    setMainTrackMagnet,
    setPreviewAxisEnabled,
    setActiveTool,
    setSelectedClip,
    setSelectedClips,
    toggleSelectedClip,
    selectAllClips,
    setEditingTextClipId,
    copySelectedClip,
    pasteClipAtPlayhead,
    copySelectedGrade,
    pasteGradeToClip,
    deleteSelectedClips,
    batchUpdateClips,
    uploadFiles,
    runOp,
    saveProjectLocal,
    addAnnotation,
    showToast,
  } = useEditorStore();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const tracksContainerRef = useRef<HTMLDivElement | null>(null);

  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [dragHoverTrackId, setDragHoverTrackId] = useState<string | '__new_top__' | null>(null);
  const [trackRippleId, setTrackRippleId] = useState<string | null>(null);
  const [toolbarRippleBtn, setToolbarRippleBtn] = useState<'magnet' | 'snap' | 'axis' | null>(null);
  const [draggingClipIds, setDraggingClipIds] = useState<string[]>([]);

  const rippleTimersRef = useRef<number[]>([]);
  const rulerDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    for (const id of rippleTimersRef.current) window.clearTimeout(id);
    rippleTimersRef.current = [];
    rulerDragCleanupRef.current?.();
  }, []);

  const triggerTrackRipple = (trackId: string) => {
    setTrackRippleId(trackId);
    const id = window.setTimeout(() => {
      setTrackRippleId((prev) => (prev === trackId ? null : prev));
    }, 420);
    rippleTimersRef.current.push(id);
  };

  const triggerToolbarRipple = (btn: 'magnet' | 'snap' | 'axis') => {
    setToolbarRippleBtn(btn);
    const id = window.setTimeout(() => {
      setToolbarRippleBtn((prev) => (prev === btn ? null : prev));
    }, 380);
    rippleTimersRef.current.push(id);
  };
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [assetDropPreview, setAssetDropPreview] = useState<{
    trackId: string;
    time: number;
    label: string;
    targetClipId?: string;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clip?: Clip;
    trackId: string;
    time: number;
  } | null>(null);

  const dragRef = useRef<{
    mode: 'move' | 'trim-left' | 'trim-right';
    clipId: string;
    clipType: Clip['type'];
    origTrackId: string;
    currentTrackId: string;
    startX: number;
    startY: number;
    origAt: number;
    origIn: number;
    origOut: number;
    origDuration: number;
    speed: number;
    moved: boolean;
    createNewTopTrack?: boolean;
    groupItems?: Array<{
      clipId: string;
      trackId: string;
      origAt: number;
      origDuration: number;
    }>;
  } | null>(null);

  const marqueeRef = useRef<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    clickTime: number;
    additive: boolean;
    initialIds: string[];
    active: boolean;
  } | null>(null);

  const keyframeDragRef = useRef<{
    clipId: string;
    keyframeId: string;
    startX: number;
    origTime: number;
    snapTime: number;
    moved: boolean;
  } | null>(null);

  const [viewport, setViewport] = useState({ start: 0, end: 2560 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const start = Math.max(0, Math.floor(el.scrollLeft / 256) * 256 - 512);
      const end = Math.ceil((el.scrollLeft + el.clientWidth) / 256) * 256 + 512;
      setViewport(prev => prev.start === start && prev.end === end ? prev : { start, end });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => { observer.disconnect(); el.removeEventListener('scroll', measure); };
  }, []);
  const layouts = useMemo(() => new Map(project?.tracks.map(track => {
    const sortedClips = [...track.clips].sort((a, b) => a.at - b.at);
    const laneEnds: number[] = [];
    const clipLaneMap = new Map<string, number>();
    for (const c of sortedClips) {
      const start = c.at;
      const end = c.at + Math.max(0.15, c.duration);
      let lane = laneEnds.findIndex((e) => e <= start + 0.01);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      clipLaneMap.set(c.id, lane);
    }
    const laneCount = Math.max(1, laneEnds.length);
    const rowH = laneCount > 1 ? laneCount * 52 + 8 : 58;
    return [track.id, { clipLaneMap, laneCount, rowH }] as const;
  })), [project]);
  const visibleClips = useMemo(() => new Map(project?.tracks.map(track => [track.id, track.clips.filter(c =>
    c.at * zoom <= viewport.end && c.at * zoom + Math.max(18, c.duration * zoom) >= viewport.start)] as const)), [project, viewport, zoom]);
  const scrubbingRef = useRef(false);

  const actualDuration = useMemo(() => getProjectDuration(project), [project]);
  const totalDuration = useMemo(() => Math.max(15, actualDuration + 6), [actualDuration]);
  const timelineWidthPx = Math.max(900, totalDuration * zoom);

  // Locate selected clip + clip currently under playhead (Jianying auto-target)
  const selectedLocated = useMemo(() => {
    if (!project || !selectedClipId) return null;
    for (const track of project.tracks) {
      const clip = track.clips.find((c) => c.id === selectedClipId);
      if (clip) return { track, clip };
    }
    return null;
  }, [project, selectedClipId]);

  const clipUnderPlayhead = useMemo(() => {
    if (!project) return null;
    if (
      selectedLocated &&
      !selectedLocated.track.locked &&
      playhead > selectedLocated.clip.at + 0.05 &&
      playhead < selectedLocated.clip.at + selectedLocated.clip.duration - 0.05
    ) {
      return selectedLocated;
    }
    const ordered = [
      ...project.tracks.filter((t) => t.id === 'track-main'),
      ...project.tracks.filter((t) => t.id !== 'track-main'),
    ];
    for (const track of ordered) {
      if (track.locked || track.hidden) continue;
      const clip = track.clips.find(
        (c) => !c.disabled && playhead > c.at + 0.05 && playhead < c.at + c.duration - 0.05
      );
      if (clip) return { track, clip };
    }
    return null;
  }, [project, playhead, selectedLocated]);

  const executeJianyingSplit = useCallback(async () => {
    const state = useEditorStore.getState();
    const proj = state.project;
    if (!proj) return;
    const ph = state.playhead;
    const inside = (c: Clip) => ph - c.at > 0.05 && ph - c.at < c.duration - 0.05;
    // Mirror core splitClipAtPlayhead targeting so boundaries / gaps are a silent
    // no-op instead of a doomed request that logs a 400 console error.
    let hasTarget = false;
    if (state.selectedClipId) {
      for (const t of proj.tracks) {
        const c = t.clips.find((x) => x.id === state.selectedClipId);
        if (c && !t.locked && inside(c)) {
          hasTarget = true;
          break;
        }
      }
    }
    if (!hasTarget) {
      const ordered = [
        ...proj.tracks.filter((t) => t.id === 'track-main'),
        ...proj.tracks.filter((t) => t.id !== 'track-main'),
      ];
      for (const t of ordered) {
        if (t.locked || t.hidden) continue;
        if (t.clips.some((c) => !c.disabled && inside(c))) {
          hasTarget = true;
          break;
        }
      }
    }
    if (!hasTarget) return;
    const res = (await state.runOp({
      type: 'split_clip',
      clipId: state.selectedClipId ?? undefined,
      atTime: state.playhead,
      autoTarget: true,
    })) as { extra?: { clipIds?: string[] } } | null;
    // Jianying muscle memory: auto-select right-hand split segment for continuous rough-cutting
    const rightId = res?.extra?.clipIds?.[1];
    if (rightId) {
      state.setSelectedClip(rightId);
    }
  }, []);

  const executeJianyingTrim = useCallback(async (side: 'left' | 'right', targetClipId?: string | null) => {
    const state = useEditorStore.getState();
    const proj = state.project;
    if (!proj) return;
    const cid = targetClipId ?? state.selectedClipId;
    if (cid) {
      const ownerTrack = proj.tracks.find((t) => t.clips.some((c) => c.id === cid));
      if (ownerTrack?.locked) {
        state.showToast('当前轨道已锁定，解锁后可裁剪', 'amber');
        return;
      }
    }
    let isMainTrack = false;
    if (cid) {
      isMainTrack = proj.tracks.some((t) => t.id === 'track-main' && t.clips.some((c) => c.id === cid));
    } else {
      const under = proj.tracks.find((t) => !t.locked && t.clips.some((c) => state.playhead > c.at + 0.05 && state.playhead < c.at + c.duration - 0.05));
      if (!under) return;
      isMainTrack = under.id === 'track-main';
    }
    const useRipple = state.mainTrackMagnet && isMainTrack;
    const prevClip = cid
      ? proj.tracks.flatMap((t) => t.clips).find((c) => c.id === cid)
      : proj.tracks
          .flatMap((t) => t.clips)
          .find((c) => state.playhead > c.at + 0.05 && state.playhead < c.at + c.duration - 0.05);
    const oldAt = prevClip?.at ?? state.playhead;

    await state.runOp({
      type: 'trim_to_playhead',
      clipId: cid ?? undefined,
      atTime: state.playhead,
      side,
      ripple: useRipple,
    });
    if (side === 'left' && useRipple) {
      state.setPlayhead(oldAt);
    }
  }, []);

  const executeJianyingDelete = useCallback(async (forceRipple?: boolean, explicitClipId?: string) => {
    const state = useEditorStore.getState();
    if (explicitClipId) {
      const ids =
        state.selectedClipIds.length > 1 && state.selectedClipIds.includes(explicitClipId)
          ? state.selectedClipIds
          : [explicitClipId];
      await state.deleteSelectedClips(forceRipple, ids);
      return;
    }
    await state.deleteSelectedClips(forceRipple);
  }, []);

  // Close context menu on window click / escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setContextMenu(null);
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [contextMenu]);

  // Auto-follow playhead in scroll viewport during playback
  useEffect(() => {
    if (!isPlaying || !scrollRef.current) return;
    const el = scrollRef.current;
    const laneVisibleW = el.clientWidth - TRACK_HEADER_W;
    if (laneVisibleW <= 80) return;
    const playheadPx = playhead * zoom;
    if (playheadPx > el.scrollLeft + laneVisibleW - 48) {
      el.scrollLeft = Math.max(0, playheadPx - 64);
    } else if (playheadPx < el.scrollLeft) {
      el.scrollLeft = Math.max(0, playheadPx - 24);
    }
  }, [playhead, isPlaying, zoom]);

  // Ctrl/Alt + Wheel cursor-anchored zoom & horizontal wheel scroll (Jianying Pro)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const state = useEditorStore.getState();
        const curZoom = state.zoom;
        const rect = el.getBoundingClientRect();
        const localX = Math.max(0, e.clientX - rect.left - TRACK_HEADER_W);
        const anchorTime = (el.scrollLeft + localX) / curZoom;
        const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
        const factor = Math.exp(-clampedDelta * 0.0016);
        let nextZoom = Math.min(260, Math.max(20, Math.round(curZoom * factor)));
        if (nextZoom === curZoom && clampedDelta !== 0) {
          nextZoom = Math.min(260, Math.max(20, curZoom + (clampedDelta < 0 ? 1 : -1)));
        }
        if (nextZoom !== curZoom) {
          state.setZoom(nextZoom);
          requestAnimationFrame(() => {
            el.scrollLeft = Math.max(0, anchorTime * nextZoom - localX);
          });
        }
        return;
      }
      // Horizontal scroll with plain mouse wheel when no vertical overflow or Shift held
      if (e.shiftKey || (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollHeight <= el.clientHeight + 4)) {
        if (Math.abs(e.deltaY) > 0) {
          e.preventDefault();
          el.scrollLeft += e.deltaY;
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Full Jianying Pro keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.defaultPrevented ||
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            target.getAttribute('role') === 'slider'))
      ) {
        return;
      }
      const state = useEditorStore.getState();
      if (state.editingTextClipId || document.querySelector('[aria-label="版本历史与素材重连"][role="dialog"]')) return;
      if (state.showAiModal || state.showExportModal || state.showFilmHtmlModal || state.showShortcutsModal) {
        if (e.key === 'Escape') {
          state.setModal('ai', false);
          state.setModal('export', false);
          state.setModal('filmHtml', false);
          state.setModal('shortcuts', false);
        }
        return;
      }

      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const fps = state.project?.fps ?? 30;

      // Space / K: Play & Pause
      if (e.code === 'Space' || (!mod && key === 'k')) {
        e.preventDefault();
        state.setPlaybackRate(1);
        state.setIsPlaying(!state.isPlaying);
        return;
      }

      // L: Jianying forward shuttle (1x -> 1.5x -> 2x)
      if (!mod && key === 'l') {
        e.preventDefault();
        if (!state.isPlaying) {
          state.setPlaybackRate(1);
          state.setIsPlaying(true);
        } else {
          const nextRate = state.playbackRate < 1.4 ? 1.5 : state.playbackRate < 1.9 ? 2 : 1;
          state.setPlaybackRate(nextRate);
          state.showToast(`预览倍速 ${nextRate}x`);
        }
        return;
      }

      // J: Pause or step backward 1s
      if (!mod && key === 'j') {
        e.preventDefault();
        if (state.isPlaying) {
          state.setIsPlaying(false);
          state.setPlaybackRate(1);
        } else {
          state.setPlayhead(Math.max(0, state.playhead - 1));
        }
        return;
      }

      // Undo / Redo: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (guard empty stacks to avoid 400 noise)
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          if (state.canRedo) void state.runOp({ type: 'redo' });
        } else if (state.canUndo) {
          void state.runOp({ type: 'undo' });
        }
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        if (state.canRedo) void state.runOp({ type: 'redo' });
        return;
      }

      // Jianying Split: Ctrl+B or B
      if ((mod && key === 'b') || (!mod && key === 'b')) {
        e.preventDefault();
        void executeJianyingSplit();
        return;
      }

      // Jianying Q / W: Trim start / end to playhead
      if (!mod && key === 'q') {
        e.preventDefault();
        void executeJianyingTrim('left');
        return;
      }
      if (!mod && key === 'w') {
        e.preventDefault();
        void executeJianyingTrim('right');
        return;
      }

      // Copy / Paste / Duplicate / Copy-Paste Grade
      if (mod && e.shiftKey && key === 'c') {
        e.preventDefault();
        state.copySelectedGrade();
        return;
      }
      if (mod && e.shiftKey && key === 'v') {
        e.preventDefault();
        void state.pasteGradeToClip();
        return;
      }
      if (mod && key === 'c') {
        if (window.getSelection()?.toString().trim()) return;
        e.preventDefault();
        state.copySelectedClip();
        return;
      }
      if (mod && key === 'v') {
        e.preventDefault();
        void state.pasteClipAtPlayhead();
        return;
      }
      if (mod && key === 'd' && state.selectedClipId) {
        const owner = state.project?.tracks.find((t) => t.clips.some((c) => c.id === state.selectedClipId));
        if (owner?.locked) return;
        e.preventDefault();
        void state.runOp({ type: 'duplicate_clip', clipId: state.selectedClipId });
        return;
      }

      // Ctrl+A: Select all clips on unlocked visible tracks
      if (mod && key === 'a') {
        e.preventDefault();
        state.selectAllClips();
        return;
      }

      // Delete / Backspace (respects Jianying Main Track Magnet & multi-selection)
      if ((e.key === 'Delete' || e.key === 'Backspace') && (state.selectedClipIds.length > 0 || state.selectedClipId)) {
        e.preventDefault();
        void executeJianyingDelete(e.shiftKey ? true : undefined);
        return;
      }

      // Jianying Mode Toggles: P (主轨磁吸), N (自动吸附), S (预览轴), A/V (选择), C (剃刀)
      if (!mod && key === 'p') {
        e.preventDefault();
        const next = !state.mainTrackMagnet;
        state.setMainTrackMagnet(next);
        state.showToast(next ? '主轨磁吸已开启 (P)' : '主轨磁吸已关闭：自由摆放模式 (P)');
        return;
      }
      if (!mod && key === 'n') {
        e.preventDefault();
        const next = !state.snapEnabled;
        state.setSnapEnabled(next);
        state.showToast(next ? '自动吸附已开启 (N)' : '自动吸附已关闭 (N)');
        return;
      }
      if (!mod && key === 's') {
        e.preventDefault();
        const next = !state.previewAxisEnabled;
        state.setPreviewAxisEnabled(next);
        state.showToast(next ? '预览轴已开启 (S)' : '预览轴已关闭 (S)');
        return;
      }
      if (!mod && (key === 'v' || key === 'a')) {
        e.preventDefault();
        state.setActiveTool('select');
        return;
      }
      if (!mod && key === 'c') {
        e.preventDefault();
        state.setActiveTool(state.activeTool === 'blade' ? 'select' : 'blade');
        return;
      }

      // M: Add marker at playhead
      if (!mod && key === 'm') {
        e.preventDefault();
        const count = (state.project?.markers?.length ?? 0) + 1;
        void state.runOp({ type: 'add_marker', time: state.playhead, label: `标记 ${count}` });
        return;
      }

      // I / O / Alt+X: Export In / Out Range
      if (!mod && !e.altKey && key === 'i') {
        e.preventDefault();
        const curOut = state.project?.inOutRange?.outPoint ?? Math.max(state.playhead + 2, getProjectDuration(state.project));
        void state.runOp({
          type: 'set_inout_range',
          inPoint: state.playhead,
          outPoint: Math.max(state.playhead + 0.2, curOut),
        });
        return;
      }
      if (!mod && !e.altKey && key === 'o') {
        e.preventDefault();
        const curIn = state.project?.inOutRange?.inPoint ?? 0;
        void state.runOp({
          type: 'set_inout_range',
          inPoint: Math.min(curIn, Math.max(0, state.playhead - 0.2)),
          outPoint: Math.max(0.2, state.playhead),
        });
        return;
      }
      if (e.altKey && key === 'x') {
        e.preventDefault();
        void state.runOp({ type: 'set_inout_range', clear: true });
        return;
      }

      // Frame step & 1s jump: Left / Right
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = e.shiftKey ? 1 : 1 / fps;
        state.setPlayhead(Math.max(0, state.playhead - delta));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const delta = e.shiftKey ? 1 : 1 / fps;
        state.setPlayhead(state.playhead + delta);
        return;
      }

      // Up / Down: Jump to previous / next edit cut point (Jianying 上一切点 / 下一切点)
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && state.project) {
        e.preventDefault();
        const pts = new Set<number>([0]);
        for (const t of state.project.tracks) {
          if (t.hidden) continue;
          for (const c of t.clips) {
            pts.add(Number(c.at.toFixed(3)));
            pts.add(Number((c.at + c.duration).toFixed(3)));
          }
        }
        for (const m of state.project.markers ?? []) {
          pts.add(Number(m.time.toFixed(3)));
        }
        const sorted = Array.from(pts).sort((a, b) => a - b);
        if (e.key === 'ArrowUp') {
          const prev = [...sorted].reverse().find((p) => p < state.playhead - 0.015);
          state.setPlayhead(prev ?? 0);
        } else {
          const next = sorted.find((p) => p > state.playhead + 0.015);
          if (next !== undefined) state.setPlayhead(next);
        }
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        state.setPlayhead(0);
        return;
      }
      if (e.key === 'End' && state.project) {
        e.preventDefault();
        state.setPlayhead(getProjectDuration(state.project));
        return;
      }

      // Ctrl + = / Ctrl + - Zoom anchored around playhead
      if (mod && (e.key === '=' || e.key === '+' || e.key === '-')) {
        e.preventDefault();
        const factor = e.key === '-' ? 1 / 1.2 : 1.2;
        const nextZoom = Math.min(260, Math.max(20, Math.round(state.zoom * factor)));
        const scroller = scrollRef.current;
        if (scroller && nextZoom !== state.zoom) {
          const phXOld = state.playhead * state.zoom;
          const relOffset = phXOld - scroller.scrollLeft;
          state.setZoom(nextZoom);
          requestAnimationFrame(() => {
            if (scrollRef.current) {
              scrollRef.current.scrollLeft = Math.max(0, state.playhead * nextZoom - relOffset);
            }
          });
        } else {
          state.setZoom(nextZoom);
        }
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        state.setModal('shortcuts', true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [executeJianyingDelete, executeJianyingSplit, executeJianyingTrim]);

  // Drag / cross-track move / magnetic main-track reorder / trim handlers
  useEffect(() => {
    const applyMove = (e: MouseEvent) => {
      const state = useEditorStore.getState();
      const curProj = state.project;
      if (!curProj) return;

      if (scrubbingRef.current && scrollRef.current) {
        const rect = scrollRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left + scrollRef.current.scrollLeft - TRACK_HEADER_W;
        setPlayhead(Math.max(0, x / zoom));
        return;
      }

      // Jianying Rubber-Band Marquee Box Selection
      const m = marqueeRef.current;
      if (m) {
        if (!m.active && Math.hypot(e.clientX - m.startX, e.clientY - m.startY) >= 4) {
          m.active = true;
        }
        if (m.active) {
          m.curX = e.clientX;
          m.curY = e.clientY;
          const rx1 = Math.min(m.startX, m.curX);
          const ry1 = Math.min(m.startY, m.curY);
          const rx2 = Math.max(m.startX, m.curX);
          const ry2 = Math.max(m.startY, m.curY);
          setMarqueeRect({ left: rx1, top: ry1, width: rx2 - rx1, height: ry2 - ry1 });

          const hitIds: string[] = [];
          const clipEls = tracksContainerRef.current?.querySelectorAll<HTMLElement>('[data-clip-id]') ?? [];
          for (const el of Array.from(clipEls)) {
            if (el.dataset.trackLocked === 'true') continue;
            const r = el.getBoundingClientRect();
            if (r.left < rx2 && r.right > rx1 && r.top < ry2 && r.bottom > ry1) {
              const cid = el.dataset.clipId;
              if (cid) hitIds.push(cid);
            }
          }
          const nextIds = m.additive ? Array.from(new Set([...m.initialIds, ...hitIds])) : hitIds;
          if (nextIds.length !== state.selectedClipIds.length || nextIds.some((id, i) => id !== state.selectedClipIds[i])) {
            setSelectedClips(nextIds);
          }
        }
        return;
      }

      // Timeline keyframe diamond drag: directly retime keyframes with playhead snap.
      const kfDrag = keyframeDragRef.current;
      if (kfDrag) {
        const dx = e.clientX - kfDrag.startX;
        if (!kfDrag.moved && Math.abs(dx) < 2) return;
        kfDrag.moved = true;
        const next = { ...curProj, tracks: [...curProj.tracks] };
        let targetClip: Clip | undefined;
        for (const t of next.tracks) {
          const c = t.clips.find((x) => x.id === kfDrag.clipId);
          if (c) {
            if (t.locked) return;
            targetClip = structuredClone(c);
            const copy = { ...t, clips: [...t.clips] };
            copy.clips[t.clips.indexOf(c)] = targetClip;
            next.tracks[next.tracks.indexOf(t)] = copy;
            break;
          }
        }
        if (!targetClip?.keyframes) return;
        const kf = targetClip.keyframes.find((k) => k.id === kfDrag.keyframeId);
        if (!kf) return;
        let nextTime = Math.max(0, Math.min(targetClip.duration, kfDrag.origTime + dx / zoom));
        const localPlayhead = kfDrag.snapTime - targetClip.at;
        if (
          snapEnabled &&
          localPlayhead >= 0 &&
          localPlayhead <= targetClip.duration &&
          Math.abs(nextTime - localPlayhead) < 8 / zoom
        ) {
          nextTime = localPlayhead;
        }
        kf.time = Number(nextTime.toFixed(3));
        targetClip.keyframes.sort((a, b) => a.time - b.time);
        useEditorStore.setState({ project: next });
        setPlayhead(Number((targetClip.at + kf.time).toFixed(3)));
        return;
      }

      const d = dragRef.current;
      if (!d) return;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 2 && !d.moved) return;
      d.moved = true;

      const curZoom = state.zoom;
      const curSnap = state.snapEnabled;
      const dt = (e.clientX - d.startX) / curZoom;
      // 拖动只写入片段顶层的时间字段，不复制关键帧、文字和 LUT 等嵌套数据。
      const next = { ...curProj, tracks: curProj.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c })) })) };

      // Multi-clip synchronized group drag move (Jianying marquee group drag)
      if (d.mode === 'move' && d.groupItems && d.groupItems.length > 1) {
        const minOrigAt = Math.min(...d.groupItems.map((it) => it.origAt));
        const maxOrigEnd = Math.max(...d.groupItems.map((it) => it.origAt + it.origDuration));
        const groupIdSet = new Set(d.groupItems.map((it) => it.clipId));
        let delta = Math.max(-minOrigAt, dt);
        let matchedSnap: number | null = null;
        if (curSnap) {
          const snapTargets: number[] = [0, state.playhead];
          for (const mk of next.markers ?? []) snapTargets.push(mk.time);
          for (const t of next.tracks) {
            for (const other of t.clips) {
              if (groupIdSet.has(other.id)) continue;
              snapTargets.push(other.at, other.at + other.duration);
            }
          }
          const snap = nearestEdge(minOrigAt + delta, maxOrigEnd - minOrigAt, snapTargets, 10 / curZoom);
          delta = snap.start - minOrigAt;
          matchedSnap = snap.target;
        }
        setSnapGuideTime(matchedSnap);
        const originals = new Map(d.groupItems.map(item => [item.clipId, item.origAt]));
        for (const t of next.tracks) {
          if (t.locked) continue;
          for (const c of t.clips) {
            const original = originals.get(c.id);
            if (original !== undefined) c.at = Number(Math.max(0, original + delta).toFixed(3));
          }
          if (state.mainTrackMagnet && t.id === 'track-main') {
            packMainTrackClips(t);
          }
        }
        useEditorStore.setState({ project: next });
        return;
      }

      let track = next.tracks.find((t) => t.id === d.currentTrackId);
      let clip = track?.clips.find((c) => c.id === d.clipId);
      if (!track || !clip) return;

      if (d.mode === 'move') {
        // Vertical hit-testing for Jianying cross-track drag
        let hoveredTrackId: string | '__new_top__' | null = null;
        const containerEl = tracksContainerRef.current;
        if (containerEl && d.clipType !== 'audio') {
          const cRect = containerEl.getBoundingClientRect();
          if (e.clientY < cRect.top - 8 && e.clientY > cRect.top - 64) {
            hoveredTrackId = '__new_top__';
            d.createNewTopTrack = true;
          } else {
            d.createNewTopTrack = false;
          }
        }
        if (!hoveredTrackId) {
          for (const [tid, rowEl] of trackRowRefs.current.entries()) {
            const r = rowEl.getBoundingClientRect();
            if (e.clientY >= r.top && e.clientY <= r.bottom) {
              const candidateTrack = next.tracks.find((t) => t.id === tid);
              if (candidateTrack && isTrackCompatibleWithClip(candidateTrack, d.clipType)) {
                hoveredTrackId = tid;
              }
              break;
            }
          }
        }
        setDragHoverTrackId(hoveredTrackId);

        if (hoveredTrackId && hoveredTrackId !== '__new_top__' && hoveredTrackId !== track.id) {
          const destTrack = next.tracks.find((t) => t.id === hoveredTrackId);
          if (destTrack) {
            track.clips = track.clips.filter((c) => c.id !== d.clipId);
            if (state.mainTrackMagnet && track.id === 'track-main') {
              packMainTrackClips(track);
            }
            destTrack.clips.push(clip);
            d.currentTrackId = destTrack.id;
            track = destTrack;
          }
        }

        let candidate = Math.max(0, d.origAt + dt);
        let matchedSnap: number | null = null;
        if (curSnap) {
          const snapTargets: number[] = [0, state.playhead];
          for (const m of next.markers ?? []) snapTargets.push(m.time);
          for (const t of next.tracks) {
            for (const other of t.clips) {
              if (other.id === d.clipId) continue;
              snapTargets.push(other.at, other.at + other.duration);
            }
          }
          const snap = nearestEdge(candidate, d.origDuration, snapTargets, 10 / curZoom);
          candidate = snap.start;
          matchedSnap = snap.target;
        }
        setSnapGuideTime(matchedSnap);
        clip.at = Number(candidate.toFixed(3));

        // Jianying Main Track Magnetic Reorder: reorder by dragged clip midpoint and pack tightly
        if (state.mainTrackMagnet && track.id === 'track-main' && track.clips.length > 1) {
          const draggedCenter = candidate + clip.duration / 2;
          const others = track.clips.filter((c) => c.id !== clip!.id).sort((a, b) => a.at - b.at);
          let insertIdx = others.length;
          let running = 0;
          for (let i = 0; i < others.length; i++) {
            const mid = running + others[i].duration / 2;
            if (draggedCenter < mid) {
              insertIdx = i;
              break;
            }
            running += others[i].duration;
          }
          others.splice(insertIdx, 0, clip);
          let cursor = 0;
          for (const item of others) {
            item.at = Number(cursor.toFixed(3));
            cursor += item.duration;
          }
          track.clips = others;
        }
      } else if (d.mode === 'trim-right') {
        let nextDur = Math.max(0.15, d.origDuration + dt);
        if ((clip.type === 'video' || clip.type === 'audio') && clip.src) {
          const mediaInfo = state.mediaFiles.find((m) => m.relativePath === clip!.src);
          if (clip.reverse) {
            const maxAllowedDur = d.origOut / d.speed;
            nextDur = Math.min(nextDur, Math.max(0.15, maxAllowedDur));
          } else if (mediaInfo?.duration && mediaInfo.duration > d.origIn + 0.15) {
            const maxAllowedDur = (mediaInfo.duration - d.origIn) / d.speed;
            nextDur = Math.min(nextDur, Math.max(0.15, maxAllowedDur));
          }
        }
        const roundedDur = Number(nextDur.toFixed(3));
        if (clip.reverse) {
          clip.inPoint = Number(Math.max(0, d.origOut - roundedDur * d.speed).toFixed(3));
        } else {
          clip.outPoint = Number((d.origIn + roundedDur * d.speed).toFixed(3));
        }
        clip.duration = roundedDur;
        const origClip = curProj.tracks.find((t) => t.id === d.currentTrackId)?.clips.find((c) => c.id === d.clipId);
        if (origClip?.keyframes?.length) {
          clip.keyframes = origClip.keyframes.filter((k) => k.time <= roundedDur + 0.001);
        }
        if (state.mainTrackMagnet && track.id === 'track-main') {
          packMainTrackClips(track);
        }
      } else if (d.mode === 'trim-left') {
        const maxShift = d.origDuration - 0.15;
        let minShift = -d.origAt;
        if (clip.src && (clip.type === 'video' || clip.type === 'audio')) {
          if (clip.reverse) {
            const mediaInfo = state.mediaFiles.find((m) => m.relativePath === clip!.src);
            if (mediaInfo?.duration && mediaInfo.duration > d.origOut) {
              minShift = Math.max(minShift, -(mediaInfo.duration - d.origOut) / d.speed);
            } else {
              minShift = 0;
            }
          } else {
            minShift = -d.origIn / d.speed;
          }
        }
        const shift = Math.min(maxShift, Math.max(minShift, dt));
        const nextAt = Math.max(0, d.origAt + shift);
        const actualShift = state.mainTrackMagnet && track.id === 'track-main' ? shift : nextAt - d.origAt;
        if (!(state.mainTrackMagnet && track.id === 'track-main')) {
          clip.at = Number(nextAt.toFixed(3));
        }
        if (clip.reverse) {
          clip.outPoint = Number(Math.max(d.origIn + 0.05, d.origOut - actualShift * d.speed).toFixed(3));
        } else {
          clip.inPoint = Number(Math.max(0, d.origIn + actualShift * d.speed).toFixed(3));
        }
        const roundedDur = Number(Math.max(0.15, d.origDuration - actualShift).toFixed(3));
        clip.duration = roundedDur;
        const origClip = curProj.tracks.find((t) => t.id === d.currentTrackId)?.clips.find((c) => c.id === d.clipId);
        if (origClip?.keyframes?.length) {
          clip.keyframes = origClip.keyframes
            .map((k) => ({ ...k, time: Number((k.time - actualShift).toFixed(3)) }))
            .filter((k) => k.time >= -0.001 && k.time <= roundedDur + 0.001)
            .map((k) => ({ ...k, time: Math.max(0, Math.min(roundedDur, k.time)) }));
        }
        if (state.mainTrackMagnet && track.id === 'track-main') {
          packMainTrackClips(track);
        }
      }

      useEditorStore.setState({ project: next });
    };

    let frame = 0;
    let pending: MouseEvent | undefined;
    const flushMove = () => {
      frame = 0;
      if (pending) applyMove(pending);
      pending = undefined;
    };
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current && !keyframeDragRef.current && !marqueeRef.current && !scrubbingRef.current) return;
      pending = e;
      if (!frame) frame = requestAnimationFrame(flushMove);
    };
    const onUp = () => {
      cancelAnimationFrame(frame);
      flushMove();
      if (scrubbingRef.current) {
        scrubbingRef.current = false;
      }
      const kfDrag = keyframeDragRef.current;
      if (kfDrag) {
        keyframeDragRef.current = null;
        if (!kfDrag.moved) return;
        const cur = useEditorStore.getState().project;
        if (cur) void saveProjectLocal(cur, '调整关键帧时间');
        return;
      }
      const m = marqueeRef.current;
      if (m) {
        marqueeRef.current = null;
        setMarqueeRect(null);
        if (!m.active) {
          setPlayhead(m.clickTime);
          if (!m.additive) setSelectedClips([]);
        }
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setSnapGuideTime(null);
      setDragHoverTrackId(null);
      setDraggingClipIds([]);
      if (!d.moved) return;

      const cur = useEditorStore.getState().project;
      if (!cur) return;

      if (d.groupItems && d.groupItems.length > 1) {
        void saveProjectLocal(cur, `批量移动 ${d.groupItems.length} 个片段`);
        return;
      }

      if (d.createNewTopTrack) {
        const next = structuredClone(cur);
        const srcTrack = next.tracks.find((t) => t.id === d.currentTrackId);
        const movingClip = srcTrack?.clips.find((c) => c.id === d.clipId);
        if (srcTrack && movingClip) {
          srcTrack.clips = srcTrack.clips.filter((c) => c.id !== d.clipId);
          if (useEditorStore.getState().mainTrackMagnet && srcTrack.id === 'track-main') {
            packMainTrackClips(srcTrack);
          }
          const newTrackId = `track-ov-${Date.now().toString(36)}`;
          next.tracks.unshift({
            id: newTrackId,
            name: '画中画 / 叠加轨',
            kind: d.clipType === 'text' || d.clipType === 'subtitle' ? 'text' : 'overlay',
            clips: [movingClip],
          });
          void saveProjectLocal(next, '跨轨拖拽并新建叠加轨道');
          return;
        }
      }

      const movedAcross = d.origTrackId !== d.currentTrackId;
      void saveProjectLocal(cur, movedAcross ? '跨轨道移动片段' : '时间轴拖拽调整');
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      cancelAnimationFrame(frame);
    };
  }, [setPlayhead, saveProjectLocal]);

  // 仅复用已核查的本地证据图，不为时间轴启动逐片解码。
  const mediaFiles=useEditorStore(s=>s.mediaFiles);
  const mediaByPath=useMemo(()=>new Map(mediaFiles.map(m=>[m.relativePath,m])),[mediaFiles]);
  const [pictures,setPictures]=useState<Record<string,{time:number;url:string}[]>>({});
  useEffect(()=>{
    setPictures({});if(!project?.id)return;
    const id=encodeURIComponent(project.id),abort=new AbortController();
    void (async()=>{
      const map:typeof pictures={};let offset=0;
      while(offset<5000){
        const res=await fetch(`/api/projects/${id}/intelligence`,{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'shots.list',args:{fields:['sourcePath','evidence'],limit:100,offset}})});
        if(!res.ok)return;const page=await res.json();
        for(const row of page.rows)for(const ev of row.evidence??[]){
          if(/^[a-f0-9]{64}\.(png|jpg)$/.test(ev.image))(map[row.sourcePath]??=[]).push({time:ev.timeMs/1000,url:`/api/projects/${id}/files/.vlogcut/cache/intelligence/${ev.image}`});
        }
        if(!page.returned||offset+page.returned>=page.total)break;offset+=page.returned;
      }
      if(!abort.signal.aborted)setPictures(map);
    })().catch(()=>{});return()=>abort.abort();
  },[project?.id]);
  const timeRange=useEditorStore(s=>s.timeRange);
  const handleRulerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !scrollRef.current) return;
    if(e.shiftKey){
      rulerDragCleanupRef.current?.();
      const node=e.currentTarget,at=(p:MouseEvent|React.MouseEvent)=>Math.max(0,(p.clientX-node.getBoundingClientRect().left)/zoom),start=at(e);
      const drag=(p:MouseEvent)=>{const end=at(p);useEditorStore.setState({timeRange:Math.abs(end-start)<0.001?undefined:{start:Math.min(start,end),end:Math.max(start,end)}})};
      const stop=(p?:MouseEvent)=>{if(p)drag(p);window.removeEventListener('mousemove',drag);window.removeEventListener('mouseup',stop);window.removeEventListener('blur',onBlur);if(rulerDragCleanupRef.current===cleanup)rulerDragCleanupRef.current=null;};
      const onBlur=()=>stop();
      const cleanup=()=>stop();
      rulerDragCleanupRef.current=cleanup;
      window.addEventListener('mousemove',drag);window.addEventListener('mouseup',stop);window.addEventListener('blur',onBlur);return;
    }
    scrubbingRef.current = true;
    const rect = scrollRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + scrollRef.current.scrollLeft - TRACK_HEADER_W;
    setPlayhead(Math.max(0, x / zoom));
  };

  const handleLaneBackgroundMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickTime = Math.max(0, (e.clientX - rect.left) / zoom);
    marqueeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      clickTime,
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
      initialIds: [...useEditorStore.getState().selectedClipIds],
      active: false,
    };
  };

  const handleTrackDragOver = (e: React.DragEvent<HTMLDivElement>, track: Track) => {
    if (track.locked) return;
    const hasAsset = e.dataTransfer.types.includes('application/x-vlogcut-asset');
    const hasFiles = e.dataTransfer.types.includes('Files');
    if (!hasAsset && !hasFiles) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';

    const rect = e.currentTarget.getBoundingClientRect();
    const rawT = Math.max(0, (e.clientX - rect.left) / zoom);
    let dropT = rawT;
    if (snapEnabled && project) {
      const pts = [0, playhead, ...track.clips.flatMap((c) => [c.at, c.at + c.duration])];
      for (const p of pts) {
        if (Math.abs(dropT - p) < 10 / zoom) {
          dropT = p;
          break;
        }
      }
    }
    const clipEl = (e.target as HTMLElement | null)?.closest('[data-clip-id]') as HTMLElement | null;
    setAssetDropPreview({
      trackId: track.id,
      time: Number(dropT.toFixed(3)),
      label: formatTimecode(dropT, project?.fps ?? 30),
      targetClipId: clipEl?.dataset.clipId,
    });
  };

  const handleTrackDrop = async (e: React.DragEvent<HTMLDivElement>, track: Track) => {
    e.preventDefault();
    const preview = assetDropPreview;
    setAssetDropPreview(null);
    if (track.locked) {
      showToast('该轨道已锁定，无法放入素材', 'red');
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const dropTime = preview?.time ?? Math.max(0, Number(((e.clientX - rect.left) / zoom).toFixed(3)));

    const rawPayload = e.dataTransfer.getData('application/x-vlogcut-asset');
    if (rawPayload) {
      try {
        const asset = JSON.parse(rawPayload) as DraggedAssetPayload;
        if (asset.kind === 'filter-preset' && asset.filterPresetId) {
          const hitClipId =
            preview?.targetClipId ??
            track.clips.find((c) => dropTime >= c.at && dropTime <= c.at + c.duration)?.id ??
            selectedClipId;
          if (hitClipId) {
            await runOp({ type: 'apply_color_preset', clipId: hitClipId, presetId: asset.filterPresetId });
          } else {
            showToast('请将滤镜拖拽到具体视频或图片片段上');
          }
          return;
        }

        if (asset.kind === 'lut-file' && asset.lutPath) {
          const hitClipId =
            preview?.targetClipId ??
            track.clips.find((c) => dropTime >= c.at && dropTime <= c.at + c.duration)?.id ??
            selectedClipId;
          if (hitClipId) {
            await runOp({
              type: 'apply_lut',
              clipId: hitClipId,
              lutPath: asset.lutPath,
              lutName: asset.lutName ?? asset.name,
              lutIntensity: 1,
            });
          } else {
            showToast('请将 .cube LUT 拖拽到具体视频或图片片段上');
          }
          return;
        }

        const isMain = track.id === 'track-main';
        if (asset.kind === 'media' && asset.src && asset.mediaType) {
          const targetTrackId = isTrackCompatibleWithClip(track, asset.mediaType) ? track.id : undefined;
          await runOp({
            type: 'add_clip',
            clipType: asset.mediaType,
            trackId: targetTrackId,
            name: asset.name,
            src: asset.src,
            at: dropTime,
            inPoint: 0,
            outPoint: asset.duration && asset.duration > 0 ? asset.duration : 4,
            volume: asset.mediaType === 'audio' ? 0.35 : 1,
            insertRipple: mainTrackMagnet && targetTrackId === 'track-main',
            avoidOverlap: targetTrackId === 'track-main',
          });
        } else if (asset.kind === 'sfx' && asset.sfxId) {
          await runOp({
            type: 'add_sfx',
            sfxId: asset.sfxId,
            at: dropTime,
            trackId: track.kind === 'audio' ? track.id : undefined,
          });
        } else if (asset.kind === 'shotcard' && asset.cardId) {
          await runOp({
            type: 'apply_shotcard',
            cardId: asset.cardId,
            at: dropTime,
            trackId: track.kind !== 'audio' && !isMain ? track.id : undefined,
            withSfx: true,
          });
        } else if (asset.kind === 'scene-template' && asset.templateId) {
          await runOp({
            type: 'create_scene_card',
            template: asset.templateId,
            title: asset.title,
            subtitle: asset.subtitle,
            accentColor: asset.accentColor,
            at: dropTime,
            duration: 3.0,
            trackId: track.kind !== 'audio' && !isMain ? track.id : undefined,
          });
        } else if (asset.kind === 'text-preset' && asset.textStyle) {
          const clipType = isSubtitlePreset({ category: asset.textCategory, id: asset.textPresetId })
            ? 'subtitle'
            : 'text';
          await runOp({
            type: 'add_clip',
            clipType,
            trackId: track.kind === 'text' || track.kind === 'overlay' ? track.id : undefined,
            name: asset.textStyle.content.slice(0, 12) || asset.name || '字幕',
            at: dropTime,
            inPoint: 0,
            outPoint: 2.8,
            text: asset.textStyle,
          });
        }
      } catch {
        // ignore invalid payload
      }
      return;
    }

    // Native OS file drop directly onto timeline track!
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const beforePaths = new Set(useEditorStore.getState().mediaFiles.map((m) => m.relativePath));
      await uploadFiles(e.dataTransfer.files);
      const added = useEditorStore.getState().mediaFiles.filter((m) => !beforePaths.has(m.relativePath));
      const liveMagnet = useEditorStore.getState().mainTrackMagnet;
      let cursorT = dropTime;
      for (const m of added) {
        const clipType =
          m.kind === 'audio' ? 'audio' : m.kind === 'image' ? 'image' : m.kind === 'scene' ? 'scene' : 'video';
        const targetTrackId = isTrackCompatibleWithClip(track, clipType) ? track.id : undefined;
        const dur = m.duration && m.duration > 0 ? m.duration : 4;
        await runOp({
          type: 'add_clip',
          clipType,
          trackId: targetTrackId,
          name: m.name,
          src: m.relativePath,
          at: cursorT,
          inPoint: 0,
          outPoint: dur,
          volume: clipType === 'audio' ? 0.35 : 1,
          insertRipple: liveMagnet && targetTrackId === 'track-main',
          avoidOverlap: targetTrackId === 'track-main',
        });
        cursorT += dur;
      }
    }
  };

  const handleQuickNote = () => {
    const note = window.prompt(`在 ${playhead.toFixed(2)}s 处添加给 Antigravity / Codex 的批注：`);
    if (note && note.trim()) {
      void addAnnotation({ time: playhead, clipId: selectedClipId ?? undefined, note: note.trim() });
    }
  };

  const renderRulerTicks = () => {
    const step = zoom >= 90 ? 1 : zoom >= 45 ? 2 : 5;
    const ticks: React.ReactNode[] = [];
    const first = Math.floor(viewport.start / zoom / step) * step;
    for (let t = first; t <= Math.min(totalDuration, viewport.end / zoom); t += step) {
      const left = t * zoom;
      ticks.push(
        <div
          key={t}
          style={{ left }}
          className="absolute top-0 bottom-0 border-l border-white/[0.08] pl-1.5 text-[11px] text-[var(--text-muted)] tabular-nums pointer-events-none"
        >
          {t}s
        </div>
      );
    }
    return ticks;
  };

  const trackIcon = (track: Track) => {
    if (track.kind === 'audio') return <Music className="w-3.5 h-3.5 text-[var(--text-secondary)]" />;
    if (track.kind === 'text') return <Type className="w-3.5 h-3.5 text-[var(--text-secondary)]" />;
    return <Film className="w-3.5 h-3.5 text-[var(--text-secondary)]" />;
  };

  const selectedTrackLocked = Boolean(selectedLocated && project?.tracks.find((t) => t.clips.some((c) => c.id === selectedClipId))?.locked);
  const canSplitNow = Boolean(
    (clipUnderPlayhead && !project?.tracks.find((t) => t.clips.some((c) => c.id === clipUnderPlayhead.clip.id))?.locked) ||
    (selectedLocated && !selectedTrackLocked)
  );
  const canTrimNow = Boolean(clipUnderPlayhead);

  return (
    <section className="timeline bg-[var(--bg-panel)] border-t border-white/[0.08] flex flex-col shrink-0 select-none relative">
      {/* Jianying Pro × Apple Minimalist Timeline Toolbar */}
      <div className="edit-tools flex items-center shrink-0">
        <div className="flex items-center gap-1">
          {/* Select / Blade Segmented Toggle */}
          <div className="flex bg-[var(--bg-panel)] p-0.5 rounded-lg border border-white/[0.08]">
            <button
              onClick={() => setActiveTool('select')}
              aria-pressed={activeTool==='select'} title="选择模式 (A / V)"
              className={`px-2 py-1 rounded-md text-[11px] flex items-center gap-1 transition-colors duration-150 cursor-pointer ${
                activeTool === 'select'
                  ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <MousePointer className="w-3 h-3" />
              <span>选择</span>
            </button>
            <button
              onClick={() => setActiveTool(activeTool === 'blade' ? 'select' : 'blade')}
              aria-pressed={activeTool==='blade'} title="剃刀分割模式：点击片段即切开 (C)"
              className={`px-2 py-1 rounded-md text-[11px] flex items-center gap-1 transition-colors duration-150 cursor-pointer ${
                activeTool === 'blade'
                  ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Scissors className="w-3 h-3" />
              <span>剃刀</span>
            </button>
          </div>



          {/* Jianying Core Cut Trio: Split (Ctrl+B), Trim Left (Q), Trim Right (W), Delete */}
          <button
            disabled={!canSplitNow}
            onClick={() => void executeJianyingSplit()}
            title="分割片段 (Ctrl+B / B) — 未选中时自动分割播放头下片段"
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Scissors className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>分割</span>
          </button>
          <button
            disabled={!canTrimNow}
            onClick={() => void executeJianyingTrim('left')}
            title="向左裁剪至播放头 (Q)"
            className="p-1.5 rounded-md text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 transition-colors duration-150 cursor-pointer"
          >
            <ArrowLeftToLine className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          </button>
          <button
            disabled={!canTrimNow}
            onClick={() => void executeJianyingTrim('right')}
            title="向右裁剪至播放头 (W)"
            className="p-1.5 rounded-md text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 transition-colors duration-150 cursor-pointer"
          >
            <ArrowRightToLine className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          </button>
          <button
            disabled={selectedClipIds.length === 0 && !selectedClipId}
            onClick={() => void executeJianyingDelete()}
            title={
              selectedClipIds.length > 1
                ? `批量删除已选 ${selectedClipIds.length} 个片段 (Del)`
                : mainTrackMagnet
                ? '删除片段 (Del，主轨自动磁吸闭合)'
                : '删除片段 (Del，按住 Shift 波纹删除)'
            }
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] hover:text-[var(--text-secondary)] hover:bg-white/[0.07] disabled:opacity-40 flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>{selectedClipIds.length > 1 ? `删除 (${selectedClipIds.length})` : '删除'}</span>
          </button>

          {selectedClipIds.length > 1 && (
            <button
              onClick={() => setSelectedClips([])}
              title="点击取消多选"
              className="ml-0.5 px-2 py-0.5 rounded-full bg-[var(--accent)]/15 border border-[var(--accent)]/40 text-[var(--accent)] text-[11px] font-medium hover:bg-[var(--accent)]/25 transition-colors cursor-pointer"
            >
              <span className="selection-count">{selectedClipIds.length} ×</span>
            </button>
          )}

          <div className="tool-separator" />

          <button
            disabled={!selectedClipId || selectedTrackLocked}
            onClick={() =>
              selectedClipId && void runOp({ type: 'auto_jumpcut', clipId: selectedClipId })
            }
            title="智能去除口播静音气口"
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-45 flex items-center gap-1 font-medium transition-colors duration-150 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>去气口</span>
          </button>
          <button
            disabled={!selectedClipId || selectedTrackLocked}
            onClick={() => selectedClipId && void runOp({ type: 'detach_audio', clipId: selectedClipId })}
            title="分离视频音轨"
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>分离音频</span>
          </button>
          <button
            disabled={!selectedClipId || selectedTrackLocked}
            onClick={() =>
              selectedClipId &&
              void runOp({ type: 'freeze_frame', clipId: selectedClipId, atTime: playhead, duration: 2.0 })
            }
            title="抽取当前帧定格 (2s)"
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>定格</span>
          </button>
          <button
            disabled={!selectedClipId || selectedTrackLocked}
            onClick={() => selectedClipId && void runOp({ type: 'cut_to_beat', clipId: selectedClipId })}
            title="按背景音乐鼓点自动卡点"
            className="px-2 py-1 rounded-md text-[11px] text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] disabled:opacity-40 flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>卡点</span>
          </button>
          <button
            onClick={() => {
              const count = (project?.markers?.length ?? 0) + 1;
              void runOp({ type: 'add_marker', time: playhead, label: `标记 ${count}` });
            }}
            title="在播放头添加标记 (M)"
            aria-label="添加标记"
            className="p-1.5 rounded-md text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] transition-colors duration-150 cursor-pointer"
          >
            <Flag className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          </button>
          <button
            onClick={handleQuickNote}
            title="在当前时间点添加 AI 批注"
            aria-label="添加批注"
            className="p-1.5 rounded-md text-[var(--text-primary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] transition-colors duration-150 cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          </button>
        </div>

        {/* Right: Jianying Signature Toggles (主轨磁吸 P / 自动吸附 N / 预览轴 S) + Add Track + Zoom */}
        <i className="tool-separator"/><div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              const next = !mainTrackMagnet;
              setMainTrackMagnet(next);
              triggerToolbarRipple('magnet');
              showToast(next ? '主轨磁吸已开启 (P)' : '主轨磁吸已关闭：自由摆放模式 (P)');
            }}
            aria-pressed={mainTrackMagnet} title="剪映主轨磁吸 (P)：开启时主视频轨删除/裁剪/移动自动波纹闭合无黑场"
            className={`relative px-2 py-1 rounded-md text-[11px] flex items-center gap-1 border transition-colors duration-150 cursor-pointer ${
              mainTrackMagnet
                ? 'bg-[var(--accent)]/15 border-[var(--accent)]/50 text-[var(--accent)] font-medium'
                : 'bg-[var(--bg-panel)] border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {toolbarRippleBtn === 'magnet' && (
              <span className="vc-switch-ripple pointer-events-none absolute -inset-0.5 rounded-md border-2 border-[var(--accent)]/60" />
            )}
            <Link2 className="w-3.5 h-3.5" />
            <span>主轨磁吸</span>
          </button>

          <button
            onClick={() => {
              setSnapEnabled(!snapEnabled);
              triggerToolbarRipple('snap');
            }}
            aria-pressed={snapEnabled} title="自动吸附对齐切点与播放头 (N)"
            aria-label="自动吸附"
            className={`relative p-1.5 rounded-md border transition-colors duration-150 cursor-pointer ${
              snapEnabled
                ? 'bg-white/[0.1] border-white/[0.14] text-[var(--accent)]'
                : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-white/[0.07]'
            }`}
          >
            {toolbarRippleBtn === 'snap' && (
              <span className="vc-switch-ripple pointer-events-none absolute -inset-0.5 rounded-md border-2 border-[var(--accent)]/60" />
            )}
            <Magnet className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              setPreviewAxisEnabled(!previewAxisEnabled);
              triggerToolbarRipple('axis');
            }}
            aria-pressed={previewAxisEnabled} title="悬停预览轴参考线 (S)"
            aria-label="预览轴"
            className={`relative p-1.5 rounded-md border transition-colors duration-150 cursor-pointer ${
              previewAxisEnabled
                ? 'bg-white/[0.1] border-white/[0.14] text-[var(--accent)]'
                : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-white/[0.07]'
            }`}
          >
            {toolbarRippleBtn === 'axis' && (
              <span className="vc-switch-ripple pointer-events-none absolute -inset-0.5 rounded-md border-2 border-[var(--accent)]/60" />
            )}
            <ScanLine className="w-3.5 h-3.5" />
          </button>

          {!mainTrackMagnet && (
            <button
              onClick={() => void runOp({ type: 'close_gaps', expectedRevision: useEditorStore.getState().revision })}
              title="一键消除轨道空隙"
              aria-label="一键消除轨道空隙"
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/[0.07] cursor-pointer"
            >
              <FoldHorizontal className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() =>
              void runOp({ type: 'add_track', name: '画中画 / 叠加轨', kind: 'overlay', position: 'top' })
            }
            title="在顶部新建叠加轨道"
            className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-primary)] flex items-center gap-1 transition-colors duration-150 cursor-pointer"
          >
            <Plus className="w-3 h-3 text-[var(--text-secondary)]" />
            <span>加轨道</span>
          </button>
          <button title="为下方视频和图片调色 · 默认覆盖入出点或全片" className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-primary)] flex gap-1 items-center shrink-0 transition-colors duration-150 cursor-pointer"
            onClick={async () => {
              const id = 'grade-' + crypto.randomUUID();
              const range = project?.inOutRange;
              const duration = range ? range.outPoint - range.inPoint : actualDuration || 5;
              if (await runOp({ type:'batch_edit', ops:[{ op:'add_adjustment', id, at:range?.inPoint ?? 0, duration }] }))
                setSelectedClip(id, useEditorStore.getState().project?.tracks.find(t => t.clips.some(c => c.id === id))?.id);
            }}><Palette className="w-3 h-3 text-[var(--text-secondary)]" />调整层</button>

          <div className="zoom-tools flex items-center gap-1 pl-1" title="按住 Ctrl + 鼠标滚轮可围绕鼠标位置快速缩放">
            <button title="缩小时间轴 (Ctrl + 滚轮)"
              aria-label="缩小时间轴"
              onClick={() => setZoom(Math.round(zoom / 1.2))}
              className="p-1 rounded hover:bg-white/[0.07] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              aria-label="时间轴缩放"
              min={20}
              max={260}
              value={zoom}
              style={{ ['--range-pct' as string]: `${Math.max(0, Math.min(100, ((zoom - 20) / 240) * 100))}%` }}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-20"
            />
            <button title="放大时间轴 (Ctrl + 滚轮)"
              aria-label="放大时间轴"
              onClick={() => setZoom(Math.round(zoom * 1.2))}
              className="p-1 rounded hover:bg-white/[0.07] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Track + Ruler Area */}
      <div
        ref={scrollRef}
        onMouseLeave={() => setHoverTime(null)}
        onMouseMove={(e) => {
          if (!previewAxisEnabled || !scrollRef.current || scrubbingRef.current || dragRef.current || marqueeRef.current || keyframeDragRef.current) {
            if (hoverTime !== null) setHoverTime(null);
            return;
          }
          const rect = scrollRef.current.getBoundingClientRect();
          const laneX = e.clientX - rect.left + scrollRef.current.scrollLeft - TRACK_HEADER_W;
          if (e.clientX - rect.left <= TRACK_HEADER_W || laneX < 0) {
            setHoverTime(null);
          } else {
            setHoverTime(laneX / zoom);
          }
        }}
        className="flex-1 overflow-auto relative"
      >
        <div style={{ width: TRACK_HEADER_W + timelineWidthPx }} className="min-h-full relative">
          {/* Ruler Row */}
          <div className="h-7 sticky top-0 z-20 flex bg-[var(--bg-panel)] border-b border-white/[0.08]">
            <div
              style={{ width: TRACK_HEADER_W }}
              className="sticky left-0 z-30 bg-[var(--bg-panel)] border-r border-white/[0.08] px-3 flex items-center justify-between text-[11px] text-[var(--text-muted)] shrink-0"
            >
              <span>轨道</span>
              {mainTrackMagnet && <span className="text-[11px] text-[var(--accent)]/80">主轨磁吸</span>}
            </div>
            <div
              title="Shift + 拖动选取时间区间" onMouseDown={handleRulerMouseDown}
              style={{ width: timelineWidthPx }}
              className="relative flex-1 cursor-ew-resize"
            >
              {renderRulerTicks()}{timeRange&&<div className="region inset-y-0" style={{left:timeRange.start*zoom,width:(timeRange.end-timeRange.start)*zoom}}/>}
              {project?.inOutRange && (
                <div
                  style={{
                    left: project.inOutRange.inPoint * zoom,
                    width: Math.max(4, (project.inOutRange.outPoint - project.inOutRange.inPoint) * zoom),
                  }}
                  title={`导出区间 (I/O) ${project.inOutRange.inPoint.toFixed(2)}s ~ ${project.inOutRange.outPoint.toFixed(2)}s (Alt+X 清除)`}
                  className="absolute inset-y-0 bg-[var(--accent)]/15 border-x border-[var(--accent)] pointer-events-none"
                />
              )}
              {(project?.markers ?? []).map((m) => (
                <div
                  key={m.id}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPlayhead(m.time);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void runOp({ type: 'delete_marker', markerId: m.id });
                  }}
                  style={{ left: m.time * zoom }}
                  title={`${m.label} (${m.time.toFixed(2)}s) · 右键删除标记`}
                  className="absolute bottom-0.5 -translate-x-1/2 text-[var(--accent)] cursor-pointer"
                >
                  <Flag className="w-3 h-3 fill-current" />
                </div>
              ))}
              {annotations
                .filter((a) => a.time !== undefined)
                .map((a) => (
                  <div
                    key={a.id}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (a.time !== undefined) setPlayhead(a.time);
                    }}
                    style={{ left: (a.time ?? 0) * zoom }}
                    title={a.note}
                    className="absolute top-1.5 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--warn)] border border-black/20 cursor-pointer"
                  />
                ))}
            </div>
          </div>

          {/* Cross-Track Auto-Create Top Overlay Track Drop Banner */}
          {dragHoverTrackId === '__new_top__' && (
            <div className="h-7 bg-[var(--accent)]/15 border-b border-[var(--accent)]/50 flex items-center justify-center text-[11px] text-[var(--accent)] font-medium">
              + 松开鼠标在此新建「画中画 / 叠加轨」
            </div>
          )}

          {/* Tracks */}
          <div ref={tracksContainerRef} className="relative">
            {/* Top 8px marquee-ready breathing strip above tracks */}
            <div
              onMouseDown={(e) => {
                if (e.button !== 0 || !scrollRef.current) return;
                const rect = scrollRef.current.getBoundingClientRect();
                if (e.clientX - rect.left <= TRACK_HEADER_W) return;
                const x = e.clientX - rect.left + scrollRef.current.scrollLeft - TRACK_HEADER_W;
                marqueeRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  curX: e.clientX,
                  curY: e.clientY,
                  clickTime: Math.max(0, x / zoom),
                  additive: e.shiftKey || e.ctrlKey || e.metaKey,
                  initialIds: [...useEditorStore.getState().selectedClipIds],
                  active: false,
                };
              }}
              className="h-2 w-full bg-[var(--bg-elevated)] border-b border-white/[0.04]"
            />
            {project?.tracks.map((track) => {
              const { clipLaneMap, laneCount, rowH } = layouts.get(track.id)!;
              const isMain = track.id === 'track-main';
              const isDropHighlighted =
                dragHoverTrackId === track.id || assetDropPreview?.trackId === track.id;

              return (
                <div
                  key={track.id}
                  ref={(el) => {
                    if (el) trackRowRefs.current.set(track.id, el);
                    else trackRowRefs.current.delete(track.id);
                  }}
                  style={{ height: rowH }}
                  className="flex border-b border-white/[0.06] relative"
                >
                  {/* Sticky Track Header */}
                  <div
                    style={{ width: TRACK_HEADER_W }}
                    className={`track-label sticky left-0 z-10 border-r border-white/[0.08] px-3 flex items-center justify-between gap-1 shrink-0 ${
                      isMain ? 'bg-[var(--bg-elevated)]' : 'bg-[var(--bg-panel)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {trackIcon(track)}
                      <span className="text-[11px] font-medium text-[var(--text-primary)] truncate">{track.name}</span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => {
                          triggerTrackRipple(track.id);
                          void runOp({ type: 'update_track', trackId: track.id, muted: !track.muted });
                        }}
                        title={track.muted ? '取消静音' : '静音轨道'}
                        className={`p-1 rounded hover:bg-white/[0.07] cursor-pointer ${
                          track.muted ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {track.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        onClick={() => {
                          triggerTrackRipple(track.id);
                          void runOp({ type: 'update_track', trackId: track.id, hidden: !track.hidden });
                        }}
                        title={track.hidden ? '显示轨道' : '隐藏轨道'}
                        className={`p-1 rounded hover:bg-white/[0.07] cursor-pointer ${
                          track.hidden ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {track.hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        onClick={() => {
                          triggerTrackRipple(track.id);
                          void runOp({ type: 'update_track', trackId: track.id, locked: !track.locked });
                        }}
                        title={track.locked ? '解锁轨道（允许 AI 与鼠标编辑）' : '锁定轨道（AI 与拖拽将无法修改）'}
                        className={`p-1 rounded hover:bg-white/[0.07] cursor-pointer ${
                          track.locked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {track.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Clips Lane (click empty space seeks playhead; accepts drag-and-drop from AssetPanel) */}
                  <div
                    style={{ width: timelineWidthPx }}
                    onMouseDown={handleLaneBackgroundMouseDown}
                    onDragOver={(e) => handleTrackDragOver(e, track)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null) && assetDropPreview?.trackId === track.id) {
                        setAssetDropPreview(null);
                      }
                    }}
                    onDrop={(e) => void handleTrackDrop(e, track)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const t = Math.max(0, Number(((e.clientX - rect.left) / zoom).toFixed(3)));
                      setPlayhead(t);
                      setContextMenu({ x: e.clientX, y: e.clientY, trackId: track.id, time: t });
                    }}
                    className={`relative flex-1 overflow-hidden transition-colors duration-100 ${
                      isDropHighlighted
                        ? 'bg-[var(--accent)]/[0.08] ring-1 ring-inset ring-[var(--accent)]/40'
                        : 'bg-[var(--bg-canvas)]'
                    } ${track.locked ? 'opacity-65' : ''} ${trackRippleId === track.id ? 'vc-track-wave' : ''}`}
                  >
                    {visibleClips.get(track.id)?.map((clip) => {
                      const left = clip.at * zoom;
                      const width = Math.max(18, clip.duration * zoom);
                      const isSelected = selectedClipIds.includes(clip.id) || clip.id === selectedClipId;
                      const selIdx = selectedClipIds.length > 1 ? selectedClipIds.indexOf(clip.id) : -1;
                      const isDragged = draggingClipIds.includes(clip.id);
                      const isFilterDropTarget = assetDropPreview?.targetClipId === clip.id;
                      const picture=clip.src&&pictures[clip.src]?.find(p=>p.time>=clip.inPoint&&p.time<clip.outPoint);
                      const fallback=!picture&&clip.src&&(clip.type==='video'||clip.type==='image')?mediaByPath.get(clip.src):undefined;
                      const peaks = clip.src ? waveforms[clip.src] : undefined;
                      const subLane = clipLaneMap.get(clip.id) ?? 0;
                      const clipTop = laneCount > 1 ? 4 + subLane * 52 : 5;
                      const clipHeight = laneCount > 1 ? 48 : undefined;

                      return (
                        <div
                          key={clip.id}
                          data-clip-id={clip.id} data-kind={clip.type}
                          data-track-locked={track.locked ? 'true' : 'false'}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (clip.type === 'text' || clip.type === 'subtitle') {
                              if (playhead < clip.at || playhead > clip.at + clip.duration) {
                                setPlayhead(Number((clip.at + Math.min(0.2, clip.duration / 2)).toFixed(3)));
                              }
                              setSelectedClip(clip.id, track.id);
                              setEditingTextClipId(clip.id);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!selectedClipIds.includes(clip.id)) {
                              setSelectedClip(clip.id, track.id);
                            }
                            const laneRect = e.currentTarget.parentElement!.getBoundingClientRect();
                            const t = Math.max(0, Number(((e.clientX - laneRect.left) / zoom).toFixed(3)));
                            setContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              clip,
                              trackId: track.id,
                              time: t,
                            });
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            // Alt+Drag anywhere (even over dense clips) starts marquee box selection
                            if (e.altKey) {
                              return;
                            }
                            e.stopPropagation();
                            if (activeTool === 'blade') {
                              if (track.locked) {
                                useEditorStore.getState().showToast('轨道已锁定，无法分割', 'amber');
                                return;
                              }
                              const rect = e.currentTarget.parentElement!.getBoundingClientRect();
                              const clickTime = (e.clientX - rect.left) / zoom;
                              void runOp({ type: 'split_clip', clipId: clip.id, atTime: clickTime });
                              return;
                            }
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              toggleSelectedClip(clip.id, track.id);
                              return;
                            }
                            const isInMultiGroup =
                              selectedClipIds.length > 1 && selectedClipIds.includes(clip.id);
                            if (!isInMultiGroup) {
                              setSelectedClip(clip.id, track.id);
                            }
                            if (track.locked) return;

                            let groupItems:
                              | Array<{ clipId: string; trackId: string; origAt: number; origDuration: number }>
                              | undefined;
                            if (isInMultiGroup && project) {
                              const idSet = new Set(selectedClipIds);
                              groupItems = [];
                              for (const tr of project.tracks) {
                                if (tr.locked) continue;
                                for (const cl of tr.clips) {
                                  if (idSet.has(cl.id)) {
                                    groupItems.push({
                                      clipId: cl.id,
                                      trackId: tr.id,
                                      origAt: cl.at,
                                      origDuration: cl.duration,
                                    });
                                  }
                                }
                              }
                            }

                            dragRef.current = {
                              mode: 'move',
                              clipId: clip.id,
                              clipType: clip.type,
                              origTrackId: track.id,
                              currentTrackId: track.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origAt: clip.at,
                              origIn: clip.inPoint,
                              origOut: clip.outPoint,
                              origDuration: clip.duration,
                              speed: clip.speed,
                              moved: false,
                              groupItems,
                            };
                            setDraggingClipIds(groupItems ? groupItems.map((g) => g.clipId) : [clip.id]);
                          }}
                          style={{
                            left,
                            width,
                            top: clipTop,
                            ...(clipHeight ? { height: clipHeight } : { bottom: 5 }),
                            ...(selIdx >= 0 ? { ['--stagger-idx' as string]: Math.min(selIdx, 10) } : {}),
                            transition: isDragged
                              ? 'none'
                              : mainTrackMagnet && isMain && draggingClipIds.length > 0
                              ? 'left 180ms var(--vc-spring)'
                              : undefined,
                          }}
                          className={`group/clip absolute rounded-md border overflow-hidden transition-shadow ${
                            activeTool === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                          } clip-card ${clip.disabled?'opacity-50':''} ${selIdx >= 0 ? 'vc-clip-bulk-pop' : ''} ${
                            isFilterDropTarget
                              ? 'ring-2 ring-[var(--accent)] brightness-125 z-20'
                              : isSelected
                              ? 'clip-selected z-10'
                              : 'hover:brightness-110'
                          }`}
                        >
                          {/* Jianying White Bracket Trim Handle (Left) */}
                          {!track.locked && (
                            <div
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                setSelectedClip(clip.id, track.id);
                                dragRef.current = {
                                  mode: 'trim-left',
                                  clipId: clip.id,
                                  clipType: clip.type,
                                  origTrackId: track.id,
                                  currentTrackId: track.id,
                                  startX: e.clientX,
                                  startY: e.clientY,
                                  origAt: clip.at,
                                  origIn: clip.inPoint,
                                  origOut: clip.outPoint,
                                  origDuration: clip.duration,
                                  speed: clip.speed,
                                  moved: false,
                                };
                              }}
                              className={`absolute left-0 top-0 bottom-0 w-2 flex items-center justify-center cursor-ew-resize z-20 transition-colors ${
                                isSelected
                                  ? 'bg-white/30'
                                  : 'bg-white/0 group-hover/clip:bg-white/35 hover:!bg-white/30'
                              }`}
                            >
                              <div className="w-[1.5px] h-3 rounded-full bg-[var(--bg-panel)]/70" />
                            </div>
                          )}

                          {/* Clip Label */}
                          <div className="clip-caption">
                            <span className="truncate">
                              {clip.muted ? '静音 · ' : ''}
                              {clip.type === 'scene' ? `HTML · ${clip.name}` : clip.text?.content || clip.name.replace(/ · s[a-f0-9]{16}$/, '')}
                            </span>
                            <span className="opacity-70 tabular-nums shrink-0">
                              {clip.speed !== 1 ? `${clip.speed}x · ` : ''}
                              {clip.duration.toFixed(1)}s {clip.overrides?.length?'ov':''}
                            </span>
                          </div>

                          {fallback&&project?<ClipCover media={fallback} projectId={project.id}/>:<div className="clip-picture" data-picture={picture?true:undefined} style={picture?{backgroundImage:`url("${picture.url}")`}:undefined}/>} 
                          {(clip.type==='video'||clip.type==='audio') && (() => {
                            const mediaDur = clip.src ? (mediaByPath.get(clip.src)?.duration ?? 0) : 0;
                            let sliced: number[] | undefined;
                            if (peaks && peaks.length > 0) {
                              if (mediaDur > 0) {
                                const startIdx = Math.max(0, Math.min(peaks.length - 1, Math.floor((clip.inPoint / mediaDur) * peaks.length)));
                                const endIdx = Math.max(startIdx + 1, Math.min(peaks.length, Math.ceil((clip.outPoint / mediaDur) * peaks.length)));
                                sliced = peaks.slice(startIdx, endIdx);
                              } else {
                                sliced = peaks.slice(0, Math.min(peaks.length, Math.max(10, Math.floor(width / 3))));
                              }
                              if (clip.reverse) sliced = [...sliced].reverse();
                              const maxBars = Math.max(10, Math.floor(width / 3));
                              if (sliced.length > maxBars) {
                                const stride = sliced.length / maxBars;
                                sliced = Array.from({ length: maxBars }, (_, i) => sliced![Math.min(sliced!.length - 1, Math.floor(i * stride))]);
                              }
                            }
                            return (
                            <div className="clip-wave">
                              {sliced?.map((p, i) => (
                                  <div
                                    key={i}
                                    style={{ height: `${Math.max(15, Math.round(p * 100))}%` }}
                                    className="flex-1 bg-current rounded-t-[1px]"
                                  />
                                ))}
                            </div>
                            );
                          })()}

                          {/* Jianying Diamond Keyframe Markers on Clip Strip */}
                          {clip.keyframes && clip.keyframes.length > 0 && (
                            <div className="absolute inset-x-0 bottom-1.5 h-3 pointer-events-none z-20">
                              {clip.keyframes.map((kf) => {
                                const isAtPlayhead = Math.abs(playhead - (clip.at + kf.time)) <= 0.04;
                                return (
                                  <button
                                    key={kf.id}
                                    onMouseDown={(e) => {
                                      e.stopPropagation();
                                      if (e.button !== 0 || track.locked) return;
                                      setSelectedClip(clip.id, track.id);
                                      setPlayhead(Number((clip.at + kf.time).toFixed(3)));
                                      keyframeDragRef.current = {
                                        clipId: clip.id,
                                        keyframeId: kf.id,
                                        startX: e.clientX,
                                        origTime: kf.time,
                                        snapTime: playhead,
                                        moved: false,
                                      };
                                    }}
                                    onDoubleClick={(e) => {
                                      e.stopPropagation();
                                      if (track.locked) return;
                                      void runOp({
                                        type: 'delete_keyframe',
                                        clipId: clip.id,
                                        keyframeId: kf.id,
                                      });
                                    }}
                                    style={{ left: Math.max(6, Math.min(width - 6, kf.time * zoom)) }}
                                    title={`关键帧 ${kf.time.toFixed(2)}s · 缩放 ${Math.round(kf.scale * 100)}% (${kf.easing}) · 拖拽改时 / 双击删除`}
                                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rotate-45 border pointer-events-auto transition-transform hover:scale-125 cursor-pointer ${
                                      isAtPlayhead
                                        ? 'bg-[var(--accent)] border-white shadow'
                                        : 'bg-white/90 border-[var(--border-subtle)]'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                          )}

                          {/* Jianying White Bracket Trim Handle (Right) */}
                          {!track.locked && (
                            <div
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                setSelectedClip(clip.id, track.id);
                                dragRef.current = {
                                  mode: 'trim-right',
                                  clipId: clip.id,
                                  clipType: clip.type,
                                  origTrackId: track.id,
                                  currentTrackId: track.id,
                                  startX: e.clientX,
                                  startY: e.clientY,
                                  origAt: clip.at,
                                  origIn: clip.inPoint,
                                  origOut: clip.outPoint,
                                  origDuration: clip.duration,
                                  speed: clip.speed,
                                  moved: false,
                                };
                              }}
                              className={`absolute right-0 top-0 bottom-0 w-2 flex items-center justify-center cursor-ew-resize z-20 transition-colors ${
                                isSelected
                                  ? 'bg-white/30'
                                  : 'bg-white/0 group-hover/clip:bg-white/35 hover:!bg-white/30'
                              }`}
                            >
                              <div className="w-[1.5px] h-3 rounded-full bg-[var(--bg-panel)]/70" />
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Asset Drag-Drop Insertion Guide Line */}
                    {assetDropPreview && assetDropPreview.trackId === track.id && (
                      <div
                        style={{ left: assetDropPreview.time * zoom }}
                        className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent)] pointer-events-none z-30"
                      >
                        <div className="px-1.5 py-0.5 -ml-3 -mt-5 rounded bg-[var(--accent)] text-white text-[11px] tabular-nums whitespace-nowrap shadow">
                          {assetDropPreview.label}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Snap vertical guide */}
            {snapGuideTime !== null && (
              <div
                style={{ left: TRACK_HEADER_W + snapGuideTime * zoom }}
                className="absolute -top-7 bottom-0 w-px bg-[var(--accent)] pointer-events-none z-30"
              />
            )}

            {/* Jianying Skimming / Hover Preview Axis Line */}
            {previewAxisEnabled && hoverTime !== null && (
              <div
                style={{ left: TRACK_HEADER_W + hoverTime * zoom }}
                className="absolute -top-7 bottom-0 w-px bg-[var(--text-muted)]/60 pointer-events-none z-20"
              >
                <div className="px-1.5 py-0.5 ml-1 mt-0.5 rounded bg-[var(--bg-hover)]/95 border border-white/[0.12] text-[11px] text-[var(--text-primary)] tabular-nums whitespace-nowrap">
                  {formatTimecode(hoverTime, project?.fps ?? 30)}
                </div>
              </div>
            )}

            {/* Live AI Agent Cursor */}
            {aiCursor && (
              <div
                style={{ left: TRACK_HEADER_W + aiCursor.time * zoom }}
                className="absolute -top-7 bottom-0 w-[1.5px] bg-[var(--accent)] pointer-events-none z-30"
              >
                <div className="px-2 py-0.5 -ml-1 mt-0.5 rounded-full bg-[var(--accent)] text-white text-[11px] font-medium whitespace-nowrap shadow-md">
                  {aiCursor.agent}: {aiCursor.label}
                </div>
              </div>
            )}

            {/* Global Playhead Needle */}
            <div
              style={{ left: TRACK_HEADER_W + playhead * zoom }}
              className="vc-needle absolute -top-7 bottom-0 w-[1.5px] bg-[var(--bg-elevated)] pointer-events-none z-30"
            >
              <div className="w-2.5 h-3 -ml-[4.25px] bg-[var(--accent)] rounded-t-sm rounded-b-[4px] border border-white/85" />
            </div>
          </div>

          {/* Empty space below tracks also accepts rubber-band marquee drag */}
          <div
            onMouseDown={(e) => {
              if (e.button !== 0 || !scrollRef.current) return;
              const rect = scrollRef.current.getBoundingClientRect();
              const x = e.clientX - rect.left + scrollRef.current.scrollLeft - TRACK_HEADER_W;
              if (e.clientX - rect.left <= TRACK_HEADER_W) return;
              marqueeRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                curX: e.clientX,
                curY: e.clientY,
                clickTime: Math.max(0, x / zoom),
                additive: e.shiftKey || e.ctrlKey || e.metaKey,
                initialIds: [...useEditorStore.getState().selectedClipIds],
                active: false,
              };
            }}
            className="min-h-[48px] w-full"
          />
        </div>
      </div>

      {/* Jianying Rubber-Band Marquee Selection Overlay */}
      {marqueeRect && (
        <div
          style={{
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height,
          }}
          className="fixed z-40 pointer-events-none bg-[var(--accent)]/18 border border-[var(--accent)] rounded-[3px] shadow-[0_0_0_1px_rgba(128,128,128,0.2)]"
        />
      )}

      {/* Jianying Frosted Right-Click Context Menu */}
      {contextMenu && (() => {
        const ctxTrackLocked = Boolean(project?.tracks.find((t) => t.id === contextMenu.trackId)?.locked);
        const ctxCanSplit = Boolean(
          contextMenu.clip &&
            !ctxTrackLocked &&
            contextMenu.time - contextMenu.clip.at > 0.05 &&
            contextMenu.clip.at + contextMenu.clip.duration - contextMenu.time > 0.05
        );
        const ctxCanTrim = Boolean(
          contextMenu.clip &&
            !ctxTrackLocked &&
            playhead - contextMenu.clip.at > 0.05 &&
            contextMenu.clip.at + contextMenu.clip.duration - playhead > 0.05
        );
        const menuItemCls =
          'w-full px-3 py-1.5 hover:bg-[var(--accent)] hover:text-[var(--on-action)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-inherit flex items-center justify-between cursor-pointer disabled:cursor-not-allowed';
        const menuItemLeftCls =
          'w-full px-3 py-1.5 hover:bg-[var(--accent)] hover:text-[var(--on-action)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-inherit flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed';
        const menuDelCls =
          'w-full px-3 py-1.5 hover:bg-[var(--error)] text-[var(--error)] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--error)] flex items-center justify-between cursor-pointer disabled:cursor-not-allowed';
        return (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 224, contextMenu.x)),
            top: Math.max(12, Math.min(window.innerHeight - 440, contextMenu.y)),
          }}
          className="vc-popover-enter fixed z-50 w-52 max-h-[90vh] overflow-y-auto bg-[var(--bg-elevated)]/95 backdrop-blur-2xl border border-white/[0.14] rounded-xl shadow-2xl py-1.5 text-[12px] text-[var(--text-primary)]"
        >
          {contextMenu.clip && selectedClipIds.length > 1 && selectedClipIds.includes(contextMenu.clip.id) ? (
            <>
              <div className="px-3 py-1 text-[11px] font-medium text-[var(--accent)]">
                已框选 {selectedClipIds.length} 个片段
              </div>
              <button
                onClick={() => {
                  copySelectedClip();
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5" />
                  批量复制 ({selectedClipIds.length})
                </span>
                <span className="text-[11px] opacity-70">Ctrl+C</span>
              </button>
              {copiedGrade && (
                <button
                  onClick={() => {
                    void pasteGradeToClip();
                    setContextMenu(null);
                  }}
                  className={menuItemCls}
                >
                  <span className="flex items-center gap-2">
                    <Clipboard className="w-3.5 h-3.5" />
                    批量粘贴调色属性
                  </span>
                  <span className="text-[11px] opacity-70">Ctrl+Shift+V</span>
                </button>
              )}
              <button
                onClick={() => {
                  void batchUpdateClips(
                    selectedClipIds,
                    { muted: !contextMenu.clip!.muted },
                    `${!contextMenu.clip!.muted ? '批量静音' : '批量取消静音'} ${selectedClipIds.length} 个片段`
                  );
                  setContextMenu(null);
                }}
                className={menuItemLeftCls}
              >
                {contextMenu.clip.muted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{contextMenu.clip.muted ? '批量取消静音' : '批量静音'}</span>
              </button>
              <button
                onClick={() => {
                  void batchUpdateClips(
                    selectedClipIds,
                    { disabled: !contextMenu.clip!.disabled },
                    `${!contextMenu.clip!.disabled ? '批量停用' : '批量启用'} ${selectedClipIds.length} 个片段`
                  );
                  setContextMenu(null);
                }}
                className={menuItemLeftCls}
              >
                {contextMenu.clip.disabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{contextMenu.clip.disabled ? '批量启用片段' : '批量停用片段'}</span>
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                onClick={() => {
                  void executeJianyingDelete(false, contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuDelCls}
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  批量删除（留空）
                </span>
              </button>
              <button
                onClick={() => {
                  void executeJianyingDelete(true, contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuDelCls}
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  批量波纹删除
                </span>
                <span className="text-[11px] opacity-75">⇧Del</span>
              </button>
            </>
          ) : contextMenu.clip ? (
            <>
              <button
                disabled={!ctxCanSplit}
                onClick={() => {
                  setPlayhead(contextMenu.time);
                  void runOp({ type: 'split_clip', clipId: contextMenu.clip!.id, atTime: contextMenu.time }).then((res) => {
                    const rightId = (res as { extra?: { clipIds?: string[] } } | null)?.extra?.clipIds?.[1];
                    if (rightId) useEditorStore.getState().setSelectedClip(rightId, contextMenu.trackId);
                  });
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Scissors className="w-3.5 h-3.5" />
                  在此处分割
                </span>
                <span className="text-[11px] opacity-70">Ctrl+B</span>
              </button>
              <button
                disabled={!ctxCanTrim}
                onClick={() => {
                  void executeJianyingTrim('left', contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <ArrowLeftToLine className="w-3.5 h-3.5" />
                  向左裁剪至播放头
                </span>
                <span className="text-[11px] opacity-70">Q</span>
              </button>
              <button
                disabled={!ctxCanTrim}
                onClick={() => {
                  void executeJianyingTrim('right', contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <ArrowRightToLine className="w-3.5 h-3.5" />
                  向右裁剪至播放头
                </span>
                <span className="text-[11px] opacity-70">W</span>
              </button>

              <div className="my-1 border-t border-white/[0.08]" />

              <button
                onClick={() => {
                  copySelectedClip();
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5" />
                  复制片段
                </span>
                <span className="text-[11px] opacity-70">Ctrl+C</span>
              </button>
              <button
                disabled={ctxTrackLocked}
                onClick={() => {
                  void runOp({ type: 'duplicate_clip', clipId: contextMenu.clip!.id });
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5" />
                  在后方创建副本
                </span>
                <span className="text-[11px] opacity-70">Ctrl+D</span>
              </button>

              {contextMenu.clip.type !== 'audio' && contextMenu.clip.type !== 'subtitle' && (
                <>
                  <button
                    onClick={() => {
                      copySelectedGrade();
                      setContextMenu(null);
                    }}
                    className={menuItemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Palette className="w-3.5 h-3.5" />
                      复制调色属性
                    </span>
                    <span className="text-[11px] opacity-70">Ctrl+Shift+C</span>
                  </button>
                  {copiedGrade && (
                    <button
                      disabled={ctxTrackLocked}
                      onClick={() => {
                        void pasteGradeToClip(contextMenu.clip!.id);
                        setContextMenu(null);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2">
                        <Clipboard className="w-3.5 h-3.5" />
                        粘贴调色属性
                      </span>
                      <span className="text-[11px] opacity-70">Ctrl+Shift+V</span>
                    </button>
                  )}
                </>
              )}

              {(contextMenu.clip.type === 'video' || contextMenu.clip.type === 'audio') && (
                <>
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    disabled={ctxTrackLocked}
                    onClick={() => {
                      void runOp({ type: 'auto_jumpcut', clipId: contextMenu.clip!.id });
                      setContextMenu(null);
                    }}
                    className={menuItemLeftCls}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>智能去气口</span>
                  </button>
                  {contextMenu.clip.type === 'video' && (
                    <>
                      <button
                        disabled={ctxTrackLocked}
                        onClick={() => {
                          void runOp({ type: 'detach_audio', clipId: contextMenu.clip!.id });
                          setContextMenu(null);
                        }}
                        className={menuItemLeftCls}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>分离音频</span>
                      </button>
                      <button
                        disabled={ctxTrackLocked}
                        onClick={() => {
                          void runOp({
                            type: 'freeze_frame',
                            clipId: contextMenu.clip!.id,
                            atTime: contextMenu.time,
                            duration: 2.0,
                          });
                          setContextMenu(null);
                        }}
                        className={menuItemLeftCls}
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>在此处抽取定格帧</span>
                      </button>
                    </>
                  )}
                  <button
                    disabled={ctxTrackLocked}
                    onClick={() => {
                      void runOp({
                        type: 'update_clip',
                        clipId: contextMenu.clip!.id,
                        patch: { muted: !contextMenu.clip!.muted },
                      });
                      setContextMenu(null);
                    }}
                    className={menuItemLeftCls}
                  >
                    {contextMenu.clip.muted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    <span>{contextMenu.clip.muted ? '取消片段静音' : '片段静音'}</span>
                  </button>
                </>
              )}

              <button
                disabled={ctxTrackLocked}
                onClick={() => {
                  void runOp({
                    type: 'update_clip',
                    clipId: contextMenu.clip!.id,
                    patch: { disabled: !contextMenu.clip!.disabled },
                  });
                  setContextMenu(null);
                }}
                className={menuItemLeftCls}
              >
                {contextMenu.clip.disabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{contextMenu.clip.disabled ? '启用片段' : '停用片段 (隐藏)'}</span>
              </button>

              <div className="my-1 border-t border-white/[0.08]" />

              <button
                disabled={ctxTrackLocked}
                onClick={() => {
                  void executeJianyingDelete(false, contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuDelCls}
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  仅删除 (留空)
                </span>
              </button>
              <button
                disabled={ctxTrackLocked}
                onClick={() => {
                  void executeJianyingDelete(true, contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className={menuDelCls}
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  波纹删除并闭合
                </span>
                <span className="text-[11px] opacity-75">⇧Del</span>
              </button>
            </>
          ) : (
            <>
              <button
                disabled={clipboardClips.length === 0 || ctxTrackLocked}
                onClick={() => {
                  void pasteClipAtPlayhead(contextMenu.time, contextMenu.trackId);
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Clipboard className="w-3.5 h-3.5" />
                  {clipboardClips.length > 1
                    ? `在此处粘贴 ${clipboardClips.length} 个片段`
                    : '在此处粘贴片段'}
                </span>
                <span className="text-[11px] opacity-70">Ctrl+V</span>
              </button>
              <button
                onClick={() => {
                  const count = (project?.markers?.length ?? 0) + 1;
                  void runOp({ type: 'add_marker', time: contextMenu.time, label: `标记 ${count}` });
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span className="flex items-center gap-2">
                  <Flag className="w-3.5 h-3.5" />
                  在此处添加标记
                </span>
                <span className="text-[11px] opacity-70">M</span>
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                onClick={() => {
                  const curOut = project?.inOutRange?.outPoint ?? Math.max(contextMenu.time + 2, actualDuration);
                  void runOp({
                    type: 'set_inout_range',
                    inPoint: contextMenu.time,
                    outPoint: Math.max(contextMenu.time + 0.2, curOut),
                  });
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span>设为导出入点</span>
                <span className="text-[11px] opacity-70">I</span>
              </button>
              <button
                onClick={() => {
                  const curIn = project?.inOutRange?.inPoint ?? 0;
                  void runOp({
                    type: 'set_inout_range',
                    inPoint: Math.min(curIn, Math.max(0, contextMenu.time - 0.2)),
                    outPoint: Math.max(0.2, contextMenu.time),
                  });
                  setContextMenu(null);
                }}
                className={menuItemCls}
              >
                <span>设为导出出点</span>
                <span className="text-[11px] opacity-70">O</span>
              </button>
            </>
          )}
        </div>
        );
      })()}
    </section>
  );
};



