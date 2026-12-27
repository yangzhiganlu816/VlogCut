import type {
  ActorSource,
  BatchTimelineOp,
  Clip,
  ClipType,
  ColorGradeConfig,
  KeyframeEasing,
  KeyframePoint,
  ProjectDocument,
  TextStyleConfig,
  Track,
  TrackKind,
} from './types.js';
import { inferAspectRatio } from './film-html.js';
import { evaluateClipTransformAt } from './keyframes.js';
import { FILTER_PRESETS, TEXT_PRESETS } from './presets.js';

export interface TimelineMutationResult {
  project: ProjectDocument;
  summary: string;
  affectedClipIds?: string[];
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isAiActor(actor: ActorSource | string): boolean {
  return actor !== 'human' && actor !== 'cli' && actor !== 'system';
}

function assertTrackEditable(track: Track, actor: ActorSource): void {
  if (track.locked && isAiActor(actor)) {
    throw new Error(`Track "${track.id}" (${track.name}) is locked by the human editor; AI edits are blocked.`);
  }
}

export function cloneProject(doc: ProjectDocument): ProjectDocument {
  return structuredClone(doc);
}

function makeBoundaryKeyframe(
  clip: Clip,
  atTime: number,
  localTime: number,
  easingSource?: KeyframePoint
): KeyframePoint {
  const ev = evaluateClipTransformAt(clip, atTime);
  return {
    id: makeId('kf'),
    time: Number(localTime.toFixed(3)),
    scale: Number(ev.scale.toFixed(3)),
    left: Math.round(ev.baseLeft),
    top: Math.round(ev.baseTop),
    rotate: Number(ev.rotate.toFixed(1)),
    opacity: Number(ev.opacity.toFixed(3)),
    easing: easingSource?.easing ?? 'ease-out',
    bezier: easingSource?.bezier,
  };
}

/**
 * Slices a clip's keyframe track to a local [fromTime, toTime] timeline range,
 * inserting evaluated boundary keys so split/trim/jump-cut never jump at edges.
 */
export function sliceClipKeyframes(
  clip: Clip,
  fromTime: number,
  toTime: number
): KeyframePoint[] | undefined {
  const kfs = clip.keyframes;
  if (!kfs || kfs.length === 0) return undefined;
  const from = Math.max(0, Math.min(clip.duration, fromTime));
  const to = Math.max(from, Math.min(clip.duration, toTime));
  if (to - from <= 0.0001) return undefined;
  const sorted = [...kfs].sort((a, b) => a.time - b.time);
  const easingAt = (t: number): KeyframePoint => {
    let source = sorted[0];
    for (const k of sorted) {
      if (k.time <= t + 1e-6) source = k;
      else break;
    }
    return source;
  };
  const interior = sorted
    .filter((k) => k.time > from + 0.005 && k.time < to - 0.005)
    .map((k) => ({
      ...k,
      id: makeId('kf'),
      time: Number((k.time - from).toFixed(3)),
    }));
  const first = makeBoundaryKeyframe(clip, from, 0, easingAt(from));
  const last = makeBoundaryKeyframe(clip, to, to - from, easingAt(to));
  return [first, ...interior, last];
}

export function getProjectDuration(doc: ProjectDocument): number {
  let maxEnd = 0;
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      const end = clip.at + clip.duration;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return Number(maxEnd.toFixed(3));
}

export function findClip(doc: ProjectDocument, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of doc.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index !== -1) {
      return { track, clip: track.clips[index], index };
    }
  }
  return null;
}

export function addTrack(
  doc: ProjectDocument,
  params: { id?: string; name: string; kind?: TrackKind; position?: 'top' | 'bottom' },
  _actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const track: Track = {
    id: params.id ?? makeId('track'),
    name: params.name,
    kind: params.kind ?? 'any',
    clips: [],
  };
  if (next.tracks.some(t => t.id === track.id)) throw new Error('轨道 ID 重复');
  if (params.position === 'top') next.tracks.unshift(track);
  else next.tracks.push(track);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return { project: next, summary: `新建轨道 ${track.name}` };
}

export function updateTrack(
  doc: ProjectDocument,
  trackId: string,
  patch: Partial<Pick<Track, 'name' | 'hidden' | 'muted' | 'locked'>>,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const track = next.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error(`Track not found: ${trackId}`);
  if (isAiActor(actor) && patch.locked === false && track.locked) {
    throw new Error(`AI cannot unlock locked track "${trackId}".`);
  }
  if (patch.name !== undefined) track.name = patch.name;
  if (patch.hidden !== undefined) track.hidden = patch.hidden;
  if (patch.muted !== undefined) track.muted = patch.muted;
  if (patch.locked !== undefined) track.locked = patch.locked;
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return { project: next, summary: `更新轨道 ${track.name}` };
}

export function deleteTrack(
  doc: ProjectDocument,
  trackId: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const idx = next.tracks.findIndex((t) => t.id === trackId);
  if (idx === -1) throw new Error(`Track not found: ${trackId}`);
  assertTrackEditable(next.tracks[idx], actor);
  const [removed] = next.tracks.splice(idx, 1);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return { project: next, summary: `删除轨道 ${removed.name}` };
}

