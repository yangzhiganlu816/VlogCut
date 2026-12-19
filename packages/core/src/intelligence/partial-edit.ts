import { cloneProject, defaultClipForDoc, sliceClipKeyframes } from '../timeline-ops.js';
import { masterGrade } from '../presets/master.js';
import type { AudioVolumePoint, Clip, ClipType, ProjectDocument, ProtectionRule, Track } from '../types.js';
import type { ShotIntentPlan, ShotRecord } from './contracts.js';
import { expandShot, rates } from './editplan-compiler.js';

export type PartialEditOpType =
  | 'replace_range'
  | 'replace_shot'
  | 'reorder'
  | 'insert_broll'
  | 'remove_range'
  | 'retime'
  | 'audio_only'
  | 'grade_only'
  | 'rewrite_chapter'
  | 'restore_range';

export type PartialTimeMode = 'LOCK_DURATION' | 'RIPPLE';

export interface PartialEditScope {
  clipId?: string;
  clipIds?: string[];
  shotGroupId?: string;
  chapterId?: string;
  startMs?: number;
  endMs?: number;
  trackId?: string;
  trackIds?: string[];
  audioRole?: 'dialogue' | 'voiceover' | 'music' | 'ambience' | 'sfx' | 'foley';
  mediaType?: ClipType | ClipType[];
  excludeProtected?: boolean;
}

export interface PartialReplacementItem {
  shotId?: string;
  src?: string;
  inMs?: number;
  outMs?: number;
  durationMs?: number;
  speed?: number;
  volume?: number;
  style?: ShotIntentPlan;
  text?: string;
}

export interface PartialEditRequest {
  op: PartialEditOpType;
  mode?: PartialTimeMode;
  scope: PartialEditScope;
  replacements?: PartialReplacementItem[];
  orderClipIds?: string[];
  speed?: number;
  volume?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  lookPreset?: 'campus_fresh' | 'film_warm' | 'japanese_airy' | 'night_cinematic' | 'natural_clean';
  restoreBaseDoc?: ProjectDocument;
  reason?: string;
}

export interface TimelineDiffEntry {
  kind: 'added' | 'removed' | 'modified';
  trackId: string;
  clipId: string;
  atMs: number;
  durationMs: number;
  summary: string;
}

export interface ThreeWayConflict {
  trackId: string;
  clipId?: string;
  reason: string;
  rangeMs?: { startMs: number; endMs: number };
}

export interface ThreeWayMergeResult {
  merged: boolean;
  doc: ProjectDocument;
  conflicts: ThreeWayConflict[];
  preservedHumanEdits: number;
  diff: TimelineDiffEntry[];
}

export interface ClipWriteInterval {
  trackId: string;
  clipId: string;
  effStartMs: number;
  effEndMs: number;
}

export interface ResolvedScope {
  startMs: number;
  endMs: number;
  matchedClipIds: string[];
  trackIds: string[];
  writeSet: ClipWriteInterval[];
}

const ms = (s: number) => Math.round(s * 1000);
const sec = (m: number) => Math.round(m) / 1000;
const round3 = (n: number) => Number(n.toFixed(3));

export function clipFingerprint(c: Clip): string {
  return JSON.stringify([
    c.type,
    c.src,
    ms(c.at),
    ms(c.inPoint),
    ms(c.outPoint),
    ms(c.duration),
    Number(c.speed.toFixed(4)),
    Boolean(c.reverse),
    Number(c.volume.toFixed(3)),
    Boolean(c.muted),
    Boolean(c.disabled),
    c.fadeIn ? Number(c.fadeIn.toFixed(3)) : 0,
    c.fadeOut ? Number(c.fadeOut.toFixed(3)) : 0,
    c.audioEq ?? '',
    c.audioAutomation ?? null,
    c.filter,
    c.transform,
    c.transitionIn ?? null,
    c.transitionOut ?? null,
    c.text?.content ?? '',
    c.keyframes ?? null,
    c.overrides ?? null,
    c.origin ?? '',
    c.editLock ?? null,
  ]);
}

export function diffTimelines(baseDoc: ProjectDocument, nextDoc: ProjectDocument): TimelineDiffEntry[] {
  const entries: TimelineDiffEntry[] = [];
  const baseMap = new Map<string, { trackId: string; clip: Clip }>();
  const nextMap = new Map<string, { trackId: string; clip: Clip }>();
  for (const t of baseDoc.tracks) for (const c of t.clips) baseMap.set(c.id, { trackId: t.id, clip: c });
  for (const t of nextDoc.tracks) for (const c of t.clips) nextMap.set(c.id, { trackId: t.id, clip: c });

  for (const [id, { trackId, clip }] of nextMap) {
    const old = baseMap.get(id);
    if (!old) {
      entries.push({
        kind: 'added',
        trackId,
        clipId: id,
        atMs: ms(clip.at),
        durationMs: ms(clip.duration),
        summary: `新增片段 ${clip.name || id}`,
      });
    } else if (old.trackId !== trackId || clipFingerprint(old.clip) !== clipFingerprint(clip)) {
      entries.push({
        kind: 'modified',
        trackId,
        clipId: id,
        atMs: ms(clip.at),
        durationMs: ms(clip.duration),
        summary: `调整片段 ${clip.name || id}`,
      });
    }
  }
  for (const [id, { trackId, clip }] of baseMap) {
    if (!nextMap.has(id)) {
      entries.push({
        kind: 'removed',
        trackId,
        clipId: id,
        atMs: ms(clip.at),
        durationMs: ms(clip.duration),
        summary: `移除片段 ${clip.name || id}`,
      });
    }
  }
  return entries.sort((a, b) => a.atMs - b.atMs || a.clipId.localeCompare(b.clipId));
}

function trackMatchesAudioRole(track: Track, role: NonNullable<PartialEditScope['audioRole']>): boolean {
  if (track.role) return track.role === role;
  if (track.kind !== 'audio') return false;
  if (role === 'music') {
    return track.clips.some((c) => c.audioEq === 'auto-duck') || track.id.toLowerCase().includes('music');
  }
  if (role === 'dialogue') {
    return (
      track.clips.some((c) => c.audioEq === 'clear-voice' || c.audioEq === 'voice-denoise' || c.audioEq === 'podcast') ||
      track.id.toLowerCase().includes('dialogue') ||
      track.id.toLowerCase().includes('voice')
    );
  }
  if (role === 'voiceover') {
    return track.id.toLowerCase().includes('voiceover') || track.name.toLowerCase().includes('voiceover');
  }
  if (role === 'ambience') {
    const looksMusic = track.clips.some((c) => c.audioEq === 'auto-duck') || track.id.toLowerCase().includes('music');
    return !looksMusic;
  }
  return track.id.toLowerCase().includes(role) || track.name.toLowerCase().includes(role);
}

