import fs from 'node:fs';
import {
  selectsHumanUpdateInputSchema,
  selectsSubmitInputSchema,
  type DecisionsManifest,
  type EvidenceRecord,
  type HumanSelectDecision,
  type NarrativeEvent,
  type SelectItem,
  type SelectNoteBinding,
  type SelectsManifest,
  type ShotRecord,
  type VisionAnalysisResult,
  type VisualInspectionMode,
} from '@vlogcut/core/intelligence';
import { Vault, digest, shortId } from './vault.js';
import { currentSource, libraryRevision, manifest, readShots, transcripts, type Asset } from './library.js';
import { evidenceCapturedRange, evidenceStateRevision, listEvidenceLedger, parseAckRange } from './evidence.js';
import { project } from './plans.js';

export const SELECTS_KEY = 'selects/manifest';
const SELECTS_IDEM_KEY = 'selects/idempotency';
const VISUAL_KINDS = new Set<EvidenceRecord['kind']>([
  'contact_sheet',
  'full_frame',
  'frame_sequence',
  'motion_clip',
  'roi_frame',
]);

function emptyManifest(v: Vault, libRev: string, manRev: string): SelectsManifest {
  return {
    version: 'selects-1',
    projectId: v.id,
    revision: shortId('selrev', v.id, 'empty'),
    libraryRevision: libRev,
    manifestRevision: manRev,
    items: [],
    updatedAt: Date.now(),
  };
}

export function readStoredManifest(v: Vault): SelectsManifest {
  const libRev = libraryRevision(v);
  const manRev = manifest(v).revision;
  return v.get<SelectsManifest | null>(SELECTS_KEY, null) ?? emptyManifest(v, libRev, manRev);
}

export function assertLiveSelectsRevisions(
  actual: { libRev: string; liveSelRev: string },
  expected: { expectedLibraryRevision?: string; expectedSelectsRevision?: string },
  contextLabel = '操作',
) {
  if (expected.expectedLibraryRevision && expected.expectedLibraryRevision !== actual.libRev) {
    throw Error(`素材库版本已变化（期望 ${expected.expectedLibraryRevision}，当前 ${actual.libRev}），拒绝${contextLabel}`);
  }
  if (expected.expectedSelectsRevision && expected.expectedSelectsRevision !== actual.liveSelRev) {
    throw Error(
      `精选清单版本冲突（期望 ${expected.expectedSelectsRevision}，当前 ${actual.liveSelRev}），请先读取最新 selects.get`,
    );
  }
}

export function computeLiveSelectsRevision(
  stored: SelectsManifest,
  libRev: string,
  evRev: string,
  srcRev?: string,
): string {
  if (
    stored.libraryRevision === libRev &&
    stored.evidenceRevision === evRev &&
    (srcRev === undefined || stored.sourceRevision === srcRev)
  ) {
    return stored.revision;
  }
  return shortId('selrev', stored.revision, libRev, evRev, srcRev ?? '');
}

export async function inspectLiveSourceState(v: Vault, stored: SelectsManifest) {
  const m = manifest(v);
  const invalid = new Set<string>();
  const sourceStats = new Map<string, SourceStat>();
  const selectedPaths = new Set(stored.items.map((i) => i.sourcePath));
  const byPath = new Map(m.assets.map((a) => [a.sourcePath, a]));
  const sigRows: Array<[string, string]> = [];
  for (const p of [...selectedPaths].sort()) {
    const asset = byPath.get(p);
    if (!asset) {
      invalid.add(p);
      sigRows.push([p, 'missing']);
      continue;
    }
    try {
      const file = await currentSource(v, asset);
      sourceStats.set(p, statOf(file));
      sigRows.push([p, asset.sourceHash]);
    } catch {
      invalid.add(p);
      sigRows.push([p, 'changed']);
    }
  }
  return {
    invalid,
    sourceStats,
    sourceRevision: shortId('srcrev', sigRows),
  };
}

type Span = { startMs: number; endMs: number };
type SourceStat = { size: number; mtimeMs: number; ctimeMs: number };
function statOf(file: string): SourceStat {
  const stat = fs.statSync(file);
  return { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}
function noteHash(semanticNote: unknown, aestheticNote: unknown): string {
  return digest([semanticNote ?? null, aestheticNote ?? null]);
}
function noteBindingValid(
  item: Pick<SelectItem, 'semanticNote' | 'aestheticNote' | 'sourceHash' | 'startMs' | 'endMs'>,
  binding: SelectNoteBinding | undefined,
  stat: SourceStat | undefined,
): boolean {
  if (!binding || !stat) return false;
  if (item.semanticNote === undefined && item.aestheticNote === undefined) return false;
  if (binding.noteHash !== noteHash(item.semanticNote, item.aestheticNote)) return false;
  if (binding.sourceHash !== item.sourceHash) return false;
  if (binding.startMs !== item.startMs || binding.endMs !== item.endMs) return false;
  return (
    binding.sourceSize === stat.size &&
    binding.sourceMtimeMs === stat.mtimeMs &&
    binding.sourceCtimeMs === stat.ctimeMs
  );
}
type VisualCoverage = {
  continuous: Array<{ id: string; kind: 'motion_clip'; startMs: number; endMs: number }>;
  sequences: Array<{ id: string; timeMs: number }>;
  sampled: Array<{ id: string; timeMs: number }>;
  points: Array<{ id: string; timeMs: number }>;
};
type EvidenceCoverage = {
  visual: Map<string, VisualCoverage>;
  audio: Map<string, Array<{ id: string; startMs: number; endMs: number }>>;
};

function mergeSpans(list: Span[]): Span[] {
  const sorted = list.filter((r) => r.endMs > r.startMs).sort((a, b) => a.startMs - b.startMs);
  const merged: Span[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.startMs <= last.endMs) last.endMs = Math.max(last.endMs, r.endMs);
    else merged.push({ ...r });
  }
  return merged;
}

function clipSpans(list: Span[], startMs: number, endMs: number): Span[] {
  return mergeSpans(
    list
      .map((r) => ({ startMs: Math.max(startMs, r.startMs), endMs: Math.min(endMs, r.endMs) }))
      .filter((r) => r.endMs > r.startMs),
  );
}