export function defaultClipForDoc(doc: ProjectDocument, input: Partial<Clip> & { type: ClipType }): Clip {
  const speed = Math.max(0.1, input.speed ?? 1);
  const inPoint = Math.max(0, input.inPoint ?? 0);
  const outPoint = Math.max(inPoint + 0.001, input.outPoint ?? inPoint + (input.duration ?? 4) * speed);
  const duration = Number(((outPoint - inPoint) / speed).toFixed(3));
  const isText = input.type === 'text' || input.type === 'subtitle';
  const defaultBox = isText
    ? {
        left: Math.round(doc.width * 0.08),
        top: input.type === 'subtitle' ? Math.round(doc.height * 0.8) : Math.round(doc.height * 0.38),
        width: Math.round(doc.width * 0.84),
        height: Math.round(doc.height * 0.14),
        rotate: 0,
        opacity: 1,
        borderRadius: 0,
        objectFit: 'contain' as const,
      }
    : {
        left: 0,
        top: 0,
        width: doc.width,
        height: doc.height,
        rotate: 0,
        opacity: 1,
        borderRadius: 0,
        objectFit: 'contain' as const,
      };

  return {
    id: input.id ?? makeId('clip'),
    sourceKind:input.sourceKind,shotGroup:input.shotGroup,
    type: input.type,
    name: input.name ?? (input.src?.split('/').pop() || input.text?.content?.slice(0, 14) || '片段'),
    src: input.src,
    at: Math.max(0, Number((input.at ?? 0).toFixed(3))),
    inPoint,
    outPoint,
    duration,
    speed,
    reverse: input.reverse ?? false,
    volume: input.volume ?? 1,
    muted: input.muted ?? false,
    disabled: input.disabled ?? false,
    audioEq: input.audioEq,
    fadeIn: input.fadeIn,
    fadeOut: input.fadeOut,
    audioAutomation: input.audioAutomation ? structuredClone(input.audioAutomation) : undefined,
    transitionIn: input.transitionIn,
    transitionOut: input.transitionOut,
    transform: { ...defaultBox, ...(input.transform ?? {}) },
    keyframes: input.keyframes ? structuredClone(input.keyframes) : undefined,
    filter: input.filter ?? { presetId: 'original', brightness: 0, contrast: 1, saturation: 1, warmth: 0 },
    text: input.text,
    overrides: input.overrides,
    provenance: input.provenance ? structuredClone(input.provenance) : undefined,
    className: input.className,
    origin: input.origin,
    editLock: input.editLock ? structuredClone(input.editLock) : undefined,
  };
}

function chooseTargetTrack(doc: ProjectDocument, clipType: ClipType, requestedTrackId?: string): Track {
  if (requestedTrackId) {
    const found = doc.tracks.find((t) => t.id === requestedTrackId);
    if (!found) throw new Error(`Track not found: ${requestedTrackId}`);
    return found;
  }
  if (clipType === 'scene') {
    const overlay = doc.tracks.find(
      (t) => !t.locked && (t.id === 'track-overlay' || t.kind === 'overlay')
    );
    if (overlay) return overlay;
  }
  if (clipType === 'video' || clipType === 'image') {
    const main = doc.tracks.find((t) => !t.locked && t.id === 'track-main');
    if (main) return main;
  }
  const preferredKind: TrackKind =
    clipType === 'audio' ? 'audio' : clipType === 'text' || clipType === 'subtitle' ? 'text' : 'video';
  const match = doc.tracks.find((t) => t.kind === preferredKind && !t.locked);
  if (match) return match;
  const fallback = doc.tracks.find((t) => !t.locked);
  if (fallback) return fallback;
  const created: Track = {
    id: makeId('track'),
    name: preferredKind === 'audio' ? '音频轨' : preferredKind === 'text' ? '字幕轨' : '视频轨',
    kind: preferredKind,
    clips: [],
  };
  if (preferredKind === 'text') doc.tracks.unshift(created);
  else doc.tracks.push(created);
  return created;
}

export function addClip(
  doc: ProjectDocument,
  params: Partial<Clip> & { type: ClipType; trackId?: string; avoidOverlap?: boolean; insertRipple?: boolean },
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const track = chooseTargetTrack(next, params.type, params.trackId);
  assertTrackEditable(track, actor);

  const clip = defaultClipForDoc(next, params);
  if (findClip(next, clip.id)) throw new Error('片段 ID 重复');
  if (params.insertRipple && track.clips.length > 0) {
    const sorted = [...track.clips].sort((a, b) => a.at - b.at);
    // Jianying magnetic main track insertion: snap to nearest cut point if inside an existing clip, then ripple downstream
    let insertAt = clip.at;
    for (const ex of sorted) {
      const exEnd = ex.at + ex.duration;
      if (insertAt > ex.at + 0.01 && insertAt < exEnd - 0.01) {
        insertAt = insertAt - ex.at < exEnd - insertAt ? ex.at : exEnd;
        break;
      }
    }
    // If track is packed and insertAt is past the last clip, snap seamlessly to the tail of the last clip
    const tailEnd = sorted[sorted.length - 1].at + sorted[sorted.length - 1].duration;
    if (insertAt > tailEnd) {
      insertAt = tailEnd;
    }
    clip.at = Number(insertAt.toFixed(3));
    for (const ex of track.clips) {
      if (ex.at >= clip.at - 0.005) {
        ex.at = Number((ex.at + clip.duration).toFixed(3));
      }
    }
  } else if (params.avoidOverlap !== false && track.clips.length > 0) {
    const sorted = [...track.clips].sort((a, b) => a.at - b.at);
    for (const existing of sorted) {
      const exEnd = existing.at + existing.duration;
      if (clip.at < exEnd - 0.01 && clip.at + clip.duration > existing.at + 0.01) {
        clip.at = Number(exEnd.toFixed(3));
      }
    }
  }

  track.clips.push(clip);
  track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `添加片段 ${clip.name} 到 ${track.name} (${clip.at.toFixed(2)}s)`,
    affectedClipIds: [clip.id],
  };
}

function syncSourceRange(clip: Clip) {
  const p = clip.provenance;
  if (!p) return;
  const { selectId, assetId, sourceHash, shotId, decisionId, decisionType, inMs, outMs, reason } = p;
  clip.provenance = { ...p, original: p.original ?? { selectId, assetId, sourceHash, shotId, decisionId, decisionType, inMs, outMs, reason },
    inMs: Math.round(clip.inPoint * 1000), outMs: Math.round(clip.outPoint * 1000) };
}