function clipMatchesChapter(clip: Clip, chapterId: string): boolean {
  return clip.id.includes(chapterId) || Boolean(clip.shotGroup?.includes(chapterId)) || clip.name.includes(chapterId);
}

function isTrackMusic(t: Track): boolean {
  if (t.role) return t.role === 'music';
  return t.kind === 'audio' && (t.clips.some((c) => c.audioEq === 'auto-duck') || t.id.toLowerCase().includes('music'));
}

/**
 * Resolves the target scope using strict intersection semantics across all supplied constraints,
 * computing exact per-clip write intervals `[effStartMs, effEndMs)`.
 */
export function resolvePartialScopeRange(
  doc: ProjectDocument,
  scope: PartialEditScope,
  options: { allowEmpty?: boolean } = {},
): ResolvedScope {
  const matched: Array<{ track: Track; clip: Clip; effStartMs: number; effEndMs: number }> = [];
  const explicitIds = new Set([...(scope.clipId ? [scope.clipId] : []), ...(scope.clipIds ?? [])]);
  const trackFilter = new Set([...(scope.trackId ? [scope.trackId] : []), ...(scope.trackIds ?? [])]);
  const mediaFilter = scope.mediaType
    ? new Set(Array.isArray(scope.mediaType) ? scope.mediaType : [scope.mediaType])
    : null;
  const hasTimeRange = scope.startMs !== undefined && scope.endMs !== undefined;
  if (hasTimeRange && scope.endMs! <= scope.startMs!) {
    throw Error('作用域时间范围无效：endMs 必须大于 startMs');
  }

  for (const t of doc.tracks) {
    if (trackFilter.size > 0 && !trackFilter.has(t.id)) continue;
    if (scope.audioRole && !trackMatchesAudioRole(t, scope.audioRole)) continue;

    for (const c of t.clips) {
      if (explicitIds.size > 0 && !explicitIds.has(c.id)) continue;
      if (scope.shotGroupId && c.shotGroup !== scope.shotGroupId) continue;
      if (scope.chapterId && !clipMatchesChapter(c, scope.chapterId)) continue;
      if (mediaFilter && !mediaFilter.has(c.type)) continue;
      const cStart = ms(c.at);
      const cEnd = ms(c.at + c.duration);
      const effStartMs = hasTimeRange ? Math.max(cStart, scope.startMs!) : cStart;
      const effEndMs = hasTimeRange ? Math.min(cEnd, scope.endMs!) : cEnd;
      if (effEndMs <= effStartMs) continue;
      if (scope.excludeProtected && (t.locked || c.origin === 'HUMAN_PROTECTED')) continue;
      matched.push({ track: t, clip: c, effStartMs, effEndMs });
    }
  }

  if (matched.length === 0 && !options.allowEmpty) {
    throw Error('作用域未匹配到任何有效片段，拒绝静默回退全轨或全工程');
  }

  const startMs = matched.length ? Math.min(...matched.map((m) => m.effStartMs)) : (scope.startMs ?? 0);
  const endMs = matched.length ? Math.max(...matched.map((m) => m.effEndMs)) : (scope.endMs ?? 0);

  return {
    startMs,
    endMs,
    matchedClipIds: [...new Set(matched.map((m) => m.clip.id))],
    trackIds: [...new Set(matched.map((m) => m.track.id))],
    writeSet: matched.map((m) => ({
      trackId: m.track.id,
      clipId: m.clip.id,
      effStartMs: m.effStartMs,
      effEndMs: m.effEndMs,
    })),
  };
}

function opRequiredAspect(op: PartialEditOpType): 'visual' | 'audio' | 'color' | 'speed' | 'timing' {
  switch (op) {
    case 'audio_only':
      return 'audio';
    case 'grade_only':
      return 'color';
    case 'retime':
      return 'speed';
    default:
      return 'timing';
  }
}

function assertClipUnprotected(
  t: Track,
  c: Clip,
  aspect: 'visual' | 'audio' | 'color' | 'speed' | 'timing',
  effStartMs: number,
  effEndMs: number,
  rules: ProtectionRule[],
): void {
  if (t.locked) throw Error(`锁定轨道 ${t.name} 受保护，拒绝修改片段 ${c.id}`);
  if (c.origin === 'HUMAN_PROTECTED') {
    throw Error(`片段 ${c.name || c.id} 已被人工标记为受保护内容，拒绝 AI 修改`);
  }
  if (c.editLock) {
    if (aspect === 'audio' && c.editLock.audio) throw Error(`片段 ${c.id} 音频已锁定`);
    if (aspect === 'color' && c.editLock.color) throw Error(`片段 ${c.id} 调色已锁定`);
    if (aspect === 'speed' && c.editLock.speed) throw Error(`片段 ${c.id} 变速已锁定`);
    if (aspect === 'timing' && (c.editLock.timing || c.editLock.visual)) {
      throw Error(`片段 ${c.id} 时长/画面结构已锁定`);
    }
  }
  for (const r of rules) {
    const hitTime = r.startMs !== undefined && r.endMs !== undefined && effEndMs > r.startMs && effStartMs < r.endMs;
    const hitTarget =
      r.granularity === 'project' ||
      (r.granularity === 'track' && r.targetId === t.id) ||
      (r.granularity === 'clip' && r.targetId === c.id) ||
      ((r.granularity === 'range' || r.granularity === 'cut_point' || r.granularity === 'audio' || r.granularity === 'color' || r.granularity === 'speed') &&
        hitTime);
    if (!hitTarget) continue;
    if (!r.protectedAspects?.length || r.protectedAspects.includes(aspect) || (aspect === 'timing' && r.protectedAspects.includes('visual'))) {
      throw Error(`命中人工保护规则 (${r.reason || r.ruleId})，拒绝修改`);
    }
  }
}

