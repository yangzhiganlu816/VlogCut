import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getProjectDuration, type ProjectDocument } from '@vlogcut/core';
import {
  applyPartialEdit,
  runTechniqueAudit,
  summarizeProjectAudio,
  type EditPlan,
  type EvidenceRecord,
  type PartialEditRequest,
  type ReviewIssue,
} from '@vlogcut/core/intelligence';
import {
  extractLightweightAudio,
  generateContactSheet,
  generateFullFrame,
  probeMediaMetadata,
  sourceHash,
} from '@vlogcut/media';
import { Vault, digest, shortId } from './vault.js';
import { listEvidenceLedger, recordEvidence } from './evidence.js';
import { libraryRevision, manifest, readShots, transcripts } from './library.js';
import { compile, getPlan, getStyle, project, variants } from './plans.js';
import { watch } from './watch.js';
import { inspect } from './qa.js';

export type ReviewVerificationStatus =
  | 'TECHNICAL_VERIFIED'
  | 'VISUAL_REVIEWED'
  | 'AUDIO_REVIEWED'
  | 'PARTIALLY_VERIFIED'
  | 'HUMAN_APPROVED'
  | 'UNVERIFIED'
  | 'FAILED';

export interface RejectedEvidenceNotice {
  evidenceId: string;
  reason: string;
}

export interface HumanReviewApproval {
  approvalId: string;
  projectId: string;
  planId?: string;
  projectRevision: string;
  targetDocHash: string;
  planDigest?: string;
  libraryRevision?: string;
  styleRevision?: string;
  renderHash?: string;
  actor: string;
  note?: string;
  approvedAt: number;
}

export type TimeRangeMs = { startMs: number; endMs: number };

export interface ReviewSessionState {
  reviewId: string;
  projectId: string;
  projectRevision?: string;
  planId?: string;
  planDigest?: string;
  previewId?: string;
  renderHash?: string;
  targetContentHash?: string;
  targetDurationMs?: number;
  targetHasAudio?: boolean;
  targetFps?: number;
  mechanicalErrorCount?: number;
  round: number;
  maxRounds: number;
  watchFile: string;
  previousWatchFile?: string;
  contactSheetPath?: string;
  issues: ReviewIssue[];
  evidenceIds: string[];
  rejectedEvidence?: RejectedEvidenceNotice[];
  reviewedRanges: TimeRangeMs[];
  visualCoverageRatio?: number;
  audioCoverageRatio?: number;
  uncoveredVisualRanges?: TimeRangeMs[];
  uncoveredAudioRanges?: TimeRangeMs[];
  quantizationToleranceMs?: number;
  visualInspectionMode?: 'sampled_contact_sheet' | 'continuous' | 'point_frames' | 'none';
  isSampledVisualOnly?: boolean;
  samplingNotice?: string;
  targetValid?: boolean;
  explicitRejected?: boolean;
  explicitRejectedRevision?: string;
  explicitRejectedRenderHash?: string;
  explicitRejectedAt?: number;
  humanApprovalRequested?: boolean;
  capabilities?: { visual?: boolean; audio?: boolean };
  verificationStatus: ReviewVerificationStatus;
  humanAttentionItems: string[];
  history: Array<{ round: number; openCount: number; highCount: number; watchFile: string; at: number }>;
  stagnated: boolean;
  stagnationReason?: string;
  finished: boolean;
  passed: boolean;
  updatedAt: number;
}

const VISUAL_KINDS = new Set<EvidenceRecord['kind']>([
  'contact_sheet',
  'full_frame',
  'cut',
  'roi_frame',
  'frame_sequence',
]);
const AUDIO_KINDS = new Set<EvidenceRecord['kind']>(['audio_snippet']);

export function reviewKey(planId?: string) {
  return 'review-sessions/' + (planId || 'timeline');
}

function humanApprovalKey(planId?: string) {
  return 'human-approvals/' + (planId || 'timeline');
}

function fileSha256Sync(absPath: string): string | undefined {
  try {
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return undefined;
    return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
  } catch {
    return undefined;
  }
}

function detectDocHasAudio(doc: ProjectDocument): boolean {
  return doc.tracks.some(
    (t) =>
      !t.hidden &&
      !t.muted &&
      t.clips.some((c) => !c.disabled && !c.muted && (c.volume ?? 1) > 0 && (c.type === 'audio' || c.type === 'video')),
  );
}

export async function detectProjectHasRealAudio(v: Vault, doc: ProjectDocument): Promise<boolean> {
  const byPath = new Map(manifest(v).assets.map((a) => [a.sourcePath, a.meta.hasAudio]));
  const probed = new Map<string, boolean>();
  for (const t of doc.tracks) {
    if (t.hidden || t.muted) continue;
    for (const c of t.clips) {
      if (c.disabled || c.muted || (c.volume ?? 1) <= 0) continue;
      if (c.type !== 'audio' && c.type !== 'video') continue;
      if (!c.src) continue;
      if (c.type === 'audio') return true;
      const indexed = byPath.get(c.src);
      if (indexed === true) return true;
      if (indexed === false) continue;
      if (probed.has(c.src)) {
        if (probed.get(c.src)) return true;
        continue;
      }
      try {
        const meta = await probeMediaMetadata(v.store.resolveSafeProjectFile(v.id, c.src));
        probed.set(c.src, Boolean(meta.hasAudio));
        if (meta.hasAudio) return true;
      } catch {
        probed.set(c.src, false);
      }
    }
  }
  return false;
}

export async function resolveTargetDoc(v: Vault, planId?: string) {
  const cur = project(v);
  if (planId) {
    const plan = getPlan(v, planId);
    const compiled = await compile(v, plan);
    return {
      doc: compiled.doc,
      key: compiled.previewId,
      plan,
      planDigest: digest(plan),
      projectRevision: cur.revision,
      previewId: compiled.previewId,
    };
  }
  return {
    doc: cur.doc,
    key: cur.revision,
    plan: undefined,
    planDigest: undefined,
    projectRevision: cur.revision,
    previewId: undefined,
  };
}

interface LiveTargetCheckResult {
  targetValid: boolean;
  staleReason?: string;
  liveRevision: string;
  liveDocHash: string;
  durationMs: number;
  hasAudio: boolean;
  fps: number;
  plan?: EditPlan;
  planDigest?: string;
}

function liveFilmDocHash(v: Vault, fallbackRevision: string): string {
  return fileSha256Sync(path.join(v.project, 'film.html')) ?? fallbackRevision;
}