export function updateClip(
  doc: ProjectDocument,
  clipId: string,
  patch: Partial<Clip> & { targetTrackId?: string },
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const located = findClip(next, clipId);
  if (!located) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(located.track, actor);

  const current = located.clip;
  const nextSpeed = patch.speed !== undefined ? Math.max(0.1, patch.speed) : current.speed;
  const rawIn = patch.inPoint !== undefined ? Math.max(0, patch.inPoint) : current.inPoint;
  const nextIn =
    patch.inPoint !== undefined && patch.outPoint === undefined && patch.duration === undefined
      ? Math.min(rawIn, Math.max(0, Number((current.outPoint - 0.05).toFixed(3))))
      : rawIn;
  const nextOut =
    patch.outPoint !== undefined
      ? Math.max(nextIn + 0.05, patch.outPoint)
      : patch.duration !== undefined
      ? Number((nextIn + Math.max(0.05, patch.duration) * nextSpeed).toFixed(3))
      : current.outPoint;
  const nextDuration = Number(((nextOut - nextIn) / nextSpeed).toFixed(3));

  const updated: Clip = {
    ...current,
    ...patch,
    at: patch.at !== undefined ? Math.max(0, Number(patch.at.toFixed(3))) : current.at,
    inPoint: nextIn,
    outPoint: nextOut,
    speed: nextSpeed,
    duration: nextDuration,
    transform: patch.transform ? { ...current.transform, ...patch.transform } : current.transform,
    filter: patch.filter ? { ...current.filter, ...patch.filter } : current.filter,
    text: patch.text ? { ...(current.text ?? { content: '', fontFamily: 'sans-serif', fontSize: 48, color: '#fff' }), ...patch.text } : current.text,
    // Preserve human overrides by default unless explicitly updated
    overrides: patch.overrides !== undefined ? patch.overrides : current.overrides,
    provenance: patch.provenance !== undefined ? patch.provenance : current.provenance,
  };

  const old = current.provenance;
  const sourceChanged = updated.src !== current.src || updated.provenance?.selectId !== old?.selectId;
  if (old && (sourceChanged || nextIn !== current.inPoint || nextOut !== current.outPoint)) {
    syncSourceRange(current);
    const original = current.provenance?.original;
    if (sourceChanged) {
      const alt = old.alternatives?.find(a => a.selectId === patch.provenance?.selectId && a.sourcePath === updated.src);
      updated.provenance = alt ? {
        planId: old.planId, eventId: old.eventId, eventName: old.eventName, comparisonGroupId: old.comparisonGroupId,
        audioSelectId: old.audioSelectId, selectId: alt.selectId, assetId: alt.assetId, sourceHash: alt.sourceHash,
        shotId: alt.shotId, decisionId: alt.decisionId, decisionType: alt.decisionType, role: alt.role,
        reason: '人工替换为备选 ' + alt.selectId, protectedRanges: alt.protectedRanges ?? [],
        verificationState: alt.verificationState ?? 'UNVERIFIED',
        alternatives: old.alternatives?.filter(a => a.selectId !== alt.selectId),
      } : { planId: old.planId, verificationState: 'UNVERIFIED', reason: '手动更换源，需重新核验' };
    }
    updated.provenance = { ...updated.provenance, original };
    syncSourceRange(updated);
    if (actor === 'human' && current.origin !== 'HUMAN_PROTECTED') updated.origin = 'HUMAN_EDITED';
  }

  if (patch.targetTrackId && patch.targetTrackId !== located.track.id) {
    const targetTrack = next.tracks.find((t) => t.id === patch.targetTrackId);
    if (!targetTrack) throw new Error(`Target track not found: ${patch.targetTrackId}`);
    assertTrackEditable(targetTrack, actor);
    located.track.clips.splice(located.index, 1);
    targetTrack.clips.push(updated);
    targetTrack.clips.sort((a, b) => a.at - b.at);
  } else {
    located.track.clips[located.index] = updated;
    located.track.clips.sort((a, b) => a.at - b.at);
  }

  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `更新片段 ${updated.name}`,
    affectedClipIds: [updated.id],
  };
}

export function splitClip(
  doc: ProjectDocument,
  clipId: string,
  atTime: number,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const located = findClip(next, clipId);
  if (!located) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(located.track, actor);

  const clip = located.clip;
  const relTimeline = atTime - clip.at;
  if (relTimeline <= 0.05 || relTimeline >= clip.duration - 0.05) {
    throw new Error(`Split point ${atTime.toFixed(2)}s must be inside clip range [${clip.at.toFixed(2)}, ${(clip.at + clip.duration).toFixed(2)}].`);
  }

  const splitSourceOffset = relTimeline * clip.speed;
  const splitSourceTime = Number((clip.reverse
    ? clip.outPoint - splitSourceOffset
    : clip.inPoint + splitSourceOffset).toFixed(3));

  const leftKeyframes = sliceClipKeyframes(clip, 0, relTimeline);
  const rightKeyframes = sliceClipKeyframes(clip, relTimeline, clip.duration);

  const left: Clip = {
    ...clip,
    inPoint: clip.reverse ? splitSourceTime : clip.inPoint,
    outPoint: clip.reverse ? clip.outPoint : splitSourceTime,
    duration: Number(relTimeline.toFixed(3)),
    keyframes: leftKeyframes && leftKeyframes.length > 0 ? leftKeyframes : undefined,
  };

  const right: Clip = {
    ...structuredClone(clip),
    id: makeId('clip'),
    at: Number(atTime.toFixed(3)),
    inPoint: clip.reverse ? clip.inPoint : splitSourceTime,
    outPoint: clip.reverse ? splitSourceTime : clip.outPoint,
    duration: Number((clip.duration - relTimeline).toFixed(3)),
    keyframes: rightKeyframes && rightKeyframes.length > 0 ? rightKeyframes : undefined,
  };

  syncSourceRange(left);
  syncSourceRange(right);
  located.track.clips.splice(located.index, 1, left, right);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `在 ${atTime.toFixed(2)}s 分割片段 ${clip.name}`,
    affectedClipIds: [left.id, right.id],
  };
}

export function splitClipAtPlayhead(
  doc: ProjectDocument,
  atTime: number,
  preferredClipId?: string | null,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  if (preferredClipId) {
    const found = findClip(doc, preferredClipId);
    if (found && !(found.track.locked && isAiActor(actor))) {
      const rel = atTime - found.clip.at;
      if (rel > 0.05 && rel < found.clip.duration - 0.05) {
        return splitClip(doc, preferredClipId, atTime, actor);
      }
    }
  }

  // Jianying auto-target: prioritize main track first, then top-to-bottom unlocked tracks under playhead
  const orderedTracks = [
    ...doc.tracks.filter((t) => t.id === 'track-main'),
    ...doc.tracks.filter((t) => t.id !== 'track-main'),
  ];
  for (const track of orderedTracks) {
    if (track.locked || track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const rel = atTime - clip.at;
      if (rel > 0.05 && rel < clip.duration - 0.05) {
        return splitClip(doc, clip.id, atTime, actor);
      }
    }
  }

  throw new Error('当前播放头位置没有可分割的未锁定片段');
}