function assertAuthorizedWriteSet(
  doc: ProjectDocument,
  req: PartialEditRequest,
  scopeInfo: ResolvedScope,
  primaryTrack?: Track,
): void {
  const aspect = opRequiredAspect(req.op);
  const rules = doc.protections ?? [];
  const trackMap = new Map(doc.tracks.map((t) => [t.id, t]));
  const matchedSet = new Set(scopeInfo.matchedClipIds);

  // Check every authorized target interval
  for (const item of scopeInfo.writeSet) {
    const t = trackMap.get(item.trackId);
    const c = t?.clips.find((x) => x.id === item.clipId);
    if (!t || !c) continue;
    assertClipUnprotected(t, c, aspect, item.effStartMs, item.effEndMs, rules);
  }

  // Structural contiguous/block operations must never implicitly span over unselected/protected clips!
  const isContiguousOp =
    req.op === 'replace_range' ||
    req.op === 'replace_shot' ||
    req.op === 'rewrite_chapter' ||
    req.op === 'reorder' ||
    req.op === 'remove_range' ||
    req.op === 'retime';

  if (isContiguousOp && primaryTrack) {
    const reqStart = req.scope.startMs ?? scopeInfo.startMs;
    const reqEnd = req.scope.endMs ?? scopeInfo.endMs;
    // 1. Reject if caller's requested [reqStart, reqEnd) touches any non-matched clip on primaryTrack
    for (const c of primaryTrack.clips) {
      if (matchedSet.has(c.id)) continue;
      const cs = ms(c.at);
      const ce = ms(c.at + c.duration);
      if (ce > reqStart && cs < reqEnd) {
        throw Error(`作用域交集 [${scopeInfo.startMs},${scopeInfo.endMs})ms 与未选中或受保护片段 ${c.id} 冲突，拒绝越权覆盖`);
      }
      // 2. Reject non-contiguous selection skipping an intermediate unselected clip on primaryTrack
      if (ce > scopeInfo.startMs && cs < scopeInfo.endMs) {
        throw Error(`非连续选区中间包含未选中片段 ${c.id}，无法安全执行连续块操作`);
      }
    }

    // 3. In RIPPLE mode, downstream shifted clips must not be HUMAN_PROTECTED / timing-locked!
    if ((req.mode ?? 'LOCK_DURATION') === 'RIPPLE') {
      for (const t of doc.tracks) {
        if (t.locked || isTrackMusic(t)) continue;
        for (const c of t.clips) {
          if (matchedSet.has(c.id)) continue;
          if (ms(c.at) >= scopeInfo.endMs) {
            if (c.origin === 'HUMAN_PROTECTED' || c.editLock?.timing) {
              throw Error(`RIPPLE 顺移将影响人工保护片段 ${c.id}，拒绝间接移动`);
            }
          }
        }
      }
    }
  }
}

function evalAudioAutomationAt(points: AudioVolumePoint[] | undefined, fallbackVol: number, timeSec: number): number {
  if (!points || points.length === 0) return fallbackVol;
  const sorted = [...points].sort((a, b) => a.time - b.time);
  if (timeSec <= sorted[0].time) return sorted[0].volume;
  if (timeSec >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].volume;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.time && timeSec <= b.time) {
      const span = b.time - a.time;
      if (span <= 1e-6) return b.volume;
      const ratio = (timeSec - a.time) / span;
      return a.volume + (b.volume - a.volume) * ratio;
    }
  }
  return fallbackVol;
}

function sliceAudioAutomation(
  points: AudioVolumePoint[] | undefined,
  fromSec: number,
  toSec: number,
  fallbackVol: number,
): AudioVolumePoint[] | undefined {
  if (!points || points.length === 0) return undefined;
  const eps = 0.0005;
  const out: AudioVolumePoint[] = [{ time: 0, volume: round3(evalAudioAutomationAt(points, fallbackVol, fromSec)) }];
  for (const pt of [...points].sort((a, b) => a.time - b.time)) {
    if (pt.time > fromSec + eps && pt.time < toSec - eps) {
      out.push({ time: round3(pt.time - fromSec), volume: round3(pt.volume) });
    }
  }
  out.push({ time: round3(toSec - fromSec), volume: round3(evalAudioAutomationAt(points, fallbackVol, toSec)) });
  return out;
}

/**
 * Slices a clip cleanly to exact millisecond-resolution [localFromSec, localToSec] without
 * dropping sub-25ms slivers or distorting speed / reverse source mapping / keyframes / automation.
 */
function sliceClipToRange(
  clip: Clip,
  localFromSec: number,
  localToSec: number,
  newId: string,
  newAtSec: number,
): Clip {
  const from = Math.max(0, Math.min(clip.duration, localFromSec));
  const to = Math.max(from, Math.min(clip.duration, localToSec));
  const rawDur = round3(to - from);
  if (rawDur < 0.001) throw Error(`切片时长过短 (${rawDur}s)，拒绝隐式吞并`);
  const relIn = from * clip.speed;
  const relOut = to * clip.speed;
  const inPoint = clip.reverse ? round3(clip.outPoint - relOut) : round3(clip.inPoint + relIn);
  const outPoint = clip.reverse ? round3(clip.outPoint - relIn) : round3(clip.inPoint + relOut);
  const keepLeftEdge = from <= 0.0005;
  const keepRightEdge = to >= clip.duration - 0.0005;

  return {
    ...structuredClone(clip),
    id: newId,
    at: round3(newAtSec),
    inPoint,
    outPoint: outPoint > inPoint ? outPoint : round3(inPoint + Math.max(0.001, rawDur * clip.speed)),
    duration: rawDur,
    keyframes: sliceClipKeyframes(clip, from, to),
    audioAutomation: sliceAudioAutomation(clip.audioAutomation, from, to, 1),
    fadeIn: keepLeftEdge ? clip.fadeIn : undefined,
    fadeOut: keepRightEdge ? clip.fadeOut : undefined,
    transitionIn: keepLeftEdge ? clip.transitionIn : undefined,
    transitionOut: keepRightEdge ? clip.transitionOut : undefined,
  };
}