export function checkLiveReviewTarget(v: Vault, session: ReviewSessionState | null, planId?: string): LiveTargetCheckResult {
  const cur = project(v);
  const liveDocHash = liveFilmDocHash(v, cur.revision);
  const fallbackDuration = Math.max(0, Math.round(getProjectDuration(cur.doc) * 1000));
  const fallbackAudio = detectDocHasAudio(cur.doc);
  const fallbackFps = Math.min(15, cur.doc.fps || 15);

  if (!session || !session.renderHash || !session.projectRevision || !session.watchFile) {
    return {
      targetValid: false,
      staleReason: '尚未执行 review.prepare 生成并绑定当前目标的试看渲染',
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
    };
  }

  if (session.projectId !== v.id) {
    return {
      targetValid: false,
      staleReason: '审片记录所属工程与当前工程不一致',
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
    };
  }

  if ((session.planId ?? undefined) !== (planId ?? undefined)) {
    return {
      targetValid: false,
      staleReason: '审片目标（时间轴 / 方案）不一致，请重新执行 review.prepare',
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
    };
  }

  if (session.projectRevision !== cur.revision) {
    return {
      targetValid: false,
      staleReason: `时间轴版本已从 ${session.projectRevision} 变更为 ${cur.revision}，旧审片证据已失效，请重新执行 review.prepare`,
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
    };
  }

  let plan: EditPlan | undefined;
  let livePlanDigest: string | undefined;
  if (planId) {
    try {
      plan = getPlan(v, planId);
    } catch {
      return {
        targetValid: false,
        staleReason: `目标方案 ${planId} 不存在或已删除，请重新规划与 prepare`,
        liveRevision: cur.revision,
        liveDocHash,
        durationMs: fallbackDuration,
        hasAudio: fallbackAudio,
        fps: fallbackFps,
      };
    }
    if (plan.baseRevision !== cur.revision) {
      return {
        targetValid: false,
        staleReason: '主时间轴自方案创建后已变更，旧方案试看已失效',
        liveRevision: cur.revision,
        liveDocHash,
        durationMs: fallbackDuration,
        hasAudio: fallbackAudio,
        fps: fallbackFps,
        plan,
      };
    }
    if (plan.libraryRevision !== libraryRevision(v)) {
      return {
        targetValid: false,
        staleReason: '素材索引或文稿已变更，旧方案试看已失效，请重新规划与 prepare',
        liveRevision: cur.revision,
        liveDocHash,
        durationMs: fallbackDuration,
        hasAudio: fallbackAudio,
        fps: fallbackFps,
        plan,
      };
    }
    const style = getStyle(v, plan.brief.styleProfileId);
    if (style?.revision !== plan.styleRevision) {
      return {
        targetValid: false,
        staleReason: '关联风格档案已修改，旧方案试看已失效，请重新规划与 prepare',
        liveRevision: cur.revision,
        liveDocHash,
        durationMs: fallbackDuration,
        hasAudio: fallbackAudio,
        fps: fallbackFps,
        plan,
      };
    }
    livePlanDigest = digest(plan);
    if (session.planDigest && session.planDigest !== livePlanDigest) {
      return {
        targetValid: false,
        staleReason: '剪辑方案参数已修改，旧审片证据已失效，请重新执行 review.prepare',
        liveRevision: cur.revision,
        liveDocHash,
        durationMs: fallbackDuration,
        hasAudio: fallbackAudio,
        fps: fallbackFps,
        plan,
        planDigest: livePlanDigest,
      };
    }
  }

  let watchAbs: string;
  try {
    watchAbs = v.source(session.watchFile);
  } catch {
    return {
      targetValid: false,
      staleReason: '试看文件缺失或路径无效，请重新执行 review.prepare',
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
      plan,
      planDigest: livePlanDigest,
    };
  }
  const actualHash = fileSha256Sync(watchAbs);
  if (!actualHash || actualHash !== session.renderHash) {
    return {
      targetValid: false,
      staleReason: '试看文件已丢失或与记录的 renderHash 不一致，请重新执行 review.prepare',
      liveRevision: cur.revision,
      liveDocHash,
      durationMs: fallbackDuration,
      hasAudio: fallbackAudio,
      fps: fallbackFps,
      plan,
      planDigest: livePlanDigest,
    };
  }

  return {
    targetValid: true,
    liveRevision: cur.revision,
    liveDocHash,
    durationMs: session.targetDurationMs ?? fallbackDuration,
    hasAudio: session.targetHasAudio ?? fallbackAudio,
    fps: session.targetFps ?? fallbackFps,
    plan,
    planDigest: livePlanDigest,
  };
}

function validateTrustedHumanApproval(
  v: Vault,
  opts: {
    planId?: string;
    liveRevision: string;
    liveDocHash: string;
    sessionRenderHash?: string;
    targetValid: boolean;
    explicitRejected?: boolean;
    explicitRejectedAt?: number;
  },
): { valid: boolean; approval?: HumanReviewApproval; reason?: string } {
  const approval = v.get<HumanReviewApproval | null>(humanApprovalKey(opts.planId), null);
  if (!approval) return { valid: false };
  if (approval.projectId !== v.id) return { valid: false, reason: '人工放行记录所属工程不匹配' };
  if ((approval.planId ?? undefined) !== (opts.planId ?? undefined)) {
    return { valid: false, reason: '人工放行记录所属审片目标不匹配' };
  }
  if (approval.projectRevision !== opts.liveRevision || approval.targetDocHash !== opts.liveDocHash) {
    return { valid: false, reason: '工程时间轴自人工确认放行后已变更，旧人工放行已失效' };
  }

  if (opts.planId) {
    try {
      const plan = getPlan(v, opts.planId);
      const style = getStyle(v, plan.brief.styleProfileId);
      if (
        plan.baseRevision !== opts.liveRevision ||
        plan.libraryRevision !== libraryRevision(v) ||
        style?.revision !== plan.styleRevision ||
        digest(plan) !== approval.planDigest
      ) {
        return { valid: false, reason: '方案内容或依赖自人工放行后已变更，旧人工放行已失效' };
      }
    } catch {
      return { valid: false, reason: '人工放行关联方案已不存在' };
    }
  }

  if (approval.renderHash) {
    if (!opts.targetValid || opts.sessionRenderHash !== approval.renderHash) {
      return { valid: false, reason: '试看渲染自人工放行后已变化，请重新确认放行' };
    }
  }

  if (opts.explicitRejected && approval.approvedAt <= (opts.explicitRejectedAt ?? 0)) {
    return { valid: false, reason: '审片在人工放行之后被显式否决，需重新人工确认放行' };
  }

  return { valid: true, approval };
}