export function trimClipToPlayhead(
  doc: ProjectDocument,
  clipId: string | null | undefined,
  atTime: number,
  side: 'left' | 'right',
  options: { ripple?: boolean } = {},
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  let targetId = clipId ?? null;
  if (targetId) {
    const check = findClip(next, targetId);
    if (!check || atTime <= check.clip.at + 0.05 || atTime >= check.clip.at + check.clip.duration - 0.05) {
      targetId = null;
    }
  }
  if (!targetId) {
    const orderedTracks = [
      ...next.tracks.filter((t) => t.id === 'track-main'),
      ...next.tracks.filter((t) => t.id !== 'track-main'),
    ];
    for (const t of orderedTracks) {
      if (t.locked || t.hidden) continue;
      const hit = t.clips.find((c) => !c.disabled && atTime > c.at + 0.05 && atTime < c.at + c.duration - 0.05);
      if (hit) {
        targetId = hit.id;
        break;
      }
    }
  }
  if (!targetId) {
    throw new Error('当前播放头未处于可裁剪的片段内部');
  }

  const located = findClip(next, targetId)!;
  assertTrackEditable(located.track, actor);
  const clip = located.clip;
  const oldEnd = clip.at + clip.duration;
  const relTimeline = atTime - clip.at;

  if (relTimeline <= 0.05 || relTimeline >= clip.duration - 0.05) {
    throw new Error('裁剪位置过近片段边缘');
  }

  const useRipple = Boolean(options.ripple);
  const nextKeyframes =
    side === 'left'
      ? sliceClipKeyframes(clip, relTimeline, clip.duration)
      : sliceClipKeyframes(clip, 0, relTimeline);
  if (side === 'left') {
    const trimmedDur = relTimeline;
    if (clip.reverse) clip.outPoint = Number((clip.outPoint - relTimeline * clip.speed).toFixed(3));
    else clip.inPoint = Number((clip.inPoint + relTimeline * clip.speed).toFixed(3));
    clip.duration = Number((clip.duration - trimmedDur).toFixed(3));
    if (useRipple) {
      for (const other of located.track.clips) {
        if (other.id !== clip.id && other.at >= oldEnd - 0.005) {
          other.at = Math.max(0, Number((other.at - trimmedDur).toFixed(3)));
        }
      }
    } else {
      clip.at = Number(atTime.toFixed(3));
    }
  } else {
    const trimmedDur = clip.duration - relTimeline;
    if (clip.reverse) clip.inPoint = Number((clip.outPoint - relTimeline * clip.speed).toFixed(3));
    else clip.outPoint = Number((clip.inPoint + relTimeline * clip.speed).toFixed(3));
    clip.duration = Number(relTimeline.toFixed(3));
    if (useRipple) {
      for (const other of located.track.clips) {
        if (other.id !== clip.id && other.at >= oldEnd - 0.005) {
          other.at = Math.max(0, Number((other.at - trimmedDur).toFixed(3)));
        }
      }
    }
  }
  syncSourceRange(clip);
  if (clip.keyframes && clip.keyframes.length > 0 && nextKeyframes) {
    clip.keyframes = nextKeyframes;
  }

  located.track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `${side === 'left' ? '向左裁剪至播放头 (Q)' : '向右裁剪至播放头 (W)'}：${clip.name}`,
    affectedClipIds: [clip.id],
  };
}

export function deleteClip(
  doc: ProjectDocument,
  clipId: string,
  options: { ripple?: boolean } = {},
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const located = findClip(next, clipId);
  if (!located) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(located.track, actor);

  const [removed] = located.track.clips.splice(located.index, 1);
  if (options.ripple) {
    const gap = removed.duration;
    for (const c of located.track.clips) {
      if (c.at >= removed.at + removed.duration - 0.001) {
        c.at = Math.max(0, Number((c.at - gap).toFixed(3)));
      }
    }
  }
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `${options.ripple ? '波纹删除' : '删除'}片段 ${removed.name}`,
  };
}

export function applyJumpCut(
  doc: ProjectDocument,
  clipId: string,
  speechSegments: Array<{ start: number; end: number }>,
  options: { ripple?: boolean } = {},
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const located = findClip(next, clipId);
  if (!located) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(located.track, actor);

  const original = located.clip;
  const kept = speechSegments
    .map((s) => ({
      start: Math.max(original.inPoint, s.start),
      end: Math.min(original.outPoint, s.end),
    }))
    .filter((s) => s.end - s.start >= 0.12);

  if (kept.length === 0) {
    throw new Error('No non-silent speech segments remain after silence detection.');
  }

  let cursor = original.at;
  const generated: Clip[] = kept.map((seg, idx) => {
    const dur = Number(((seg.end - seg.start) / original.speed).toFixed(3));
    const fromLocal = original.reverse
      ? (original.outPoint - seg.end) / original.speed
      : (seg.start - original.inPoint) / original.speed;
    const pieceKeyframes = sliceClipKeyframes(original, fromLocal, fromLocal + dur);
    const piece: Clip = {
      ...structuredClone(original),
      id: idx === 0 ? original.id : makeId('clip'),
      name: `${original.name}#${idx + 1}`,
      at: Number(cursor.toFixed(3)),
      inPoint: Number(seg.start.toFixed(3)),
      outPoint: Number(seg.end.toFixed(3)),
      duration: dur,
      keyframes: pieceKeyframes && pieceKeyframes.length > 0 ? pieceKeyframes : undefined,
    };
    cursor += dur;
    return piece;
  });

  const oldEnd = original.at + original.duration;
  const newEnd = cursor;
  const delta = newEnd - oldEnd;

  located.track.clips.splice(located.index, 1, ...generated);
  if (options.ripple !== false && Math.abs(delta) > 0.001) {
    for (const c of located.track.clips) {
      if (!generated.some((g) => g.id === c.id) && c.at >= oldEnd - 0.01) {
        c.at = Math.max(0, Number((c.at + delta).toFixed(3)));
      }
    }
  }

  located.track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;

  const savedSec = Math.max(0, oldEnd - newEnd);
  return {
    project: next,
    summary: `AI 一键去气口：保留 ${generated.length} 段有效片段，精简 ${savedSec.toFixed(2)}s 静音`,
    affectedClipIds: generated.map((g) => g.id),
  };
}