function applyAudioAutomationWindow(
  clip: Clip,
  winStartMs: number,
  winEndMs: number,
  targetVolume?: number,
  fadeInSec?: number,
  fadeOutSec?: number,
): void {
  const cStartMs = ms(clip.at);
  const cEndMs = ms(clip.at + clip.duration);
  const ovStartMs = Math.max(cStartMs, winStartMs);
  const ovEndMs = Math.min(cEndMs, winEndMs);
  if (ovEndMs <= ovStartMs) return;

  const coversEntireClip = ovStartMs === cStartMs && ovEndMs === cEndMs;
  if (coversEntireClip && (!clip.audioAutomation || clip.audioAutomation.length === 0)) {
    if (targetVolume !== undefined) clip.volume = Math.max(0, Math.min(2, targetVolume));
    if (fadeInSec !== undefined) clip.fadeIn = Math.min(clip.duration * 0.9, Math.max(0, fadeInSec));
    if (fadeOutSec !== undefined) clip.fadeOut = Math.min(clip.duration * 0.9, Math.max(0, fadeOutSec));
    return;
  }

  const baseScale = clip.volume > 0 ? clip.volume : 1;
  const existingScaled: AudioVolumePoint[] =
    clip.audioAutomation && clip.audioAutomation.length > 0
      ? clip.audioAutomation.map((p) => ({ time: p.time, volume: Math.max(0, Math.min(2, p.volume * baseScale)) }))
      : [
          { time: 0, volume: clip.volume },
          { time: round3(clip.duration), volume: clip.volume },
        ];
  clip.volume = 1;

  const locStart = round3(Math.max(0, (ovStartMs - cStartMs) / 1000));
  const locEnd = round3(Math.min(clip.duration, (ovEndMs - cStartMs) / 1000));
  const ramp = Math.min(0.015, Math.max(0.001, (locEnd - locStart) * 0.1));
  const newVol =
    targetVolume !== undefined
      ? Math.max(0, Math.min(2, targetVolume))
      : evalAudioAutomationAt(existingScaled, 1, (locStart + locEnd) / 2);

  const eps = 0.0005;
  const before = existingScaled.filter((p) => p.time < locStart - ramp - eps);
  const after = existingScaled.filter((p) => p.time > locEnd + ramp + eps);
  const nextPts: AudioVolumePoint[] = [];

  if (locStart > eps) {
    if (before.length === 0 || before[0].time > eps) {
      nextPts.push({ time: 0, volume: round3(evalAudioAutomationAt(existingScaled, 1, 0)) });
    }
    nextPts.push(...before);
    const holdPre = round3(Math.max(0, locStart - ramp));
    nextPts.push({ time: holdPre, volume: round3(evalAudioAutomationAt(existingScaled, 1, holdPre)) });
  }

  const inFade = fadeInSec ? Math.min(fadeInSec, (locEnd - locStart) * 0.45) : 0;
  const outFade = fadeOutSec ? Math.min(fadeOutSec, (locEnd - locStart) * 0.45) : 0;
  if (inFade > 0.005) {
    nextPts.push({ time: locStart, volume: 0 });
    nextPts.push({ time: round3(locStart + inFade), volume: round3(newVol) });
  } else {
    nextPts.push({ time: locStart, volume: round3(newVol) });
  }
  if (outFade > 0.005) {
    nextPts.push({ time: round3(locEnd - outFade), volume: round3(newVol) });
    nextPts.push({ time: locEnd, volume: 0 });
  } else {
    nextPts.push({ time: locEnd, volume: round3(newVol) });
  }

  if (locEnd < clip.duration - eps) {
    const holdPost = round3(Math.min(clip.duration, locEnd + ramp));
    nextPts.push({ time: holdPost, volume: round3(evalAudioAutomationAt(existingScaled, 1, holdPost)) });
    nextPts.push(...after);
    if (after.length === 0 || after[after.length - 1].time < clip.duration - eps) {
      nextPts.push({ time: round3(clip.duration), volume: round3(evalAudioAutomationAt(existingScaled, 1, clip.duration)) });
    }
  }

  clip.audioAutomation = nextPts.sort((a, b) => a.time - b.time);
}

function shiftLinkedDownstreamTracks(
  doc: ProjectDocument,
  excludeTrackIds: Set<string>,
  afterMs: number,
  deltaMs: number,
): void {
  if (deltaMs === 0) return;
  for (const t of doc.tracks) {
    if (excludeTrackIds.has(t.id) || t.locked || isTrackMusic(t)) continue;
    for (const c of t.clips) {
      const cStart = ms(c.at);
      const cEnd = ms(c.at + c.duration);
      if (c.type === 'adjustment' && cStart < afterMs && cEnd >= afterMs) {
        c.duration = Math.max(0.001, round3(c.duration + deltaMs / 1000));
        c.outPoint = c.duration;
      } else if (cStart >= afterMs) {
        c.at = Math.max(0, sec(cStart + deltaMs));
      }
    }
  }
}