function clampAndMergeRanges(ranges: TimeRangeMs[], maxMs: number): TimeRangeMs[] {
  const valid = ranges
    .map((r) => ({
      startMs: Math.max(0, Math.min(maxMs, Math.round(r.startMs))),
      endMs: Math.max(0, Math.min(maxMs, Math.round(r.endMs))),
    }))
    .filter((r) => r.endMs > r.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const merged: TimeRangeMs[] = [];
  for (const r of valid) {
    const prev = merged.at(-1);
    if (prev && r.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, r.endMs);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function intersectRangeLists(a: TimeRangeMs[], b: TimeRangeMs[], maxMs: number): TimeRangeMs[] {
  const ca = clampAndMergeRanges(a, maxMs);
  const cb = clampAndMergeRanges(b, maxMs);
  const out: TimeRangeMs[] = [];
  for (const ra of ca) {
    for (const rb of cb) {
      const s = Math.max(ra.startMs, rb.startMs);
      const e = Math.min(ra.endMs, rb.endMs);
      if (e > s) out.push({ startMs: s, endMs: e });
    }
  }
  return clampAndMergeRanges(out, maxMs);
}

function subtractIntervals(startMs: number, endMs: number, covered: TimeRangeMs[]): TimeRangeMs[] {
  if (endMs <= startMs) return [];
  const merged = clampAndMergeRanges(covered, endMs);
  const gaps: TimeRangeMs[] = [];
  let cursor = startMs;
  for (const seg of merged) {
    if (seg.endMs <= cursor) continue;
    if (seg.startMs > cursor) {
      gaps.push({ startMs: cursor, endMs: Math.min(endMs, seg.startMs) });
    }
    cursor = Math.max(cursor, seg.endMs);
    if (cursor >= endMs) break;
  }
  if (cursor < endMs) {
    gaps.push({ startMs: cursor, endMs });
  }
  return gaps;
}

function totalSpanMs(ranges: TimeRangeMs[]): number {
  return ranges.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

function parseVisibleRange(meta: Record<string, unknown> | undefined): TimeRangeMs | undefined {
  const raw = meta?.visibleRange;
  if (!raw || typeof raw !== 'object') return undefined;
  if (Array.isArray(raw) && raw.length >= 2) {
    const s = Number(raw[0]);
    const e = Number(raw[1]);
    return Number.isFinite(s) && Number.isFinite(e) && e > s ? { startMs: s, endMs: e } : undefined;
  }
  const obj = raw as { startMs?: unknown; endMs?: unknown };
  const s = Number(obj.startMs);
  const e = Number(obj.endMs);
  return Number.isFinite(s) && Number.isFinite(e) && e > s ? { startMs: s, endMs: e } : undefined;
}

function evaluateReviewVerdict(
  v: Vault,
  opts: {
    session: ReviewSessionState | null;
    planId?: string;
    allIssues: ReviewIssue[];
    candidateEvidenceIds: string[];
    suppliedEvidenceIds: string[];
    reviewedRanges: TimeRangeMs[];
    capabilities?: { visual?: boolean; audio?: boolean };
    requestedPassed?: boolean;
    requestedHumanApproved?: boolean;
    explicitRejectedActive: boolean;
    explicitRejectedAt?: number;
    stagnated: boolean;
    isFinishCall: boolean;
  },
): {
  status: ReviewVerificationStatus;
  passed: boolean;
  finished: boolean;
  targetValid: boolean;
  durationMs: number;
  hasAudio: boolean;
  fps: number;
  liveRevision: string;
  validEvidenceIds: string[];
  rejectedEvidence: RejectedEvidenceNotice[];
  visualCoverageRatio: number;
  audioCoverageRatio: number;
  uncoveredVisualRanges: TimeRangeMs[];
  uncoveredAudioRanges: TimeRangeMs[];
  quantizationToleranceMs: number;
  visualInspectionMode: 'sampled_contact_sheet' | 'continuous' | 'point_frames' | 'none';
  isSampledVisualOnly: boolean;
  samplingNotice?: string;
  humanAttentionItems: string[];
  trustedHumanApprovalValid: boolean;
} {
  const target = checkLiveReviewTarget(v, opts.session, opts.planId);
  const openHigh = opts.allIssues.filter(
    (i) => i.status === 'open' && (i.severity === 'ERROR' || i.severity === 'WARNING'),
  ).length;
  const items: string[] = [];

  if (!target.targetValid && target.staleReason) {
    items.push(target.staleReason);
  }

  const ledger = listEvidenceLedger(v);
  const byId = new Map(ledger.map((e) => [e.evidenceId, e]));
  const suppliedSet = new Set(opts.suppliedEvidenceIds);
  const validEvidenceIds: string[] = [];
  const rejectedEvidence: RejectedEvidenceNotice[] = [];
  const rawVisualRanges: TimeRangeMs[] = [];
  const rawAudioRanges: TimeRangeMs[] = [];
  const validVisualKinds = new Set<EvidenceRecord['kind']>();

  if (target.targetValid && opts.session?.renderHash) {
    const expectedRenderHash = opts.session.renderHash;
    const expectedPlanId = opts.planId ?? undefined;
    const expectedPreviewId = opts.session.previewId;

    for (const eid of opts.candidateEvidenceIds) {
      const rec = byId.get(eid);
      const reject = (reason: string) => {
        if (suppliedSet.has(eid)) rejectedEvidence.push({ evidenceId: eid, reason });
      };

      if (!rec) {
        reject('证据 ID 不存在或未在当前工程证据台账登记');
        continue;
      }
      if (rec.projectId && rec.projectId !== v.id) {
        reject('证据所属工程与当前工程不一致');
        continue;
      }
      if ((rec.planId ?? undefined) !== expectedPlanId) {
        reject('证据所属审片目标（时间轴 / 方案）不匹配');
        continue;
      }
      if (expectedPreviewId && rec.previewId && rec.previewId !== expectedPreviewId) {
        reject('证据所属预演版本与当前预演不一致');
        continue;
      }
      if (!rec.renderHash || rec.renderHash !== expectedRenderHash) {
        reject('证据未绑定当前试看渲染或已随渲染变更过期');
        continue;
      }
      if (rec.state !== 'CONFIRMED') {
        reject(`证据状态为 ${rec.state}，必须先通过 evidence.ack 确认`);
        continue;
      }

      const mod =
        rec.modality ??
        (rec.kind === 'motion_clip'
          ? 'audiovisual'
          : AUDIO_KINDS.has(rec.kind)
            ? 'audio'
            : VISUAL_KINDS.has(rec.kind)
              ? 'visual'
              : undefined);
      if (!mod) {
        reject(`证据类型 ${rec.kind} 无法证明试看视听审片`);
        continue;
      }

      const baseRange: TimeRangeMs = {
        startMs: rec.timelineStartMs ?? 0,
        endMs: rec.timelineEndMs ?? target.durationMs,
      };
      const ackRange = parseVisibleRange(rec.meta);
      const effStart = Math.max(baseRange.startMs, ackRange ? ackRange.startMs : baseRange.startMs);
      const effEnd = Math.min(baseRange.endMs, ackRange ? ackRange.endMs : baseRange.endMs);
      if (effEnd <= effStart) {
        reject('证据覆盖的有效时间范围为空');
        continue;
      }

      validEvidenceIds.push(eid);
      if (mod === 'visual' || mod === 'audiovisual') {
        rawVisualRanges.push({ startMs: effStart, endMs: effEnd });
        validVisualKinds.add(rec.kind);
      }
      if (mod === 'audio' || mod === 'audiovisual') {
        rawAudioRanges.push({ startMs: effStart, endMs: effEnd });
      }
    }
  } else {
    for (const eid of opts.suppliedEvidenceIds) {
      rejectedEvidence.push({
        evidenceId: eid,
        reason: target.staleReason ?? '当前目标尚无有效渲染或已过期，不能绑定审片证据',
      });
    }
  }

  const mergedVisual =
    opts.reviewedRanges.length > 0
      ? intersectRangeLists(rawVisualRanges, opts.reviewedRanges, target.durationMs)
      : clampAndMergeRanges(rawVisualRanges, target.durationMs);
  const mergedAudio =
    opts.reviewedRanges.length > 0
      ? intersectRangeLists(rawAudioRanges, opts.reviewedRanges, target.durationMs)
      : clampAndMergeRanges(rawAudioRanges, target.durationMs);

  const quantizationToleranceMs = Math.min(70, Math.max(20, Math.round(1000 / Math.max(1, target.fps))));
  const uncoveredVisualRaw = target.durationMs > 0 ? subtractIntervals(0, target.durationMs, mergedVisual) : [];
  const uncoveredAudioRaw =
    target.hasAudio && target.durationMs > 0 ? subtractIntervals(0, target.durationMs, mergedAudio) : [];

  const uncoveredVisualRanges = uncoveredVisualRaw.filter((g) => g.endMs - g.startMs > quantizationToleranceMs);
  const uncoveredAudioRanges = uncoveredAudioRaw.filter((g) => g.endMs - g.startMs > quantizationToleranceMs);

  const denomMs = Math.max(1, target.durationMs);
  const visualCoverageRatio = target.durationMs > 0 ? Math.min(1, totalSpanMs(mergedVisual) / denomMs) : 0;
  const audioCoverageRatio =
    target.hasAudio && target.durationMs > 0 ? Math.min(1, totalSpanMs(mergedAudio) / denomMs) : 0;

  // Full review requires covering the whole target duration up to explicit frame quantization tolerance
  const visualFull =
    target.targetValid &&
    opts.capabilities?.visual !== false &&
    mergedVisual.length > 0 &&
    uncoveredVisualRanges.length === 0 &&
    totalSpanMs(uncoveredVisualRaw) <= quantizationToleranceMs;
  const audioFull =
    target.hasAudio &&
    target.targetValid &&
    opts.capabilities?.audio !== false &&
    mergedAudio.length > 0 &&
    uncoveredAudioRanges.length === 0 &&
    totalSpanMs(uncoveredAudioRaw) <= quantizationToleranceMs;

  const hasContinuousVisual = validVisualKinds.has('motion_clip') || validVisualKinds.has('frame_sequence');
  const visualInspectionMode: 'sampled_contact_sheet' | 'continuous' | 'point_frames' | 'none' =
    validVisualKinds.size === 0
      ? 'none'
      : hasContinuousVisual
        ? 'continuous'
        : validVisualKinds.has('contact_sheet')
          ? 'sampled_contact_sheet'
          : 'point_frames';
  const isSampledVisualOnly = visualInspectionMode === 'sampled_contact_sheet' || visualInspectionMode === 'point_frames';
  const samplingNotice = isSampledVisualOnly
    ? visualInspectionMode === 'sampled_contact_sheet'
      ? '当前视觉证据为接触表网格抽样缩略图，不等同于逐帧连续观看；关键动作或瞬间瑕疵请人工或用 motion_clip/frame_sequence 复核'
      : '当前视觉证据仅含离散单帧/切点画面，非连续全片视觉验证'
    : undefined;

  const hasVisualPartial = mergedVisual.length > 0 && !visualFull;
  const hasAudioPartial = target.hasAudio && mergedAudio.length > 0 && !audioFull;
  const anyPartial =
    hasVisualPartial ||
    hasAudioPartial ||
    (!visualFull && audioFull && target.durationMs > 0);

  // Trusted human approval check: external Agent booleans CANNOT mint HUMAN_APPROVED
  const trustedHuman = validateTrustedHumanApproval(v, {
    planId: opts.planId,
    liveRevision: target.liveRevision,
    liveDocHash: target.liveDocHash,
    sessionRenderHash: opts.session?.renderHash,
    targetValid: target.targetValid,
    explicitRejected: opts.explicitRejectedActive,
    explicitRejectedAt: opts.explicitRejectedAt,
  });
  if (opts.requestedHumanApproved && !trustedHuman.valid) {
    items.push(
      trustedHuman.reason ??
        '外部 Agent 传入的 humanApproved=true 仅记作人工待确认提示，未检测到可信本地 Studio 人工放行签名，保持待人工确认',
    );
  }
  if (samplingNotice) items.push(samplingNotice);
  if (rejectedEvidence.length > 0) {
    items.push(
      `存在 ${rejectedEvidence.length} 条未确认或无效审片证据（${rejectedEvidence.map((r) => `${r.evidenceId}: ${r.reason}`).join('；')}）`,
    );
  }
  if (!visualFull) {
    items.push(
      hasVisualPartial
        ? `视觉覆盖不足全片（覆盖 ${Math.round(visualCoverageRatio * 100)}%，未覆盖区间 ${uncoveredVisualRanges.map((r) => `[${r.startMs},${r.endMs})`).join(', ')}）`
        : '尚未关联当前渲染版本的全片已确认视觉证据（请检查 contact_sheet/连续证据并通过 evidence.ack 确认）',
    );
  }
  if (target.hasAudio && !audioFull) {
    items.push(
      hasAudioPartial
        ? `音频覆盖不足全片（覆盖 ${Math.round(audioCoverageRatio * 100)}%，未覆盖区间 ${uncoveredAudioRanges.map((r) => `[${r.startMs},${r.endMs})`).join(', ')}）`
        : '尚未关联当前渲染版本的全片已确认音频证据（请调用 review.inspect_audio 并通过 evidence.ack 确认）',
    );
  }
  if (!target.hasAudio) {
    items.push('当前工程/试看无音轨或已全部静音，无需音频审片通过标识');
  }
  if ((opts.session?.mechanicalErrorCount ?? 0) > 0) {
    items.push(`技术自检发现 ${opts.session?.mechanicalErrorCount} 项 ERROR，需修复后重新 review.prepare`);
  }
  if (opts.explicitRejectedActive) {
    items.push('当前版本已被显式否决（passed: false）；如需同版本恢复，请显式调用 review.submit({ passed: true, evidenceIds: [...] }) 或修改工程后重新 review.prepare');
  }
  if (openHigh > 0) {
    items.push(`仍有 ${openHigh} 个高优先级审片问题待处理`);
  }

  let status: ReviewVerificationStatus;
  let passed = false;

  if (openHigh > 0 || opts.requestedPassed === false || opts.explicitRejectedActive) {
    status = 'FAILED';
    passed = false;
  } else if (trustedHuman.valid) {
    status = 'HUMAN_APPROVED';
    passed = true;
  } else if (!target.targetValid) {
    status = 'UNVERIFIED';
    passed = false;
  } else if (rejectedEvidence.length > 0) {
    status = 'UNVERIFIED';
    passed = false;
  } else if (visualFull && target.hasAudio && audioFull) {
    status = 'AUDIO_REVIEWED';
    passed = opts.requestedPassed ?? true;
  } else if (visualFull && !target.hasAudio) {
    status = 'VISUAL_REVIEWED';
    passed = opts.requestedPassed ?? true;
  } else if (visualFull && target.hasAudio) {
    status = 'VISUAL_REVIEWED';
    passed = false;
  } else if (anyPartial) {
    status = 'PARTIALLY_VERIFIED';
    passed = false;
  } else if ((opts.session?.mechanicalErrorCount ?? 0) === 0 && opts.requestedPassed === true) {
    status = 'TECHNICAL_VERIFIED';
    passed = false;
  } else {
    status = 'UNVERIFIED';
    passed = false;
  }

  const finished = opts.isFinishCall
    ? true
    : status === 'FAILED'
      ? opts.stagnated
      : Boolean(passed || opts.stagnated);

  return {
    status,
    passed,
    finished,
    targetValid: target.targetValid,
    durationMs: target.durationMs,
    hasAudio: target.hasAudio,
    fps: target.fps,
    liveRevision: target.liveRevision,
    validEvidenceIds: [...new Set(validEvidenceIds)],
    rejectedEvidence,
    visualCoverageRatio: Number(visualCoverageRatio.toFixed(3)),
    audioCoverageRatio: Number(audioCoverageRatio.toFixed(3)),
    uncoveredVisualRanges,
    uncoveredAudioRanges,
    quantizationToleranceMs,
    visualInspectionMode,
    isSampledVisualOnly,
    samplingNotice,
    humanAttentionItems: items,
    trustedHumanApprovalValid: trustedHuman.valid,
  };
}

/**
 * Trusted server-side human approval (invoked from Studio UI HTTP route / desktop shell, never from MCP booleans).
 */
export function approveReviewByHuman(
  v: Vault,
  opts: { planId?: string; note?: string; actor?: string } = {},
) {
  const cur = project(v);
  const liveDocHash = liveFilmDocHash(v, cur.revision);
  let plan: EditPlan | undefined;
  let planDigest: string | undefined;
  let styleRev: string | undefined;

  if (opts.planId) {
    plan = getPlan(v, opts.planId);
    if (plan.baseRevision !== cur.revision) {
      throw Error('主时间轴自方案生成后已变更，请重新规划后再确认人工放行');
    }
    if (plan.libraryRevision !== libraryRevision(v)) {
      throw Error('素材索引或文稿已变更，请重新规划后再确认人工放行');
    }
    styleRev = getStyle(v, plan.brief.styleProfileId)?.revision;
    if (styleRev !== plan.styleRevision) {
      throw Error('风格档案已变更，请重新规划后再确认人工放行');
    }
    planDigest = digest(plan);
  }

  const key = reviewKey(opts.planId);
  const prev = v.get<ReviewSessionState | null>(key, null);
  const openHigh = (prev?.issues ?? []).filter(
    (i) => i.status === 'open' && (i.severity === 'ERROR' || i.severity === 'WARNING'),
  ).length;
  if (openHigh > 0) {
    throw Error(`仍有 ${openHigh} 个未解决的 ERROR/WARNING 问题，请先在审片面板处理状态后再人工放行`);
  }

  const liveTarget = checkLiveReviewTarget(v, prev, opts.planId);
  const now = Date.now();
  const approval: HumanReviewApproval = {
    approvalId: shortId('humapp', v.id, opts.planId ?? 'timeline', cur.revision, now),
    projectId: v.id,
    planId: opts.planId,
    projectRevision: cur.revision,
    targetDocHash: liveDocHash,
    planDigest,
    libraryRevision: plan?.libraryRevision ?? libraryRevision(v),
    styleRevision: styleRev,
    renderHash: liveTarget.targetValid ? prev?.renderHash : undefined,
    actor: opts.actor ?? 'human',
    note: opts.note?.trim() || undefined,
    approvedAt: now,
  };
  v.put(humanApprovalKey(opts.planId), approval);

  const attention = [
    approval.note ? `人工确认放行：${approval.note}` : '创作者已完成人工确认放行',
    ...((prev?.humanAttentionItems ?? []).filter((m) => !m.includes('humanApproved=true'))),
  ];

  const next: ReviewSessionState = {
    reviewId: prev?.reviewId ?? shortId('rev', v.id, opts.planId ?? 'timeline'),
    projectId: v.id,
    projectRevision: cur.revision,
    planId: opts.planId,
    planDigest: planDigest ?? prev?.planDigest,
    previewId: prev?.previewId,
    renderHash: liveTarget.targetValid ? prev?.renderHash : undefined,
    targetDurationMs: liveTarget.durationMs,
    targetHasAudio: liveTarget.hasAudio,
    targetFps: liveTarget.fps,
    mechanicalErrorCount: prev?.mechanicalErrorCount ?? 0,
    round: prev?.round ?? 0,
    maxRounds: prev?.maxRounds ?? 3,
    watchFile: liveTarget.targetValid ? (prev?.watchFile ?? '') : '',
    previousWatchFile: prev?.previousWatchFile,
    contactSheetPath: liveTarget.targetValid ? prev?.contactSheetPath : undefined,
    issues: prev?.issues ?? [],
    evidenceIds: liveTarget.targetValid ? (prev?.evidenceIds ?? []) : [],
    rejectedEvidence: undefined,
    reviewedRanges: liveTarget.targetValid ? (prev?.reviewedRanges ?? []) : [],
    visualCoverageRatio: liveTarget.targetValid ? (prev?.visualCoverageRatio ?? 0) : 0,
    audioCoverageRatio: liveTarget.targetValid ? (prev?.audioCoverageRatio ?? 0) : 0,
    uncoveredVisualRanges: prev?.uncoveredVisualRanges,
    uncoveredAudioRanges: prev?.uncoveredAudioRanges,
    quantizationToleranceMs: prev?.quantizationToleranceMs,
    visualInspectionMode: prev?.visualInspectionMode,
    isSampledVisualOnly: prev?.isSampledVisualOnly,
    samplingNotice: prev?.samplingNotice,
    targetValid: liveTarget.targetValid,
    explicitRejected: false,
    explicitRejectedRevision: undefined,
    explicitRejectedRenderHash: undefined,
    explicitRejectedAt: undefined,
    humanApprovalRequested: true,
    capabilities: prev?.capabilities,
    verificationStatus: 'HUMAN_APPROVED',
    humanAttentionItems: [...new Set(attention)],
    history: prev?.history ?? [],
    stagnated: false,
    finished: true,
    passed: true,
    updatedAt: now,
  };
  v.put(key, next);
  return { approved: true, approval, session: next };
}

export async function prepareReview(
  v: Vault,
  options: { planId?: string; maxRounds?: number; generateSheet?: boolean } = {},
) {
  const { doc, key, plan, planDigest, projectRevision, previewId } = await resolveTargetDoc(v, options.planId);
  const w = await watch(v, doc, key);
  const absWatch = v.source(w.file);
  const renderHash = await sourceHash(absWatch);
  const watchMeta = await probeMediaMetadata(absWatch);
  const targetDurationMs = Math.max(Math.round(getProjectDuration(doc) * 1000), Math.round(watchMeta.duration * 1000));
  const targetHasAudio = await detectProjectHasRealAudio(v, doc);
  const targetFps = Math.max(1, Math.min(60, Math.round(watchMeta.fps || Math.min(15, doc.fps || 15))));

  const mechIssues = await inspect(v, doc);
  const intentAudit = runTechniqueAudit(doc, readShots(v), { plan, intentAware: true });
  const mechanicalErrorCount = mechIssues.filter((i) => i.severity === 'ERROR').length;
  const audioSummary = summarizeProjectAudio(
    doc,
    readShots(v),
    manifest(v).assets.flatMap((a) => transcripts(v, a.assetId)),
  );

  let contactSheetPath: string | undefined;
  let contactSheetEvidenceId: string | undefined;
  if (options.generateSheet !== false) {
    const sheet = await generateContactSheet(absWatch, {
      grid: 4,
      cacheDir: path.join(v.project, '.vlogcut', 'cache', 'watch'),
    });
    contactSheetPath = '.vlogcut/cache/watch/' + path.basename(sheet.imagePath);
    contactSheetEvidenceId = shortId('evrcs', v.id, options.planId ?? 'timeline', renderHash, 4);
    await recordEvidence(v, {
      evidenceId: contactSheetEvidenceId,
      projectId: v.id,
      planId: options.planId,
      previewId,
      renderHash,
      modality: 'visual',
      timelineStartMs: 0,
      timelineEndMs: targetDurationMs,
      kind: 'contact_sheet',
      state: 'DELIVERED',
      sourceHash: renderHash,
      sourceTimeMs: 0,
      resolution: { width: sheet.width, height: sheet.height },
      qualityTier: 1,
      generationVersion: 'rev-3.0.1',
      path: contactSheetPath,
      mimeType: 'image/jpeg',
      createdAt: Date.now(),
      deliveredAt: Date.now(),
      meta: { inspectionMode: 'sampled_contact_sheet', grid: 4, timestamps: sheet.timestamps },
    });
  }

  const prev = v.get<ReviewSessionState | null>(reviewKey(options.planId), null);
  const targetChanged = Boolean(
    prev &&
      (prev.renderHash !== renderHash ||
        prev.projectRevision !== projectRevision ||
        prev.previewId !== previewId ||
        prev.planDigest !== planDigest),
  );
  const keepRejected = !targetChanged && Boolean(prev?.explicitRejected);

  const session: ReviewSessionState = {
    reviewId: prev?.reviewId ?? shortId('rev', v.id, options.planId ?? 'timeline'),
    projectId: v.id,
    projectRevision,
    planId: options.planId,
    planDigest,
    previewId,
    renderHash,
    targetContentHash: w.contentHash,
    targetDurationMs,
    targetHasAudio,
    targetFps,
    mechanicalErrorCount,
    round: targetChanged ? 0 : (prev?.round ?? 0),
    maxRounds: options.maxRounds ?? prev?.maxRounds ?? 3,
    watchFile: w.file,
    previousWatchFile: prev?.watchFile !== w.file ? prev?.watchFile : prev?.previousWatchFile,
    contactSheetPath,
    issues: prev?.issues ?? [],
    evidenceIds: targetChanged ? [] : (prev?.evidenceIds ?? []),
    rejectedEvidence: undefined,
    reviewedRanges: targetChanged ? [] : (prev?.reviewedRanges ?? []),
    visualCoverageRatio: targetChanged ? 0 : prev?.visualCoverageRatio,
    audioCoverageRatio: targetChanged ? 0 : prev?.audioCoverageRatio,
    uncoveredVisualRanges: undefined,
    uncoveredAudioRanges: undefined,
    quantizationToleranceMs: Math.min(70, Math.max(20, Math.round(1000 / Math.max(1, targetFps)))),
    visualInspectionMode: 'none',
    isSampledVisualOnly: false,
    targetValid: true,
    explicitRejected: keepRejected,
    explicitRejectedRevision: keepRejected ? prev?.explicitRejectedRevision : undefined,
    explicitRejectedRenderHash: keepRejected ? prev?.explicitRejectedRenderHash : undefined,
    explicitRejectedAt: keepRejected ? prev?.explicitRejectedAt : undefined,
    capabilities: targetChanged ? undefined : prev?.capabilities,
    verificationStatus: keepRejected ? 'FAILED' : 'UNVERIFIED',
    humanAttentionItems: [
      keepRejected
        ? '同版本审片此前已被显式否决（passed: false），重新 prepare 未解除否决；需明确重新提交并确认后才可恢复'
        : '新试看已生成，需查看视觉与音频证据并通过 evidence.ack 确认后再提交审片',
    ],
    history: targetChanged ? [] : (prev?.history ?? []),
    stagnated: targetChanged ? false : (prev?.stagnated ?? false),
    stagnationReason: targetChanged ? undefined : prev?.stagnationReason,
    finished: false,
    passed: false,
    updatedAt: Date.now(),
  };
  v.put(reviewKey(options.planId), session);

  return {
    reviewId: session.reviewId,
    planId: options.planId,
    previewId,
    projectRevision,
    renderHash,
    targetDurationMs,
    targetHasAudio,
    watchFile: w.file,
    timings: w.timings,
    contactSheetPath,
    contactSheetEvidenceId,
    mechanicalIssues: [...mechIssues, ...intentAudit],
    audioSummary,
    note: '已生成 480p 试看；请查看视觉（review.contact_sheet/inspect_frame/inspect_cut）与音频（review.inspect_audio）并通过 evidence.ack 确认后再提交审片结论',
  };
}

export async function getReviewWatch(v: Vault, planId?: string) {
  const { doc, key, plan, projectRevision, previewId } = await resolveTargetDoc(v, planId);
  const w = await watch(v, doc, key);
  const absWatch = v.source(w.file);
  const meta = await probeMediaMetadata(absWatch);
  const renderHash = await sourceHash(absWatch);
  return {
    file: w.file,
    renderHash,
    projectRevision,
    previewId,
    planId,
    hasPlan: Boolean(plan),
    timings: w.timings,
    durationSec: meta.duration,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    hasAudio: meta.hasAudio,
  };
}

export async function getReviewContactSheet(v: Vault, planId?: string, grid: 3 | 4 = 4) {
  const w = await getReviewWatch(v, planId);
  const durationMs = Math.max(1, Math.round(w.durationSec * 1000));
  const sheet = await generateContactSheet(v.source(w.file), {
    grid,
    cacheDir: path.join(v.project, '.vlogcut', 'cache', 'watch'),
  });
  const rel = '.vlogcut/cache/watch/' + path.basename(sheet.imagePath);
  const evidenceId = shortId('evrcs', v.id, planId ?? 'timeline', w.renderHash, grid);
  await recordEvidence(v, {
    evidenceId,
    projectId: v.id,
    planId,
    previewId: w.previewId,
    renderHash: w.renderHash,
    modality: 'visual',
    timelineStartMs: 0,
    timelineEndMs: durationMs,
    kind: 'contact_sheet',
    state: 'DELIVERED',
    sourceHash: w.renderHash,
    sourceTimeMs: 0,
    resolution: { width: sheet.width, height: sheet.height },
    qualityTier: 1,
    generationVersion: 'rev-3.0.1',
    path: rel,
    mimeType: 'image/jpeg',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { inspectionMode: 'sampled_contact_sheet', grid, timestamps: sheet.timestamps },
  });
  return {
    watchFile: w.file,
    renderHash: w.renderHash,
    evidenceId,
    state: 'DELIVERED' as const,
    inspectionMode: 'sampled_contact_sheet' as const,
    timelineStartMs: 0,
    timelineEndMs: durationMs,
    image: rel,
    width: sheet.width,
    height: sheet.height,
    timestamps: sheet.timestamps,
  };
}

export async function inspectReviewFrame(v: Vault, timeSec: number, planId?: string) {
  const w = await getReviewWatch(v, planId);
  const durationMs = Math.max(1, Math.round(w.durationSec * 1000));
  const timeMs = Math.max(0, Math.min(durationMs, Math.round(timeSec * 1000)));
  const spanStart = Math.max(0, timeMs - 500);
  const spanEnd = Math.min(durationMs, Math.max(spanStart + 500, timeMs + 500));
  const frame = await generateFullFrame(
    v.source(w.file),
    timeSec,
    path.join(v.project, '.vlogcut', 'cache', 'watch'),
  );
  const rel = '.vlogcut/cache/watch/' + path.basename(frame.imagePath);
  const evidenceId = shortId('evrf', v.id, planId ?? 'timeline', w.renderHash, timeMs);
  await recordEvidence(v, {
    evidenceId,
    projectId: v.id,
    planId,
    previewId: w.previewId,
    renderHash: w.renderHash,
    modality: 'visual',
    timelineStartMs: spanStart,
    timelineEndMs: spanEnd,
    kind: 'full_frame',
    state: 'DELIVERED',
    sourceHash: w.renderHash,
    sourceTimeMs: timeMs,
    timelineTimeMs: timeMs,
    resolution: { width: frame.width, height: frame.height },
    qualityTier: 2,
    generationVersion: 'rev-3.0.1',
    path: rel,
    mimeType: 'image/png',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { inspectionMode: 'point_frames' },
  });
  return {
    watchFile: w.file,
    renderHash: w.renderHash,
    evidenceId,
    state: 'DELIVERED' as const,
    inspectionMode: 'point_frames' as const,
    timelineStartMs: spanStart,
    timelineEndMs: spanEnd,
    timeSec,
    image: rel,
    width: frame.width,
    height: frame.height,
  };
}

export async function inspectReviewCut(v: Vault, atSec: number, planId?: string) {
  const { doc } = await resolveTargetDoc(v, planId);
  const w = await getReviewWatch(v, planId);
  const durationMs = Math.max(1, Math.round(w.durationSec * 1000));
  const atMs = Math.max(0, Math.min(durationMs, Math.round(atSec * 1000)));
  const cacheDir = path.join(v.project, '.vlogcut', 'cache', 'watch');
  const absWatch = v.source(w.file);
  const before = await generateFullFrame(absWatch, Math.max(0, atSec - 0.25), cacheDir);
  const after = await generateFullFrame(absWatch, Math.min(Math.max(0, w.durationSec - 0.05), atSec + 0.15), cacheDir);
  const beforeRel = '.vlogcut/cache/watch/' + path.basename(before.imagePath);
  const afterRel = '.vlogcut/cache/watch/' + path.basename(after.imagePath);

  const beforeEvidenceId = shortId('evrcb', v.id, planId ?? 'timeline', w.renderHash, atMs);
  const afterEvidenceId = shortId('evrca', v.id, planId ?? 'timeline', w.renderHash, atMs);
  const bStart = Math.max(0, atMs - 500);
  const bEnd = Math.max(bStart + 250, atMs);
  const aStart = atMs;
  const aEnd = Math.min(durationMs, Math.max(aStart + 250, atMs + 500));

  await recordEvidence(v, {
    evidenceId: beforeEvidenceId,
    projectId: v.id,
    planId,
    previewId: w.previewId,
    renderHash: w.renderHash,
    modality: 'visual',
    timelineStartMs: bStart,
    timelineEndMs: bEnd,
    kind: 'cut',
    state: 'DELIVERED',
    sourceHash: w.renderHash,
    sourceTimeMs: Math.max(0, atMs - 250),
    timelineTimeMs: atMs,
    resolution: { width: before.width, height: before.height },
    qualityTier: 2,
    generationVersion: 'rev-3.0.1',
    path: beforeRel,
    mimeType: 'image/png',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { inspectionMode: 'point_frames' },
  });
  await recordEvidence(v, {
    evidenceId: afterEvidenceId,
    projectId: v.id,
    planId,
    previewId: w.previewId,
    renderHash: w.renderHash,
    modality: 'visual',
    timelineStartMs: aStart,
    timelineEndMs: aEnd,
    kind: 'cut',
    state: 'DELIVERED',
    sourceHash: w.renderHash,
    sourceTimeMs: Math.min(durationMs, atMs + 150),
    timelineTimeMs: atMs,
    resolution: { width: after.width, height: after.height },
    qualityTier: 2,
    generationVersion: 'rev-3.0.1',
    path: afterRel,
    mimeType: 'image/png',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { inspectionMode: 'point_frames' },
  });

  const mainClips = doc.tracks
    .filter((t) => !t.hidden && t.kind === 'video')
    .flatMap((t) => t.clips)
    .sort((a, b) => a.at - b.at);
  const leftClip = mainClips.find((c) => Math.abs(c.at + c.duration - atSec) < 0.4);
  const rightClip = mainClips.find((c) => Math.abs(c.at - atSec) < 0.4);

  return {
    atSec,
    renderHash: w.renderHash,
    evidenceId: beforeEvidenceId,
    beforeEvidenceId,
    afterEvidenceId,
    state: 'DELIVERED' as const,
    width: before.width,
    height: before.height,
    beforeImage: beforeRel,
    afterImage: afterRel,
    leftClip: leftClip && { id: leftClip.id, src: leftClip.src, outPoint: leftClip.outPoint, transitionOut: leftClip.transitionOut },
    rightClip: rightClip && { id: rightClip.id, src: rightClip.src, inPoint: rightClip.inPoint },
  };
}

export async function inspectReviewAudio(v: Vault, planId?: string) {
  const { doc } = await resolveTargetDoc(v, planId);
  const w = await getReviewWatch(v, planId);
  const durationMs = Math.max(1, Math.round(w.durationSec * 1000));
  const summary = summarizeProjectAudio(
    doc,
    readShots(v),
    manifest(v).assets.flatMap((a) => transcripts(v, a.assetId)),
  );

  let audioPath: string | undefined;
  if (w.hasAudio) {
    const wav = await extractLightweightAudio(
      v.source(w.file),
      path.join(v.project, '.vlogcut', 'cache', 'audio'),
      { startMs: 0, endMs: durationMs },
    );
    audioPath = path.relative(v.project, wav).replace(/\\/g, '/');
  }

  const evidenceId = shortId('evraud', v.id, planId ?? 'timeline', w.renderHash);
  await recordEvidence(v, {
    evidenceId,
    projectId: v.id,
    planId,
    previewId: w.previewId,
    renderHash: w.renderHash,
    modality: 'audio',
    timelineStartMs: 0,
    timelineEndMs: durationMs,
    kind: 'audio_snippet',
    state: 'DELIVERED',
    sourceHash: w.renderHash,
    sourceTimeMs: 0,
    resolution: { width: 0, height: 0 },
    qualityTier: 2,
    generationVersion: 'rev-3.0.1',
    path: audioPath,
    mimeType: audioPath ? 'audio/wav' : undefined,
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { inspectionMode: 'continuous_audio' },
  });

  return {
    ...summary,
    evidenceId,
    state: 'DELIVERED' as const,
    renderHash: w.renderHash,
    hasAudio: w.hasAudio,
    audioPath,
    timelineStartMs: 0,
    timelineEndMs: durationMs,
  };
}

export function submitReviewFindings(
  v: Vault,
  input: {
    planId?: string;
    issues: Array<Omit<ReviewIssue, 'issueId' | 'round'> & { issueId?: string }>;
    passed?: boolean;
    maxRounds?: number;
    evidenceIds?: string[];
    reviewedRanges?: TimeRangeMs[];
    capabilities?: { visual?: boolean; audio?: boolean };
  },
) {
  const key = reviewKey(input.planId);
  const prev = v.get<ReviewSessionState | null>(key, null);
  const round = (prev?.round ?? 0) + 1;
  const maxRounds = input.maxRounds ?? prev?.maxRounds ?? 3;

  const byId = new Map((prev?.issues ?? []).map((i) => [i.issueId, { ...i }]));
  for (const raw of input.issues) {
    const issueId = raw.issueId ?? shortId('iss', raw.category, raw.startMs, raw.endMs, raw.observation);
    const existing = byId.get(issueId);
    if (existing && existing.status === 'resolved' && raw.status === 'open') {
      const sameRender =
        (existing as ReviewIssue & { resolvedRenderHash?: string }).resolvedRenderHash === prev?.renderHash;
      if (sameRender) continue;
    }
    byId.set(issueId, {
      ...raw,
      issueId,
      source: 'agent',
      round,
      ...(raw.status === 'resolved' ? { resolvedRenderHash: prev?.renderHash } : {}),
    } as ReviewIssue);
  }

  const allIssues = [...byId.values()];
  const openHigh = allIssues.filter(
    (i) => i.status === 'open' && (i.severity === 'ERROR' || i.severity === 'WARNING'),
  ).length;
  const openTotal = allIssues.filter((i) => i.status === 'open').length;

  const history = [
    ...(prev?.history ?? []),
    {
      round,
      openCount: openTotal,
      highCount: openHigh,
      watchFile: prev?.watchFile ?? '',
      at: Date.now(),
    },
  ];

  let stagnated = false;
  let stagnationReason: string | undefined;
  if (history.length >= 2) {
    const a = history.at(-2)!;
    const b = history.at(-1)!;
    if (a.openCount > 0 && b.highCount >= a.highCount && b.openCount >= a.openCount && b.openCount > 0) {
      stagnated = true;
      stagnationReason = `连续两轮审片未改善（待处理问题 ${a.openCount} → ${b.openCount}），停止自动返工以避免浪费上下文`;
    }
  }
  if (round >= maxRounds && openTotal > 0) {
    stagnated = true;
    stagnationReason = `已达到最大审片轮次 (${maxRounds})，请人工接管或明确放行`;
  }

  const suppliedIds = input.evidenceIds ?? [];
  const candidateIds = [...new Set([...(prev?.evidenceIds ?? []), ...suppliedIds])];
  // When caller supplies explicit reviewedRanges alongside a review submit, treat those ranges as the round's claimed coverage unless empty
  const mergedRanges =
    input.reviewedRanges !== undefined ? input.reviewedRanges : (prev?.reviewedRanges ?? []);
  const capabilities = input.capabilities ? { ...prev?.capabilities, ...input.capabilities } : prev?.capabilities;

  // Determine explicitRejected lifecycle:
  // - If caller explicitly sends passed:false, activate persistent veto immediately.
  // - If prior session was explicitRejected, ONLY explicit submit with passed:true + openHigh===0 + re-supplied evidenceIds clears it (checked via probe pass first).
  let nextExplicitRejected = Boolean(prev?.explicitRejected);
  let nextRejectedRev = prev?.explicitRejectedRevision;
  let nextRejectedHash = prev?.explicitRejectedRenderHash;
  let nextRejectedAt = prev?.explicitRejectedAt;

  if (input.passed === false) {
    nextExplicitRejected = true;
    nextRejectedRev = project(v).revision;
    nextRejectedHash = prev?.renderHash;
    nextRejectedAt = Date.now();
  } else if (nextExplicitRejected && input.passed === true && openHigh === 0 && suppliedIds.length > 0) {
    // Evaluate if the explicit recovery attempt has clean full-coverage confirmed evidence
    const probe = evaluateReviewVerdict(v, {
      session: prev,
      planId: input.planId,
      allIssues,
      candidateEvidenceIds: candidateIds,
      suppliedEvidenceIds: suppliedIds,
      reviewedRanges: mergedRanges,
      capabilities,
      requestedPassed: true,
      explicitRejectedActive: false,
      stagnated,
      isFinishCall: false,
    });
    if (probe.passed && (probe.status === 'AUDIO_REVIEWED' || probe.status === 'VISUAL_REVIEWED')) {
      nextExplicitRejected = false;
      nextRejectedRev = undefined;
      nextRejectedHash = undefined;
      nextRejectedAt = undefined;
    }
  }

  const evalRes = evaluateReviewVerdict(v, {
    session: prev,
    planId: input.planId,
    allIssues,
    candidateEvidenceIds: candidateIds,
    suppliedEvidenceIds: suppliedIds,
    reviewedRanges: mergedRanges,
    capabilities,
    requestedPassed: input.passed,
    explicitRejectedActive: nextExplicitRejected,
    explicitRejectedAt: nextRejectedAt,
    stagnated,
    isFinishCall: false,
  });

  const next: ReviewSessionState = {
    reviewId: prev?.reviewId ?? shortId('rev', v.id, input.planId ?? 'timeline'),
    projectId: v.id,
    projectRevision: evalRes.targetValid ? prev?.projectRevision : evalRes.liveRevision,
    planId: input.planId,
    planDigest: evalRes.targetValid ? prev?.planDigest : undefined,
    previewId: evalRes.targetValid ? prev?.previewId : undefined,
    renderHash: evalRes.targetValid ? prev?.renderHash : undefined,
    targetDurationMs: evalRes.durationMs,
    targetHasAudio: evalRes.hasAudio,
    targetFps: evalRes.fps,
    mechanicalErrorCount: prev?.mechanicalErrorCount,
    round,
    maxRounds,
    watchFile: evalRes.targetValid ? (prev?.watchFile ?? '') : '',
    previousWatchFile: prev?.previousWatchFile,
    contactSheetPath: evalRes.targetValid ? prev?.contactSheetPath : undefined,
    issues: allIssues,
    evidenceIds: evalRes.targetValid ? evalRes.validEvidenceIds : [],
    rejectedEvidence: evalRes.rejectedEvidence.length ? evalRes.rejectedEvidence : undefined,
    reviewedRanges: evalRes.targetValid ? mergedRanges : [],
    visualCoverageRatio: evalRes.visualCoverageRatio,
    audioCoverageRatio: evalRes.audioCoverageRatio,
    uncoveredVisualRanges: evalRes.uncoveredVisualRanges,
    uncoveredAudioRanges: evalRes.uncoveredAudioRanges,
    quantizationToleranceMs: evalRes.quantizationToleranceMs,
    visualInspectionMode: evalRes.visualInspectionMode,
    isSampledVisualOnly: evalRes.isSampledVisualOnly,
    samplingNotice: evalRes.samplingNotice,
    targetValid: evalRes.targetValid,
    explicitRejected: nextExplicitRejected,
    explicitRejectedRevision: nextRejectedRev,
    explicitRejectedRenderHash: nextRejectedHash,
    explicitRejectedAt: nextRejectedAt,
    capabilities: evalRes.targetValid ? capabilities : undefined,
    verificationStatus: evalRes.status,
    humanAttentionItems: evalRes.humanAttentionItems,
    history,
    stagnated,
    stagnationReason,
    finished: evalRes.finished,
    passed: evalRes.passed,
    updatedAt: Date.now(),
  };
  v.put(key, next);
  return next;
}

export async function reviseFromReview(
  v: Vault,
  input: {
    planId: string;
    issueIds?: string[];
    partialEdit?: PartialEditRequest;
    shotOverrides?: EditPlan['shots'];
    explanation?: string;
  },
) {
  const session = v.get<ReviewSessionState | null>(reviewKey(input.planId), null);
  if (session?.stagnated) {
    return {
      revised: false,
      stagnated: true,
      reason: session.stagnationReason,
    };
  }
  const plan = getPlan(v, input.planId);
  if (input.shotOverrides) {
    const revisedPlan: EditPlan = {
      ...plan,
      planId: shortId('p', plan.planId, input.shotOverrides, Date.now()),
      shots: { ...plan.shots, ...input.shotOverrides },
      explanation: input.explanation ?? plan.explanation + ' · 局部审片修订',
    };
    v.put('plans/' + revisedPlan.planId, revisedPlan);
    const list = variants(v);
    list.unshift({
      planId: revisedPlan.planId,
      variant: revisedPlan.variant,
      explanation: revisedPlan.explanation,
      state: 'draft',
      chapters: revisedPlan.chapters.length,
    });
    v.put('variants', list);
    v.put('active', revisedPlan.planId);

    const compiled = await compile(v, revisedPlan);
    const w = await watch(v, compiled.doc, compiled.previewId);
    const absWatch = v.source(w.file);
    const newRenderHash = await sourceHash(absWatch);
    const meta = await probeMediaMetadata(absWatch);
    const nextDurationMs = Math.max(Math.round(getProjectDuration(compiled.doc) * 1000), Math.round(meta.duration * 1000));

    if (session && input.issueIds?.length) {
      for (const iss of session.issues) {
        if (input.issueIds.includes(iss.issueId)) iss.status = 'resolved';
      }
      session.previousWatchFile = session.watchFile;
      session.watchFile = w.file;
      session.renderHash = newRenderHash;
      session.planId = revisedPlan.planId;
      session.planDigest = digest(revisedPlan);
      session.previewId = compiled.previewId;
      session.projectRevision = project(v).revision;
      session.targetDurationMs = nextDurationMs;
      session.targetHasAudio = await detectProjectHasRealAudio(v, compiled.doc);
      session.targetFps = Math.max(1, Math.min(60, Math.round(meta.fps || 15)));
      session.capabilities = undefined;
      session.evidenceIds = [];
      session.rejectedEvidence = undefined;
      session.reviewedRanges = [];
      session.visualCoverageRatio = 0;
      session.audioCoverageRatio = 0;
      session.explicitRejected = false;
      session.targetValid = true;
      session.verificationStatus = 'UNVERIFIED';
      session.passed = false;
      session.finished = false;
      v.put(reviewKey(revisedPlan.planId), session);
    }

    return {
      revised: true,
      newPlanId: revisedPlan.planId,
      previousPlanId: plan.planId,
      watchFile: w.file,
      renderHash: newRenderHash,
      timings: w.timings,
      resolvedIssues: input.issueIds ?? [],
    };
  }

  if (input.partialEdit) {
    const compiled = await compile(v, plan);
    const edited = applyPartialEdit(compiled.doc, input.partialEdit, readShots(v));
    const watchKey = shortId('wrev', input.planId, edited.diff);
    const w = await watch(v, edited.doc, watchKey);
    if (session) {
      session.previousWatchFile = session.watchFile;
      session.watchFile = w.file;
      session.renderHash = await sourceHash(v.source(w.file));
      session.capabilities = undefined;
      session.evidenceIds = [];
      session.rejectedEvidence = undefined;
      session.reviewedRanges = [];
      session.visualCoverageRatio = 0;
      session.audioCoverageRatio = 0;
      session.explicitRejected = false;
      session.verificationStatus = 'UNVERIFIED';
      session.passed = false;
      session.finished = false;
      v.put(reviewKey(input.planId), session);
    }
    return {
      revised: true,
      planId: input.planId,
      diff: edited.diff,
      rangeMs: edited.rangeMs,
      watchFile: w.file,
      timings: w.timings,
    };
  }

  throw Error('review.revise 需要提供 shotOverrides 或 partialEdit');
}

export function compareReviewVersions(v: Vault, planId?: string) {
  const session = v.get<ReviewSessionState | null>(reviewKey(planId), null);
  if (!session) throw Error('尚未创建审片记录');

  const priorRejected = session.rejectedEvidence ?? [];
  const verdict = evaluateReviewVerdict(v, {
    session,
    planId,
    allIssues: session.issues ?? [],
    candidateEvidenceIds: session.evidenceIds ?? [],
    suppliedEvidenceIds: [],
    reviewedRanges: session.reviewedRanges ?? [],
    capabilities: session.capabilities,
    requestedPassed: session.explicitRejected
      ? false
      : session.passed || session.verificationStatus === 'TECHNICAL_VERIFIED'
        ? true
        : undefined,
    requestedHumanApproved: session.humanApprovalRequested,
    explicitRejectedActive: Boolean(session.explicitRejected),
    explicitRejectedAt: session.explicitRejectedAt,
    stagnated: session.stagnated,
    isFinishCall: session.finished,
  });
  const verificationStatus =
    priorRejected.length > 0 && verdict.validEvidenceIds.length === 0 && verdict.status === 'TECHNICAL_VERIFIED'
      ? 'UNVERIFIED'
      : verdict.status;
  const passed = verificationStatus === 'UNVERIFIED' ? false : verdict.passed;

  return {
    reviewId: session.reviewId,
    planId: session.planId,
    round: session.round,
    previousWatchFile: session.previousWatchFile,
    currentWatchFile: session.watchFile,
    renderHash: session.renderHash,
    targetValid: verdict.targetValid,
    humanApprovedTrusted: verdict.trustedHumanApprovalValid,
    humanApprovalAllowed: Boolean(verdict.trustedHumanApprovalValid && verificationStatus === 'HUMAN_APPROVED' && passed),
    verificationStatus,
    passed,
    evidenceIds: verdict.targetValid ? verdict.validEvidenceIds : [],
    reviewedRanges: verdict.targetValid ? (session.reviewedRanges ?? []) : [],
    visualCoverageRatio: verdict.visualCoverageRatio,
    audioCoverageRatio: verdict.audioCoverageRatio,
    uncoveredVisualRanges: verdict.uncoveredVisualRanges,
    uncoveredAudioRanges: verdict.uncoveredAudioRanges,
    humanAttentionItems: verdict.humanAttentionItems,
    openIssues: (session.issues ?? []).filter((i) => i.status === 'open'),
    resolvedIssues: (session.issues ?? []).filter((i) => i.status === 'resolved'),
    history: session.history,
    stagnated: session.stagnated,
    stagnationReason: session.stagnationReason,
  };
}

export function finishReview(
  v: Vault,
  planId?: string,
  passed?: boolean,
  opts: {
    humanApproved?: boolean;
    evidenceIds?: string[];
    audioVerified?: boolean;
  } = {},
) {
  const key = reviewKey(planId);
  let session = v.get<ReviewSessionState | null>(key, null);
  if (!session) {
    // Allow completing via trusted Studio human approval even if AI prepareReview never ran!
    const cur = project(v);
    const trustedOnly = validateTrustedHumanApproval(v, {
      planId,
      liveRevision: cur.revision,
      liveDocHash: liveFilmDocHash(v, cur.revision),
      targetValid: false,
    });
    if (!trustedOnly.valid) {
      throw Error('尚未创建审片记录');
    }
    session = {
      reviewId: shortId('rev', v.id, planId ?? 'timeline'),
      projectId: v.id,
      projectRevision: cur.revision,
      planId,
      round: 0,
      maxRounds: 3,
      watchFile: '',
      issues: [],
      evidenceIds: [],
      reviewedRanges: [],
      verificationStatus: 'HUMAN_APPROVED',
      humanAttentionItems: [],
      history: [],
      stagnated: false,
      finished: true,
      passed: true,
      updatedAt: Date.now(),
    };
  }

  // finishReview NEVER clears a pre-existing explicitRejected veto; and passed:false establishes it.
  if (passed === false) {
    session.explicitRejected = true;
    session.explicitRejectedRevision = project(v).revision;
    session.explicitRejectedRenderHash = session.renderHash;
    session.explicitRejectedAt = Date.now();
  }

  const suppliedIds = opts.evidenceIds ?? [];
  const combinedEvidence = [...new Set([...(session.evidenceIds ?? []), ...suppliedIds])];
  const priorRejected = session.rejectedEvidence ?? [];

  const evalRes = evaluateReviewVerdict(v, {
    session,
    planId,
    allIssues: session.issues ?? [],
    candidateEvidenceIds: combinedEvidence,
    suppliedEvidenceIds: suppliedIds,
    reviewedRanges: session.reviewedRanges ?? [],
    capabilities: session.capabilities,
    requestedPassed: passed,
    requestedHumanApproved: opts.humanApproved,
    explicitRejectedActive: Boolean(session.explicitRejected),
    explicitRejectedAt: session.explicitRejectedAt,
    stagnated: session.stagnated,
    isFinishCall: true,
  });

  const combinedRejected =
    evalRes.rejectedEvidence.length > 0
      ? evalRes.rejectedEvidence
      : evalRes.validEvidenceIds.length === 0 && priorRejected.length > 0
        ? priorRejected
        : [];
  const status =
    combinedRejected.length > 0 && evalRes.status === 'TECHNICAL_VERIFIED' ? 'UNVERIFIED' : evalRes.status;
  const finalPassed = status === 'UNVERIFIED' ? false : evalRes.passed;
  const items = [...evalRes.humanAttentionItems];
  if (opts.audioVerified && !evalRes.trustedHumanApprovalValid && evalRes.uncoveredAudioRanges.length > 0) {
    items.unshift('忽略无证据的 audioVerified 布尔声明：音频确认需通过 review.inspect_audio + evidence.ack 全长证实');
  }
  if (combinedRejected.length > 0 && evalRes.rejectedEvidence.length === 0) {
    items.unshift('本轮审片曾提交无效或未确认的证据，请补充真实确认证据后重审');
  }

  session.evidenceIds = evalRes.targetValid ? evalRes.validEvidenceIds : [];
  session.rejectedEvidence = combinedRejected.length ? combinedRejected : undefined;
  session.visualCoverageRatio = evalRes.visualCoverageRatio;
  session.audioCoverageRatio = evalRes.audioCoverageRatio;
  session.uncoveredVisualRanges = evalRes.uncoveredVisualRanges;
  session.uncoveredAudioRanges = evalRes.uncoveredAudioRanges;
  session.quantizationToleranceMs = evalRes.quantizationToleranceMs;
  session.visualInspectionMode = evalRes.visualInspectionMode;
  session.isSampledVisualOnly = evalRes.isSampledVisualOnly;
  session.samplingNotice = evalRes.samplingNotice;
  session.targetValid = evalRes.targetValid;
  if (opts.humanApproved) session.humanApprovalRequested = true;
  if (!evalRes.targetValid && !evalRes.trustedHumanApprovalValid) {
    session.capabilities = undefined;
    session.reviewedRanges = [];
    session.renderHash = undefined;
    session.watchFile = '';
    session.projectRevision = evalRes.liveRevision;
  }
  session.verificationStatus = status;
  session.humanAttentionItems = [...new Set(items)];
  session.finished = true;
  session.passed = finalPassed;
  session.updatedAt = Date.now();
  v.put(key, session);
  return session;
}