export function batchAddSubtitles(
  doc: ProjectDocument,
  items: Array<{ start: number; end: number; text: string }>,
  stylePresetId = 'vlog-yellow-sub',
  trackId?: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const track = chooseTargetTrack(next, 'subtitle', trackId);
  assertTrackEditable(track, actor);

  const preset = TEXT_PRESETS.find((p) => p.id === stylePresetId) ?? TEXT_PRESETS[0];
  const addedIds: string[] = [];

  for (const item of items) {
    const dur = Math.max(0.2, Number((item.end - item.start).toFixed(3)));
    const clip = defaultClipForDoc(next, {
      type: 'subtitle',
      name: item.text.slice(0, 14),
      at: item.start,
      inPoint: 0,
      outPoint: dur,
      duration: dur,
      text: {
        ...preset.style,
        content: item.text,
      },
    });
    track.clips.push(clip);
    addedIds.push(clip.id);
  }

  track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `批量添加 ${items.length} 条字幕`,
    affectedClipIds: addedIds,
  };
}

export function applyColorPreset(
  doc: ProjectDocument,
  clipId: string,
  presetId: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const preset = FILTER_PRESETS.find((p) => p.id === presetId);
  if (!preset) throw new Error(`Unknown color preset: ${presetId}`);
  const found = findClip(doc, clipId);
  const keepGrain = found?.clip.filter?.grain;
  const res = updateClip(
    doc,
    clipId,
    {
      filter: {
        ...preset.grade,
        lutPath: undefined,
        lutName: undefined,
        lutIntensity: undefined,
        ...(keepGrain !== undefined ? { grain: keepGrain } : {}),
      },
    },
    actor
  );
  return {
    ...res,
    summary: `应用调色滤镜「${preset.name}」`,
  };
}

export function applyLutToClip(
  doc: ProjectDocument,
  clipId: string,
  opts: {
    lutPath?: string;
    lutName?: string;
    lutIntensity?: number;
    grain?: number;
  },
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const found = findClip(doc, clipId);
  if (!found) throw new Error(`Clip not found: ${clipId}`);
  const cur = found.clip.filter ?? {
    presetId: 'original',
    brightness: 0,
    contrast: 1,
    saturation: 1,
    warmth: 0,
  };
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  // Distinguish "not specified" (keep current LUT) from an explicit empty-string clear.
  const lutCleared = opts.lutPath === '';
  const lutProvided = typeof opts.lutPath === 'string' && opts.lutPath.length > 0;

  const nextLutPath = lutProvided ? opts.lutPath : lutCleared ? undefined : cur.lutPath;
  const nextLutName = lutProvided
    ? opts.lutName || opts.lutPath!.split('/').pop()
    : lutCleared
    ? undefined
    : cur.lutName;
  const nextPresetId = lutProvided
    ? 'lut'
    : lutCleared
    ? cur.presetId === 'lut'
      ? 'original'
      : cur.presetId
    : cur.presetId;
  const nextIntensity = lutCleared
    ? undefined
    : opts.lutIntensity !== undefined
    ? clamp01(opts.lutIntensity)
    : lutProvided
    ? cur.lutIntensity ?? 1
    : cur.lutIntensity;

  const nextFilter: ColorGradeConfig = {
    ...cur,
    presetId: nextPresetId,
    lutPath: nextLutPath,
    lutName: nextLutName,
    lutIntensity: nextIntensity,
    grain: opts.grain !== undefined ? clamp01(opts.grain) : cur.grain,
  };
  const res = updateClip(doc, clipId, { filter: nextFilter }, actor);
  const summary = lutCleared
    ? '已清除 3D LUT'
    : lutProvided
    ? `应用 3D LUT「${nextLutName}」`
    : opts.lutIntensity !== undefined && opts.grain === undefined
    ? `调整 LUT 强度至 ${Math.round((nextIntensity ?? 0) * 100)}%`
    : opts.grain !== undefined
    ? `调整胶片颗粒至 ${Math.round((nextFilter.grain ?? 0) * 100)}%`
    : nextFilter.lutPath
    ? `应用 3D LUT「${nextFilter.lutName}」`
    : '已清除 3D LUT';
  return { ...res, summary };
}

export function parseSrt(srtText: string): Array<{ start: number; end: number; text: string }> {
  const blocks = srtText.replace(/\r\n/g, '\n').trim().split(/\n\s*\n/);
  const items: Array<{ start: number; end: number; text: string }> = [];

  const toSec = (tc: string): number => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(tc.trim());
    if (!m) return 0;
    // Fractional digits are a decimal fraction of a second (handles 1/2/3-digit variants).
    const frac = Number.parseFloat(`0.${m[4]}`) || 0;
    return (
      Number.parseInt(m[1], 10) * 3600 +
      Number.parseInt(m[2], 10) * 60 +
      Number.parseInt(m[3], 10) +
      frac
    );
  };

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [rawStart, rawEnd] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!text) continue;
    const start = toSec(rawStart);
    const end = Math.max(start + 0.2, toSec(rawEnd));
    items.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), text });
  }
  return items;
}