export function applyPartialEdit(
  baseDoc: ProjectDocument,
  req: PartialEditRequest,
  shots: ShotRecord[] = [],
): {
  doc: ProjectDocument;
  diff: TimelineDiffEntry[];
  deltaMs: number;
  rangeMs: { startMs: number; endMs: number };
  affectedTrackIds: string[];
  affectedClipIds: string[];
  warnings: string[];
} {
  const mode: PartialTimeMode = req.mode ?? 'LOCK_DURATION';
  const doc = cloneProject(baseDoc);
  const warnings: string[] = [];
  const shotMap = new Map(shots.map((s) => [s.shotId, s]));

  if (req.op === 'insert_broll') {
    const rep = req.replacements?.[0];
    if (!rep) throw Error('insert_broll 需要 replacements[0]');
    const shot = rep.shotId ? shotMap.get(rep.shotId) : undefined;
    const src = rep.src ?? shot?.sourcePath;
    if (!src) throw Error('缺少 B-Roll 素材源');
    const scopeOpt = resolvePartialScopeRange(doc, req.scope, { allowEmpty: true });
    const atMs = req.scope.startMs ?? scopeOpt.startMs;
    const inMs = rep.inMs ?? shot?.bestRange?.startMs ?? shot?.startMs ?? 0;
    const durMs =
      rep.durationMs ?? (rep.outMs !== undefined ? rep.outMs - inMs : Math.min(3000, shot?.durationMs ?? 2000));
    const checkScope: ResolvedScope = {
      startMs: atMs,
      endMs: atMs + durMs,
      matchedClipIds: scopeOpt.matchedClipIds,
      trackIds: scopeOpt.trackIds,
      writeSet: scopeOpt.writeSet,
    };
    assertAuthorizedWriteSet(doc, req, checkScope);

    let overlayTrack = doc.tracks.find((t) => t.kind === 'overlay' && !t.locked && t.name.includes('B-Roll'));
    if (!overlayTrack) {
      overlayTrack = { id: 'tr-broll-partial', name: 'B-Roll 局部', kind: 'overlay', clips: [] };
      doc.tracks.unshift(overlayTrack);
    }
    const brollId = 'broll-' + Date.now().toString(36);
    overlayTrack.clips.push(
      defaultClipForDoc(doc, {
        id: brollId,
        type: shot?.kind === 'image' ? 'image' : 'video',
        name: shot ? 'B-Roll · ' + shot.shotId : 'B-Roll',
        src,
        at: sec(atMs),
        inPoint: sec(inMs),
        outPoint: sec(inMs + durMs),
        duration: sec(durMs),
        muted: true,
      }),
    );
    overlayTrack.clips.sort((a, b) => a.at - b.at);
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: 0,
      rangeMs: { startMs: atMs, endMs: atMs + durMs },
      affectedTrackIds: [overlayTrack.id],
      affectedClipIds: [brollId],
      warnings,
    };
  }

  const scopeInfo = resolvePartialScopeRange(doc, req.scope, { allowEmpty: false });
  const { startMs, endMs } = scopeInfo;
  if (endMs <= startMs) throw Error('未匹配到有效局部编辑区间');
  const matchedSet = new Set(scopeInfo.matchedClipIds);
  const writeMap = new Map(scopeInfo.writeSet.map((w) => [`${w.trackId}:${w.clipId}`, w]));

  const primaryTrack =
    req.op === 'restore_range' || req.op === 'grade_only' || req.op === 'audio_only'
      ? undefined
      : ((req.scope.trackId ? doc.tracks.find((t) => t.id === req.scope.trackId) : undefined) ??
        doc.tracks.find((t) => t.id === scopeInfo.trackIds[0] && t.kind === 'video') ??
        doc.tracks.find((t) => scopeInfo.trackIds.includes(t.id)));

  if ((req.op !== 'restore_range' && req.op !== 'grade_only' && req.op !== 'audio_only') && !primaryTrack) {
    throw Error('未找到可编辑目标轨道');
  }

  assertAuthorizedWriteSet(doc, req, scopeInfo, primaryTrack);

  if (req.op === 'restore_range') {
    if (!req.restoreBaseDoc) throw Error('restore_range 需要提供原始基准工程');
    const targetTrackSet = new Set(scopeInfo.trackIds);
    for (const t of doc.tracks) {
      if (!targetTrackSet.has(t.id) || t.locked) continue;
      const oldTrack = req.restoreBaseDoc.tracks.find((ot) => ot.id === t.id);
      const nextClips: Clip[] = [];
      for (const c of t.clips) {
        const w = writeMap.get(`${t.id}:${c.id}`);
        if (!w) {
          // NEVER modify, replace, or drop clips outside the authorized write set!
          nextClips.push(c);
          continue;
        }
        const cStart = ms(c.at);
        const cEnd = ms(c.at + c.duration);
        const { effStartMs, effEndMs } = w;

        if (cStart < effStartMs) {
          nextClips.push(sliceClipToRange(c, 0, (effStartMs - cStart) / 1000, `${c.id}-pre`, c.at));
        }

        // Restore strictly the matching source/clip within [effStartMs, effEndMs)
        const baseMatches = (oldTrack?.clips ?? []).filter((rc) => {
          const rs = ms(rc.at);
          const re = ms(rc.at + rc.duration);
          return (rc.id === c.id || matchedSet.has(rc.id)) && re > effStartMs && rs < effEndMs;
        });
        if (baseMatches.length > 0) {
          for (const rc of baseMatches) {
            const rs = ms(rc.at);
            const re = ms(rc.at + rc.duration);
            const ovStart = Math.max(rs, effStartMs);
            const ovEnd = Math.min(re, effEndMs);
            nextClips.push(
              sliceClipToRange(
                rc,
                (ovStart - rs) / 1000,
                (ovEnd - rs) / 1000,
                ovStart === rs && ovEnd === re ? rc.id : `${rc.id}-restored`,
                sec(ovStart),
              ),
            );
          }
        } else {
          nextClips.push(
            sliceClipToRange(
              c,
              (effStartMs - cStart) / 1000,
              (effEndMs - cStart) / 1000,
              effStartMs === cStart && effEndMs === cEnd ? c.id : `${c.id}-kept`,
              sec(effStartMs),
            ),
          );
        }

        if (cEnd > effEndMs) {
          nextClips.push(sliceClipToRange(c, (effEndMs - cStart) / 1000, c.duration, `${c.id}-post`, sec(effEndMs)));
        }
      }
      t.clips = nextClips.sort((a, b) => a.at - b.at);
    }
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: 0,
      rangeMs: { startMs, endMs },
      affectedTrackIds: scopeInfo.trackIds,
      affectedClipIds: scopeInfo.matchedClipIds,
      warnings,
    };
  }

  if (req.op === 'grade_only') {
    const preset = req.lookPreset ? masterGrade(req.lookPreset) : undefined;
    for (const t of doc.tracks) {
      if (!scopeInfo.trackIds.includes(t.id) || t.locked) continue;
      const nextClips: Clip[] = [];
      for (const c of t.clips) {
        const w = writeMap.get(`${t.id}:${c.id}`);
        if (!w || (c.type !== 'video' && c.type !== 'image' && c.type !== 'adjustment')) {
          nextClips.push(c);
          continue;
        }
        const cStart = ms(c.at);
        const cEnd = ms(c.at + c.duration);
        const { effStartMs, effEndMs } = w;
        const partialSlice = effStartMs > cStart || effEndMs < cEnd;
        if (!partialSlice || !preset) {
          if (preset) c.filter = { ...preset };
          nextClips.push(c);
        } else {
          if (effStartMs > cStart) {
            nextClips.push(sliceClipToRange(c, 0, (effStartMs - cStart) / 1000, `${c.id}-g1`, c.at));
          }
          const mid = sliceClipToRange(
            c,
            (effStartMs - cStart) / 1000,
            (effEndMs - cStart) / 1000,
            `${c.id}-g2`,
            sec(effStartMs),
          );
          mid.filter = { ...preset };
          nextClips.push(mid);
          if (cEnd > effEndMs) {
            nextClips.push(sliceClipToRange(c, (effEndMs - cStart) / 1000, c.duration, `${c.id}-g3`, sec(effEndMs)));
          }
        }
      }
      t.clips = nextClips.sort((a, b) => a.at - b.at);
    }
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: 0,
      rangeMs: { startMs, endMs },
      affectedTrackIds: scopeInfo.trackIds,
      affectedClipIds: scopeInfo.matchedClipIds,
      warnings,
    };
  }

  if (req.op === 'audio_only') {
    for (const t of doc.tracks) {
      if (!scopeInfo.trackIds.includes(t.id) || t.locked) continue;
      for (const c of t.clips) {
        const w = writeMap.get(`${t.id}:${c.id}`);
        if (!w) continue;
        if (c.type === 'audio' || (c.type === 'video' && !c.muted)) {
          applyAudioAutomationWindow(c, w.effStartMs, w.effEndMs, req.volume, req.fadeInSec, req.fadeOutSec);
        }
      }
    }
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: 0,
      rangeMs: { startMs, endMs },
      affectedTrackIds: scopeInfo.trackIds,
      affectedClipIds: scopeInfo.matchedClipIds,
      warnings,
    };
  }

  // Track mutations below guarantee primaryTrack is present
  const targetTrack = primaryTrack!;

  if (req.op === 'retime') {
    const speed = req.speed ?? 1;
    if (speed <= 0.1 || speed > 8) throw Error('变速倍率超出有效范围 (0.1..8)');
    let deltaMs = 0;
    for (const c of targetTrack.clips) {
      if (!matchedSet.has(c.id)) {
        if (mode === 'RIPPLE' && ms(c.at) >= endMs && deltaMs !== 0) {
          c.at = sec(ms(c.at) + deltaMs);
        }
        continue;
      }
      const oldDur = ms(c.duration);
      const newDur = Math.max(1, Math.round(((c.outPoint - c.inPoint) * 1000) / speed));
      if (mode === 'LOCK_DURATION') {
        const span = c.duration * speed;
        c.speed = speed;
        if (c.reverse) {
          c.inPoint = Math.max(0, round3(c.outPoint - span));
        } else {
          c.outPoint = round3(c.inPoint + span);
        }
        warnings.push(`LOCK_DURATION 模式下调整 ${c.id} 源入出点以保持总时长不变`);
      } else {
        c.speed = speed;
        c.duration = sec(newDur);
        if (c.keyframes?.length) {
          const factor = newDur / Math.max(1, oldDur);
          c.keyframes = c.keyframes.map((k) => ({ ...k, time: round3(k.time * factor) }));
        }
        deltaMs += newDur - oldDur;
      }
    }
    if (mode === 'RIPPLE' && deltaMs !== 0) {
      shiftLinkedDownstreamTracks(doc, new Set([targetTrack.id]), endMs, deltaMs);
    }
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs,
      rangeMs: { startMs, endMs },
      affectedTrackIds: [targetTrack.id],
      affectedClipIds: scopeInfo.matchedClipIds,
      warnings,
    };
  }

  if (req.op === 'reorder') {
    const targetIds = req.orderClipIds ?? [];
    const targetSet = new Set(targetIds);
    const selected = targetTrack.clips.filter((c) => targetSet.has(c.id));
    if (selected.length !== targetIds.length) throw Error('reorder 包含无效片段 ID');
    const minAt = Math.min(...selected.map((c) => c.at));
    const ordered = targetIds.map((id) => selected.find((c) => c.id === id)!);
    let cursor = ms(minAt);
    for (const c of ordered) {
      c.at = sec(cursor);
      cursor += ms(c.duration);
    }
    targetTrack.clips.sort((a, b) => a.at - b.at);
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: 0,
      rangeMs: { startMs: ms(minAt), endMs: cursor },
      affectedTrackIds: [targetTrack.id],
      affectedClipIds: targetIds,
      warnings,
    };
  }

  if (req.op === 'remove_range') {
    const targetDur = endMs - startMs;
    const explicitTracks =
      req.scope.trackId || req.scope.trackIds?.length || req.scope.audioRole || req.scope.shotGroupId || req.scope.chapterId;
    const allowedTrackIds = explicitTracks ? new Set(scopeInfo.trackIds) : null;
    let removedMs = 0;

    for (const t of doc.tracks) {
      if (t.locked) continue;
      if (allowedTrackIds && !allowedTrackIds.has(t.id)) {
        if (mode === 'RIPPLE' && !isTrackMusic(t)) {
          for (const c of t.clips) {
            if (ms(c.at) >= endMs) c.at = Math.max(0, sec(ms(c.at) - targetDur));
          }
        }
        continue;
      }
      const nextClips: Clip[] = [];
      for (const c of t.clips) {
        const cStart = ms(c.at);
        const cEnd = ms(c.at + c.duration);
        if (cEnd <= startMs) {
          nextClips.push(c);
          continue;
        }
        if (cStart >= endMs) {
          if (mode === 'RIPPLE') c.at = Math.max(0, sec(cStart - targetDur));
          nextClips.push(c);
          continue;
        }
        if (cStart < startMs) {
          nextClips.push(sliceClipToRange(c, 0, (startMs - cStart) / 1000, c.id, c.at));
        }
        if (cEnd > endMs) {
          const atPost = mode === 'RIPPLE' ? sec(startMs) : sec(endMs);
          nextClips.push(
            sliceClipToRange(c, (endMs - cStart) / 1000, c.duration, cStart < startMs ? `${c.id}-p2` : c.id, atPost),
          );
        }
        if (t.id === targetTrack.id && cStart >= startMs && cEnd <= endMs) removedMs += cEnd - cStart;
      }
      t.clips = nextClips.sort((a, b) => a.at - b.at);
    }
    return {
      doc,
      diff: diffTimelines(baseDoc, doc),
      deltaMs: mode === 'RIPPLE' ? -(removedMs || targetDur) : 0,
      rangeMs: { startMs, endMs },
      affectedTrackIds: scopeInfo.trackIds,
      affectedClipIds: scopeInfo.matchedClipIds,
      warnings,
    };
  }

  // replace_range / replace_shot / rewrite_chapter
  const replacements = req.replacements ?? [];
  if (!replacements.length) throw Error(`${req.op} 需要 replacements`);
  const targetLen = endMs - startMs;

  const builtVisuals: Clip[] = [];
  const builtAudios: Clip[] = [];
  let cursorMs = startMs;
  const rawTotalDurMs = replacements.reduce((sum, rep) => {
    const shot = rep.shotId ? shotMap.get(rep.shotId) : undefined;
    const inMs = rep.inMs ?? shot?.bestRange?.startMs ?? shot?.startMs ?? 0;
    const outMs = rep.outMs ?? shot?.bestRange?.endMs ?? shot?.endMs ?? inMs + (rep.durationMs ?? 2000);
    return sum + (rep.durationMs ?? Math.max(1, outMs - inMs));
  }, 0);

  for (let i = 0; i < replacements.length; i++) {
    const rep = replacements[i];
    const shot = rep.shotId ? shotMap.get(rep.shotId) : undefined;
    const src = rep.src ?? shot?.sourcePath;
    if (!src) throw Error('替换项缺少素材源');
    const inMs = rep.inMs ?? shot?.bestRange?.startMs ?? shot?.startMs ?? 0;
    const maxOutMs = shot?.endMs ?? inMs + (rep.durationMs ?? 5000);
    let durMs = rep.durationMs ?? Math.max(1, (rep.outMs ?? maxOutMs) - inMs);
    if (mode === 'LOCK_DURATION' && rawTotalDurMs > 0) {
      durMs =
        i === replacements.length - 1
          ? Math.max(1, startMs + targetLen - cursorMs)
          : Math.max(1, Math.round((durMs / rawTotalDurMs) * targetLen));
    }
    const speed = rep.speed ?? 1;
    const outMs = Math.min(maxOutMs, inMs + Math.round(durMs * speed));
    const actualDurMs = Math.max(1, Math.round((outMs - inMs) / speed));
    const clipId = `rep-${cursorMs}-${i}`;
    const baseClip = defaultClipForDoc(doc, {
      id: clipId,
      type: targetTrack.kind === 'audio' ? 'audio' : shot?.kind === 'image' ? 'image' : 'video',
      name: shot ? `局部 · ${shot.shotId}` : `局部 · ${i + 1}`,
      src,
      at: sec(cursorMs),
      inPoint: sec(inMs),
      outPoint: sec(outMs),
      duration: sec(actualDurMs),
      speed,
      volume: rep.volume ?? 1,
    });
    const style = rep.style ?? {};
    if (targetTrack.kind === 'audio') {
      builtVisuals.push(baseClip);
      cursorMs += actualDurMs;
    } else {
      const expanded = expandShot(baseClip, style, rates(style, actualDurMs));
      for (const piece of expanded.pieces) {
        if (shot) piece.muted = shot.audioFeatures.state !== 'none';
        builtVisuals.push(piece);
        if (shot && shot.audioFeatures.state !== 'none' && (rep.volume ?? 1) > 0 && !req.scope.trackId) {
          builtAudios.push(
            defaultClipForDoc(doc, {
              id: piece.id + '-a',
              shotGroup: piece.shotGroup,
              type: 'audio',
              src,
              at: piece.at,
              inPoint: piece.inPoint,
              outPoint: piece.outPoint,
              duration: piece.duration,
              speed: piece.speed,
              volume: rep.volume ?? 1,
              fadeIn: 0.02,
              fadeOut: 0.02,
            }),
          );
        }
      }
      cursorMs += expanded.durationMs;
    }
  }

  const newEndMs = cursorMs;
  const rawDeltaMs = newEndMs - endMs;
  if (mode === 'LOCK_DURATION' && Math.abs(rawDeltaMs) > 2) {
    warnings.push(`素材可用时长不足，局部替换后存在 ${rawDeltaMs}ms 时长差`);
  }
  const shiftAfter = mode === 'RIPPLE' ? rawDeltaMs : 0;

  const explicitTrackScoped = Boolean(req.scope.trackId || req.scope.trackIds?.length);
  const replacedShotGroups = new Set(
    targetTrack.clips.filter((c) => matchedSet.has(c.id) && c.shotGroup).map((c) => c.shotGroup!),
  );
  const targetTrackIds = new Set([targetTrack.id]);
  if (!explicitTrackScoped && replacedShotGroups.size > 0) {
    for (const t of doc.tracks) {
      if (t.kind === 'audio' && !t.locked && !isTrackMusic(t) && t.clips.some((c) => c.shotGroup && replacedShotGroups.has(c.shotGroup))) {
        targetTrackIds.add(t.id);
      }
    }
  }

  for (const t of doc.tracks) {
    if (!targetTrackIds.has(t.id) || t.locked) continue;
    const retained: Clip[] = [];
    for (const c of t.clips) {
      const cStart = ms(c.at);
      const cEnd = ms(c.at + c.duration);
      if (cEnd <= startMs) {
        retained.push(c);
        continue;
      }
      if (cStart >= endMs) {
        if (shiftAfter !== 0) c.at = Math.max(0, sec(cStart + shiftAfter));
        retained.push(c);
        continue;
      }
      // Exact millisecond boundary slicing — zero 15/25ms silent swallowing!
      if (cStart < startMs) {
        retained.push(sliceClipToRange(c, 0, (startMs - cStart) / 1000, `${c.id}-L`, c.at));
      }
      if (cEnd > endMs) {
        retained.push(
          sliceClipToRange(
            c,
            (endMs - cStart) / 1000,
            c.duration,
            `${c.id}-R`,
            Math.max(0, sec(endMs + shiftAfter)),
          ),
        );
      }
    }
    if (t.id === targetTrack.id) retained.push(...builtVisuals);
    else if (t.kind === 'audio' && builtAudios.length) retained.push(...builtAudios.splice(0, builtAudios.length));
    t.clips = retained.sort((a, b) => a.at - b.at);
  }

  if (shiftAfter !== 0) {
    shiftLinkedDownstreamTracks(doc, targetTrackIds, endMs, shiftAfter);
  }

  if (builtAudios.length) {
    let amb = doc.tracks.find((t) => t.kind === 'audio' && !t.locked && !isTrackMusic(t));
    if (!amb) {
      amb = { id: 'tr-partial-audio', name: '原声', kind: 'audio', role: 'ambience', clips: [] };
      doc.tracks.push(amb);
    }
    amb.clips.push(...builtAudios);
    amb.clips.sort((a, b) => a.at - b.at);
  }

  return {
    doc,
    diff: diffTimelines(baseDoc, doc),
    deltaMs: shiftAfter,
    rangeMs: { startMs, endMs: newEndMs },
    affectedTrackIds: [...targetTrackIds],
    affectedClipIds: [...scopeInfo.matchedClipIds, ...builtVisuals.map((c) => c.id)],
    warnings,
  };
}

