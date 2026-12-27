import { gradeSpans } from '../../../../packages/core/src/grade-spans';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Gauge,
  Loader2,
  MapPin,
  Maximize2,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import {
  computeCssFilter,
  evaluateClipTransformAt,
  formatTimecode,
  getProjectDuration,
  isSubtitlePreset,
  type Clip,
  type KeyframePoint,
  type Track,
} from '../types';
import type { DraggedAssetPayload } from './Timeline';
import { FilmGrainOverlay, LutVideoCanvas } from './LutVideoCanvas';
import { splitKaraokeTokens } from '../utils/lut';

function projectFileUrl(projectId: string, relativePath: string, version?: number): string {
  const encoded = relativePath.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
  return `/api/projects/${encodeURIComponent(projectId)}/files/${encoded}${version === undefined ? '' : `?v=${version}`}`;
}

function sceneSourceTime(clip: Clip, playhead: number): number {
  const local = Math.max(0, (playhead - clip.at) * clip.speed);
  return clip.reverse ? Math.max(clip.inPoint, clip.outPoint - local) : clip.inPoint + local;
}

function syncSceneIframe(iframe: HTMLIFrameElement, clip: Clip, playhead: number): void {
  try {
    const win = iframe.contentWindow as (Window & { film?: { frame?: (t: number) => void } }) | null;
    win?.film?.frame?.(Math.max(0, sceneSourceTime(clip, playhead)));
    if (!iframe.contentDocument) return;
    const doc = iframe.contentDocument;
    for (const prevEl of Array.from(doc.querySelectorAll<HTMLElement>('[data-vlogcut-overridden="1"]'))) {
      if (prevEl.dataset.vlogcutOrigText !== undefined) {
        prevEl.textContent = prevEl.dataset.vlogcutOrigText;
      }
      if (prevEl.dataset.vlogcutOrigStyle !== undefined) {
        prevEl.setAttribute('style', prevEl.dataset.vlogcutOrigStyle);
      }
      delete prevEl.dataset.vlogcutOverridden;
    }
    if (clip.overrides) {
      for (const ov of clip.overrides) {
        if (!ov.at) continue;
        const el = doc.querySelector(ov.at) as HTMLElement | null;
        if (!el) continue;
        if (el.dataset.vlogcutOrigText === undefined) {
          el.dataset.vlogcutOrigText = el.textContent ?? '';
        }
        if (el.dataset.vlogcutOrigStyle === undefined) {
          el.dataset.vlogcutOrigStyle = el.getAttribute('style') ?? '';
        }
        el.dataset.vlogcutOverridden = '1';
        if (ov.text !== undefined) el.textContent = ov.text;
        if (ov.style) {
          for (const [k, v] of Object.entries(ov.style)) {
            el.style.setProperty(k, v);
          }
        }
      }
    }
  } catch {
    // ignore cross-origin or loading iframe
  }
}

interface ClipVisualMediaProps {
  clip: Clip;
  fileUrl: string;
  lutUrl: string;
  lutIntensity: number;
  grain: number;
  width: number;
  height: number;
  isPlaying: boolean;
  playhead: number;
  active: boolean;
  videoRefs: React.MutableRefObject<Map<string, HTMLVideoElement>>;
}

const ClipVisualMedia: React.FC<ClipVisualMediaProps> = ({
  clip,
  fileUrl,
  lutUrl,
  lutIntensity,
  grain,
  width,
  height,
  isPlaying,
  playhead,
  active,
  videoRefs,
}) => {
  const [mediaEl, setMediaEl] = useState<HTMLVideoElement | HTMLImageElement | null>(null);
  const useLutCanvas = active && Boolean(lutUrl) && lutIntensity > 0;
  const lutKey = JSON.stringify([fileUrl, lutUrl]);
  const [readyKey, setReadyKey] = useState('');
  const setLutReady = React.useCallback((ready: boolean) => {
    setReadyKey((current) => ready ? lutKey : current === lutKey ? '' : current);
  }, [lutKey]);
  const lutReady = useLutCanvas && readyKey === lutKey;
  React.useEffect(() => { if (!useLutCanvas) setReadyKey(''); }, [useLutCanvas]);
  const [failedUrl, setFailedUrl] = useState('');
  const original = clip.src && useEditorStore.getState().activeProjectId
    ? projectFileUrl(useEditorStore.getState().activeProjectId!, clip.src) : '';
  const videoRefCb = React.useCallback(
    (el: HTMLVideoElement | null) => {
      setMediaEl(el);
      if (el) videoRefs.current.set(clip.id, el);
      else videoRefs.current.delete(clip.id);
    },
    [clip.id, videoRefs]
  );
  const imgRefCb = React.useCallback((el: HTMLImageElement | null) => {
    setMediaEl(el);
  }, []);

  return (
    <div className="relative w-full h-full isolate">
      {clip.type === 'video' && fileUrl && (
        <video
          ref={videoRefCb}
          src={failedUrl === fileUrl ? original : fileUrl}
          onError={() => {
            if (fileUrl !== original && failedUrl !== fileUrl) {
              setFailedUrl(fileUrl);
              useEditorStore.getState().showToast('代理加载失败，已切回原片');
            }
          }}
          playsInline
          preload="auto"
          onLoadedMetadata={(e) => {
            const local = (useEditorStore.getState().playhead - clip.at) * clip.speed;
            if (local >= 0 && local < clip.outPoint - clip.inPoint) {
              e.currentTarget.currentTime = clip.reverse ? clip.outPoint - local : clip.inPoint + local;
            }
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: clip.transform.objectFit,
            position: 'absolute',
            inset: 0,
            opacity: lutReady ? 0 : 1,
          }}
        />
      )}

      {clip.type === 'image' && fileUrl && (
        <img
          ref={imgRefCb}
          src={fileUrl}
          alt={clip.name}
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: clip.transform.objectFit,
            position: 'absolute',
            inset: 0,
            opacity: lutReady ? 0 : 1,
          }}
        />
      )}

      {useLutCanvas && mediaEl && (
        <div className="absolute inset-0 pointer-events-none" style={{ visibility: lutReady ? 'visible' : 'hidden' }}>
        <LutVideoCanvas
          key={lutKey}
          mediaEl={mediaEl}
          lutUrl={lutUrl}
          intensity={lutIntensity}
          width={width}
          height={height}
          objectFit={clip.transform.objectFit}
          isPlaying={isPlaying}
          onReady={setLutReady}
        />
        </div>
      )}

      {active && grain > 0.005 && <FilmGrainOverlay intensity={grain} playhead={playhead - clip.at} />}
    </div>
  );
};

interface ActiveLayer {
  track: Track;
  clip: Clip;
}

type TransformHandleMode =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'w'
  | 'e'
  | 'rotate';

function computeClipFadeEnvelope(clip: Clip, playhead: number): number {
  const elapsed = playhead - clip.at;
  const remaining = clip.at + clip.duration - playhead;
  let factor = 1;
  if (clip.fadeIn && clip.fadeIn > 0.01 && elapsed >= 0 && elapsed < clip.fadeIn) {
    factor *= Math.max(0, Math.min(1, elapsed / clip.fadeIn));
  }
  if (clip.fadeOut && clip.fadeOut > 0.01 && remaining >= 0 && remaining < clip.fadeOut) {
    factor *= Math.max(0, Math.min(1, remaining / clip.fadeOut));
  }
  return factor;
}