// 按等长源区间生成可单独微调的变速片段，复用常规变速、保调与撤销路径。
export function speedRamp(doc: ProjectDocument, clipId: string, speeds: number[], actor: ActorSource = 'human'): TimelineMutationResult {
  const next = cloneProject(doc);
  const found = findClip(next, clipId);
  if (!found || !['audio','video'].includes(found.clip.type)) throw new Error('请先选择视频或音频');
  const { track, clip, index } = found;
  assertTrackEditable(track, actor);
  if (track.locked || !Array.isArray(speeds) || speeds.length < 2 || speeds.length > 12 ||
      speeds.some(s => !Number.isFinite(s) || s < 0.25 || s > 4)) throw new Error('轨道已锁定或变速参数无效');
  const step = (clip.outPoint - clip.inPoint) / speeds.length;
  if (step < 0.1 || speeds.some(s => step / s < 0.1)) throw new Error('片段太短，请减少变速分段');
  const round = (v: number) => Number(v.toFixed(3));
  let cursor = clip.at;
  const parts = speeds.map((speed, i) => {
    const n = clip.reverse ? speeds.length - 1 - i : i;
    const inPoint = round(clip.inPoint + step*n);
    const outPoint = round(clip.inPoint + step*(n+1));
    const duration = round((outPoint - inPoint) / speed);
    const keys = sliceClipKeyframes(clip, i * step / clip.speed, (i+1) * step / clip.speed);
    const last = i === speeds.length-1;
    const part: Clip = { ...structuredClone(clip), id: i ? makeId('ramp') : clip.id,
      inPoint, outPoint, at: cursor, duration, speed,
      fadeIn: i ? undefined : clip.fadeIn, fadeOut: last ? clip.fadeOut : undefined,
      transitionIn: i ? undefined : clip.transitionIn, transitionOut: last ? clip.transitionOut : undefined,
      keyframes: keys?.map(k => ({ ...k, time: Math.min(duration, round(k.time * clip.speed / speed)) })) };
    cursor = round(cursor + duration);
    return part;
  });
  const oldEnd = clip.at + clip.duration;
  for (const other of track.clips) if (other.id !== clip.id && other.at >= oldEnd - 0.0001)
    other.at = round(other.at + cursor - oldEnd);
  track.clips.splice(index, 1, ...parts);
  track.clips.sort((a,b) => a.at - b.at);
  next.version++;
  next.updatedAt = new Date().toISOString();
  return { project: next, affectedClipIds: parts.map(c => c.id), summary: '已应用分段变速 · ' + speeds.length + ' 段' };
}