function trackMetaFingerprint(t: Track): string {
  return JSON.stringify([t.name, t.kind, t.role ?? '', Boolean(t.locked), Boolean(t.hidden), Boolean(t.muted)]);
}

/**
 * Full semantic 3-way merge starting from humanCurrentDoc so human track names, order, locks,
 * markers, protections, keyframes, overrides, and unrelated clips are never discarded.
 */
export function threeWayMergeTimeline(
  baseDoc: ProjectDocument,
  humanCurrentDoc: ProjectDocument,
  aiProposedDoc: ProjectDocument,
): ThreeWayMergeResult {
  const baseById = new Map<string, { trackId: string; clip: Clip }>();
  const humanById = new Map<string, { trackId: string; clip: Clip }>();
  const aiById = new Map<string, { trackId: string; clip: Clip }>();

  for (const t of baseDoc.tracks) for (const c of t.clips) baseById.set(c.id, { trackId: t.id, clip: c });
  for (const t of humanCurrentDoc.tracks) for (const c of t.clips) humanById.set(c.id, { trackId: t.id, clip: c });
  for (const t of aiProposedDoc.tracks) for (const c of t.clips) aiById.set(c.id, { trackId: t.id, clip: c });

  const conflicts: ThreeWayConflict[] = [];
  const aiModified = new Set<string>();
  const aiAdded = new Set<string>();
  const aiRemoved = new Set<string>();
  const humanAdded = new Set<string>();
  const aiTouchedRanges: Array<{ trackId: string; startMs: number; endMs: number }> = [];

  let preservedHumanEdits = 0;

  if (JSON.stringify(baseDoc.markers ?? []) !== JSON.stringify(humanCurrentDoc.markers ?? [])) preservedHumanEdits++;
  if (baseDoc.name !== humanCurrentDoc.name || baseDoc.fps !== humanCurrentDoc.fps || baseDoc.aspectRatio !== humanCurrentDoc.aspectRatio) {
    preservedHumanEdits++;
  }
  const baseTrackMap = new Map(baseDoc.tracks.map((t) => [t.id, t]));
  const humanTrackMap = new Map(humanCurrentDoc.tracks.map((t) => [t.id, t]));
  for (const ht of humanCurrentDoc.tracks) {
    const bt = baseTrackMap.get(ht.id);
    if (!bt || trackMetaFingerprint(bt) !== trackMetaFingerprint(ht)) preservedHumanEdits++;
  }

  const allIds = new Set([...baseById.keys(), ...humanById.keys(), ...aiById.keys()]);
  for (const id of allIds) {
    const b = baseById.get(id);
    const h = humanById.get(id);
    const a = aiById.get(id);

    const hChanged =
      (b && !h) ||
      (!b && h) ||
      (b && h && (b.trackId !== h.trackId || clipFingerprint(b.clip) !== clipFingerprint(h.clip)));
    const aChanged =
      (b && !a) ||
      (!b && a) ||
      (b && a && (b.trackId !== a.trackId || clipFingerprint(b.clip) !== clipFingerprint(a.clip)));

    if (aChanged) {
      const ref = a ?? b;
      if (ref) {
        aiTouchedRanges.push({
          trackId: ref.trackId,
          startMs: ms(ref.clip.at),
          endMs: ms(ref.clip.at + ref.clip.duration),
        });
      }
      if (!b && a) aiAdded.add(id);
      else if (b && !a) aiRemoved.add(id);
      else aiModified.add(id);
    }

    if (hChanged) {
      preservedHumanEdits++;
      if (!b && h) humanAdded.add(id);
    }

    if (hChanged && aChanged) {
      conflicts.push({
        trackId: h?.trackId ?? a?.trackId ?? b?.trackId ?? 'unknown',
        clipId: id,
        reason: '人工编辑与 AI 修改了同一片段或跨轨位置，拒绝静默覆盖',
        rangeMs: b ? { startMs: ms(b.clip.at), endMs: ms(b.clip.at + b.clip.duration) } : undefined,
      });
    }
  }

  for (const r of aiTouchedRanges) {
    const hTrack = humanTrackMap.get(r.trackId);
    const bTrack = baseTrackMap.get(r.trackId);
    if (hTrack?.locked && !bTrack?.locked) {
      conflicts.push({
        trackId: r.trackId,
        reason: `人工已锁定轨道 ${hTrack.name}，与 AI 修改区间冲突`,
        rangeMs: { startMs: r.startMs, endMs: r.endMs },
      });
    }
    for (const rule of humanCurrentDoc.protections ?? []) {
      const timeHit = rule.startMs !== undefined && rule.endMs !== undefined && r.endMs > rule.startMs && r.startMs < rule.endMs;
      if (rule.granularity === 'project' || (rule.targetId && rule.targetId === r.trackId) || timeHit) {
        conflicts.push({
          trackId: r.trackId,
          reason: `人工保护规则 (${rule.reason || rule.ruleId}) 覆盖 AI 修改区间`,
          rangeMs: { startMs: r.startMs, endMs: r.endMs },
        });
      }
    }
  }

  for (const hid of humanAdded) {
    const h = humanById.get(hid)!;
    const hStart = ms(h.clip.at);
    const hEnd = ms(h.clip.at + h.clip.duration);
    if (aiTouchedRanges.some((r) => hStart < r.endMs && hEnd > r.startMs)) {
      conflicts.push({
        trackId: h.trackId,
        clipId: hid,
        reason: '人工在 AI 正在修改的时间区间内新增了片段，存在区间依赖冲突',
        rangeMs: { startMs: hStart, endMs: hEnd },
      });
    }
  }

  if (conflicts.length > 0) {
    return {
      merged: false,
      doc: humanCurrentDoc,
      conflicts,
      preservedHumanEdits: 0,
      diff: [],
    };
  }

  const mergedDoc = cloneProject(humanCurrentDoc);

  for (const id of aiRemoved) {
    for (const t of mergedDoc.tracks) {
      const idx = t.clips.findIndex((c) => c.id === id);
      if (idx >= 0) t.clips.splice(idx, 1);
    }
  }

  for (const id of aiModified) {
    const a = aiById.get(id)!;
    let placed = false;
    for (const t of mergedDoc.tracks) {
      const idx = t.clips.findIndex((c) => c.id === id);
      if (idx >= 0) {
        if (t.id === a.trackId) {
          t.clips[idx] = structuredClone(a.clip);
        } else {
          t.clips.splice(idx, 1);
          const dst = mergedDoc.tracks.find((dt) => dt.id === a.trackId);
          if (dst) {
            dst.clips.push(structuredClone(a.clip));
            dst.clips.sort((x, y) => x.at - y.at);
          }
        }
        placed = true;
        break;
      }
    }
    if (!placed) {
      const dst = mergedDoc.tracks.find((dt) => dt.id === a.trackId);
      if (dst) {
        dst.clips.push(structuredClone(a.clip));
        dst.clips.sort((x, y) => x.at - y.at);
      }
    }
  }

  for (const id of aiAdded) {
    const a = aiById.get(id)!;
    let targetTrack = mergedDoc.tracks.find((t) => t.id === a.trackId);
    if (!targetTrack) {
      const srcTrack = aiProposedDoc.tracks.find((t) => t.id === a.trackId);
      targetTrack = {
        id: a.trackId,
        name: srcTrack?.name ?? 'AI 补充轨道',
        kind: srcTrack?.kind ?? 'audio',
        role: srcTrack?.role,
        clips: [],
      };
      mergedDoc.tracks.push(targetTrack);
    }
    targetTrack.clips.push(structuredClone(a.clip));
    targetTrack.clips.sort((x, y) => x.at - y.at);
  }

  return {
    merged: true,
    doc: mergedDoc,
    conflicts: [],
    preservedHumanEdits,
    diff: diffTimelines(humanCurrentDoc, mergedDoc),
  };
}