export const PlayerStage: React.FC = () => {
  const {
    project,
    activeProjectId,
    mediaFiles,
    luts,
    playhead,
    isPlaying,
    playbackRate,
    proxyPreviewEnabled,
    selectedClipId,
    editingTextClipId,
    pinMode,
    annotations,
    setPlayhead,
    setIsPlaying,
    setPlaybackRate,
    setProxyPreviewEnabled,
    setSelectedClip,
    setEditingTextClipId,
    setPinMode,
    addAnnotation,
    generateProxies,
    runOp,
    previewAndCommitClip,
    saveProjectLocal,
  } = useEditorStore();

  const {region,toast}=useEditorStore();
  const regionCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { regionCleanupRef.current?.(); }, []);
  useEffect(() => {
    if (!pinMode) setPinDraft(null);
  }, [pinMode]);
  const selectRegion=(e:React.MouseEvent<HTMLDivElement>)=>{
    if(!e.shiftKey||e.button!==0)return;
    e.preventDefault();e.stopPropagation();
    regionCleanupRef.current?.();
    const r=e.currentTarget.getBoundingClientRect(),unit=(n:number)=>Math.max(0,Math.min(1,n)),x=unit((e.clientX-r.left)/r.width),y=unit((e.clientY-r.top)/r.height);
    const move=(p:MouseEvent)=>{const a=unit((p.clientX-r.left)/r.width),b=unit((p.clientY-r.top)/r.height);useEditorStore.setState({region:a===x||b===y?undefined:{x:Math.min(a,x),y:Math.min(b,y),w:Math.abs(a-x),h:Math.abs(b-y),time:playhead}})};
    const stop=(p?:MouseEvent)=>{if(p)move(p);window.removeEventListener('mousemove',move);window.removeEventListener('mouseup',stop);window.removeEventListener('blur',onBlur);if(regionCleanupRef.current===cleanup)regionCleanupRef.current=null;};
    const onBlur=()=>stop();
    const cleanup=()=>stop();
    regionCleanupRef.current=cleanup;
    window.addEventListener('mousemove',move);window.addEventListener('mouseup',stop);window.addEventListener('blur',onBlur);
  };
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageShellRef = useRef<HTMLDivElement | null>(null);
  const [stageScale, setStageScale] = useState(0.45);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());

  const [pinDraft, setPinDraft] = useState<{ x: number; y: number } | null>(null);
  const [pinNote, setPinNote] = useState('');
  const [snapGuides, setSnapGuides] = useState<{ centerX: boolean; centerY: boolean }>({
    centerX: false,
    centerY: false,
  });
  const [stageDropHighlight, setStageDropHighlight] = useState(false);

  // Move / 8-handle resize / rotate state on stage
  const dragStateRef = useRef<{
    mode: TransformHandleMode;
    clipId: string;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    origWidth: number;
    origHeight: number;
    origBaseWidth: number;
    origBaseHeight: number;
    origRotate: number;
    centerClientX: number;
    centerClientY: number;
    startAngleDeg: number;
    moved: boolean;
  } | null>(null);

  const totalDuration = useMemo(() => Math.max(0.1, getProjectDuration(project)), [project]);

  // Fit stage scale to container
  useEffect(() => {
    if (!containerRef.current || !project) return;
    const updateScale = () => {
      const el = containerRef.current;
      if (!el) return;
      const padW = el.clientWidth - 44;
      const padH = el.clientHeight - 56;
      if (padW <= 0 || padH <= 0) return;
      const s = Math.min(padW / project.width, padH / project.height);
      setStageScale(Math.max(0.01, Math.min(1.2, s)));
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [project?.width, project?.height]);

  // Playback RAF loop (honors Jianying J/K/L shuttle playbackRate)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const state = useEditorStore.getState();
      const dt = ((now - last) / 1000) * (state.playbackRate || 1);
      last = now;
      const cur = state.playhead;
      const next = cur + dt;
      if (next >= totalDuration) {
        setPlayhead(0);
        setIsPlaying(false);
        return;
      }
      setPlayhead(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, totalDuration, setPlayhead, setIsPlaying]);

  // Collect all clips and active clips at playhead
  const { allVisualClips, allAudioClips, activeLayers } = useMemo(() => {
    if (!project)
      return {
        allVisualClips: [] as ActiveLayer[],
        allAudioClips: [] as ActiveLayer[],
        activeLayers: [] as ActiveLayer[],
      };
    const ordered = [...project.tracks].reverse(); // bottom track first, top track last
    const visuals: ActiveLayer[] = [];
    const audios: ActiveLayer[] = [];
    const actives: ActiveLayer[] = [];

    for (const track of ordered) {
      for (const clip of track.clips) {
        if (clip.type === 'adjustment' || clip.disabled || track.hidden || playhead < clip.at - 1 || playhead > clip.at + clip.duration + 0.25) continue;
        if (clip.type === 'audio') {
          audios.push({ track, clip });
        } else {
          visuals.push({ track, clip });
          if (clip.type === 'video') audios.push({ track, clip });
        }
        if (!track.hidden && playhead >= clip.at && playhead < clip.at + clip.duration) {
          actives.push({ track, clip });
        }
      }
    }
    return { allVisualClips: visuals, allAudioClips: audios, activeLayers: actives };
  }, [project, playhead]);

  const selectedActiveVisual = useMemo(() => {
    if (!selectedClipId) return null;
    return (
      activeLayers.find(
        (l) => l.clip.id === selectedClipId && l.clip.type !== 'audio'
      ) ?? null
    );
  }, [activeLayers, selectedClipId]);

  // Sync video, audio, and OpenFilm iframe.frame(t)
  useEffect(() => {
    for (const { track, clip } of allVisualClips) {
      const active = !track.hidden && playhead >= clip.at && playhead < clip.at + clip.duration;
      const localT = (playhead - clip.at) * clip.speed;
      const sourceT = clip.reverse ? Math.max(clip.inPoint, clip.outPoint - localT) : clip.inPoint + localT;

      if (clip.type === 'video') {
        const vid = videoRefs.current.get(clip.id);
        if (!vid) continue;
        const fadeEnv = active ? computeClipFadeEnvelope(clip, playhead) : 1;
        const muted = Boolean(track.muted || track.hidden || clip.muted || clip.volume <= 0);
        vid.muted = muted;
        vid.volume = muted ? 0 : Math.min(1, Math.max(0, clip.volume * fadeEnv));
        vid.preservesPitch = true;
        const rawRate = clip.speed * playbackRate;
        vid.playbackRate = Math.min(4, Math.max(0.25, rawRate));
        if (active) {
          if (!vid.seeking && Math.abs(vid.currentTime - sourceT) > (isPlaying && !clip.reverse ? 0.28 : 0.016)) {
            try {
              vid.currentTime = Math.max(0, sourceT);
            } catch {
              // ignore unready seek
            }
          }
          if (isPlaying && !clip.reverse && vid.paused) {
            void vid.play().catch(() => {});
          } else if ((!isPlaying || clip.reverse) && !vid.paused) {
            vid.pause();
          }
        } else if (!vid.paused) {
          vid.pause();
        }
      }

      if (clip.type === 'scene') {
        const iframe = iframeRefs.current.get(clip.id);
        if (iframe && active) syncSceneIframe(iframe, clip, playhead);
      }
    }

    for (const { track, clip } of allAudioClips) {
      if (clip.type !== 'audio') continue;
      const aud = audioRefs.current.get(clip.id);
      if (!aud) continue;
      const active =
        !track.hidden && !track.muted && !clip.muted && playhead >= clip.at && playhead < clip.at + clip.duration;
      const fadeEnv = active ? computeClipFadeEnvelope(clip, playhead) : 1;
      const localT = (playhead - clip.at) * clip.speed;
      const sourceT = clip.reverse ? Math.max(clip.inPoint, clip.outPoint - localT) : clip.inPoint + localT;
      aud.volume = Math.min(1, Math.max(0, clip.volume * fadeEnv));
      aud.preservesPitch = true;
      aud.playbackRate = Math.min(4, Math.max(0.25, clip.speed * playbackRate));
      if (active && isPlaying && !clip.reverse) {
        if (Math.abs(aud.currentTime - sourceT) > 0.28) {
          try {
            aud.currentTime = Math.max(0, sourceT);
          } catch {
            // ignore
          }
        }
        if (aud.paused) void aud.play().catch(() => {});
      } else {
        if (!aud.paused) aud.pause();
        // Reversed audio cannot play backwards natively: seek per-frame like reversed video.
        if (active && Math.abs(aud.currentTime - sourceT) > (clip.reverse && isPlaying ? 0.016 : 0.1)) {
          try {
            aud.currentTime = Math.max(0, sourceT);
          } catch {
            // ignore
          }
        }
      }
    }
  }, [allVisualClips, allAudioClips, playhead, isPlaying, playbackRate]);

  const startTransformDrag = (
    e: React.MouseEvent,
    clip: Clip,
    mode: TransformHandleMode,
    trackLocked = false
  ) => {
    if (e.button !== 0 || !project) return;
    e.stopPropagation();
    setSelectedClip(clip.id);
    if (editingTextClipId && editingTextClipId !== clip.id) {
      setEditingTextClipId(null);
    }
    if (trackLocked || editingTextClipId === clip.id) return;

    const localT = Math.max(0, Math.min(clip.duration, playhead - clip.at));
    const ev = evaluateClipTransformAt(clip, localT);
    const shellRect = stageShellRef.current?.getBoundingClientRect();
    const centerClientX = shellRect
      ? shellRect.left + (ev.left + ev.width / 2) * stageScale
      : e.clientX;
    const centerClientY = shellRect
      ? shellRect.top + (ev.top + ev.height / 2) * stageScale
      : e.clientY;
    const startAngleDeg =
      (Math.atan2(e.clientY - centerClientY, e.clientX - centerClientX) * 180) / Math.PI;

    dragStateRef.current = {
      mode,
      clipId: clip.id,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: clip.keyframes?.length ? ev.baseLeft : clip.transform.left,
      origTop: clip.keyframes?.length ? ev.baseTop : clip.transform.top,
      origWidth: ev.width,
      origHeight: ev.height,
      origBaseWidth: clip.transform.width,
      origBaseHeight: clip.transform.height,
      origRotate: ev.rotate,
      centerClientX,
      centerClientY,
      startAngleDeg,
      moved: false,
    };
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>, clip?: Clip, trackLocked = false) => {
    if (pinMode && project && containerRef.current) {
      e.stopPropagation();
      const stageEl = e.currentTarget.closest('[data-stage-canvas="true"]') as HTMLElement | null;
      if (!stageEl) return;
      const rect = stageEl.getBoundingClientRect();
      const x = Number(((e.clientX - rect.left) / rect.width).toFixed(3));
      const y = Number(((e.clientY - rect.top) / rect.height).toFixed(3));
      setPinDraft({ x, y });
      setPinNote('');
      return;
    }

    if (clip && project) {
      startTransformDrag(e, clip, 'move', trackLocked);
    } else {
      setSelectedClip(null);
      setEditingTextClipId(null);
    }
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragStateRef.current;
      const curProject = useEditorStore.getState().project;
      if (!drag || !curProject) return;
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 2 && !drag.moved) return;
      drag.moved = true;

      const rawDx = (e.clientX - drag.startX) / stageScale;
      const rawDy = (e.clientY - drag.startY) / stageScale;
      const rad = (-drag.origRotate * Math.PI) / 180;
      const dx = drag.mode === 'move' ? rawDx : rawDx * Math.cos(rad) - rawDy * Math.sin(rad);
      const dy = drag.mode === 'move' ? rawDy : rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
      const next = structuredClone(curProject);
      let targetClip: Clip | undefined;
      for (const t of next.tracks) {
        const c = t.clips.find((x) => x.id === drag.clipId);
        if (c) {
          targetClip = c;
          break;
        }
      }
      if (!targetClip) return;

      if (drag.mode === 'move') {
        let nextLeft = drag.origLeft + dx;
        let nextTop = drag.origTop + dy;
        let snapX = false;
        let snapY = false;

        // Jianying Canvas Center & Edge Magnetic Snap (account for keyframed scale offset)
        const snapThreshold = 12;
        const scaleOffsetX = (drag.origBaseWidth - drag.origWidth) / 2;
        const scaleOffsetY = (drag.origBaseHeight - drag.origHeight) / 2;
        const visLeft = nextLeft + scaleOffsetX;
        const visTop = nextTop + scaleOffsetY;
        const centerX = visLeft + drag.origWidth / 2;
        const centerY = visTop + drag.origHeight / 2;
        if (Math.abs(centerX - curProject.width / 2) <= snapThreshold) {
          nextLeft = curProject.width / 2 - drag.origWidth / 2 - scaleOffsetX;
          snapX = true;
        } else if (Math.abs(visLeft) <= 10) {
          nextLeft = -scaleOffsetX;
        } else if (Math.abs(visLeft + drag.origWidth - curProject.width) <= 10) {
          nextLeft = curProject.width - drag.origWidth - scaleOffsetX;
        }

        if (Math.abs(centerY - curProject.height / 2) <= snapThreshold) {
          nextTop = curProject.height / 2 - drag.origHeight / 2 - scaleOffsetY;
          snapY = true;
        } else if (Math.abs(visTop) <= 10) {
          nextTop = -scaleOffsetY;
        } else if (Math.abs(visTop + drag.origHeight - curProject.height) <= 10) {
          nextTop = curProject.height - drag.origHeight - scaleOffsetY;
        }

        setSnapGuides({ centerX: snapX, centerY: snapY });
        if (targetClip.keyframes && targetClip.keyframes.length > 0) {
          const curPh = useEditorStore.getState().playhead;
          const lt = Number(Math.max(0, Math.min(targetClip.duration, curPh - targetClip.at)).toFixed(3));
          const ev = evaluateClipTransformAt(targetClip, lt);
          const list = [...targetClip.keyframes];
          const idx = list.findIndex((k) => Math.abs(k.time - lt) <= 0.04);
          const prev = idx >= 0 ? list[idx] : undefined;
          const pt: KeyframePoint = {
            id: prev?.id ?? `kf-${Date.now().toString(36)}`,
            time: lt,
            scale: prev?.scale ?? ev.scale,
            left: Math.round(nextLeft),
            top: Math.round(nextTop),
            rotate: prev?.rotate ?? ev.rotate,
            opacity: prev?.opacity ?? ev.opacity,
            easing: prev?.easing ?? 'ease-out',
            bezier: prev?.bezier,
          };
          if (idx >= 0) list[idx] = pt;
          else list.push(pt);
          list.sort((a, b) => a.time - b.time);
          targetClip.keyframes = list;
        } else {
          targetClip.transform.left = Math.round(nextLeft);
          targetClip.transform.top = Math.round(nextTop);
        }
      } else if (drag.mode === 'rotate') {
        const curAngle =
          (Math.atan2(e.clientY - drag.centerClientY, e.clientX - drag.centerClientX) * 180) / Math.PI;
        let nextRot = Math.round(drag.origRotate + (curAngle - drag.startAngleDeg));
        while (nextRot > 180) nextRot -= 360;
        while (nextRot < -180) nextRot += 360;
        for (const snapDeg of [-180, -90, 0, 90, 180]) {
          if (Math.abs(nextRot - snapDeg) <= 3) {
            nextRot = snapDeg;
            break;
          }
        }
        if (targetClip.keyframes && targetClip.keyframes.length > 0) {
          const curPh = useEditorStore.getState().playhead;
          const lt = Number(Math.max(0, Math.min(targetClip.duration, curPh - targetClip.at)).toFixed(3));
          const ev = evaluateClipTransformAt(targetClip, lt);
          const list = [...targetClip.keyframes];
          const idx = list.findIndex((k) => Math.abs(k.time - lt) <= 0.04);
          const prev = idx >= 0 ? list[idx] : undefined;
          const pt: KeyframePoint = {
            id: prev?.id ?? `kf-${Date.now().toString(36)}`,
            time: lt,
            scale: prev?.scale ?? ev.scale,
            left: prev?.left ?? Math.round(ev.baseLeft),
            top: prev?.top ?? Math.round(ev.baseTop),
            rotate: nextRot,
            opacity: prev?.opacity ?? ev.opacity,
            easing: prev?.easing ?? 'ease-out',
            bezier: prev?.bezier,
          };
          if (idx >= 0) list[idx] = pt;
          else list.push(pt);
          list.sort((a, b) => a.time - b.time);
          targetClip.keyframes = list;
        } else {
          targetClip.transform.rotate = nextRot;
        }
      } else {
        // 8-handle resize: corners lock aspect ratio (Jianying style), edges stretch single axis
        const ratio = Math.max(0.01, drag.origWidth / Math.max(1, drag.origHeight));
        const minSize = 36;
        let left = drag.origLeft;
        let top = drag.origTop;
        let width = drag.origWidth;
        let height = drag.origHeight;

        if (drag.mode === 'se') {
          width = Math.max(minSize, drag.origWidth + dx);
          height = width / ratio;
        } else if (drag.mode === 'nw') {
          width = Math.max(minSize, drag.origWidth - dx);
          height = width / ratio;
          left = drag.origLeft + (drag.origWidth - width);
          top = drag.origTop + (drag.origHeight - height);
        } else if (drag.mode === 'ne') {
          width = Math.max(minSize, drag.origWidth + dx);
          height = width / ratio;
          top = drag.origTop + (drag.origHeight - height);
        } else if (drag.mode === 'sw') {
          width = Math.max(minSize, drag.origWidth - dx);
          height = width / ratio;
          left = drag.origLeft + (drag.origWidth - width);
        } else if (drag.mode === 'e') {
          width = Math.max(minSize, drag.origWidth + dx);
        } else if (drag.mode === 'w') {
          width = Math.max(minSize, drag.origWidth - dx);
          left = drag.origLeft + (drag.origWidth - width);
        } else if (drag.mode === 's') {
          height = Math.max(minSize, drag.origHeight + dy);
        } else if (drag.mode === 'n') {
          height = Math.max(minSize, drag.origHeight - dy);
          top = drag.origTop + (drag.origHeight - height);
        }

        if (targetClip.keyframes && targetClip.keyframes.length > 0) {
          const curPh = useEditorStore.getState().playhead;
          const lt = Number(Math.max(0, Math.min(targetClip.duration, curPh - targetClip.at)).toFixed(3));
          const ev = evaluateClipTransformAt(targetClip, lt);
          const isVerticalEdge = drag.mode === 'n' || drag.mode === 's';
          const scaleFactor = isVerticalEdge
            ? height / Math.max(1, targetClip.transform.height)
            : width / Math.max(1, targetClip.transform.width);
          const nextScale = Number(Math.max(0.1, Math.min(4, scaleFactor)).toFixed(3));
          const scaledW = targetClip.transform.width * nextScale;
          const scaledH = targetClip.transform.height * nextScale;
          const origVisLeft = drag.origLeft + (drag.origBaseWidth - drag.origWidth) / 2;
          const origVisTop = drag.origTop + (drag.origBaseHeight - drag.origHeight) / 2;
          const anchorRight = drag.mode.includes('w');
          const anchorBottom = drag.mode.includes('n');
          const newVisLeft = anchorRight ? origVisLeft + (drag.origWidth - scaledW) : origVisLeft;
          const newVisTop = anchorBottom ? origVisTop + (drag.origHeight - scaledH) : origVisTop;
          const kfLeft = Math.round(newVisLeft + scaledW / 2 - targetClip.transform.width / 2);
          const kfTop = Math.round(newVisTop + scaledH / 2 - targetClip.transform.height / 2);
          const list = [...targetClip.keyframes];
          const idx = list.findIndex((k) => Math.abs(k.time - lt) <= 0.04);
          const prev = idx >= 0 ? list[idx] : undefined;
          const pt: KeyframePoint = {
            id: prev?.id ?? `kf-${Date.now().toString(36)}`,
            time: lt,
            scale: nextScale,
            left: drag.mode === 'e' || drag.mode === 's' || drag.mode === 'se' ? (prev?.left ?? Math.round(ev.baseLeft)) : kfLeft,
            top: drag.mode === 'e' || drag.mode === 's' || drag.mode === 'se' ? (prev?.top ?? Math.round(ev.baseTop)) : kfTop,
            rotate: prev?.rotate ?? ev.rotate,
            opacity: prev?.opacity ?? ev.opacity,
            easing: prev?.easing ?? 'ease-out',
            bezier: prev?.bezier,
          };
          if (idx >= 0) list[idx] = pt;
          else list.push(pt);
          list.sort((a, b) => a.time - b.time);
          targetClip.keyframes = list;
        } else {
          targetClip.transform.left = Math.round(left);
          targetClip.transform.top = Math.round(top);
          targetClip.transform.width = Math.round(width);
          targetClip.transform.height = Math.round(height);
        }
      }

      useEditorStore.setState({ project: next });
    };

    const onUp = () => {
      const drag = dragStateRef.current;
      if (!drag) return;
      dragStateRef.current = null;
      setSnapGuides({ centerX: false, centerY: false });
      if (!drag.moved) return;
      const cur = useEditorStore.getState().project;
      const label =
        drag.mode === 'move'
          ? '调整画面位置'
          : drag.mode === 'rotate'
          ? '旋转画面角度'
          : '缩放画面尺寸';
      if (cur) void saveProjectLocal(cur, label);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [stageScale, saveProjectLocal]);

  // Drop asset directly onto Stage Canvas as Picture-in-Picture / Overlay (Jianying Canvas Drop)
  const handleStageDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setStageDropHighlight(false);
    if (!project || !stageShellRef.current) return;

    const raw = e.dataTransfer.getData('application/x-vlogcut-asset');
    if (!raw) return;
    try {
      const asset = JSON.parse(raw) as DraggedAssetPayload;
      const rect = stageShellRef.current.getBoundingClientRect();
      const dropX = Math.round((e.clientX - rect.left) / stageScale);
      const dropY = Math.round((e.clientY - rect.top) / stageScale);

      if (asset.kind === 'filter-preset' && asset.filterPresetId) {
        const eligible = activeLayers.filter((l) => !l.track.locked && (l.clip.type === 'video' || l.clip.type === 'image'));
        const hitId = (selectedActiveVisual && !selectedActiveVisual.track.locked && (selectedActiveVisual.clip.type === 'video' || selectedActiveVisual.clip.type === 'image')
          ? selectedActiveVisual.clip.id
          : eligible[eligible.length - 1]?.clip.id);
        if (hitId) {
          await runOp({ type: 'apply_color_preset', clipId: hitId, presetId: asset.filterPresetId });
        }
        return;
      }

      if (asset.kind === 'lut-file' && asset.lutPath) {
        const eligible = activeLayers.filter((l) => !l.track.locked && (l.clip.type === 'video' || l.clip.type === 'image'));
        const hitId = (selectedActiveVisual && !selectedActiveVisual.track.locked && (selectedActiveVisual.clip.type === 'video' || selectedActiveVisual.clip.type === 'image')
          ? selectedActiveVisual.clip.id
          : eligible[eligible.length - 1]?.clip.id);
        if (hitId) {
          await runOp({
            type: 'apply_lut',
            clipId: hitId,
            lutPath: asset.lutPath,
            lutName: asset.lutName ?? asset.name,
            lutIntensity: 1,
          });
        }
        return;
      }

      const overlayTrack = project.tracks.find(
        (t) => !t.locked && (t.id === 'track-overlay' || t.kind === 'overlay')
      );

      if (asset.kind === 'media' && asset.src && (asset.mediaType === 'video' || asset.mediaType === 'image')) {
        const pipW = Math.round(project.width * 0.42);
        const pipH = Math.round(project.height * 0.42);
        const left = Math.max(0, Math.min(project.width - pipW, Math.round(dropX - pipW / 2)));
        const top = Math.max(0, Math.min(project.height - pipH, Math.round(dropY - pipH / 2)));
        await runOp({
          type: 'add_clip',
          clipType: asset.mediaType,
          trackId: overlayTrack?.id,
          name: asset.name,
          src: asset.src,
          at: playhead,
          inPoint: 0,
          outPoint: asset.duration && asset.duration > 0 ? asset.duration : 4,
          transform: {
            left,
            top,
            width: pipW,
            height: pipH,
            rotate: 0,
            opacity: 1,
            borderRadius: 16,
            objectFit: 'cover',
          },
          avoidOverlap: false,
        });
      } else if (asset.kind === 'text-preset' && asset.textStyle) {
        await runOp({
          type: 'add_clip',
          clipType: isSubtitlePreset({ category: asset.textCategory, id: asset.textPresetId })
            ? 'subtitle'
            : 'text',
          name: asset.textStyle.content.slice(0, 12) || '字幕',
          at: playhead,
          inPoint: 0,
          outPoint: 2.8,
          text: asset.textStyle,
        });
      }
    } catch {
      // ignore invalid drop
    }
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinDraft || !pinNote.trim()) return;
    await addAnnotation({
      time: playhead,
      clipId: selectedClipId ?? undefined,
      point: pinDraft,
      note: pinNote.trim(),
    });
    setPinDraft(null);
    setPinNote('');
  };

  const fps = project?.fps ?? 30;
  const openPinsNearPlayhead = annotations.filter(
    (a) => a.status === 'open' && a.point && (a.time === undefined || Math.abs(a.time - playhead) <= 1.2)
  );

  return (
    <section className="preview flex-1 bg-[var(--bg-canvas)] flex flex-col min-w-0 min-h-0 select-none">
      {/* Stage Canvas Viewport */}
      <div
        ref={containerRef}
        className={`flex-1 relative flex items-center justify-center overflow-hidden p-5 ${
          pinMode ? 'cursor-crosshair' : ''
        }`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !pinMode) {
            setSelectedClip(null);
            setEditingTextClipId(null);
          }
        }}
      >
        {project && (
          <div
            ref={stageShellRef}
            data-stage-canvas="true" onMouseDownCapture={selectRegion}
            onMouseDown={(e) => handleStageMouseDown(e)}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-vlogcut-asset')) {
                e.preventDefault();
                setStageDropHighlight(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setStageDropHighlight(false);
            }}
            onDrop={(e) => void handleStageDrop(e)}
            style={{
              width: project.width * stageScale,
              height: project.height * stageScale,
            }}
            data-keep-dark="true"
            className={`relative bg-black shadow-[0_20px_60px_rgba(0,0,0,0.85)] border transition-colors ${
              stageDropHighlight ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40' : 'border-white/[0.08]'
            }`}
          >{region&&<div className="region" style={{left:region.x*100+'%',top:region.y*100+'%',width:region.w*100+'%',height:region.h*100+'%'}}/>}
            {/* Scaled Logical Stage (1920x1080 or 1080x1920 etc.) */}
            <div
              style={{
                width: project.width,
                height: project.height,
                transform: `scale(${stageScale})`,
                transformOrigin: 'top left',
              }}
              className="relative overflow-hidden"
            >
              {allVisualClips.map(({ track, clip }) => {
                const isActive = !track.hidden && playhead >= clip.at && playhead < clip.at + clip.duration;
                const fadeEnv = isActive ? computeClipFadeEnvelope(clip, playhead) : 0;
                const localT = Math.max(0, Math.min(clip.duration, playhead - clip.at));
                const textFade =
                  (clip.type === 'text' || clip.type === 'subtitle') &&
                  clip.text?.animationStyle === 'editorial-fade' &&
                  isActive &&
                  (isPlaying || localT > 0.001)
                    ? Math.min(
                        Math.min(1, localT / 0.24),
                        Math.min(1, Math.max(0, clip.duration - localT) / 0.22)
                      )
                    : 1;
                const ev = evaluateClipTransformAt(clip, localT);
                const grade = gradeSpans(project, track.id, clip).find(s => localT >= s.start && localT < s.end)?.grade ?? clip.filter;
                const previous = track.clips[track.clips.indexOf(clip)-1];
                const tr=previous?.transitionOut;
                const blend=tr&&['dissolve','fade-black','whip_blur'].includes(tr.type)&&Math.abs(previous.at+previous.duration-clip.at-tr.duration)<.002;
                const f=blend&&tr.duration>0?Math.min(1,localT/tr.duration):1;
                const exit=clip.transitionOut;
                const exitFade=exit?.type==='fade-black'&&exit.duration>0?Math.max(0,Math.min(1,2*(clip.duration-localT)/exit.duration-1)):1;
                const transitionAlpha=exitFade*(tr?.type==='fade-black'?Math.max(0,f*2-1):f);
                const css=computeCssFilter(grade);
                const filterStr = tr?.type==='whip_blur'&&f<1?(css==='none'?'':css)+' blur('+Math.sin(f*Math.PI)*8+'px)':css;
                const isEditingThisText = editingTextClipId === clip.id;
                const lutPath = grade?.lutPath;
                const lutUrl =
                  (clip.type === 'video' || clip.type === 'image') &&
                  lutPath && activeProjectId
                    ? projectFileUrl(activeProjectId, lutPath, luts.find((lut) => lut.relativePath === lutPath)?.modifiedAtMs)
                    : '';

                const boxStyle: React.CSSProperties = {
                  position: 'absolute',
                  left: ev.left,
                  top: ev.top,
                  width: ev.width,
                  height: ev.height,
                  transform: ev.rotate ? `rotate(${ev.rotate}deg)` : undefined,
                  opacity: isActive ? (isEditingThisText ? 1 : ev.opacity * fadeEnv * textFade * transitionAlpha) : 0,
                  pointerEvents: isActive ? 'auto' : 'none',
                  borderRadius: ev.borderRadius,
                  filter: filterStr,
                  overflow: 'hidden',
                };

                const matchedMedia =
                  clip.type === 'video' && clip.src
                    ? mediaFiles.find((m) => m.relativePath === clip.src)
                    : undefined;
                const effectiveSrc =
                  proxyPreviewEnabled &&
                  matchedMedia?.proxyStatus === 'ready' &&
                  matchedMedia.proxyPath
                    ? matchedMedia.proxyPath
                    : clip.src;

                const fileUrl =
                  effectiveSrc && activeProjectId
                    ? projectFileUrl(activeProjectId, effectiveSrc, effectiveSrc === matchedMedia?.proxyPath ? matchedMedia?.proxyModifiedAtMs : undefined)
                    : '';

                return (
                  <div
                    key={clip.id}
                    onMouseDown={(e) => handleStageMouseDown(e, clip, Boolean(track.locked))}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!track.locked && (clip.type === 'text' || clip.type === 'subtitle')) {
                        setSelectedClip(clip.id, track.id);
                        setEditingTextClipId(clip.id);
                      }
                    }}
                    style={boxStyle}
                  >
                    {(clip.type === 'video' || clip.type === 'image') && fileUrl && (
                      <ClipVisualMedia
                        clip={clip}
                        fileUrl={fileUrl}
                        lutUrl={lutUrl}
                        lutIntensity={grade?.lutIntensity ?? 1}
                        grain={grade?.grain ?? 0}
                        width={ev.width}
                        height={ev.height}
                        isPlaying={isPlaying}
                        playhead={playhead}
                        active={isActive}
                        videoRefs={videoRefs}
                      />
                    )}

                    {clip.type === 'scene' && fileUrl && (
                      <iframe
                        ref={(el) => {
                          if (el) iframeRefs.current.set(clip.id, el);
                          else iframeRefs.current.delete(clip.id);
                        }}
                        src={fileUrl}
                        title={clip.name}
                        onLoad={() => {
                          const iframe = iframeRefs.current.get(clip.id);
                          if (iframe && isActive) syncSceneIframe(iframe, clip, playhead);
                        }}
                        className="w-full h-full border-0 pointer-events-none bg-transparent"
                      />
                    )}

                    {(clip.type === 'text' || clip.type === 'subtitle') && clip.text && (
                      <div
                        style={{
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent:
                            clip.text.align === 'left'
                              ? 'flex-start'
                              : clip.text.align === 'right'
                              ? 'flex-end'
                              : 'center',
                          textAlign: clip.text.align ?? 'center',
                          fontFamily: clip.text.fontFamily,
                          fontSize: clip.text.fontSize,
                          fontWeight: clip.text.bold ? 800 : 400,
                          fontStyle: clip.text.italic ? 'italic' : 'normal',
                          color: clip.text.color,
                          letterSpacing: clip.text.letterSpacing ? `${clip.text.letterSpacing}px` : undefined,
                          WebkitTextStroke:
                            clip.text.strokeWidth && clip.text.strokeColor
                              ? `${clip.text.strokeWidth}px ${clip.text.strokeColor}`
                              : undefined,
                          textShadow: '0 4px 12px rgba(0,0,0,0.7)',
                          padding: '10px 24px',
                        }}
                      >
                        {isEditingThisText ? (
                          <textarea
                            autoFocus
                            value={clip.text.content}
                            onMouseDown={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              previewAndCommitClip(clip.id, {
                                text: { ...clip.text!, content: e.target.value },
                              })
                            }
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                                e.preventDefault();
                                setEditingTextClipId(null);
                              }
                            }}
                            onBlur={() => setEditingTextClipId(null)}
                            style={{
                              width: '100%',
                              height: '100%',
                              background: 'rgba(10,10,12,0.72)',
                              color: clip.text.color,
                              fontFamily: clip.text.fontFamily,
                              fontSize: clip.text.fontSize,
                              fontWeight: clip.text.bold ? 800 : 400,
                              fontStyle: clip.text.italic ? 'italic' : 'normal',
                              letterSpacing: clip.text.letterSpacing ? `${clip.text.letterSpacing}px` : undefined,
                              textAlign: clip.text.align ?? 'center',
                              border: '1px solid var(--frame)',
                              borderRadius: '12px',
                              outline: 'none',
                              resize: 'none',
                              padding: '8px 16px',
                            }}
                          />
                        ) : (() => {
                          const txt = clip.text!;
                          let primaryLine = txt.content;
                          let secondaryLine = txt.secondaryContent?.trim() ?? '';
                          if (!secondaryLine && txt.presetId === 'xhs-bilingual-minimal' && txt.content.includes('\n')) {
                            const lines = txt.content.split(/\r?\n/);
                            primaryLine = lines[0] ?? txt.content;
                            secondaryLine = lines.slice(1).join(' ').trim();
                          }
                          const isKaraoke = txt.animationStyle === 'karaoke-pop';
                          const tokens = isKaraoke ? splitKaraokeTokens(primaryLine) : [];
                          const activeIdx =
                            isKaraoke && tokens.length > 0
                              ? Math.min(
                                  tokens.length - 1,
                                  Math.floor((localT / Math.max(0.05, clip.duration)) * tokens.length)
                                )
                              : -1;
                          const hasSpaces = /\s+/.test(primaryLine.trim());

                          return (
                            <div
                              style={{
                                backgroundColor:
                                  txt.backgroundColor && txt.backgroundColor !== 'transparent'
                                    ? txt.backgroundColor
                                    : undefined,
                                padding:
                                  txt.backgroundColor && txt.backgroundColor !== 'transparent'
                                    ? '6px 18px'
                                    : undefined,
                                borderRadius: '10px',
                                display: 'inline-flex',
                                flexDirection: 'column',
                                alignItems:
                                  txt.align === 'left'
                                    ? 'flex-start'
                                    : txt.align === 'right'
                                    ? 'flex-end'
                                    : 'center',
                              }}
                            >
                              {isKaraoke ? (
                                <div
                                  className={`inline-flex flex-wrap items-center gap-y-1 ${
                                    txt.align === 'left' ? 'justify-start' : txt.align === 'right' ? 'justify-end' : 'justify-center'
                                  }`}
                                >
                                  {tokens.map((tok, tokIdx) => {
                                    const active = tokIdx === activeIdx;
                                    const passed = tokIdx < activeIdx;
                                    const hasPillBg =
                                      active && txt.highlightBgColor && txt.highlightBgColor !== 'transparent';
                                    return (
                                      <span
                                        key={`${tokIdx}-${tok}`}
                                        style={{
                                          display: 'inline-block',
                                          marginRight: hasSpaces && tokIdx < tokens.length - 1 ? '0.28em' : undefined,
                                          color: active ? txt.highlightColor ?? '#FFD60A' : txt.color,
                                          opacity: active || passed ? 1 : 0.72,
                                          backgroundColor: hasPillBg ? txt.highlightBgColor : undefined,
                                          padding: hasPillBg ? '2px 10px' : undefined,
                                          borderRadius: hasPillBg ? '8px' : undefined,
                                          transform: active ? 'scale(1.14)' : 'scale(1)',
                                          WebkitTextStroke:
                                            hasPillBg
                                              ? '0px transparent'
                                              : txt.strokeWidth && txt.strokeColor
                                              ? `${txt.strokeWidth}px ${txt.strokeColor}`
                                              : undefined,
                                          transition: 'transform 90ms ease-out, color 90ms ease-out',
                                        }}
                                      >
                                        {tok}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : (
                                <span style={{ whiteSpace: 'pre-line' }}>{primaryLine}</span>
                              )}
                              {secondaryLine && (
                                <div
                                  style={{
                                    marginTop: '6px',
                                    fontFamily: '"SF Pro Display", "Helvetica Neue", Arial, sans-serif',
                                    fontSize: txt.secondaryFontSize ?? Math.max(18, Math.round(txt.fontSize * 0.56)),
                                    color: txt.secondaryColor ?? '#D8D8DC',
                                    fontWeight: 400,
                                    letterSpacing: '2px',
                                    WebkitTextStroke: '0px transparent',
                                    opacity: 0.92,
                                  }}
                                >
                                  {secondaryLine}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                    {isActive &&
                      (clip.type === 'video' || clip.type === 'image' || clip.type === 'scene') &&
                      (grade?.vignette ?? 0) > 0.01 && (
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background: `radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,${Math.min(
                              0.78,
                              0.18 + (grade.vignette ?? 0) * 0.6
                            ).toFixed(2)}) 100%)`,
                          }}
                        />
                      )}
                  </div>
                );
              })}

              {activeLayers.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center text-white/25 text-2xl font-medium pointer-events-none">
                  当前时间点无可见画面
                </div>
              )}
            </div>

            {/* Jianying Center Magnetic Alignment Guides */}
            {snapGuides.centerX && (
              <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1px] bg-[var(--accent)] pointer-events-none z-30" />
            )}
            {snapGuides.centerY && (
              <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[1px] bg-[var(--accent)] pointer-events-none z-30" />
            )}

            {/* Jianying 8-Point Transform Handles + Top Rotation Stem (Unscaled Screen Pixels) */}
            {selectedActiveVisual && !editingTextClipId && (() => {
              const selLocalT = Math.max(
                0,
                Math.min(selectedActiveVisual.clip.duration, playhead - selectedActiveVisual.clip.at)
              );
              const selEv = evaluateClipTransformAt(selectedActiveVisual.clip, selLocalT);
              return (
              <div
                style={{
                  position: 'absolute',
                  left: selEv.left * stageScale,
                  top: selEv.top * stageScale,
                  width: selEv.width * stageScale,
                  height: selEv.height * stageScale,
                  transform: selEv.rotate
                    ? `rotate(${selEv.rotate}deg)`
                    : undefined,
                }}
                className="transform-frame pointer-events-none z-20"
              >
                {!selectedActiveVisual.track.locked && (
                  <>
                    {/* Top Rotation Stem & Handle */}
                    <div className="absolute left-1/2 -top-6 -translate-x-1/2 flex flex-col items-center pointer-events-none">
                      <div
                        onMouseDown={(e) =>
                          startTransformDrag(e, selectedActiveVisual.clip, 'rotate', false)
                        }
                        title="拖拽旋转角度（自动吸附 0° / 90°）"
                        className="w-4 h-4 rounded-full bg-white border-[1.5px] border-black/35 flex items-center justify-center text-[#111] shadow-[0_1px_4px_rgba(0,0,0,0.45)] cursor-grab active:cursor-grabbing pointer-events-auto"
                      >
                        <RotateCw className="w-2.5 h-2.5" />
                      </div>
                      <div className="w-[1.5px] h-2 bg-[var(--accent)]" />
                    </div>

                    {/* 4 Corner Handles (Proportional Scale) */}
                    {(
                      [
                        ['nw', '-left-1.5 -top-1.5 cursor-nwse-resize'],
                        ['ne', '-right-1.5 -top-1.5 cursor-nesw-resize'],
                        ['sw', '-left-1.5 -bottom-1.5 cursor-nesw-resize'],
                        ['se', '-right-1.5 -bottom-1.5 cursor-nwse-resize'],
                      ] as const
                    ).map(([dir, posCls]) => (
                      <div
                        key={dir}
                        onMouseDown={(e) =>
                          startTransformDrag(e, selectedActiveVisual.clip, dir, false)
                        }
                        className={`absolute ${posCls} transform-dot pointer-events-auto`}
                      />
                    ))}

                    {/* 4 Mid-Edge Handles (Axis Resize) */}
                    {(
                      [
                        ['n', 'left-1/2 -top-1 -translate-x-1/2 w-4 h-1.5 cursor-ns-resize'],
                        ['s', 'left-1/2 -bottom-1 -translate-x-1/2 w-4 h-1.5 cursor-ns-resize'],
                        ['w', '-left-1 top-1/2 -translate-y-1/2 w-1.5 h-4 cursor-ew-resize'],
                        ['e', '-right-1 top-1/2 -translate-y-1/2 w-1.5 h-4 cursor-ew-resize'],
                      ] as const
                    ).map(([dir, posCls]) => (
                      <div
                        key={dir}
                        onMouseDown={(e) =>
                          startTransformDrag(e, selectedActiveVisual.clip, dir, false)
                        }
                        className={`absolute ${posCls} transform-dot pointer-events-auto`}
                      />
                    ))}
                  </>
                )}
              </div>
              );
            })()}

            {/* Hidden Audio Elements */}
            {allAudioClips
              .filter((a) => a.clip.type === 'audio' && a.clip.src && activeProjectId)
              .map(({ clip }) => (
                <audio
                  key={clip.id}
                  ref={(el) => {
                    if (el) audioRefs.current.set(clip.id, el);
                    else audioRefs.current.delete(clip.id);
                  }}
                  src={projectFileUrl(activeProjectId!, clip.src!, mediaFiles.find((m) => m.relativePath === clip.src)?.modifiedAtMs)}
                  preload="auto"
                />
              ))}

            {/* Visible AI Annotation Pins on Stage */}
            {openPinsNearPlayhead.map((pin) => (
              <div
                key={pin.id}
                style={{ left: `${(pin.point?.x ?? 0.5) * 100}%`, top: `${(pin.point?.y ?? 0.5) * 100}%` }}
                title={pin.note}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-30 group"
              >
                <div className="w-6 h-6 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] flex items-center justify-center shadow-lg border border-white/80">
                  <MapPin className="w-3.5 h-3.5" />
                </div>
                <div className="hidden group-hover:block absolute left-7 top-0 w-48 bg-[var(--bg-elevated)]/95 backdrop-blur-xl border border-white/[0.12] rounded-lg p-2 text-[11px] text-[var(--text-primary)] shadow-xl">
                  {pin.note}
                </div>
              </div>
            ))}

            {/* Pin Draft Popover */}
            {pinDraft && (
              <form
                onSubmit={submitPin}
                onMouseDown={(e) => e.stopPropagation()}
                style={{
                  left: `clamp(136px, ${pinDraft.x * 100}%, calc(100% - 136px))`,
                  top: pinDraft.y > 0.65 ? undefined : `${Math.min(82, pinDraft.y * 100)}%`,
                  bottom: pinDraft.y > 0.65 ? `${Math.min(82, (1 - pinDraft.y) * 100)}%` : undefined,
                }}
                className="absolute -translate-x-1/2 mt-2 z-40 w-64 max-w-[92%] bg-[var(--bg-elevated)]/95 backdrop-blur-xl border border-white/[0.14] rounded-xl p-3 shadow-2xl"
              >
                <div className="text-[11px] font-medium text-[var(--text-primary)] mb-1.5">
                  添加画面批注 ({playhead.toFixed(2)}s)
                </div>
                <input
                  autoFocus
                  value={pinNote}
                  onChange={(e) => setPinNote(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setPinDraft(null);
                      setPinMode(false);
                    }
                  }}
                  placeholder="描述希望 AI 修改的内容..."
                  className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                <div className="flex justify-end gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPinDraft(null);
                      setPinMode(false);
                    }}
                    className="px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-[11px] font-medium"
                  >
                    保存批注
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div data-toast={toast?.message||undefined} data-toast-tone={toast?.accent||undefined} className="transport h-11 bg-[var(--bg-panel)] border-t border-white/[0.08] px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 tabular-nums text-[12px]">
          <span className="text-[var(--text-primary)] font-medium">{formatTimecode(playhead, fps)}</span>
          <span className="text-[var(--text-muted)]">/</span>
          <span className="text-[var(--text-secondary)]">{formatTimecode(totalDuration, fps)}</span>
          {playbackRate !== 1 && (
            <button
              onClick={() => setPlaybackRate(1)}
              title="点击恢复 1x 正常播放速度"
              className="px-1.5 py-0.5 rounded bg-[var(--accent)]/20 text-[var(--accent)] text-[11px] font-medium cursor-pointer"
            >
              {playbackRate}x
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => {
              setIsPlaying(false);
              setPlayhead(0);
            }}
            title="回到片头 (Home)"
            aria-label="回到片头"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setPlayhead(Math.max(0, playhead - 1 / fps))}
            title="上一帧 (←，按住 Shift 快退 1s)"
            aria-label="上一帧"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <StepBack className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setPlaybackRate(1);
              if (!isPlaying && playhead >= totalDuration - 0.01) setPlayhead(0);
              setIsPlaying(!isPlaying);
            }}
            title="播放 / 暂停 (Space / K，按 L 倍速穿梭)"
            aria-label={isPlaying ? '暂停' : '播放'}
            className="w-7 h-7 mx-1 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>
          <button
            onClick={() => setPlayhead(Math.min(totalDuration, playhead + 1 / fps))}
            title="下一帧 (→，按住 Shift 快进 1s)"
            aria-label="下一帧"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setIsPlaying(false);
              setPlayhead(totalDuration);
            }}
            title="跳到片尾 (End)"
            aria-label="跳到片尾"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {(() => {
            const videoMedia = mediaFiles.filter((m) => m.kind === 'video');
            const readyCount = videoMedia.filter((m) => m.proxyStatus === 'ready').length;
            const generatingCount = videoMedia.filter((m) => m.proxyStatus === 'generating').length;
            if (videoMedia.length === 0) return null;
            return (
              <button
                disabled={generatingCount > 0}
                onClick={() => {
                  if (generatingCount > 0) return;
                  if (readyCount === 0) {
                    setProxyPreviewEnabled(true);
                    void generateProxies(false);
                  } else {
                    setProxyPreviewEnabled(!proxyPreviewEnabled);
                  }
                }}
                title={
                  readyCount > 0
                    ? `当前已就绪 ${readyCount}/${videoMedia.length} 路 540p 低码率代理流（点击切换代理/原画预览，导出始终使用原片）`
                    : '点击使用 RTX NVENC 后台生成 540p 低码率代理流用于流畅多轨预览'
                }
                className="preview-proxy" aria-pressed={proxyPreviewEnabled}>
                {generatingCount>0?<Loader2 size={13} className="animate-spin"/>:readyCount>0?<i className="ready-dot"/>:<Gauge size={14}/>}
                <span>
                  {generatingCount > 0
                    ? '生成代理中'
                    : proxyPreviewEnabled && readyCount > 0
                    ? `540p 代理 (${readyCount}/${videoMedia.length})`
                    : readyCount > 0
                    ? '原画预览'
                    : '生成 540p 代理'}
                </span>
              </button>
            );
          })()}
          {selectedActiveVisual && !selectedActiveVisual.track.locked && (
            <button
              onClick={() =>
                void runOp({
                  type: 'apply_pip_layout',
                  clipId: selectedActiveVisual.clip.id,
                  mode: 'fullscreen',
                })
              }
              title="一键铺满画布"
              className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => setPinMode(!pinMode)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] border transition-colors duration-150 cursor-pointer ${
              pinMode
                ? 'bg-[var(--accent)] text-white border-[var(--accent)] font-medium'
                : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-white/[0.08] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>{pinMode ? '点击画面标注' : '指点 AI'}</span>
          </button>
        </div>
      </div>
    </section>
  );
};