export function applyBatchOps(
  doc: ProjectDocument,
  ops: BatchTimelineOp[],
  actor: ActorSource = 'human'
): TimelineMutationResult {
  let current = doc;
  const summaries: string[] = [];
  const affectedClipIds: string[] = [];

  for (const op of ops) {
    switch (op.op) {
      case 'speed_ramp': {
        const res = speedRamp(current, String(op.clipId), op.speeds as number[], actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'add_adjustment': {
        const at = Number(op.at ?? 0);
        const duration = Number(op.duration ?? Math.max(0.1, getProjectDuration(current) - at));
        if (!Number.isFinite(at) || !Number.isFinite(duration) || duration < 0.1 || at < 0) throw new Error('调整层区间无效');
        const trackId = makeId('grade');
        const layer = addTrack(current, { id: trackId, name:'调整图层', kind:'overlay', position:'top' }, actor);
        const added = addClip(layer.project, { trackId, type:'adjustment', id: typeof op.id === 'string' ? op.id : undefined,
          name:'全局调色', at, duration, filter: { presetId:'original', brightness:0, contrast:1, saturation:1, warmth:0,
            ...(op.filter as Partial<ColorGradeConfig> ?? {}) } }, actor);
        current = added.project;
        if (added.affectedClipIds) affectedClipIds.push(...added.affectedClipIds);
        summaries.push('新增调整图层');
        break;
      }
      case 'add_track': {
        const res = addTrack(
          current,
          {
            id: typeof op.id === 'string' ? op.id : undefined,
            name: typeof op.name === 'string' ? op.name : '新轨道',
            kind: typeof op.kind === 'string' ? (op.kind as TrackKind) : 'any',
            position: op.position === 'top' ? 'top' : 'bottom',
          },
          actor
        );
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'update_track': {
        const res = updateTrack(current, String(op.trackId), op as Partial<Track>, actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'delete_track': {
        const res = deleteTrack(current, String(op.trackId), actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'add_clip': {
        if (!['audio','video','image','text','subtitle','scene','adjustment'].includes(String(op.type))) throw new Error('add_clip 需要有效的 type');
        const res = addClip(current, op as unknown as Partial<Clip> & { type: ClipType; trackId?: string }, actor);
        current = res.project;
        if (res.affectedClipIds) affectedClipIds.push(...res.affectedClipIds);
        summaries.push(res.summary);
        break;
      }
      case 'update_clip': {
        const { op: _op, clipId, patch, ...fields } = op;
        const updates = (patch && typeof patch === 'object' ? patch : fields) as Partial<Clip>;
        if ('id' in updates || 'type' in updates) throw new Error('不能改写片段 ID 或类型');
        const res = updateClip(current, String(clipId), updates, actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'split_clip': {
        const res = splitClip(current, String(op.clipId), Number(op.atTime), actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'delete_clip': {
        const res = deleteClip(current, String(op.clipId), { ripple: Boolean(op.ripple) }, actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'add_subtitles': {
        const items = Array.isArray(op.items)
          ? (op.items as Array<{ start: number; end: number; text: string }>)
          : [];
        const res = batchAddSubtitles(
          current,
          items,
          typeof op.stylePresetId === 'string' ? op.stylePresetId : undefined,
          typeof op.trackId === 'string' ? op.trackId : undefined,
          actor
        );
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'apply_color_preset': {
        const res = applyColorPreset(current, String(op.clipId), String(op.presetId), actor);
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      case 'apply_lut': {
        const res = applyLutToClip(
          current,
          String(op.clipId),
          {
            lutPath: typeof op.lutPath === 'string' ? op.lutPath : undefined,
            lutName: typeof op.lutName === 'string' ? op.lutName : undefined,
            lutIntensity: typeof op.lutIntensity === 'number' ? op.lutIntensity : undefined,
            grain: typeof op.grain === 'number' ? op.grain : undefined,
          },
          actor
        );
        current = res.project;
        summaries.push(res.summary);
        break;
      }
      default:
        throw new Error(`Unsupported batch op: ${String(op.op)}`);
    }
  }

  return {
    project: current,
    summary: summaries.join('；'),
    ...(affectedClipIds.length > 0 ? { affectedClipIds } : {}),
  };
}

// 人工点击批量闭隙也不等于明确解锁。先检查整个移动集合，再修改时间轴。
function assertGapMove(track: Track, clip: Clip) {
  if (track.locked) throw Error('请选择未锁定视频轨，不能移动锁定轨道：' + track.name);
  if (clip.origin === 'HUMAN_PROTECTED' || clip.editLock?.timing) {
    throw Error('片段受人工保护或已锁定时间，不能自动移动：' + clip.name);
  }
}

// 只闭合指定切点后的空隙；保留本轨其余相对间隔，不移动其他轨道。
export function closeGapAfter(doc: ProjectDocument, clipId: string): TimelineMutationResult {
  const project = cloneProject(doc);
  const found = findClip(project, clipId);
  if (!found || found.track.locked || found.track.kind !== 'video') throw Error('请选择未锁定视频轨上的片段');
  const clips = [...found.track.clips].sort((a,b) => a.at - b.at);
  const index = clips.indexOf(found.clip);
  const tail = clips.slice(index + 1);
  const end = found.clip.at + found.clip.duration;
  const gap = tail.length ? Math.round((tail[0].at - end) * 1000) : 0;
  if (gap <= 0 || clips.slice(0,index).some(c => c.at + c.duration > end + 0.0005)) throw Error('无可安全闭合的间隙');
  for (const c of tail) assertGapMove(found.track, c);
  for (const c of tail) c.at = Number((c.at - gap / 1000).toFixed(3));
  project.updatedAt = new Date().toISOString();
  project.version++;
  return { project, summary: '本轨已闭合 ' + gap + 'ms 空隙', affectedClipIds: tail.map(c => c.id) };
}

export function closeTrackGaps(
  doc: ProjectDocument,
  trackId?: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  if (trackId !== undefined && !trackId.trim()) throw Error('轨道 ID 不能为空');
  const targets = trackId
    ? next.tracks.filter((t) => t.id === trackId)
    : next.tracks.filter((t) => t.kind === 'video' || t.kind === 'any');
  if (trackId && targets.length === 0) throw new Error(`Track not found: ${trackId}`);

  const moves: Array<{ clip: Clip; at: number }> = [];
  for (const track of targets) {
    assertTrackEditable(track, actor);
    if (track.locked) throw Error('不能消除锁定轨道的空隙：' + track.name);
    let cursor = 0;
    for (const clip of [...track.clips].sort((a, b) => a.at - b.at)) {
      if (Math.abs(clip.at - cursor) > 0.005) {
        assertGapMove(track, clip);
        moves.push({ clip, at: Number(cursor.toFixed(3)) });
      }
      cursor += clip.duration;
    }
  }
  for (const move of moves) move.clip.at = move.at;
  const movedCount = moves.length;

  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: movedCount > 0 ? `消除轨道空隙，紧凑排列 ${movedCount} 个片段` : '轨道已无空隙',
  };
}

export function duplicateClip(
  doc: ProjectDocument,
  clipId: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const located = findClip(next, clipId);
  if (!located) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(located.track, actor);

  const orig = located.clip;
  const copy: Clip = {
    ...structuredClone(orig),
    id: makeId('clip'),
    name: `${orig.name} (副本)`,
    at: Number((orig.at + orig.duration).toFixed(3)),
  };

  for (const c of located.track.clips) {
    if (c.id !== orig.id && c.at >= orig.at + orig.duration - 0.005) {
      c.at = Number((c.at + orig.duration).toFixed(3));
    }
  }
  located.track.clips.push(copy);
  located.track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `复制片段 ${orig.name}`,
    affectedClipIds: [copy.id],
  };
}

export function copyPasteGrade(
  doc: ProjectDocument,
  sourceClipId: string,
  targetClipIds: string[],
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const src = findClip(next, sourceClipId);
  if (!src) throw new Error(`Source clip not found: ${sourceClipId}`);

  const applied: string[] = [];
  for (const tid of targetClipIds) {
    const tgt = findClip(next, tid);
    if (!tgt) continue;
    assertTrackEditable(tgt.track, actor);
    tgt.clip.filter = structuredClone(src.clip.filter);
    applied.push(tid);
  }
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `将「${src.clip.name}」调色参数复制到 ${applied.length} 个片段`,
    affectedClipIds: applied,
  };
}

export function addMarker(
  doc: ProjectDocument,
  params: { time: number; label: string; color?: string }
): TimelineMutationResult {
  const next = cloneProject(doc);
  const markers = [...(next.markers ?? [])];
  markers.push({
    id: makeId('mk'),
    time: Math.max(0, Number(params.time.toFixed(3))),
    label: params.label,
    color: params.color ?? '#f59e0b',
  });
  markers.sort((a, b) => a.time - b.time);
  next.markers = markers;
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `添加时间轴标记「${params.label}」(${params.time.toFixed(2)}s)`,
  };
}

export function deleteMarker(doc: ProjectDocument, markerId: string): TimelineMutationResult {
  const next = cloneProject(doc);
  next.markers = (next.markers ?? []).filter((m) => m.id !== markerId);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return { project: next, summary: '删除时间轴标记' };
}

export function setInOutRange(
  doc: ProjectDocument,
  range: { inPoint: number; outPoint: number } | null
): TimelineMutationResult {
  const next = cloneProject(doc);
  if (!range) {
    delete next.inOutRange;
    next.updatedAt = new Date().toISOString();
    next.version += 1;
    return { project: next, summary: '清除导出入出点区间' };
  }
  const inPoint = Math.max(0, Number(range.inPoint.toFixed(3)));
  const outPoint = Math.max(inPoint + 0.1, Number(range.outPoint.toFixed(3)));
  next.inOutRange = { inPoint, outPoint };
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `设置导出区间 ${inPoint.toFixed(2)}s ~ ${outPoint.toFixed(2)}s`,
  };
}

export function reframeProject(
  doc: ProjectDocument,
  width: number,
  height: number,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  next.width = width;
  next.height = height;
  next.aspectRatio = inferAspectRatio(width, height);

  for (const track of next.tracks) {
    if (track.locked && isAiActor(actor)) continue;
    for (const clip of track.clips) {
      if (clip.type === 'video' || clip.type === 'image') {
        clip.transform = {
          ...clip.transform,
          left: 0,
          top: 0,
          width,
          height,
          objectFit: 'cover',
        };
      } else if (clip.type === 'scene') {
        clip.transform = {
          ...clip.transform,
          left: 0,
          top: 0,
          width,
          height,
        };
      } else if (clip.type === 'subtitle' || clip.type === 'text') {
        clip.transform = {
          ...clip.transform,
          left: Math.round(width * 0.08),
          top: clip.type === 'subtitle' ? Math.round(height * 0.78) : Math.round(height * 0.35),
          width: Math.round(width * 0.84),
          height: Math.round(height * 0.14),
        };
      }
    }
  }
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `智能重构画幅为 ${width}×${height} (${next.aspectRatio})`,
  };
}

export function applyPipLayout(
  doc: ProjectDocument,
  clipId: string,
  mode: 'fullscreen' | 'pip-bottom-right' | 'pip-bottom-left' | 'pip-top-right',
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const found = findClip(next, clipId);
  if (!found) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(found.track, actor);

  const W = next.width;
  const H = next.height;
  if (mode === 'fullscreen') {
    found.clip.transform = {
      ...found.clip.transform,
      left: 0,
      top: 0,
      width: W,
      height: H,
      borderRadius: 0,
      objectFit: 'cover',
    };
  } else {
    const pipW = Math.round(W * 0.28);
    const pipH = Math.round(H * 0.28);
    const pad = Math.round(Math.min(W, H) * 0.04);
    const left = mode === 'pip-bottom-left' ? pad : W - pipW - pad;
    const top = mode === 'pip-top-right' ? pad : H - pipH - pad;
    found.clip.transform = {
      ...found.clip.transform,
      left,
      top,
      width: pipW,
      height: pipH,
      borderRadius: 24,
      objectFit: 'cover',
    };
  }
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `切换「${found.clip.name}」为 ${mode === 'fullscreen' ? '全屏人像' : '圆角小窗 PiP'}`,
    affectedClipIds: [clipId],
  };
}

export function cutClipToBeats(
  doc: ProjectDocument,
  clipId: string,
  beatTimes: number[],
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const found = findClip(next, clipId);
  if (!found) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(found.track, actor);

  const orig = found.clip;
  const interiorBeats = beatTimes
    .filter((b) => b > orig.at + 0.2 && b < orig.at + orig.duration - 0.2)
    .sort((a, b) => a - b);

  if (interiorBeats.length === 0) {
    return { project: next, summary: '片段范围内无可切分的鼓点节拍', affectedClipIds: [clipId] };
  }

  const boundaries = [orig.at, ...interiorBeats, orig.at + orig.duration];
  const segments: Clip[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startT = boundaries[i];
    const endT = boundaries[i + 1];
    if (endT - startT < 0.12) continue;
    const relIn = (startT - orig.at) * orig.speed;
    const relOut = (endT - orig.at) * orig.speed;
    const pieceKeyframes = sliceClipKeyframes(orig, startT - orig.at, endT - orig.at);
    const srcIn = orig.reverse
      ? Number((orig.outPoint - relOut).toFixed(3))
      : Number((orig.inPoint + relIn).toFixed(3));
    const srcOut = orig.reverse
      ? Number((orig.outPoint - relIn).toFixed(3))
      : Number((orig.inPoint + relOut).toFixed(3));
    segments.push({
      ...structuredClone(orig),
      id: i === 0 ? orig.id : makeId('clip'),
      name: `${orig.name}·拍${i + 1}`,
      at: Number(startT.toFixed(3)),
      inPoint: srcIn,
      outPoint: srcOut,
      duration: Number((endT - startT).toFixed(3)),
      keyframes: pieceKeyframes && pieceKeyframes.length > 0 ? pieceKeyframes : undefined,
    });
  }

  found.track.clips.splice(found.index, 1, ...segments);
  found.track.clips.sort((a, b) => a.at - b.at);
  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `按音乐鼓点将「${orig.name}」卡点切分为 ${segments.length} 段`,
    affectedClipIds: segments.map((s) => s.id),
  };
}

export function upsertClipKeyframe(
  doc: ProjectDocument,
  clipId: string,
  input: {
    id?: string;
    time: number;
    scale?: number;
    left?: number;
    top?: number;
    rotate?: number;
    opacity?: number;
    easing?: KeyframeEasing;
    bezier?: [number, number, number, number];
  },
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const found = findClip(next, clipId);
  if (!found) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(found.track, actor);

  const clip = found.clip;
  const clampedTime = Number(Math.max(0, Math.min(clip.duration, input.time)).toFixed(3));
  const list = [...(clip.keyframes ?? [])];

  const existingIdx = list.findIndex(
    (k) => (input.id && k.id === input.id) || Math.abs(k.time - clampedTime) <= 0.035
  );
  const prev = existingIdx >= 0 ? list[existingIdx] : undefined;
  const evaluated = evaluateClipTransformAt(clip, clampedTime);

  const point: KeyframePoint = {
    id: prev?.id ?? input.id ?? makeId('kf'),
    time: clampedTime,
    scale: Number(Math.max(0.05, Math.min(8, input.scale ?? prev?.scale ?? evaluated.scale)).toFixed(3)),
    left: Math.round(input.left ?? prev?.left ?? evaluated.baseLeft),
    top: Math.round(input.top ?? prev?.top ?? evaluated.baseTop),
    rotate: Number((input.rotate ?? prev?.rotate ?? evaluated.rotate).toFixed(1)),
    opacity: Number(Math.max(0, Math.min(1, input.opacity ?? prev?.opacity ?? evaluated.opacity)).toFixed(3)),
    easing: input.easing ?? prev?.easing ?? 'ease-out',
    bezier: input.bezier ?? prev?.bezier,
  };

  if (existingIdx >= 0) list[existingIdx] = point;
  else list.push(point);

  list.sort((a, b) => a.time - b.time);
  clip.keyframes = list;

  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: `${existingIdx >= 0 ? '更新' : '添加'}关键帧 (${clampedTime.toFixed(2)}s · ${Math.round(point.scale * 100)}%)`,
    affectedClipIds: [clip.id],
  };
}

export function deleteClipKeyframe(
  doc: ProjectDocument,
  clipId: string,
  keyframeId: string,
  actor: ActorSource = 'human'
): TimelineMutationResult {
  const next = cloneProject(doc);
  const found = findClip(next, clipId);
  if (!found) throw new Error(`Clip not found: ${clipId}`);
  assertTrackEditable(found.track, actor);

  const clip = found.clip;
  if (keyframeId === '*') {
    clip.keyframes = undefined;
  } else {
    const remaining = (clip.keyframes ?? []).filter((k) => k.id !== keyframeId);
    clip.keyframes = remaining.length > 0 ? remaining : undefined;
  }

  next.updatedAt = new Date().toISOString();
  next.version += 1;
  return {
    project: next,
    summary: keyframeId === '*' ? `已清空「${clip.name}」全部关键帧` : `已删除关键帧`,
    affectedClipIds: [clip.id],
  };
}