function spanLength(list: Span[]): number {
  return list.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

export function collectConfirmedEvidence(v: Vault) {
  const ledger = listEvidenceLedger(v);
  const byId = new Map<string, EvidenceRecord>();
  for (const rec of ledger) {
    byId.set(rec.evidenceId, rec);
  }

  const semanticIndex = v.get<Record<string, string>>('semantic-index', {});
  const confirmedSemanticByShot = new Map<string, VisionAnalysisResult & { evidence?: Array<{ id: string; tier: number; timeMs: number }> }>();
  const uncertainSemanticByShot = new Map<string, VisionAnalysisResult>();
  const confirmedVisionFrameMap = new Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>();

  const shots = readShots(v);
  const shotById = new Map(shots.map((s) => [s.shotId, s]));

  for (const [shotId, semKey] of Object.entries(semanticIndex)) {
    const shot = shotById.get(shotId);
    if (!shot) continue;
    const sem = v.get<(VisionAnalysisResult & { uncertain?: boolean; evidence?: Array<{ id: string; tier: number; timeMs: number }> }) | null>(
      'semantics/' + semKey,
      null,
    );
    if (!sem) continue;
    if (sem.uncertain) {
      uncertainSemanticByShot.set(shotId, sem);
      continue;
    }
    confirmedSemanticByShot.set(shotId, sem);
    for (const ev of sem.evidence ?? []) {
      if (ev?.id) {
        confirmedVisionFrameMap.set(ev.id, {
          shotId,
          sourceHash: shot.sourceHash,
          tier: ev.tier,
          timeMs: ev.timeMs,
        });
      }
    }
  }

  // Build real coverage from generation-time capture metadata, never from the
  // acknowledged range alone. A contact sheet contributes only sampled frames;
  // single frames contribute one point; only motion clips / frame sequences
  // contribute time coverage.
  const coverage: EvidenceCoverage = { visual: new Map(), audio: new Map() };
  const visualFor = (assetId: string) => {
    let c = coverage.visual.get(assetId);
    if (!c) {
      c = { continuous: [], sequences: [], sampled: [], points: [] };
      coverage.visual.set(assetId, c);
    }
    return c;
  };
  const audioFor = (assetId: string) => {
    let c = coverage.audio.get(assetId);
    if (!c) {
      c = [];
      coverage.audio.set(assetId, c);
    }
    return c;
  };
  for (const rec of byId.values()) {
    if (rec.state !== 'CONFIRMED') continue;
    if (rec.projectId && rec.projectId !== v.id) continue;
    const assetId = rec.assetId ?? (rec.shotId ? shotById.get(rec.shotId)?.assetId : undefined);
    if (!assetId) continue;
    const captured = evidenceCapturedRange(rec);
    if (!captured) continue;
    const ack = parseAckRange(rec.meta?.visibleRange);
    if (rec.kind === 'audio_snippet') {
      const s = Math.max(captured.startMs, ack?.startMs ?? captured.startMs);
      const e = Math.min(captured.endMs, ack?.endMs ?? captured.endMs);
      if (e > s) audioFor(assetId).push({ id: rec.evidenceId, startMs: s, endMs: e });
      continue;
    }
    if (!VISUAL_KINDS.has(rec.kind)) continue;
    const vc = visualFor(assetId);
    if (rec.kind === 'motion_clip') {
      const s = Math.max(captured.startMs, ack?.startMs ?? captured.startMs);
      const e = Math.min(captured.endMs, ack?.endMs ?? captured.endMs);
      if (e > s) vc.continuous.push({ id: rec.evidenceId, kind: 'motion_clip', startMs: s, endMs: e });
    } else if (rec.kind === 'frame_sequence') {
      // Only real generated sample timestamps count; a frame grid is sampling,
      // never continuous coverage. Legacy records without sample times provide
      // no points (never derive points from the requested span).
      const meta = rec.meta ?? {};
      const samples = Array.isArray(meta.sampledTimesMs)
        ? meta.sampledTimesMs.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
        : [];
      for (const t of samples) {
        if (!ack || (t >= ack.startMs && t <= ack.endMs)) vc.sequences.push({ id: rec.evidenceId, timeMs: t });
      }
    } else if (rec.kind === 'contact_sheet') {
      const meta = rec.meta ?? {};
      const rawSamples =
        Array.isArray(meta.sampledTimesMs) && meta.sampledTimesMs.length
          ? meta.sampledTimesMs.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
          : [rec.sourceTimeMs];
      for (const t of rawSamples) {
        if (!ack || (t >= ack.startMs && t <= ack.endMs)) vc.sampled.push({ id: rec.evidenceId, timeMs: t });
      }
    } else {
      const t = rec.sourceTimeMs;
      if (!ack || (t >= ack.startMs && t <= ack.endMs)) vc.points.push({ id: rec.evidenceId, timeMs: t });
    }
  }
  // Confirmed semantic analyses bind concrete viewed frame ids (not a whole shot).
  for (const [id, frame] of confirmedVisionFrameMap) {
    const shot = shotById.get(frame.shotId);
    if (!shot || shot.sourceHash !== frame.sourceHash) continue;
    const rec = byId.get(id);
    // Any existing ledger state (CONFIRMED or revoked/weakened REVIEWED /
    // UNVERIFIED) takes precedence over the semantic index. A revoked frame id
    // must never re-enter coverage through this fallback.
    if (rec) continue;
    visualFor(shot.assetId).points.push({ id, timeMs: frame.timeMs });
  }
  return { byId, confirmedSemanticByShot, uncertainSemanticByShot, confirmedVisionFrameMap, coverage };
}

type VisualEvaluation = {
  applicable: boolean;
  full: boolean;
  mode: VisualInspectionMode;
  ratio: number;
  sampledFrames: number;
  usedIds: string[];
  notice?: string;
};

function evaluateVisualEvidence(
  asset: Asset,
  vc: VisualCoverage | undefined,
  startMs: number,
  endMs: number,
  allowed = true,
): VisualEvaluation {
  const applicable = Boolean(asset.meta.hasVideo || asset.meta.image);
  if (!applicable) {
    return { applicable: false, full: false, mode: 'not_applicable', ratio: 0, sampledFrames: 0, usedIds: [] };
  }
  if (!allowed) {
    return {
      applicable: true,
      full: false,
      mode: 'none',
      ratio: 0,
      sampledFrames: 0,
      usedIds: [],
      notice: '客户端声明仅文本模式（visual=false），视觉审美判断未验证。',
    };
  }
  const empty: VisualEvaluation = { applicable: true, full: false, mode: 'none', ratio: 0, sampledFrames: 0, usedIds: [] };
  if (!vc) return empty;
  const dur = Math.max(1, endMs - startMs);
  if (asset.meta.image) {
    // A still image is fully represented by one confirmed frame.
    const any = [...vc.sampled, ...vc.points, ...vc.sequences];
    if (!any.length) return empty;
    return {
      applicable: true,
      full: true,
      mode: 'point_frames',
      ratio: 1,
      sampledFrames: any.filter((p) => p.timeMs >= 0 && p.timeMs <= asset.durationMs).length || any.length,
      usedIds: [...new Set(any.map((p) => p.id))],
      notice: '静态图片：单帧可代表整张画面；该结论仅针对静态图像。',
    };
  }
  const clipped = clipSpans(vc.continuous, startMs, endMs);
  const covered = spanLength(clipped);
  const ratio = Math.min(1, Number((covered / dur).toFixed(4)));
  const inside = (p: { timeMs: number }) => p.timeMs >= startMs && p.timeMs < endMs;
  const sequenceIn = vc.sequences.filter(inside);
  const sampledIn = vc.sampled.filter(inside);
  const pointsIn = vc.points.filter(inside);
  const sampledFrames = sequenceIn.length + sampledIn.length + pointsIn.length;
  const usedIds = [
    ...new Set([
      ...vc.continuous.filter((c) => c.endMs > startMs && c.startMs < endMs).map((c) => c.id),
      ...sequenceIn.map((p) => p.id),
      ...sampledIn.map((p) => p.id),
      ...pointsIn.map((p) => p.id),
    ]),
  ];
  const fps = asset.meta.fps ?? 30;
  // One source-frame at most is the quantization allowance; gaps larger than
  // that are reported as uncovered.
  const tolerance = Math.min(100, Math.max(20, Math.round(1000 / Math.max(1, fps))));
  const full = clipped.length > 0 && covered >= dur - tolerance;
  if (full) {
    return {
      applicable: true,
      full: true,
      mode: 'continuous',
      ratio: 1,
      sampledFrames,
      usedIds,
    };
  }
  let mode: VisualInspectionMode = 'none';
  if (clipped.length > 0) mode = 'continuous';
  if (mode === 'none' && sequenceIn.length > 0) mode = 'frame_sequence';
  if (mode === 'none' && sampledIn.length > 0) mode = 'sampled_contact_sheet';
  if (mode === 'none' && pointsIn.length > 0) mode = 'point_frames';
  let notice: string | undefined;
  if (clipped.length > 0) {
    notice = `连续画面证据仅覆盖本区间 ${Math.round(ratio * 100)}%，未完整覆盖${sampledFrames > 0 ? `（另有 ${sampledFrames} 个抽样/单帧）` : ''}；请补取 evidence.motion 覆盖剩余区间。`;
  } else if (sequenceIn.length > 0) {
    notice = `仅有 ${sequenceIn.length} 个已确认抽帧序列采样画面（fps 抽帧网格），不等同于完整观看整段动作/画面；请用 evidence.motion 的连续证据覆盖后再确认视觉验证。`;
  } else if (sampledFrames > 0) {
    notice = `仅有 ${sampledFrames} 个已确认抽样画面（${sampledIn.length ? `接触表采样 ${sampledIn.length} 帧` : ''}${sampledIn.length && pointsIn.length ? '，' : ''}${pointsIn.length ? `原帧/裁切 ${pointsIn.length} 帧` : ''}），不等同于完整观看整段动作/画面；请用 evidence.motion 的连续证据覆盖后再确认视觉验证。`;
  }
  return { applicable: true, full: false, mode, ratio, sampledFrames, usedIds, notice };
}

function evaluateAudioEvidence(
  asset: Asset,
  cov: EvidenceCoverage,
  startMs: number,
  endMs: number,
  allowed = true,
): { applicable: boolean; full: boolean; ratio: number; usedIds: string[] } {
  if (!asset.meta.hasAudio) return { applicable: false, full: false, ratio: 0, usedIds: [] };
  if (!allowed) return { applicable: true, full: false, ratio: 0, usedIds: [] };
  const dur = Math.max(1, endMs - startMs);
  const all = cov.audio.get(asset.assetId) ?? [];
  const clipped = clipSpans(all, startMs, endMs);
  const covered = spanLength(clipped);
  return {
    applicable: true,
    full: clipped.length > 0 && covered >= dur - 1,
    ratio: Math.min(1, Number((covered / dur).toFixed(4))),
    usedIds: [...new Set(all.filter((r) => r.endMs > startMs && r.startMs < endMs).map((r) => r.id))],
  };
}

function verificationFromEvidence(
  asset: Asset,
  cov: EvidenceCoverage,
  startMs: number,
  endMs: number,
  opts: { visualAllowed: boolean; audioAllowed: boolean },
) {
  const vis = evaluateVisualEvidence(asset, cov.visual.get(asset.assetId), startMs, endMs, opts.visualAllowed);
  const aud = evaluateAudioEvidence(asset, cov, startMs, endMs, opts.audioAllowed);
  const needsVisual = vis.applicable;
  const audioOk = !aud.applicable || aud.full;
  let state: 'VERIFIED' | 'SAMPLED' | 'UNVERIFIED' = 'UNVERIFIED';
  if (needsVisual) {
    if (vis.full && audioOk) state = 'VERIFIED';
    else if (!vis.full && (vis.sampledFrames > 0 || vis.ratio > 0)) state = 'SAMPLED';
  } else if (aud.applicable && aud.full) {
    state = 'VERIFIED';
  }
  return { vis, aud, needsVisual, audioOk, state, usedIds: [...new Set([...vis.usedIds, ...aud.usedIds])] };
}

function filterCoverage(coverage: EvidenceCoverage, ids: Set<string>): EvidenceCoverage {
  const visual = new Map<string, VisualCoverage>();
  const audio = new Map<string, Array<{ id: string; startMs: number; endMs: number }>>();
  for (const [assetId, c] of coverage.visual) {
    const filtered: VisualCoverage = {
      continuous: c.continuous.filter((r) => ids.has(r.id)),
      sequences: c.sequences.filter((r) => ids.has(r.id)),
      sampled: c.sampled.filter((r) => ids.has(r.id)),
      points: c.points.filter((r) => ids.has(r.id)),
    };
    if (filtered.continuous.length || filtered.sequences.length || filtered.sampled.length || filtered.points.length)
      visual.set(assetId, filtered);
  }
  for (const [assetId, c] of coverage.audio) {
    const filtered = c.filter((r) => ids.has(r.id));
    if (filtered.length) audio.set(assetId, filtered);
  }
  return { visual, audio };
}

function policyOf(item: Pick<SelectItem, 'evidencePolicy'>): { visual: boolean; audio: boolean } {
  return { visual: item.evidencePolicy?.visual !== false, audio: item.evidencePolicy?.audio !== false };
}

const LEGACY_PROTECTION_NOTICE =
  '旧版记录仅有混合 protectedRanges，无法区分显式保护与对白/环境声派生；未将其视为人工显式保护，原始候选保留供复核，活动保护只采用与当前范围相交的候选。';

function legacyProtectionSource(
  item:
    | Pick<
        SelectItem,
        'explicitProtectedRanges' | 'protectedRanges' | 'legacyProtectedRanges' | 'legacyProtectedCandidates'
      >
    | undefined,
): Span[] {
  if (!item) return [];
  if (Array.isArray(item.legacyProtectedCandidates)) return item.legacyProtectedCandidates;
  if (Array.isArray(item.legacyProtectedRanges)) return item.legacyProtectedRanges;
  if (item.explicitProtectedRanges === undefined && Array.isArray(item.protectedRanges)) return item.protectedRanges;
  return [];
}

function hasLegacyProtection(
  item:
    | Pick<
        SelectItem,
        'explicitProtectedRanges' | 'protectedRanges' | 'legacyProtectedRanges' | 'legacyProtectedCandidates'
      >
    | undefined,
): boolean {
  if (!item) return false;
  return (
    Array.isArray(item.legacyProtectedCandidates) ||
    Array.isArray(item.legacyProtectedRanges) ||
    (item.explicitProtectedRanges === undefined && (item.protectedRanges?.length ?? 0) > 0)
  );
}

/**
 * Verification is derived from the live evidence ledger (never trusted blindly
 * from stored flags). Notes stripped at submission are not restored here.
 */
function recomputeItemVerification(item: SelectItem, asset: Asset, coverage: EvidenceCoverage): SelectItem {
  const basis = item.evidenceIds?.length ? filterCoverage(coverage, new Set(item.evidenceIds)) : coverage;
  const policy = policyOf(item);
  const r = verificationFromEvidence(asset, basis, item.startMs, item.endMs, {
    visualAllowed: policy.visual,
    audioAllowed: policy.audio,
  });
  const reasons: string[] = [];
  if (r.needsVisual) {
    if (!policy.visual) reasons.push('客户端声明仅文本模式（visual=false），视觉审美判断标为未验证');
    else if (!r.vis.full) {
      reasons.push(r.vis.notice ?? '尚未提供并确认覆盖该区间的视觉证据，视觉审美判断标为未验证');
    }
  }
  if (asset.meta.hasAudio) {
    if (!policy.audio) reasons.push('客户端声明无音频审听能力（audio=false），音频判断标为未验证');
    else if (!r.aud.full) reasons.push('素材含音轨但尚未确认覆盖该区间的 audio_snippet 证据（unheard）');
  }
  const visualVerified: SelectItem['visualVerified'] = !r.needsVisual
    ? 'not_applicable'
    : Boolean(policy.visual && r.vis.full);
  const audioVerified: SelectItem['audioVerified'] = !asset.meta.hasAudio
    ? 'not_applicable'
    : Boolean(policy.audio && r.aud.full);
  // Evidence-derived aesthetic/semantic notes only survive while every
  // required modality is fully verified. humanNote/humanDecision are untouched.
  const aestheticVerified = r.state === 'VERIFIED';
  const next: SelectItem = {
    ...item,
    visualVerified,
    audioVerified,
    aestheticVerified,
    verificationState: r.state,
    visualInspectionMode: r.vis.mode,
    visualCoverageRatio: r.vis.ratio,
    visualSampledFrames: r.vis.sampledFrames,
    audioCoverageRatio: asset.meta.hasAudio ? r.aud.ratio : undefined,
    samplingNotice: r.vis.notice,
    unverifiedReasons: [...new Set(reasons)],
    evidenceIds: [...new Set([...(item.evidenceIds ?? []), ...(item.evidenceIds?.length ? [] : r.usedIds)])],
    ...(aestheticVerified ? {} : { semanticNote: undefined, aestheticNote: undefined }),
  };
  if (hasLegacyProtection(item)) next.protectionAmbiguity = LEGACY_PROTECTION_NOTICE;
  else delete next.protectionAmbiguity;
  return next;
}

function buildAdvisoriesForShot(s: ShotRecord): Array<{
  shotId: string;
  startMs: number;
  endMs: number;
  code: string;
  severity: 'ADVISORY';
  message: string;
}> {
  const list: Array<{
    shotId: string;
    startMs: number;
    endMs: number;
    code: string;
    severity: 'ADVISORY';
    message: string;
  }> = [];
  for (const flag of s.quality?.flags ?? []) {
    list.push({
      shotId: s.shotId,
      startMs: s.startMs,
      endMs: s.endMs,
      code: flag,
      severity: 'ADVISORY',
      message: `${flag}（仅作技术参考，不自动判为废片）`,
    });
  }
  if (s.audioFeatures.clippingRisk) {
    list.push({
      shotId: s.shotId,
      startMs: s.startMs,
      endMs: s.endMs,
      code: 'AUDIO_CLIPPING_RISK',
      severity: 'ADVISORY',
      message: '存在音频削波风险（仅作技术参考）',
    });
  }
  if (s.audioFeatures.state === 'silent') {
    list.push({
      shotId: s.shotId,
      startMs: s.startMs,
      endMs: s.endMs,
      code: 'AUDIO_LOW_OR_SILENT',
      severity: 'ADVISORY',
      message: '音轨响度极低或接近静音（仅作技术参考）',
    });
  }
  return list;
}

export function buildInspectReport(
  v: Vault,
  opts: {
    assetId?: string;
    includeUnseen?: boolean;
    summaryOnly?: boolean;
    offset?: number;
    limit?: number;
    knownRevision?: string;
  } = {},
) {
  const m = manifest(v);
  const shots = readShots(v);
  const { revision: projectRevision } = project(v);
  const libRev = libraryRevision(v);
  if (opts.knownRevision && opts.knownRevision === libRev) {
    return {
      mode: 'INSPECT_ONLY' as const,
      projectId: v.id,
      projectRevision,
      libraryRevision: libRev,
      manifestRevision: m.revision,
      timelineUntouched: true,
      unchanged: true,
    };
  }
  const { byId, confirmedSemanticByShot, uncertainSemanticByShot, coverage } = collectConfirmedEvidence(v);
  const confirmedLedger = [...byId.values()].filter((e) => e.state === 'CONFIRMED');

  const assets = m.assets
    .filter((a) => !opts.assetId || a.assetId === opts.assetId)
    .map((a) => {
      const assetShots = shots.filter((s) => s.assetId === a.assetId);
      const technicalIssues = assetShots.flatMap((s) => buildAdvisoriesForShot(s));
      const records = confirmedLedger.filter(e => e.sourceHash === a.sourceHash && e.assetId === a.assetId);
      const vis = evaluateVisualEvidence(a, coverage.visual.get(a.assetId), 0, a.durationMs);
      const aud = evaluateAudioEvidence(a, coverage, 0, a.durationMs);
      const confirmedVisual = vis.full;
      const confirmedAudio = aud.full;
      const anyVisual = vis.full || vis.ratio > 0 || vis.sampledFrames > 0;
      const audioState = !a.meta.hasAudio ? 'none' : assetShots[0]?.audioFeatures.state ?? 'unclassified';
      const inspectionStatus = !vis.applicable
        ? confirmedAudio ? 'CONFIRMED_AUDIO_ONLY'
          : records.length ? 'NEEDS_REVIEW' : 'TECHNICAL_ONLY_UNSEEN'
        : confirmedVisual && confirmedAudio ? 'CONFIRMED_AV'
          : confirmedVisual ? 'CONFIRMED_VISUAL_ONLY'
          : anyVisual ? 'PARTIALLY_VISUAL'
          : confirmedAudio ? 'CONFIRMED_AUDIO_ONLY'
          : records.length || assetShots.some(s => uncertainSemanticByShot.has(s.shotId)) ? 'NEEDS_REVIEW'
          : 'TECHNICAL_ONLY_UNSEEN';

      return {
        assetId: a.assetId,
        sourcePath: a.sourcePath,
        sourceHash: a.sourceHash,
        aliases: a.aliases,
        kind: a.meta.image ? ('image' as const) : a.meta.hasVideo ? ('video' as const) : ('audio' as const),
        durationMs: a.durationMs,
        width: a.meta.width,
        height: a.meta.height,
        fps: a.meta.fps,
        hasVideo: a.meta.hasVideo,
        hasAudio: a.meta.hasAudio,
        audioState,
        shotCount: a.shotCount,
        technicalIssues,
        visualInspected: !a.meta.hasVideo && !a.meta.image ? ('not_applicable' as const) : confirmedVisual,
        audioInspected: !a.meta.hasAudio ? ('not_applicable' as const) : confirmedAudio,
        visualInspectionMode: vis.mode,
        visualCoverageRatio: vis.ratio,
        visualSampledFrames: vis.sampledFrames,
        audioCoverageRatio: aud.applicable ? aud.ratio : undefined,
        samplingNotice: vis.notice,
        inspectionStatus,
      };
    });

  const assetById = new Map(m.assets.map((a) => [a.assetId, a]));
  const filteredShots = shots.filter((s) => !opts.assetId || s.assetId === opts.assetId);

  const unseenShotIds: string[] = [];
  const partiallyViewedShotIds: string[] = [];
  const unheardAssetIds: string[] = [];
  const missingEvidenceItems: Array<{ targetId: string; kind: 'visual' | 'audio' | 'uncertain_claim'; reason: string }> = [];

  for (const a of assets) {
    if (a.hasAudio && a.audioInspected === false) {
      unheardAssetIds.push(a.assetId);
      missingEvidenceItems.push({
        targetId: a.assetId,
        kind: 'audio',
        reason: `${a.sourcePath} 含音轨但尚未完整通过 evidence.motion(mode="audio_snippet") + evidence.ack 核查`,
      });
    }
  }

  const candidates = filteredShots
    .map((s) => {
      const semConfirmed = confirmedSemanticByShot.get(s.shotId);
      const semUncertain = uncertainSemanticByShot.get(s.shotId);
      const confirmedIds = confirmedLedger
        .filter((e) => e.sourceHash === s.sourceHash && (e.shotId ? e.shotId === s.shotId : e.assetId === s.assetId))
        .map((e) => e.evidenceId);
      const parentAsset = assetById.get(s.assetId);
      const vis = parentAsset
        ? evaluateVisualEvidence(parentAsset, coverage.visual.get(s.assetId), s.startMs, s.endMs)
        : { applicable: s.kind !== 'audio', full: false, mode: 'none' as const, ratio: 0, sampledFrames: 0, usedIds: [], notice: undefined };
      const aud = parentAsset
        ? evaluateAudioEvidence(parentAsset, coverage, s.startMs, s.endMs)
        : { applicable: false, full: false, ratio: 0, usedIds: [] };
      const hasVisualEvidence = s.kind === 'audio' ? false : vis.full || vis.ratio > 0 || vis.sampledFrames > 0;
      const hasAudioEvidence = s.audioFeatures.state === 'none' ? true : aud.full;

      const semanticVerified = s.kind === 'audio' ? hasAudioEvidence : hasVisualEvidence;
      if (s.kind !== 'audio' && !hasVisualEvidence) {
        unseenShotIds.push(s.shotId);
        missingEvidenceItems.push({
          targetId: s.shotId,
          kind: 'visual',
          reason: `${s.sourcePath} [${s.startMs}-${s.endMs}ms] 尚未确认真实画面证据，禁止编造语义描述`,
        });
      } else if (s.kind !== 'audio' && !vis.full) {
        partiallyViewedShotIds.push(s.shotId);
        missingEvidenceItems.push({
          targetId: s.shotId,
          kind: 'visual',
          reason: `${s.sourcePath} [${s.startMs}-${s.endMs}ms] ${vis.notice ?? '视觉证据仅部分覆盖，尚不能确认整段动作'}`,
        });
      }
      if (semUncertain) {
        missingEvidenceItems.push({
          targetId: s.shotId,
          kind: 'uncertain_claim',
          reason: `${s.sourcePath} 存在待复核或未证实声明（location/身份/低置信度），需人工确认或 Tier 2 原帧`,
        });
      }

      return {
        shotId: s.shotId,
        assetId: s.assetId,
        sourcePath: s.sourcePath,
        sourceHash: s.sourceHash,
        startMs: s.startMs,
        endMs: s.endMs,
        durationMs: s.durationMs,
        availableHeadMs: s.startMs,
        availableTailMs: Math.max(0, (parentAsset?.durationMs ?? s.endMs) - s.endMs),
        kind: s.kind,
        technicalScore: s.technicalScore,
        technicalAdvisories: buildAdvisoriesForShot(s),
        moments: s.moments ?? [],
        bestStableRange: s.bestStableRange,
        bestMotionRange: s.bestMotionRange,
        bestActionRange: s.bestActionRange,
        bestDialogueRange: s.bestDialogueRange,
        bestAudioRange: s.bestAudioRange,
        bestOpeningRange: s.bestOpeningRange,
        bestClosingRange: s.bestClosingRange,
        duplicateGroupId: s.duplicateGroupId,
        partialMatchId: s.partialMatchId,
        bestTakeRank: s.bestTakeRank,
        transcriptRefs: s.transcriptRefs ?? [],
        evidenceIds: [...new Set([...confirmedIds, ...(semConfirmed?.evidence?.map((e) => e.id) ?? [])])],
        visualVerified: s.kind === 'audio' ? ('not_applicable' as const) : vis.full,
        visualEvidenceAvailable: s.kind === 'audio' ? false : hasVisualEvidence,
        visualInspectionMode: vis.mode,
        visualCoverageRatio: vis.ratio,
        visualSampledFrames: vis.sampledFrames,
        audioCoverageRatio: aud.applicable ? aud.ratio : undefined,
        samplingNotice: vis.notice,
        audioVerified: s.audioFeatures.state === 'none' ? ('not_applicable' as const) : hasAudioEvidence,
        semanticVerified,
        semanticSummary:
          semanticVerified && semConfirmed
            ? {
                description: semConfirmed.description,
                subjects: semConfirmed.subjects,
                actions: semConfirmed.actions,
                scene: semConfirmed.scene,
                emotions: semConfirmed.emotions,
                recommendedUsage: semConfirmed.recommendedUsage,
              }
            : null,
        unverifiedClaims: semUncertain
          ? [
              ...(semUncertain.location ? [`待确认地点：${semUncertain.location}`] : []),
              ...(semUncertain.description ? [`待核实观察：${semUncertain.description}`] : []),
            ]
          : [],
      };
    })
    .filter((c) => opts.includeUnseen !== false || c.semanticVerified);

  const humanAttentionItems: string[] = [
    '只读初检完成：未修改 film.html、正式时间轴、编辑历史、锁定片段与 Marker。',
    '技术异常（低照度/晃动/低音量）仅作提示，不直接判定为废片。',
  ];
  if (unseenShotIds.length > 0) {
    humanAttentionItems.push(`尚有 ${unseenShotIds.length} 个画面镜头未完成真实视觉证据确认（unseen）。`);
  }
  if (unheardAssetIds.length > 0) {
    humanAttentionItems.push(`尚有 ${unheardAssetIds.length} 个含音轨素材未完成音频证据核查（unheard）。`);
  }
  for (const a of assets) {
    if (a.aliases.length > 0) {
      humanAttentionItems.push(`检测到内容完全重复文件：${a.sourcePath} ↔ ${a.aliases.join('、')}`);
    }
  }

  const totalCandidates = candidates.length;
  const offset = Math.max(0, opts.offset ?? 0);
  const pagedCandidates =
    opts.summaryOnly
      ? []
      : opts.limit !== undefined
        ? candidates.slice(offset, offset + opts.limit)
        : candidates;
  const pagedAssets =
    opts.summaryOnly
      ? assets.map(({ assetId, sourcePath, sourceHash, kind, durationMs, shotCount, inspectionStatus }) => ({
          assetId,
          sourcePath,
          sourceHash,
          kind,
          durationMs,
          shotCount,
          inspectionStatus,
        }))
      : assets;

  return {
    mode: 'INSPECT_ONLY' as const,
    projectId: v.id,
    projectRevision,
    libraryRevision: libRev,
    manifestRevision: m.revision,
    timelineUntouched: true,
    assets: pagedAssets,
    candidates: pagedCandidates,
    ...(opts.limit !== undefined || opts.summaryOnly
      ? {
          paging: {
            offset,
            returned: pagedCandidates.length,
            total: totalCandidates,
            nextOffset: offset + pagedCandidates.length < totalCandidates ? offset + pagedCandidates.length : null,
          },
        }
      : {}),
    coverage: {
      totalAssets: assets.length,
      totalShots: filteredShots.length,
      visuallyConfirmedShots: candidates.filter((c) => c.visualVerified === true).length,
      partiallyViewedShotIds,
      audioConfirmedAssets: assets.filter((a) => a.audioInspected === true).length,
      unseenShotIds,
      unheardAssetIds,
      missingEvidenceItems,
    },
    humanAttentionItems,
  };
}

export function reconcileSelectItems(
  v: Vault,
  stored: SelectsManifest,
  invalid = new Set<string>(),
  coverage?: EvidenceCoverage,
  sourceStats?: Map<string, SourceStat>,
): SelectItem[] {
  const m = manifest(v);
  const byHash = new Map(m.assets.map((a) => [a.sourceHash, a]));
  const byPath = new Map(m.assets.map((a) => [a.sourcePath, a]));
  const cov = coverage ?? collectConfirmedEvidence(v).coverage;

  return stored.items.map((item) => {
    const asset = byHash.get(item.sourceHash);
    if (asset && asset.sourcePath === item.sourcePath && !invalid.has(item.sourcePath)) {
      let derived = recomputeItemVerification({ ...item, stale: false, validity: 'valid' as const }, asset, cov);
      if (derived.semanticNote !== undefined || derived.aestheticNote !== undefined) {
        const stat = sourceStats?.get(asset.sourcePath);
        if (!noteBindingValid(derived, stored.noteBindings?.[item.selectId], stat)) {
          derived = { ...derived, semanticNote: undefined, aestheticNote: undefined };
        }
      }
      return derived;
    }
    const replacement = byPath.get(item.sourcePath);
    const reason = invalid.has(item.sourcePath) ? '原文件已变化或不可读，请重新索引后复核' : replacement
      ? `源素材 ${item.sourcePath} 内容已变更（旧哈希 ${item.sourceHash.slice(0, 8)} → 新哈希 ${replacement.sourceHash.slice(0, 8)}），旧审看判断已失效`
      : `源素材 ${item.sourcePath} 已不存在或已被替换，旧审看判断已失效`;
    return {
      ...item,
      stale: true,
      validity: 'invalidated_source_changed' as const,
      visualVerified: item.visualVerified === 'not_applicable' ? 'not_applicable' : false,
      audioVerified: item.audioVerified === 'not_applicable' ? 'not_applicable' : false,
      aestheticVerified: false,
      verificationState: 'UNVERIFIED' as const,
      visualInspectionMode: item.visualVerified === 'not_applicable' ? ('not_applicable' as const) : ('none' as const),
      visualCoverageRatio: item.visualVerified === 'not_applicable' ? undefined : 0,
      visualSampledFrames: item.visualVerified === 'not_applicable' ? undefined : 0,
      audioCoverageRatio: item.audioVerified === 'not_applicable' ? undefined : 0,
      samplingNotice: undefined,
      semanticNote: undefined,
      aestheticNote: undefined,
      unverifiedReasons: [...new Set([reason, ...item.unverifiedReasons])],
    };
  });
}

/**
 * Shared live reconciliation: verify every selected source path against disk
 * and re-derive verification from the current evidence ledger. Used by both
 * selects.get and read-only idempotent replays so their summaries agree.
 */
export async function reconcileLiveSelects(v: Vault, stored: SelectsManifest, coverage?: EvidenceCoverage) {
  const { invalid, sourceStats } = await inspectLiveSourceState(v, stored);
  const cov = coverage ?? collectConfirmedEvidence(v).coverage;
  return reconcileSelectItems(v, stored, invalid, cov, sourceStats);
}

export function summarizeSelects(items: SelectItem[]) {
  const groupMap = new Map<string, SelectItem[]>();
  for (const item of items) {
    const g = item.eventGroup || '未分组';
    const arr = groupMap.get(g) ?? [];
    arr.push(item);
    groupMap.set(g, arr);
  }
  // Group summary only: the full items array is returned once by callers.
  const eventGroups = [...groupMap.entries()].map(([groupName, groupItems]) => ({
    groupName,
    count: groupItems.length,
  }));
  return {
    summary: {
      total: items.length,
      valid: items.filter((i) => !i.stale).length,
      stale: items.filter((i) => i.stale).length,
      humanKept: items.filter((i) => i.humanDecision === 'keep').length,
      humanExcluded: items.filter((i) => i.humanDecision === 'exclude').length,
      verifiedCount: items.filter((i) => !i.stale && i.verificationState === 'VERIFIED').length,
      sampledCount: items.filter((i) => !i.stale && i.verificationState === 'SAMPLED').length,
      unverifiedCount: items.filter((i) => i.stale || i.verificationState !== 'VERIFIED').length,
      eventGroups: eventGroups.map((g) => ({ groupName: g.groupName, count: g.count })),
    },
    eventGroups,
  };
}

export function inspectSelectNotesNeedingPersistence(
  v: Vault,
  stored: SelectsManifest,
  coverage?: EvidenceCoverage,
  srcState?: { invalid: Set<string>; sourceStats: Map<string, SourceStat> },
): boolean {
  const noted = stored.items.filter((i) => i.semanticNote !== undefined || i.aestheticNote !== undefined);
  if (!noted.length) return false;
  const m = manifest(v);
  const byHash = new Map(m.assets.map((a) => [a.sourceHash, a]));
  const cov = coverage ?? collectConfirmedEvidence(v).coverage;
  for (const item of noted) {
    const asset = byHash.get(item.sourceHash);
    if (!asset || asset.sourcePath !== item.sourcePath || srcState?.invalid.has(item.sourcePath)) {
      return true;
    }
    const derived = recomputeItemVerification(item, asset, cov);
    if (derived.semanticNote === undefined && derived.aestheticNote === undefined) {
      return true;
    }
    if (srcState && !noteBindingValid(derived, stored.noteBindings?.[item.selectId], srcState.sourceStats.get(item.sourcePath))) {
      return true;
    }
  }
  return false;
}

export async function getSelectsManifest(
  v: Vault,
  opts: {
    eventGroup?: string;
    assetId?: string;
    takeRole?: string;
    includeExcluded?: boolean;
    includeStale?: boolean;
    summaryOnly?: boolean;
    offset?: number;
    limit?: number;
    fields?: string[];
    knownRevision?: string;
  } = {},
) {
  const m = manifest(v);
  const libRev = libraryRevision(v);
  const { revision: projectRevision } = project(v);
  let stored = readStoredManifest(v);
  const evRev = evidenceStateRevision(v);
  const srcState = await inspectLiveSourceState(v, stored);
  const cov = collectConfirmedEvidence(v).coverage;
  const { syncObservedInvalidations } = await import('./decisions.js');
  const persisted = await syncObservedInvalidations(v, {
    libRev,
    evRev,
    storedSel: stored,
    srcState,
    coverage: cov,
  });
  if (persisted) {
    stored = readStoredManifest(v);
  }
  const liveRev = computeLiveSelectsRevision(stored, libRev, evRev, srcState.sourceRevision);
  const liveKey = `${liveRev}:${libRev}:${evRev}:${srcState.sourceRevision}`;
  if (
    opts.knownRevision &&
    !srcState.invalid.size &&
    (opts.knownRevision === liveRev || opts.knownRevision === liveKey)
  ) {
    return {
      mode: 'SELECTS' as const,
      version: stored.version,
      projectId: v.id,
      selectsRevision: liveRev,
      libraryRevision: libRev,
      manifestRevision: m.revision,
      projectRevision,
      timelineUntouched: true,
      unchanged: true,
    };
  }
  const reconciled = reconcileSelectItems(v, stored, srcState.invalid, cov, srcState.sourceStats).filter((item) => {
    if (opts.eventGroup && item.eventGroup !== opts.eventGroup) return false;
    if (opts.assetId && item.assetId !== opts.assetId) return false;
    if (opts.takeRole && item.takeRole !== opts.takeRole) return false;
    if (opts.includeExcluded === false && item.humanDecision === 'exclude') return false;
    if (opts.includeStale === false && item.stale) return false;
    return true;
  });

  const { summary, eventGroups } = summarizeSelects(reconciled);
  const offset = Math.max(0, opts.offset ?? 0);
  const sliced = opts.summaryOnly
    ? []
    : opts.limit !== undefined
      ? reconciled.slice(offset, offset + opts.limit)
      : reconciled;
  const projectedItems = opts.fields?.length
    ? sliced.map((row) =>
        Object.fromEntries(opts.fields!.map((k) => [k, Object.hasOwn(row, k) ? row[k as keyof SelectItem] : null])),
      )
    : sliced;
  return {
    mode: 'SELECTS' as const,
    version: stored.version,
    projectId: v.id,
    selectsRevision: liveRev,
    libraryRevision: libRev,
    manifestRevision: m.revision,
    projectRevision,
    timelineUntouched: true,
    summary,
    eventGroups,
    items: projectedItems,
    ...(opts.limit !== undefined || opts.summaryOnly
      ? {
          paging: {
            offset,
            returned: projectedItems.length,
            total: reconciled.length,
            nextOffset: offset + projectedItems.length < reconciled.length ? offset + projectedItems.length : null,
          },
        }
      : {}),
    updatedAt: stored.updatedAt,
  };
}

function buildProtectedRanges(
  asset: Asset,
  lines: ReturnType<typeof transcripts>,
  paddedStartMs: number,
  paddedEndMs: number,
  explicit?: Array<{ startMs: number; endMs: number }>,
  protectDialogue?: boolean,
  protectAmbience?: boolean,
  legacy?: Array<{ startMs: number; endMs: number }>,
) {
  const ranges: Array<{ startMs: number; endMs: number }> = [];
  for (const r of explicit ?? []) {
    if (r.endMs > asset.durationMs || r.startMs < 0 || r.endMs <= r.startMs) {
      throw Error(`protectedRanges 超出素材时长范围 [0, ${asset.durationMs}]`);
    }
    ranges.push({ startMs: r.startMs, endMs: r.endMs });
  }
  // 旧版混合范围原样存档，只把合法且与当前区间相交的候选纳入活动保护。
  const legacyKept: Array<{ startMs: number; endMs: number }> = [];
  const legacyCandidates = [...(legacy ?? [])];
  for (const r of legacyCandidates) {
    if (!(r.endMs > r.startMs) || r.startMs < 0 || r.endMs > asset.durationMs) continue;
    if (!(r.startMs < paddedEndMs && r.endMs > paddedStartMs)) continue;
    if (!legacyKept.some((x) => x.startMs === r.startMs && x.endMs === r.endMs)) {
      legacyKept.push({ startMs: r.startMs, endMs: r.endMs });
    }
    if (!ranges.some((x) => x.startMs === r.startMs && x.endMs === r.endMs)) {
      ranges.push({ startMs: r.startMs, endMs: r.endMs });
    }
  }
  const overlappingLines = lines.filter((l) => l.startMs < paddedEndMs && l.endMs > paddedStartMs);
  if (protectDialogue) {
    for (const l of overlappingLines) {
      const next = {
        startMs: Math.max(0, l.startMs),
        endMs: Math.min(asset.durationMs, l.endMs),
      };
      if (!ranges.some((x) => x.startMs === next.startMs && x.endMs === next.endMs)) ranges.push(next);
    }
  }
  if (protectAmbience && ranges.length === 0) {
    ranges.push({ startMs: paddedStartMs, endMs: paddedEndMs });
  }
  return {
    protectedRanges: ranges,
    dialogueOverlapCount: overlappingLines.length,
    legacyProtectedRanges: legacyKept,
    legacyProtectedCandidates: legacyCandidates,
  };
}

export interface SelectsSubmitResult {
  duplicate: boolean;
  /** For duplicate:true replays: the cached response no longer reflects the live manifest. */
  staleSnapshot?: boolean;
  currentSelectsRevision?: string;
  currentLibraryRevision?: string;
  timelineUntouched: boolean;
  selectsRevision: string;
  libraryRevision: string;
  submittedCount: number;
  submittedIds: string[];
  preservedHumanItems: Array<{ selectId: string; humanDecision: HumanSelectDecision; reason: string }>;
  summary: ReturnType<typeof summarizeSelects>['summary'];
  eventGroups: ReturnType<typeof summarizeSelects>['eventGroups'];
  items: SelectItem[];
}

export async function submitSelectsBatch(v: Vault, rawInput: unknown): Promise<SelectsSubmitResult> {
  const input = selectsSubmitInputSchema.parse(rawInput);
  return v.lock(async () => {
    const m = manifest(v);
    const libRev = libraryRevision(v);
    const stored = readStoredManifest(v);
    const evRev = evidenceStateRevision(v);
    const srcState = await inspectLiveSourceState(v, stored);
    const liveRev = computeLiveSelectsRevision(stored, libRev, evRev, srcState.sourceRevision);
    const reqHash = digest(input);
    const idemMap = v.get<Record<string, { payloadHash: string; result: SelectsSubmitResult }>>(SELECTS_IDEM_KEY, {});
    // Idempotency is checked first inside the lock against the complete parsed
    // request hash. A matching completed write is a read-only replay even when
    // the caller repeats the first request's older expected revisions.
    if (input.idempotencyKey && idemMap[input.idempotencyKey]) {
      const prior = idemMap[input.idempotencyKey];
      if (prior.payloadHash !== reqHash) {
        throw Error(`幂等键 ${input.idempotencyKey} 已存在但载荷不同，拒绝覆盖`);
      }
      // Replays acknowledge the original write, but must not present the old
      // summary/verification as the current state. Re-derive from the live
      // manifest, evidence ledger and library revision.
      const liveItems = await reconcileLiveSelects(v, stored);
      const { summary, eventGroups } = summarizeSelects(liveItems);
      const priorIds = new Set(prior.result.submittedIds);
      const projected = liveItems.filter((i) => priorIds.has(i.selectId));
      return {
        ...prior.result,
        duplicate: true,
        selectsRevision: liveRev,
        libraryRevision: libRev,
        staleSnapshot:
          prior.result.selectsRevision !== liveRev ||
          prior.result.libraryRevision !== libRev ||
          JSON.stringify(prior.result.summary) !== JSON.stringify(summary) ||
          JSON.stringify(prior.result.items) !== JSON.stringify(projected),
        currentSelectsRevision: liveRev,
        currentLibraryRevision: libRev,
        summary,
        eventGroups,
        items: projected,
      };
    }
    assertLiveSelectsRevisions(
      { libRev, liveSelRev: liveRev },
      {
        expectedLibraryRevision: input.expectedLibraryRevision,
        expectedSelectsRevision: input.expectedSelectsRevision,
      },
      '提交过期精选',
    );

    const requestedAssets = new Set(input.items.map(i => i.assetId));
    const assetStats = new Map<string, SourceStat>();
    for (const asset of m.assets) {
      if (!requestedAssets.has(asset.assetId)) continue;
      const file = await currentSource(v, asset);
      assetStats.set(asset.assetId, statOf(file));
    }

    const assetById = new Map(m.assets.map((a) => [a.assetId, a]));
    const shots = readShots(v);
    const shotById = new Map(shots.map((s) => [s.shotId, s]));
    const { byId, confirmedVisionFrameMap, coverage } = collectConfirmedEvidence(v);
    const now = Date.now();

    const existingById = new Map(stored.items.map((it) => [it.selectId, it]));
    const storedDec = v.get<DecisionsManifest | null>('decisions/manifest', null);
    const lockedEventBySelectId = new Map<string, NarrativeEvent>();
    for (const ev of storedDec?.events ?? []) {
      if (!ev.humanLocked) continue;
      for (const sid of [...(ev.selectIds ?? []), ...(ev.audioSelectIds ?? [])]) {
        if (!lockedEventBySelectId.has(sid)) lockedEventBySelectId.set(sid, ev);
      }
    }
    const decisionProtectedSelectIds = new Set<string>();
    const humanDecisionProtectedSelectIds = new Set<string>();
    for (const d of storedDec?.decisions ?? []) {
      if (d.humanLocked || d.humanOverride) {
        decisionProtectedSelectIds.add(d.selectId);
        humanDecisionProtectedSelectIds.add(d.selectId);
      }
    }
    for (const g of storedDec?.comparisonGroups ?? []) {
      if (g.humanLocked || g.humanPrimarySelectIds?.length) {
        for (const sid of g.humanPrimarySelectIds ?? []) {
          decisionProtectedSelectIds.add(sid);
          humanDecisionProtectedSelectIds.add(sid);
        }
        for (const sid of [...(g.primarySelectIds ?? []), ...(g.candidateSelectIds ?? [])]) {
          decisionProtectedSelectIds.add(sid);
        }
      }
    }
    const preservedHumanItems: Array<{ selectId: string; humanDecision: HumanSelectDecision; reason: string }> = [];
    const nextById = new Map<string, SelectItem>();

    if (input.replace) {
      for (const existing of stored.items) {
        if (existing.humanLocked || existing.humanDecision !== 'unset') {
          nextById.set(existing.selectId, existing);
          preservedHumanItems.push({
            selectId: existing.selectId,
            humanDecision: existing.humanDecision,
            reason: '人工选择受保护，replace 提交已保留',
          });
        } else if (lockedEventBySelectId.has(existing.selectId) || decisionProtectedSelectIds.has(existing.selectId)) {
          nextById.set(existing.selectId, existing);
          preservedHumanItems.push({
            selectId: existing.selectId,
            humanDecision: existing.humanDecision,
            reason: '人工锁定事件成员或决策主选受保护，replace 提交已保留',
          });
        }
      }
    } else {
      for (const existing of stored.items) {
        nextById.set(existing.selectId, existing);
      }
    }

    const submittedIds: string[] = [];
    const submittedRanges = new Map<string, string>();
    const explicitIds = new Set<string>();
    const authoredIds = new Set<string>();

    for (let idx = 0; idx < input.items.length; idx++) {
      const raw = input.items[idx];
      if (raw.selectId !== undefined) {
        if (explicitIds.has(raw.selectId)) throw Error('同一批次存在重复 selectId：' + raw.selectId);
        explicitIds.add(raw.selectId);
      }
      const asset = assetById.get(raw.assetId);
      if (!asset) throw Error(`素材 ID 不存在：${raw.assetId}`);
      if (raw.sourceHash && raw.sourceHash !== asset.sourceHash) {
        throw Error(`素材 ${asset.sourcePath} 版本冲突（期望 ${raw.sourceHash}，当前 ${asset.sourceHash}）`);
      }
      if (raw.endMs > asset.durationMs) {
        throw Error(`精选区间 [${raw.startMs}, ${raw.endMs}] 超出素材时长 ${asset.durationMs}ms`);
      }

      const shot = raw.shotId ? shotById.get(raw.shotId) : undefined;
      if (raw.shotId && (!shot || shot.assetId !== asset.assetId || shot.startMs >= raw.endMs || shot.endMs <= raw.startMs)) {
        throw Error(`镜头 ${raw.shotId} 不存在或不属于素材 ${asset.assetId}`);
      }

      const paddedStartMs = Math.max(0, raw.startMs - raw.padBeforeMs);
      const paddedEndMs = Math.min(asset.durationMs, raw.endMs + raw.padAfterMs);
      const availableHeadMs = raw.startMs;
      const availableTailMs = asset.durationMs - raw.endMs;
      const eventGroup = raw.eventGroup ?? (shot?.scene || asset.meta.date || '默认事件组');
      const requestedSelectId =
        raw.selectId ?? shortId('sel', asset.assetId, asset.sourceHash, raw.startMs, raw.endMs);
      const rangeKey = [asset.assetId, asset.sourceHash, raw.startMs, raw.endMs].join('|');
      if (submittedRanges.has(rangeKey)) {
        throw Error(`同一批次存在重复 selectId/区间：${submittedRanges.get(rangeKey)} 与 ${requestedSelectId}`);
      }
      // Same asset + same source version + same range is the same highlight even
      // if the AI renamed the id or regrouped it. Reuse the stable selectId.
      const twin = stored.items.find(
        (it) =>
          it.assetId === asset.assetId &&
          it.sourceHash === asset.sourceHash &&
          it.startMs === raw.startMs &&
          it.endMs === raw.endMs,
      );
      const existingMatch = existingById.get(requestedSelectId);
      if (twin && existingMatch && existingMatch.selectId !== twin.selectId) {
        throw Error(`精选 selectId 身份冲突：${requestedSelectId} 已存在且对应不同素材/区间，拒绝静默覆盖`);
      }
      let existing = twin;
      if (!existing && existingMatch) {
        throw Error(`精选 selectId 身份冲突：${requestedSelectId} 已存在且对应不同素材/区间，拒绝静默覆盖`);
      }
      const selectId = existing?.selectId ?? requestedSelectId;
      if (submittedIds.includes(selectId)) throw Error('同一批次存在重复 selectId：' + selectId);
      const humanProtected = Boolean(
        existing &&
          (existing.humanLocked ||
            existing.humanDecision !== 'unset' ||
            humanDecisionProtectedSelectIds.has(existing.selectId)),
      );
      if (existing && humanProtected) {
        submittedRanges.set(rangeKey, existing.selectId);
        nextById.set(existing.selectId, existing);
        if (!preservedHumanItems.some((p) => p.selectId === existing.selectId)) {
          preservedHumanItems.push({
            selectId: existing.selectId,
            humanDecision: existing.humanDecision,
            reason: '人工已改选/锁定（含决策主选），拒绝被 AI 覆盖',
          });
        }
        submittedIds.push(existing.selectId);
        continue;
      }
      const lockedEvent = lockedEventBySelectId.get(selectId);
      const effectiveEventGroup = lockedEvent ? lockedEvent.name : eventGroup;
      if (lockedEvent && raw.eventGroup !== undefined && raw.eventGroup !== lockedEvent.name) {
        if (!preservedHumanItems.some((p) => p.selectId === selectId)) {
          preservedHumanItems.push({
            selectId,
            humanDecision: existing?.humanDecision ?? 'unset',
            reason: `所属事件 ${lockedEvent.name} 已被人工锁定，保留原事件分组`,
          });
        }
      }
      submittedRanges.set(rangeKey, selectId);

      // Validate supplied evidenceIds against confirmed evidence ledger / vision frames
      for (const evId of raw.evidenceIds) {
        const led = byId.get(evId);
        if (led) {
          if (led.projectId && led.projectId !== v.id) {
            throw Error(`证据 ${evId} 不属于当前工程 ${v.id}`);
          }
          if (led.sourceHash !== asset.sourceHash) {
            throw Error(`证据 ${evId} 对应的素材版本已过期`);
          }
          if (led.state !== 'CONFIRMED') {
            throw Error(`证据 ${evId} 状态为 ${led.state}，必须先通过 evidence.ack 确认后才能作为依据`);
          }
          const sourceShot = led.shotId ? shotById.get(led.shotId) : undefined;
          if (led.shotId && (!sourceShot || (shot && led.shotId !== shot.shotId) || sourceShot.startMs >= raw.endMs || sourceShot.endMs <= raw.startMs)) {
            throw Error('证据不属于指定镜头或区间');
          }
          continue;
        }
        const vFrame = confirmedVisionFrameMap.get(evId);
        if (vFrame) {
          if (vFrame.sourceHash !== asset.sourceHash || (shot && vFrame.shotId !== shot.shotId)) {
            throw Error(`视觉证据帧 ${evId} 对应的素材版本已过期`);
          }
          continue;
        }
        throw Error(`证据 ${evId} 不存在或未经确认，拒绝伪造引用`);
      }

      const visualAllowed = input.capabilities?.visual !== false;
      const audioAllowed = input.capabilities?.audio !== false;
      const needsVisual = Boolean(asset.meta.hasVideo || asset.meta.image);
      // When evidenceIds are supplied they are the stated basis; otherwise all
      // confirmed evidence for this version is considered. Coverage is always
      // measured against the generated capture range and this item's range.
      const itemBasis = raw.evidenceIds.length ? filterCoverage(coverage, new Set(raw.evidenceIds)) : coverage;
      const prelim = verificationFromEvidence(asset, itemBasis, raw.startMs, raw.endMs, {
        visualAllowed,
        audioAllowed,
      });
      const hasVisualEvidence = prelim.vis.full || prelim.vis.ratio > 0 || prelim.vis.sampledFrames > 0;
      if (raw.verified === true && needsVisual && (!visualAllowed || !hasVisualEvidence)) {
        throw Error(`素材 ${asset.sourcePath} 缺少已确认视觉证据或当前为纯文本模式，不能提交已验证视觉精选`);
      }
      if (raw.verified === true && !needsVisual && asset.meta.hasAudio && (!audioAllowed || !prelim.aud.full)) {
        throw Error(`音频素材 ${asset.sourcePath} 缺少已确认 audio_snippet 证据，不能提交已验证精选`);
      }

      const lines = transcripts(v, asset.assetId);
      const explicitRanges =
        raw.protectedRanges !== undefined
          ? raw.protectedRanges
          : (existing?.explicitProtectedRanges ?? []);
      // AI 新提显式范围不能代替人工消歧，也不能清除原始候选。
      const legacyPresent = hasLegacyProtection(existing);
      const legacySource = legacyPresent ? legacyProtectionSource(existing) : [];
      const { protectedRanges, dialogueOverlapCount, legacyProtectedRanges, legacyProtectedCandidates } =
        buildProtectedRanges(
        asset,
        lines,
        paddedStartMs,
        paddedEndMs,
        explicitRanges,
        raw.protectDialogue,
        raw.protectAmbience,
        legacySource,
      );

      const matchingShots = shot
        ? [shot]
        : shots.filter((s) => s.assetId === asset.assetId && s.endMs > raw.startMs && s.startMs < raw.endMs);
      const advisories = [...new Set(matchingShots.flatMap((s) => s.quality?.flags ?? []))];

      const provisional: SelectItem = {
        selectId,
        assetId: asset.assetId,
        sourceHash: asset.sourceHash,
        sourcePath: asset.sourcePath,
        shotId: raw.shotId ?? (matchingShots.length === 1 ? matchingShots[0].shotId : undefined),
        startMs: raw.startMs,
        endMs: raw.endMs,
        padBeforeMs: raw.padBeforeMs,
        padAfterMs: raw.padAfterMs,
        paddedStartMs,
        paddedEndMs,
        availableHeadMs,
        availableTailMs,
        takeGroupId: raw.takeGroupId ?? shot?.duplicateGroupId,
        takeRole: raw.takeRole,
        takeRank: raw.takeRank ?? shot?.bestTakeRank,
        eventGroup: effectiveEventGroup,
        eventOrder: lockedEvent ? (lockedEvent.humanOrder ?? existing?.eventOrder ?? raw.eventOrder ?? idx) : (raw.eventOrder ?? idx),
        protectDialogue: raw.protectDialogue,
        protectAmbience: raw.protectAmbience,
        protectedRanges,
        dialogueOverlapCount,
        evidenceIds: [...new Set([...raw.evidenceIds, ...(raw.evidenceIds.length ? [] : prelim.usedIds)])],
        evidencePolicy: { visual: visualAllowed, audio: audioAllowed },
        explicitProtectedRanges: explicitRanges,
        ...(legacyPresent
          ? { legacyProtectedRanges, legacyProtectedCandidates, protectionAmbiguity: LEGACY_PROTECTION_NOTICE }
          : {}),
        semanticNote: raw.semanticNote,
        aestheticNote: raw.aestheticNote,
        visualVerified: !needsVisual ? 'not_applicable' : Boolean(visualAllowed && prelim.vis.full),
        audioVerified: !asset.meta.hasAudio ? 'not_applicable' : Boolean(audioAllowed && prelim.aud.full),
        aestheticVerified: needsVisual ? Boolean(visualAllowed && prelim.vis.full) : Boolean(audioAllowed && prelim.aud.full),
        verificationState: prelim.state,
        visualInspectionMode: prelim.vis.mode,
        visualCoverageRatio: prelim.vis.ratio,
        visualSampledFrames: prelim.vis.sampledFrames,
        audioCoverageRatio: asset.meta.hasAudio ? prelim.aud.ratio : undefined,
        samplingNotice: prelim.vis.notice,
        unverifiedReasons: [],
        technicalAdvisories: advisories,
        humanDecision: existing?.humanDecision ?? 'unset',
        humanLocked: existing?.humanLocked ?? false,
        humanNote: existing?.humanNote,
        humanUpdatedAt: existing?.humanUpdatedAt,
        stale: false,
        validity: 'valid',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const derived = recomputeItemVerification(provisional, asset, coverage);
      const item: SelectItem = {
        ...derived,
        semanticNote: derived.aestheticVerified ? raw.semanticNote : undefined,
        aestheticNote: derived.aestheticVerified ? raw.aestheticNote : undefined,
      };
      nextById.set(selectId, item);
      submittedIds.push(selectId);
      authoredIds.add(selectId);
    }

    const items = [...nextById.values()];
    const nextBindings: Record<string, SelectNoteBinding> = {};
    for (const item of items) {
      if (item.semanticNote === undefined && item.aestheticNote === undefined) continue;
      if (authoredIds.has(item.selectId)) {
        const stat = assetStats.get(item.assetId);
        if (stat) {
          nextBindings[item.selectId] = {
            noteHash: noteHash(item.semanticNote, item.aestheticNote),
            sourceHash: item.sourceHash,
            startMs: item.startMs,
            endMs: item.endMs,
            sourceSize: stat.size,
            sourceMtimeMs: stat.mtimeMs,
            sourceCtimeMs: stat.ctimeMs,
          };
        }
      } else {
        const priorBinding = stored.noteBindings?.[item.selectId];
        if (priorBinding) nextBindings[item.selectId] = priorBinding;
      }
    }
    const nextRevision = shortId('selrev', stored.revision, libRev, items);
    const provisionalManifest: SelectsManifest = {
      version: 'selects-1',
      projectId: v.id,
      revision: nextRevision,
      libraryRevision: libRev,
      manifestRevision: m.revision,
      evidenceRevision: evRev,
      items,
      noteBindings: nextBindings,
      updatedAt: now,
    };
    const nextSrcState = await inspectLiveSourceState(v, provisionalManifest);
    const nextManifest: SelectsManifest = {
      ...provisionalManifest,
      sourceRevision: nextSrcState.sourceRevision,
    };
    v.put(SELECTS_KEY, nextManifest);
    if (v.get('decisions/manifest', null)) {
      const { reconcileStoredDecisionsAfterEvidenceChange } = await import('./decisions.js');
      await reconcileStoredDecisionsAfterEvidenceChange(v, now);
    }

    const liveItems = reconcileSelectItems(v, nextManifest, nextSrcState.invalid, coverage, nextSrcState.sourceStats);
    const { summary, eventGroups } = summarizeSelects(liveItems);
    const response = {
      duplicate: false,
      timelineUntouched: true,
      selectsRevision: nextRevision,
      libraryRevision: libRev,
      submittedCount: submittedIds.length,
      submittedIds,
      preservedHumanItems,
      summary,
      eventGroups,
      items: liveItems.filter((i) => submittedIds.includes(i.selectId)),
    };

    if (input.idempotencyKey) {
      idemMap[input.idempotencyKey] = { payloadHash: reqHash, result: response };
      v.put(SELECTS_IDEM_KEY, idemMap);
    }

    return response;
  });
}

export async function updateSelectByHuman(v: Vault, rawInput: unknown) {
  const input = selectsHumanUpdateInputSchema.parse(rawInput);
  return v.lock(async () => {
    const m = manifest(v);
    const libRev = libraryRevision(v);
    const stored = readStoredManifest(v);
    const evRev = evidenceStateRevision(v);
    const srcState = await inspectLiveSourceState(v, stored);
    const liveRev = computeLiveSelectsRevision(stored, libRev, evRev, srcState.sourceRevision);
    if (liveRev !== input.expectedSelectsRevision) {
      throw Error('精选清单已变化，请刷新后重新改选');
    }
    const idx = stored.items.findIndex((i) => i.selectId === input.selectId);
    if (idx < 0) throw Error('精选题项不存在：' + input.selectId);

    const current = stored.items[idx];
    const asset = m.assets.find((a) => a.assetId === current.assetId && a.sourceHash === current.sourceHash);
    if (!asset || asset.sourcePath !== current.sourcePath) throw Error('精选已过期，请重新索引');
    const file = await currentSource(v, asset);
    const currentStat = statOf(file);
    const nextBindings: Record<string, SelectNoteBinding> = { ...(stored.noteBindings ?? {}) };
    const maxDur = asset.durationMs;

    const nextStart = input.startMs ?? current.startMs;
    const nextEnd = input.endMs ?? current.endMs;
    if (nextEnd <= nextStart || nextStart < 0 || nextEnd > maxDur) {
      throw Error(`人工改选区间 [${nextStart}, ${nextEnd}] 超出素材有效时长 [0, ${maxDur}]`);
    }
    const nextPadBefore = input.padBeforeMs ?? current.padBeforeMs;
    const nextPadAfter = input.padAfterMs ?? current.padAfterMs;
    const paddedStartMs = Math.max(0, nextStart - nextPadBefore);
    const paddedEndMs = Math.min(maxDur, nextEnd + nextPadAfter);
    const decision = input.humanDecision ?? current.humanDecision;
    const now = Date.now();

    const moved = nextStart !== current.startMs || nextEnd !== current.endMs;
    // Recompute protections from the new range/flags; never reuse the previous
    // combined protectedRanges (it would pin stale dialogue ranges forever).
    const legacyPresent = hasLegacyProtection(current);
    const legacySource = legacyPresent ? legacyProtectionSource(current) : [];
    const protection = buildProtectedRanges(asset, transcripts(v, asset.assetId), paddedStartMs, paddedEndMs,
      current.explicitProtectedRanges ?? [], input.protectDialogue ?? current.protectDialogue,
      input.protectAmbience ?? current.protectAmbience, legacySource);
    const updated: SelectItem = {
      ...current,
      startMs: nextStart,
      endMs: nextEnd,
      padBeforeMs: nextPadBefore,
      padAfterMs: nextPadAfter,
      paddedStartMs,
      paddedEndMs,
      availableHeadMs: nextStart,
      availableTailMs: Math.max(0, maxDur - nextEnd),
      eventGroup: input.eventGroup ?? current.eventGroup,
      protectDialogue: input.protectDialogue ?? current.protectDialogue,
      protectAmbience: input.protectAmbience ?? current.protectAmbience,
      humanDecision: decision,
      humanLocked: !input.unlock,
      mustInclude:
        decision === 'exclude'
          ? false
          : input.mustInclude !== undefined
            ? input.mustInclude
            : input.unlock
              ? false
              : current.mustInclude,
      dialogueOverlapCount: protection.dialogueOverlapCount,
      protectedRanges: [...new Map(protection.protectedRanges.map(r => [r.startMs + ':' + r.endMs, r])).values()],
      explicitProtectedRanges: current.explicitProtectedRanges ?? [],
      ...(legacyPresent
        ? {
            legacyProtectedRanges: protection.legacyProtectedRanges,
            legacyProtectedCandidates: protection.legacyProtectedCandidates,
            protectionAmbiguity: LEGACY_PROTECTION_NOTICE,
          }
        : {}),
      ...(moved ? {
        verificationState: 'UNVERIFIED' as const, aestheticVerified: false, evidenceIds: [],
        visualVerified: current.visualVerified === 'not_applicable' ? 'not_applicable' as const : false,
        audioVerified: current.audioVerified === 'not_applicable' ? 'not_applicable' as const : false,
        aestheticNote: undefined, semanticNote: undefined, shotId: undefined,
        unverifiedReasons: ['人工调整了区间，请重新确认画面与声音'],
      } : {}),
      humanNote: input.humanNote !== undefined ? input.humanNote : current.humanNote,
      humanUpdatedAt: now,
      updatedAt: now,
    };

    const coverageNow = collectConfirmedEvidence(v).coverage;
    let derived = recomputeItemVerification(updated, asset, coverageNow);
    if (moved) {
      derived = { ...derived, semanticNote: undefined, aestheticNote: undefined, shotId: undefined };
    }
    if (
      (derived.semanticNote !== undefined || derived.aestheticNote !== undefined) &&
      !noteBindingValid(derived, stored.noteBindings?.[current.selectId], currentStat)
    ) {
      derived = { ...derived, semanticNote: undefined, aestheticNote: undefined };
    }
    if (derived.semanticNote === undefined && derived.aestheticNote === undefined) {
      delete nextBindings[current.selectId];
    }
    const nextItems = [...stored.items];
    nextItems[idx] = derived;
    const nextRevision = shortId('selrev', stored.revision, libRev, nextItems);
    const nextManifest: SelectsManifest = {
      ...stored,
      revision: nextRevision,
      libraryRevision: libRev,
      manifestRevision: m.revision,
      evidenceRevision: evRev,
      sourceRevision: srcState.sourceRevision,
      items: nextItems,
      noteBindings: nextBindings,
      updatedAt: now,
    };
    v.put(SELECTS_KEY, nextManifest);
    if (v.get('decisions/manifest', null)) {
      const { reconcileStoredDecisionsAfterEvidenceChange } = await import('./decisions.js');
      await reconcileStoredDecisionsAfterEvidenceChange(v, now);
    }

    // 人工决定只属于当前精选区间，不改整个镜头的 flags。
    const { summary } = summarizeSelects(reconcileSelectItems(v, nextManifest, srcState.invalid, coverageNow, srcState.sourceStats));
    return {
      timelineUntouched: true,
      selectsRevision: nextRevision,
      item: derived,
      summary,
    };
  });
}

/**
 * Called inside the evidence acknowledgement write lock. Any confirmation
 * change (revoke/weaken or narrow/widen) re-derives manifest items with notes
 * from the live ledger and current range, permanently clearing notes whose
 * real basis is no longer complete while keeping notes backed by independent
 * complete evidence.
 */
export function syncSelectEventAssignmentsLocked(
  v: Vault,
  assignments: Map<string, { eventGroup: string; eventOrder?: number }>,
  now = Date.now(),
  fromHuman = false,
  sourceRevision?: string,
) {
  const stored = v.get<SelectsManifest | null>(SELECTS_KEY, null);
  if (!stored || !assignments.size) return { changed: false, revision: stored?.revision };
  const libRev = libraryRevision(v);
  let changed = false;
  const items = stored.items.map((item) => {
    if (!fromHuman && (item.humanLocked || item.humanDecision !== 'unset')) return item;
    const next = assignments.get(item.selectId);
    if (!next) return item;
    const nextOrder = next.eventOrder ?? item.eventOrder;
    if (item.eventGroup === next.eventGroup && item.eventOrder === nextOrder) return item;
    changed = true;
    return { ...item, eventGroup: next.eventGroup, eventOrder: nextOrder, updatedAt: now };
  });
  if (!changed) return { changed: false, revision: stored.revision };
  const revision = shortId('selrev', stored.revision, libRev, items);
  v.put(SELECTS_KEY, {
    ...stored,
    revision,
    libraryRevision: libRev,
    evidenceRevision: evidenceStateRevision(v),
    ...(sourceRevision !== undefined ? { sourceRevision } : {}),
    items,
    updatedAt: now,
  });
  return { changed: true, revision };
}

export async function reconcileStoredSelectsAfterEvidenceChange(v: Vault, now = Date.now()) {
  const stored = v.get<SelectsManifest | null>(SELECTS_KEY, null);
  if (!stored) return { changed: false };
  if (!stored.items.some((i) => i.semanticNote !== undefined || i.aestheticNote !== undefined)) {
    return { changed: false };
  }
  const m = manifest(v);
  const byHash = new Map(m.assets.map((a) => [a.sourceHash, a]));
  const libRev = libraryRevision(v);
  const cov = collectConfirmedEvidence(v).coverage;
  const stats = new Map<string, SourceStat>();
  const invalid = new Set<string>();
  const notedPaths = new Set(
    stored.items
      .filter((i) => i.semanticNote !== undefined || i.aestheticNote !== undefined)
      .map((i) => i.sourcePath),
  );
  for (const asset of m.assets) {
    if (!notedPaths.has(asset.sourcePath)) continue;
    try {
      const file = await currentSource(v, asset);
      stats.set(asset.sourcePath, statOf(file));
    } catch {
      invalid.add(asset.sourcePath);
    }
  }
  const bindings: Record<string, SelectNoteBinding> = { ...(stored.noteBindings ?? {}) };
  let changed = false;
  const items = stored.items.map((item) => {
    if (item.semanticNote === undefined && item.aestheticNote === undefined) return item;
    const asset = byHash.get(item.sourceHash);
    let keep = false;
    if (asset && asset.sourcePath === item.sourcePath && !invalid.has(item.sourcePath)) {
      const derived = recomputeItemVerification(item, asset, cov);
      if (derived.semanticNote !== undefined || derived.aestheticNote !== undefined) {
        keep = noteBindingValid(derived, stored.noteBindings?.[item.selectId], stats.get(item.sourcePath));
      }
    }
    if (keep) return item;
    changed = true;
    delete bindings[item.selectId];
    return { ...item, semanticNote: undefined, aestheticNote: undefined };
  });
  if (!changed) return { changed: false };
  const srcState = await inspectLiveSourceState(v, stored);
  v.put(SELECTS_KEY, {
    ...stored,
    libraryRevision: libRev,
    evidenceRevision: evidenceStateRevision(v),
    sourceRevision: srcState.sourceRevision,
    revision: shortId('selrev', stored.revision, libRev, items),
    noteBindings: bindings,
    items,
    updatedAt: now,
  });
  return { changed: true };
}
