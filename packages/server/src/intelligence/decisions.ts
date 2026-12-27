import {
  candidateRelationInputSchema,
  decisionsHumanUpdateInputSchema,
  decisionsSubmitInputSchema,
  evaluateTransitionContinuity,
  eventsSubmitInputSchema,
  preferenceSuggestInputSchema,
  related,
  type CandidateRelation,
  type CandidateRelationType,
  type DecisionType,
  type DecisionsManifest,
  type EvidenceRecord,
  type EvidenceRefSummary,
  type FactLevel,
  type HumanCorrectionRecord,
  type MissingEvidenceHint,
  type NarrativeContinuityNote,
  type NarrativeEvent,
  type NarrativeOrganizationMode,
  type PreferencesManifest,
  type ScopedPreferenceRule,
  type SelectItem,
  type ShotRecord,
  type StoryGapRecord,
  type StructuredShotDecision,
  type TakeAlignment,
  type TakeComparisonGroup,
} from '@vlogcut/core/intelligence';
import { Vault, digest, shortId } from './vault.js';
import { readGlobalUserPreferences } from './knowledge-packs.js';
import { libraryRevision, manifest, readShots, transcripts, type Asset } from './library.js';
import { evidenceCapturedRange, evidenceStateRevision, parseAckRange } from './evidence.js';
import { getStyleDnaConfig } from './styles.js';
import {
  assertLiveSelectsRevisions,
  collectConfirmedEvidence,
  computeLiveSelectsRevision,
  inspectLiveSourceState,
  inspectSelectNotesNeedingPersistence,
  readStoredManifest,
  reconcileLiveSelects,
  reconcileSelectItems,
  reconcileStoredSelectsAfterEvidenceChange,
  SELECTS_KEY,
  syncSelectEventAssignmentsLocked,
} from './selects.js';

export const DECISIONS_KEY = 'decisions/manifest';
const DECISIONS_IDEM_KEY = 'decisions/idempotency';
const PREFS_KEY = 'preferences/v31b';

function emptyDecisionsManifest(v: Vault, libRev: string, selRev: string): DecisionsManifest {
  return {
    version: 'decisions-1',
    projectId: v.id,
    revision: shortId('decrev', v.id, 'empty'),
    libraryRevision: libRev,
    selectsRevision: selRev,
    organizationMode: 'chronological',
    events: [],
    comparisonGroups: [],
    relations: [],
    decisions: [],
    storyGaps: [],
    continuityChecks: [],
    updatedAt: Date.now(),
  };
}

function emptyPreferencesManifest(v: Vault): PreferencesManifest {
  return {
    version: 'preferences-1',
    projectId: v.id,
    revision: shortId('prefrev', v.id, 'empty'),
    rules: [],
    corrections: [],
    updatedAt: Date.now(),
  };
}

function readStoredDecisions(v: Vault, libRev: string, selRev: string): DecisionsManifest {
  return v.get<DecisionsManifest | null>(DECISIONS_KEY, null) ?? emptyDecisionsManifest(v, libRev, selRev);
}

function assertLiveDecisionRevisions(
  actual: { libRev: string; liveSelRev: string; liveDecRev: string },
  expected: {
    expectedLibraryRevision?: string;
    expectedSelectsRevision?: string;
    expectedDecisionRevision?: string;
  },
  contextLabel: string,
) {
  assertLiveSelectsRevisions(actual, expected, contextLabel);
  if (expected.expectedDecisionRevision && expected.expectedDecisionRevision !== actual.liveDecRev) {
    throw Error(
      `决策版本冲突（期望 ${expected.expectedDecisionRevision}，当前 ${actual.liveDecRev}），请先读取 decisions.get`,
    );
  }
}

function hasDecisionsNeedingPersistence(
  storedDec: DecisionsManifest,
  liveSelects: SelectItem[],
  byId: Map<string, EvidenceRecord>,
  confirmedVisionFrameMap: Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>,
): boolean {
  const selMap = new Map(liveSelects.map((s) => [s.selectId, s]));
  return (
    storedDec.decisions.some((d) => {
      if (d.humanOverride || d.humanLocked) return false;
      const sel = selMap.get(d.selectId);
      if (!sel || sel.stale || sel.sourceHash !== d.sourceHash) {
        return (
          d.validity !== 'invalidated_source_changed' ||
          d.decisionType !== 'needs_review' ||
          d.evidenceRefs.length > 0 ||
          d.factLevel !== 'STALE'
        );
      }
      const st = evaluateDecisionEvidenceStatus(d, sel, byId, confirmedVisionFrameMap);
      return st.hasRevoked || st.hasNarrowed;
    }) ||
    storedDec.comparisonGroups.some((g) => {
      if (g.humanLocked || g.humanPrimarySelectIds?.length) return false;
      return g.primarySelectIds.some((sid) => {
        const sel = selMap.get(sid);
        const dec = storedDec.decisions.find((x) => x.selectId === sid);
        return (
          !sel ||
          sel.stale ||
          dec?.validity === 'invalidated_source_changed' ||
          dec?.validity === 'invalidated_evidence_revoked' ||
          (dec !== undefined && dec.comparisonGroupId === g.comparisonGroupId && dec.decisionType !== 'preferred')
        );
      });
    })
  );
}

export async function syncObservedInvalidations(
  v: Vault,
  precomputed?: {
    libRev: string;
    evRev: string;
    storedSel: ReturnType<typeof readStoredManifest>;
    srcState: Awaited<ReturnType<typeof inspectLiveSourceState>>;
    coverage: ReturnType<typeof collectConfirmedEvidence>['coverage'];
    byId?: Map<string, EvidenceRecord>;
    confirmedVisionFrameMap?: Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>;
    liveSelects?: SelectItem[];
  },
): Promise<boolean> {
  const libRev = precomputed?.libRev ?? libraryRevision(v);
  const evRev = precomputed?.evRev ?? evidenceStateRevision(v);
  const storedSel = precomputed?.storedSel ?? readStoredManifest(v);
  const srcState = precomputed?.srcState ?? (await inspectLiveSourceState(v, storedSel));
  const evSnap =
    precomputed?.byId && precomputed?.confirmedVisionFrameMap
      ? { byId: precomputed.byId, confirmedVisionFrameMap: precomputed.confirmedVisionFrameMap, coverage: precomputed.coverage }
      : collectConfirmedEvidence(v);
  const liveSelects =
    precomputed?.liveSelects ?? reconcileSelectItems(v, storedSel, srcState.invalid, evSnap.coverage, srcState.sourceStats);
  const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
  const storedDecRaw = v.get<DecisionsManifest | null>(DECISIONS_KEY, null);
  const needSelects = inspectSelectNotesNeedingPersistence(v, storedSel, evSnap.coverage, srcState);
  const needDecisions = storedDecRaw
    ? hasDecisionsNeedingPersistence(storedDecRaw, liveSelects, evSnap.byId, evSnap.confirmedVisionFrameMap)
    : false;
  if (!needSelects && !needDecisions) return false;
  let changed = false;
  await v.lock(async () => {
    const now = Date.now();
    const selRes = await reconcileStoredSelectsAfterEvidenceChange(v, now);
    const decRes = await reconcileStoredDecisionsAfterEvidenceChange(v, now);
    changed = selRes.changed || decRes.changed;
  });
  return changed;
}

export async function loadLiveDecisionsContext(v: Vault) {
  const libRev = libraryRevision(v);
  let storedSel = readStoredManifest(v);
  const evRev = evidenceStateRevision(v);
  const srcState = await inspectLiveSourceState(v, storedSel);
  const { byId, confirmedVisionFrameMap, coverage } = collectConfirmedEvidence(v);
  let liveSelects = reconcileSelectItems(v, storedSel, srcState.invalid, coverage, srcState.sourceStats);
  const persisted = await syncObservedInvalidations(v, {
    libRev,
    evRev,
    storedSel,
    srcState,
    coverage,
    byId,
    confirmedVisionFrameMap,
    liveSelects,
  });
  if (persisted) {
    storedSel = readStoredManifest(v);
    liveSelects = reconcileSelectItems(v, storedSel, srcState.invalid, coverage, srcState.sourceStats);
  }
  const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
  const storedDec = readStoredDecisions(v, libRev, liveSelRev);
  const liveDecRev = computeLiveDecisionRevision(storedDec, libRev, liveSelRev, evRev, srcState.sourceRevision);
  return {
    libRev,
    evRev,
    srcState,
    storedSel,
    liveSelRev,
    storedDec,
    liveDecRev,
    byId,
    confirmedVisionFrameMap,
    coverage,
    liveSelects,
  };
}

function computeLiveDecisionRevision(
  stored: DecisionsManifest,
  libRev: string,
  liveSelRev: string,
  evRev: string,
  srcRev?: string,
): string {
  if (
    stored.libraryRevision === libRev &&
    stored.selectsRevision === liveSelRev &&
    stored.evidenceRevision === evRev &&
    (srcRev === undefined || stored.sourceRevision === srcRev)
  ) {
    return stored.revision;
  }
  return shortId('decrev', stored.revision, libRev, liveSelRev, evRev, srcRev ?? '');
}

function evaluateDecisionEvidenceStatus(
  d: StructuredShotDecision,
  sel: SelectItem,
  byId: Map<string, EvidenceRecord>,
  visionMap: Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>,
): { hasRevoked: boolean; hasNarrowed: boolean } {
  let hasRevoked = false;
  let hasNarrowed = false;
  for (const orig of d.evidenceRefs) {
    const led = byId.get(orig.evidenceId);
    if (led) {
      if (led.state !== 'CONFIRMED' || led.sourceHash !== sel.sourceHash) {
        hasRevoked = true;
      } else {
        const cap = evidenceCapturedRange(led);
        const ack = parseAckRange(led.meta?.visibleRange);
        const curStart = cap ? Math.max(cap.startMs, ack?.startMs ?? cap.startMs) : 0;
        const curEnd = cap ? Math.min(cap.endMs, ack?.endMs ?? cap.endMs) : 0;
        if (!cap || curEnd <= curStart) {
          hasRevoked = true;
        } else if (orig.sourceRange && (curStart > orig.sourceRange.startMs || curEnd < orig.sourceRange.endMs)) {
          hasNarrowed = true;
        }
      }
      continue;
    }
    const vf = visionMap.get(orig.evidenceId);
    if (vf) {
      if (vf.sourceHash !== sel.sourceHash) hasRevoked = true;
      continue;
    }
    hasRevoked = true;
  }
  if (d.validity === 'valid' && sel.verificationState !== 'VERIFIED') {
    hasNarrowed = true;
  }
  return { hasRevoked, hasNarrowed };
}

function readStoredPreferences(v: Vault): PreferencesManifest {
  return v.get<PreferencesManifest | null>(PREFS_KEY, null) ?? emptyPreferencesManifest(v);
}

function deriveReliability(
  shots: ShotRecord[],
): {
  earliestCaptureTime?: string;
  latestCaptureTime?: string;
  timeReliability: 'verified_exif' | 'file_mtime_unreliable' | 'mixed_devices' | 'unknown';
  deviceNotes?: string[];
} {
  if (!shots.length) return { timeReliability: 'unknown' };
  const times = shots.map((s) => s.captureTime).filter(Boolean).sort();
  const sources = new Set(shots.map((s) => (s.captureTimeSource || 'unknown').toLowerCase()));
  const notes: string[] = [];
  let reliability: 'verified_exif' | 'file_mtime_unreliable' | 'mixed_devices' | 'unknown' = 'unknown';
  if (sources.size > 1) {
    reliability = 'mixed_devices';
    notes.push(`存在多种时间来源 (${[...sources].join('/')})，原始时序可能存在设备时钟偏差`);
  } else {
    const only = [...sources][0] ?? 'unknown';
    if (only.includes('exif') || only.includes('creation') || only.includes('metadata')) {
      reliability = 'verified_exif';
    } else if (only.includes('mtime') || only.includes('stat') || only.includes('file')) {
      reliability = 'file_mtime_unreliable';
      notes.push('拍摄时间来自文件修改时间 (mtime)，复制或重编码后可能不准确');
    } else {
      reliability = 'unknown';
      notes.push('缺少可靠的拍摄时间元数据');
    }
  }
  return {
    earliestCaptureTime: times[0],
    latestCaptureTime: times[times.length - 1],
    timeReliability: reliability,
    ...(notes.length ? { deviceNotes: notes } : {}),
  };
}

function synthesizeCompatibilityManifest(
  v: Vault,
  liveSelects: SelectItem[],
  libRev: string,
  selRev: string,
  shots: ShotRecord[],
): DecisionsManifest {
  const base = emptyDecisionsManifest(v, libRev, selRev);
  if (!liveSelects.length) return base;
  const shotById = new Map(shots.map((s) => [s.shotId, s]));
  const groupMap = new Map<string, SelectItem[]>();
  for (const s of liveSelects) {
    const g = s.eventGroup || '未分组';
    const arr = groupMap.get(g) ?? [];
    arr.push(s);
    groupMap.set(g, arr);
  }
  const events: NarrativeEvent[] = [...groupMap.entries()].map(([name, items], idx) => {
    const relShots = items
      .map((i) => (i.shotId ? shotById.get(i.shotId) : undefined))
      .filter((x): x is ShotRecord => Boolean(x));
    const sortedOrders = items.map((i) => i.eventOrder).sort((a, b) => a - b);
    return {
      eventId: shortId('evt', v.id, name),
      name,
      chronologicalOrder: idx,
      captureTimeInfo: deriveReliability(relShots),
      narrativeOrder: sortedOrders[0] ?? idx,
      narrativeRole: 'UNKNOWN',
      organizationMode: 'chronological',
      selectIds: items.map((i) => i.selectId),
      comparisonGroupIds: [],
      audioSelectIds: items.filter((i) => i.takeRole === 'ambience' || i.takeRole === 'dialogue').map((i) => i.selectId),
      humanLocked: items.some((i) => i.humanLocked),
      createdAt: base.updatedAt,
      updatedAt: base.updatedAt,
    };
  });
  return {
    ...base,
    events,
  };
}

function buildMissingEvidenceForSelect(item: SelectItem): MissingEvidenceHint[] {
  const hints: MissingEvidenceHint[] = [];
  if (item.stale) {
    hints.push({
      modality: 'visual',
      range: { startMs: item.startMs, endMs: item.endMs },
      recommendedOp: 'library.index',
      reason: '源素材已变更或失效，需重新索引并获取新证据',
    });
    return hints;
  }
  if (item.visualVerified === false) {
    const mode = item.visualInspectionMode === 'sampled_contact_sheet' || item.visualInspectionMode === 'point_frames' || item.visualInspectionMode === 'frame_sequence'
      ? 'motion_clip'
      : 'frame_sequence';
    hints.push({
      modality: 'visual',
      range: { startMs: item.startMs, endMs: item.endMs },
      recommendedOp: item.shotId ? `evidence.motion(shotId="${item.shotId}", mode="${mode}")` : 'evidence.batch',
      reason:
        item.verificationState === 'SAMPLED'
          ? '当前仅查看了抽样画面，需补充连续运动片段或关键结尾证据才能确认动作完整性'
          : '尚未确认该区间的真实视觉证据',
    });
  }
  if (item.audioVerified === false) {
    hints.push({
      modality: 'audio',
      range: { startMs: item.startMs, endMs: item.endMs },
      recommendedOp: item.shotId ? `evidence.motion(shotId="${item.shotId}", mode="audio_snippet")` : 'evidence.motion',
      reason: '素材包含音轨但尚未确认完整 audio_snippet 证据',
    });
  }
  return hints;
}

function buildEvidenceRefSummary(
  ids: string[],
  byId: Map<string, EvidenceRecord>,
  visionMap: Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>,
): EvidenceRefSummary[] {
  const refs: EvidenceRefSummary[] = [];
  for (const evId of ids) {
    const rec = byId.get(evId);
    if (rec) {
      const ackRange = parseAckRange(rec.meta?.visibleRange);
      const cap = evidenceCapturedRange(rec);
      refs.push({
        evidenceId: evId,
        kind: rec.kind,
        state: rec.state,
        modality: rec.modality ?? (rec.kind === 'audio_snippet' ? 'audio' : 'visual'),
        sourceRange: ackRange ?? cap ?? undefined,
      });
      continue;
    }
    const vf = visionMap.get(evId);
    if (vf) {
      refs.push({
        evidenceId: evId,
        kind: vf.tier === 2 ? 'full_frame' : 'contact_sheet',
        state: 'CONFIRMED',
        modality: 'visual',
        sourceRange: { startMs: vf.timeMs, endMs: vf.timeMs },
      });
    }
  }
  return refs;
}

function mergeSpans(list: Array<{ startMs: number; endMs: number }>) {
  const sorted = list.filter((r) => r.endMs > r.startMs).sort((a, b) => a.startMs - b.startMs);
  const out: Array<{ startMs: number; endMs: number }> = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.startMs <= last.endMs) last.endMs = Math.max(last.endMs, r.endMs);
    else out.push({ ...r });
  }
  return out;
}

function subtractSpans(
  startMs: number,
  endMs: number,
  covered: Array<{ startMs: number; endMs: number }>,
): Array<{ startMs: number; endMs: number }> {
  const clipped = mergeSpans(
    covered
      .map((r) => ({ startMs: Math.max(startMs, r.startMs), endMs: Math.min(endMs, r.endMs) }))
      .filter((r) => r.endMs > r.startMs),
  );
  const gaps: Array<{ startMs: number; endMs: number }> = [];
  let cursor = startMs;
  for (const r of clipped) {
    if (r.startMs > cursor) gaps.push({ startMs: cursor, endMs: r.startMs });
    cursor = Math.max(cursor, r.endMs);
  }
  if (cursor < endMs) gaps.push({ startMs: cursor, endMs });
  return gaps;
}

function fpDiff(a: string, b: string) {
  let n = BigInt('0x' + a) ^ BigInt('0x' + b);
  let d = 0;
  while (n && d <= 12) {
    d++;
    n &= n - 1n;
  }
  return d;
}

function alignTwoCandidates(
  a: SelectItem,
  b: SelectItem,
  shotA?: ShotRecord,
  shotB?: ShotRecord,
): { a: TakeAlignment; b: TakeAlignment; relationType: CandidateRelationType; origin: 'FILE_FACT' | 'TECHNICAL_CANDIDATE' | 'UNVERIFIED'; basis: string } {
  if (a.sourceHash === b.sourceHash && a.startMs === b.startMs && a.endMs === b.endMs) {
    return {
      a: {
        selectId: a.selectId,
        sharedRange: { startMs: a.startMs, endMs: a.endMs },
        diffRanges: [],
        recommendedInspectTimesMs: [],
        alignmentStatus: 'aligned',
        alignmentNote: '完全相同源哈希与时间范围',
      },
      b: {
        selectId: b.selectId,
        sharedRange: { startMs: b.startMs, endMs: b.endMs },
        diffRanges: [],
        recommendedInspectTimesMs: [],
        alignmentStatus: 'aligned',
        alignmentNote: '完全相同源哈希与时间范围',
      },
      relationType: 'EXACT_DUPLICATE',
      origin: 'FILE_FACT',
      basis: `源文件哈希完全一致 (${a.sourceHash.slice(0, 8)}) 且源区间相同`,
    };
  }
  if (a.assetId === b.assetId) {
    const overlapStart = Math.max(a.startMs, b.startMs);
    const overlapEnd = Math.min(a.endMs, b.endMs);
    if (overlapEnd > overlapStart) {
      return {
        a: {
          selectId: a.selectId,
          sharedRange: { startMs: overlapStart, endMs: overlapEnd },
          diffRanges: subtractSpans(a.startMs, a.endMs, [{ startMs: overlapStart, endMs: overlapEnd }]),
          recommendedInspectTimesMs: [Math.round((a.startMs + a.endMs) / 2)],
          alignmentStatus: 'aligned',
          alignmentNote: '同素材区间存在时间重叠',
        },
        b: {
          selectId: b.selectId,
          sharedRange: { startMs: overlapStart, endMs: overlapEnd },
          diffRanges: subtractSpans(b.startMs, b.endMs, [{ startMs: overlapStart, endMs: overlapEnd }]),
          recommendedInspectTimesMs: [Math.round((b.startMs + b.endMs) / 2)],
          alignmentStatus: 'aligned',
          alignmentNote: '同素材区间存在时间重叠',
        },
        relationType: 'PARTIAL_MATCH',
        origin: 'FILE_FACT',
        basis: `同素材 [${a.startMs}-${a.endMs}ms] 与 [${b.startMs}-${b.endMs}ms] 存在局部重叠`,
      };
    }
    return {
      a: {
        selectId: a.selectId,
        diffRanges: [{ startMs: a.startMs, endMs: a.endMs }],
        recommendedInspectTimesMs: [Math.round((a.startMs + a.endMs) / 2)],
        alignmentStatus: 'aligned',
        alignmentNote: '同素材不同高光时间区间',
      },
      b: {
        selectId: b.selectId,
        diffRanges: [{ startMs: b.startMs, endMs: b.endMs }],
        recommendedInspectTimesMs: [Math.round((b.startMs + b.endMs) / 2)],
        alignmentStatus: 'aligned',
        alignmentNote: '同素材不同高光时间区间',
      },
      relationType: a.endMs <= b.startMs ? 'CONTINUATION' : 'COMPLEMENTARY',
      origin: 'FILE_FACT',
      basis: '同一素材内相互独立的非重叠片段',
    };
  }

  const fpA = shotA?.fingerprints ?? [];
  const fpB = shotB?.fingerprints ?? [];
  const minFp = Math.min(fpA.length, fpB.length);
  if (minFp >= 3 && shotA && shotB) {
    let prefixCount = 0;
    const durA = a.endMs - a.startMs;
    const durB = b.endMs - b.startMs;
    for (let i = 0; i < minFp; i++) {
      if (!/^(0+|f+)$/.test(fpA[i]) && fpDiff(fpA[i], fpB[i]) <= 8) prefixCount++;
      else break;
    }
    if (prefixCount >= 1 && prefixCount < minFp) {
      const sharedMsA = Math.round((durA * prefixCount) / fpA.length);
      const sharedMsB = Math.round((durB * prefixCount) / fpB.length);
      const diffA = { startMs: a.startMs + sharedMsA, endMs: a.endMs };
      const diffB = { startMs: b.startMs + sharedMsB, endMs: b.endMs };
      return {
        a: {
          selectId: a.selectId,
          sharedRange: { startMs: a.startMs, endMs: a.startMs + sharedMsA },
          diffRanges: diffA.endMs > diffA.startMs ? [diffA] : [],
          recommendedInspectTimesMs: diffA.endMs > diffA.startMs ? [Math.round((diffA.startMs + diffA.endMs) / 2)] : [],
          alignmentStatus: 'approximate',
          alignmentNote: `技术指纹显示前段约 ${sharedMsA}ms 近似，后段存在差异，需查看真实画面确认`,
        },
        b: {
          selectId: b.selectId,
          sharedRange: { startMs: b.startMs, endMs: b.startMs + sharedMsB },
          diffRanges: diffB.endMs > diffB.startMs ? [diffB] : [],
          recommendedInspectTimesMs: diffB.endMs > diffB.startMs ? [Math.round((diffB.startMs + diffB.endMs) / 2)] : [],
          alignmentStatus: 'approximate',
          alignmentNote: `技术指纹显示前段约 ${sharedMsB}ms 近似，后段存在差异，需查看真实画面确认`,
        },
        relationType: 'PARTIAL_MATCH',
        origin: 'TECHNICAL_CANDIDATE',
        basis: '前段视觉指纹接近但后续片段出现差异（技术近似，非语义确认）',
      };
    }
    const rel = related(shotA, shotB);
    if (rel) {
      return {
        a: {
          selectId: a.selectId,
          diffRanges: [{ startMs: a.startMs, endMs: a.endMs }],
          recommendedInspectTimesMs: [a.startMs, Math.round((a.startMs + a.endMs) / 2)],
          alignmentStatus: 'approximate',
          alignmentNote: `技术候选关联（${rel}），未保证逐毫秒动作同步`,
        },
        b: {
          selectId: b.selectId,
          diffRanges: [{ startMs: b.startMs, endMs: b.endMs }],
          recommendedInspectTimesMs: [b.startMs, Math.round((b.startMs + b.endMs) / 2)],
          alignmentStatus: 'approximate',
          alignmentNote: `技术候选关联（${rel}），未保证逐毫秒动作同步`,
        },
        relationType: rel === '同场景动作' ? 'RETAKE' : rel === '连续画面近似' ? 'NEAR_DUPLICATE' : 'PARTIAL_MATCH',
        origin: 'TECHNICAL_CANDIDATE',
        basis: `镜头技术特征关联：${rel}`,
      };
    }
  }

  return {
    a: {
      selectId: a.selectId,
      diffRanges: [{ startMs: a.startMs, endMs: a.endMs }],
      recommendedInspectTimesMs: [Math.round((a.startMs + a.endMs) / 2)],
      alignmentStatus: 'unaligned_uncertain',
      alignmentNote: '无法仅凭技术数据可靠对齐动作起点，需结合真实视听证据判断',
    },
    b: {
      selectId: b.selectId,
      diffRanges: [{ startMs: b.startMs, endMs: b.endMs }],
      recommendedInspectTimesMs: [Math.round((b.startMs + b.endMs) / 2)],
      alignmentStatus: 'unaligned_uncertain',
      alignmentNote: '无法仅凭技术数据可靠对齐动作起点，需结合真实视听证据判断',
    },
    relationType: a.eventGroup === b.eventGroup ? 'RETAKE' : 'UNKNOWN',
    origin: 'UNVERIFIED',
    basis: a.eventGroup === b.eventGroup ? '同属相近事件组，但具体关系尚待外部观察确认' : '跨素材候选，关系尚未确认',
  };
}

export async function compareSelectCandidates(
  v: Vault,
  opts: {
    selectIds?: string[];
    comparisonGroupId?: string;
    autoGroups?: boolean;
    offset?: number;
    limit?: number;
  },
) {
  const {
    libRev,
    srcState,
    liveSelRev,
    storedDec,
    liveDecRev,
    byId,
    confirmedVisionFrameMap,
    coverage,
    liveSelects,
  } = await loadLiveDecisionsContext(v);
  const reconciledDec = reconcileDecisionsLive(
    v,
    storedDec,
    liveSelects,
    readShots(v),
    byId,
    confirmedVisionFrameMap,
    libRev,
    liveSelRev,
  );
  const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));
  const shots = readShots(v);
  const shotById = new Map(shots.map((s) => [s.shotId, s]));

  let targetIds = opts.selectIds ? [...new Set(opts.selectIds)] : undefined;
  let storedGroup: TakeComparisonGroup | undefined;
  if (opts.comparisonGroupId) {
    storedGroup = reconciledDec.comparisonGroups.find((g) => g.comparisonGroupId === opts.comparisonGroupId);
    if (!storedGroup && !targetIds) throw Error('比较组不存在：' + opts.comparisonGroupId);
    if (storedGroup && !targetIds) targetIds = storedGroup.candidateSelectIds;
  } else if (targetIds) {
    const targetSet = new Set(targetIds);
    storedGroup = reconciledDec.comparisonGroups.find(
      (g) => g.candidateSelectIds.length === targetSet.size && g.candidateSelectIds.every((id) => targetSet.has(id)),
    );
  }

  if (!targetIds) {
    // Auto-discover worthy comparison groups without dumping raw blobs
    const buckets = new Map<string, SelectItem[]>();
    for (const s of liveSelects) {
      const shot = s.shotId ? shotById.get(s.shotId) : undefined;
      const key = s.takeGroupId
        ? `take:${s.takeGroupId}`
        : shot?.duplicateGroupId
          ? `dup:${shot.duplicateGroupId}`
          : `evt:${s.eventGroup}`;
      const list = buckets.get(key) ?? [];
      list.push(s);
      buckets.set(key, list);
    }
    const groups = [...buckets.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([key, list]) => ({
        groupKey: key,
        title: list[0].eventGroup,
        candidateSelectIds: list.map((i) => i.selectId),
        count: list.length,
        hasHumanDecision: list.some((i) => i.humanDecision !== 'unset'),
      }));
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    return {
      mode: 'SELECT_COMPARISON_GROUPS' as const,
      projectId: v.id,
      selectsRevision: liveSelRev,
      decisionRevision: liveDecRev,
      totalGroups: groups.length,
      groups: groups.slice(offset, offset + limit),
      storedComparisonGroups: reconciledDec.comparisonGroups.map((g) => ({
        comparisonGroupId: g.comparisonGroupId,
        title: g.title,
        outcome: g.outcome,
        candidateCount: g.candidateSelectIds.length,
      })),
    };
  }

  if (targetIds.length < 2 || targetIds.length > 12) {
    throw Error('selectIds 比较数量须在 2–12 之间');
  }

  const items = targetIds.map((sid) => {
    const sel = selectById.get(sid);
    if (!sel) throw Error('精选条目不存在：' + sid);
    return sel;
  });

  const pairRelations: Array<{
    fromSelectId: string;
    toSelectId: string;
    relationType: CandidateRelationType;
    origin: 'FILE_FACT' | 'TECHNICAL_CANDIDATE' | 'UNVERIFIED';
    basis: string;
  }> = [];
  const alignmentMap = new Map<string, TakeAlignment>();

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      const res = alignTwoCandidates(
        a,
        b,
        a.shotId ? shotById.get(a.shotId) : undefined,
        b.shotId ? shotById.get(b.shotId) : undefined,
      );
      pairRelations.push({
        fromSelectId: a.selectId,
        toSelectId: b.selectId,
        relationType: res.relationType,
        origin: res.origin,
        basis: res.basis,
      });
      if (!alignmentMap.has(a.selectId)) alignmentMap.set(a.selectId, res.a);
      if (!alignmentMap.has(b.selectId)) alignmentMap.set(b.selectId, res.b);
    }
  }

  const candidates = items.map((sel) => {
    const shot = sel.shotId ? shotById.get(sel.shotId) : undefined;
    const visCov = coverage.visual.get(sel.assetId);
    const visualSpans: Array<{ startMs: number; endMs: number }> = [
      ...(visCov?.continuous.map((c) => ({ startMs: c.startMs, endMs: c.endMs })) ?? []),
      ...(visCov?.sequences.map((p) => ({ startMs: p.timeMs, endMs: Math.min(sel.endMs, p.timeMs + 1) })) ?? []),
      ...(visCov?.sampled.map((p) => ({ startMs: p.timeMs, endMs: Math.min(sel.endMs, p.timeMs + 1) })) ?? []),
      ...(visCov?.points.map((p) => ({ startMs: p.timeMs, endMs: Math.min(sel.endMs, p.timeMs + 1) })) ?? []),
    ];
    const observedVisualRanges = mergeSpans(
      visualSpans
        .map((r) => ({ startMs: Math.max(sel.startMs, r.startMs), endMs: Math.min(sel.endMs, r.endMs) }))
        .filter((r) => r.endMs > r.startMs),
    );
    const unobservedVisualRanges = subtractSpans(sel.startMs, sel.endMs, observedVisualRanges);
    const align = alignmentMap.get(sel.selectId);
    const nextEvidenceOps: Array<{ op: string; args: Record<string, unknown>; reason: string }> = [];
    if (sel.shotId && sel.visualVerified === false) {
      const targetRange = align?.diffRanges[0] ?? unobservedVisualRanges[0] ?? { startMs: sel.startMs, endMs: sel.endMs };
      nextEvidenceOps.push({
        op: 'evidence.motion',
        args: {
          projectId: v.id,
          shotId: sel.shotId,
          mode: 'motion_clip',
          startMs: targetRange.startMs,
          endMs: Math.min(targetRange.endMs, targetRange.startMs + 5000),
        },
        reason: '查看差异或未观察区间的连续画面与动作完整性',
      });
    }
    if (sel.shotId && sel.audioVerified === false) {
      nextEvidenceOps.push({
        op: 'evidence.motion',
        args: {
          projectId: v.id,
          shotId: sel.shotId,
          mode: 'audio_snippet',
          startMs: sel.startMs,
          endMs: Math.min(sel.endMs, sel.startMs + 5000),
        },
        reason: '听取并核实对白或自然环境声质量',
      });
    }

    const existingDecision = reconciledDec.decisions.find((d) => d.selectId === sel.selectId);
    const confirmedRefs = sel.evidenceIds.filter((id) => byId.get(id)?.state === 'CONFIRMED');

    return {
      selectId: sel.selectId,
      assetId: sel.assetId,
      shotId: sel.shotId,
      sourcePath: sel.sourcePath,
      sourceHash: sel.sourceHash,
      startMs: sel.startMs,
      endMs: sel.endMs,
      durationMs: sel.endMs - sel.startMs,
      availableHeadMs: sel.availableHeadMs,
      availableTailMs: sel.availableTailMs,
      protectedRanges: sel.protectedRanges,
      dialogueOverlapCount: sel.dialogueOverlapCount,
      eventGroup: sel.eventGroup,
      takeRole: sel.takeRole,
      takeRank: sel.takeRank,
      humanDecision: sel.humanDecision,
      humanLocked: sel.humanLocked,
      humanNote: sel.humanNote,
      verificationState: sel.verificationState,
      visualInspectionMode: sel.visualInspectionMode,
      visualCoverageRatio: sel.visualCoverageRatio,
      audioVerified: sel.audioVerified,
      audioCoverageRatio: sel.audioCoverageRatio,
      stale: Boolean(sel.stale),
      validity: sel.validity ?? 'valid',
      evidenceIds: confirmedRefs,
      observedVisualRanges,
      unobservedVisualRanges,
      alignment: align,
      nextEvidenceOps,
      technicalHints: {
        technicalScore: shot?.technicalScore,
        sharpness: shot?.quality?.sharpness,
        motion: shot?.quality?.motion,
        shake: shot?.quality?.shake,
        brightness: shot?.quality?.brightness,
        shotScale: shot?.shotScale,
        motionDirection: shot?.motionDirection ?? shot?.quality?.motionDirection,
        audioState: shot?.audioFeatures.state,
        rmsDb: shot?.audioFeatures.rmsDb,
        lufs: shot?.audioFeatures.lufs,
        flags: sel.technicalAdvisories,
        note: '技术指标仅供参考，不代表情绪、故事价值或最佳 Take 结论',
      },
      existingDecision: existingDecision
        ? {
            decisionId: existingDecision.decisionId,
            decisionType: existingDecision.decisionType,
            recommendedRole: existingDecision.recommendedRole,
            reasonSummary: existingDecision.reasonSummary,
            factLevel: existingDecision.factLevel,
            validity: existingDecision.validity,
          }
        : undefined,
    };
  });

  return {
    mode: 'SELECT_TAKE_COMPARE' as const,
    comparisonGroupId: storedGroup?.comparisonGroupId ?? shortId('cmp', v.id, ...targetIds),
    projectId: v.id,
    selectsRevision: liveSelRev,
    decisionRevision: liveDecRev,
    libraryRevision: libRev,
    storedComparisonGroup: storedGroup,
    candidates,
    pairRelations,
  };
}

function computeTechnicalGaps(
  events: NarrativeEvent[],
  selectById: Map<string, SelectItem>,
  relations: CandidateRelation[],
): StoryGapRecord[] {
  const now = Date.now();
  const gaps: StoryGapRecord[] = [];
  const exactDupSet = new Set<string>();
  for (const r of relations) {
    if (r.relationType === 'EXACT_DUPLICATE' && r.validity === 'valid') {
      exactDupSet.add([r.fromSelectId, r.toSelectId].sort().join('|'));
    }
  }

  for (const ev of events) {
    const evSelects = ev.selectIds.map((id) => selectById.get(id)).filter((x): x is SelectItem => Boolean(x));
    if (!evSelects.length) continue;
    const unheard = evSelects.filter((s) => s.audioVerified === false);
    if (unheard.length) {
      gaps.push({
        gapId: shortId('gap', ev.eventId, 'audio'),
        eventId: ev.eventId,
        gapType: 'VISUAL_WITHOUT_CONFIRMED_AUDIO',
        origin: 'TECHNICAL_OBSERVATION',
        description: `事件「${ev.name}」中有 ${unheard.length} 个含音轨候选尚未确认 audio_snippet 证据`,
        affectedSelectIds: unheard.map((s) => s.selectId),
        suggestedNextOp: 'evidence.motion(mode="audio_snippet")',
        resolved: false,
        updatedAt: now,
      });
    }
    if (evSelects.every((s) => s.verificationState !== 'VERIFIED')) {
      gaps.push({
        gapId: shortId('gap', ev.eventId, 'unreviewed'),
        eventId: ev.eventId,
        gapType: 'UNREVIEWED_KEY_EVENT',
        origin: 'TECHNICAL_OBSERVATION',
        description: `事件「${ev.name}」尚无完整 VERIFIED 候选，仅基于部分或未验证证据`,
        affectedSelectIds: evSelects.map((s) => s.selectId),
        suggestedNextOp: 'evidence.motion',
        resolved: false,
        updatedAt: now,
      });
    }
    for (let i = 1; i < evSelects.length; i++) {
      const pairKey = [evSelects[i - 1].selectId, evSelects[i].selectId].sort().join('|');
      if (exactDupSet.has(pairKey)) {
        gaps.push({
          gapId: shortId('gap', ev.eventId, 'dup', i),
          eventId: ev.eventId,
          gapType: 'DUPLICATE_SEQUENCE',
          origin: 'TECHNICAL_OBSERVATION',
          description: `事件「${ev.name}」内同时包含完全重复文件候选`,
          affectedSelectIds: [evSelects[i - 1].selectId, evSelects[i].selectId],
          resolved: false,
          updatedAt: now,
        });
      }
    }
  }
  return gaps;
}

function reconcileDecisionsLive(
  v: Vault,
  stored: DecisionsManifest,
  liveSelects: SelectItem[],
  shots: ShotRecord[],
  byId: Map<string, EvidenceRecord>,
  visionMap: Map<string, { shotId: string; sourceHash: string; tier: number; timeMs: number }>,
  libRev: string,
  selRev: string,
): DecisionsManifest {
  const synth =
    !stored.events.length && liveSelects.length
      ? synthesizeCompatibilityManifest(v, liveSelects, libRev, selRev, shots)
      : undefined;
  const effective: DecisionsManifest = {
    ...stored,
    events: stored.events.length ? stored.events : (synth?.events ?? []),
  };

  const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));

  const decisions: StructuredShotDecision[] = effective.decisions.map((d) => {
    const sel = selectById.get(d.selectId);
    if (!sel || sel.stale || sel.sourceHash !== d.sourceHash) {
      const keepHuman = Boolean(d.humanOverride || d.humanLocked);
      return {
        ...d,
        ...(keepHuman
          ? {}
          : {
              decisionType: 'needs_review' as const,
              confidence: undefined,
              reasonCodes: ['SOURCE_CHANGED'],
              reasonSummary: '源素材已变更或候选已失效，原 AI 推荐结论已失效，需重新索引并核查',
              evidenceRefs: [],
            }),
        factLevel: 'STALE',
        validity: 'invalidated_source_changed',
        visualInspectionMode: sel?.visualInspectionMode ?? 'none',
        audioCoverage: sel?.audioVerified === 'not_applicable' ? 'not_applicable' : 0,
        uncertainties: [...new Set(['源素材已变更或候选已失效，原决策需重新核查', ...d.uncertainties])],
        missingEvidence: sel ? buildMissingEvidenceForSelect(sel) : [],
      };
    }

    const refs = buildEvidenceRefSummary(
      d.evidenceRefs.map((r) => r.evidenceId),
      byId,
      visionMap,
    );
    const { hasRevoked, hasNarrowed } = evaluateDecisionEvidenceStatus(d, sel, byId, visionMap);
    const alreadyRetractedSource =
      !d.humanOverride && !d.humanLocked && d.validity === 'invalidated_source_changed';
    const alreadyRetractedEvidence =
      !d.humanOverride && !d.humanLocked && d.validity === 'invalidated_evidence_revoked';
    const hasRevokedOrNarrowed = hasRevoked || hasNarrowed || alreadyRetractedEvidence;

    const missingEvidence = buildMissingEvidenceForSelect(sel);
    let validity: StructuredShotDecision['validity'] = 'valid';
    let factLevel: FactLevel = d.humanOverride ? 'HUMAN_CONFIRMED' : 'AGENT_INFERENCE';

    if (alreadyRetractedSource) {
      validity = 'invalidated_source_changed';
      factLevel = 'STALE';
    } else if (hasRevokedOrNarrowed) {
      validity = 'invalidated_evidence_revoked';
      factLevel = d.humanOverride ? 'HUMAN_CONFIRMED' : sel.verificationState === 'SAMPLED' ? 'SAMPLED' : 'UNVERIFIED';
    } else if (sel.verificationState !== 'VERIFIED') {
      validity = 'degraded_sampled';
      factLevel = d.humanOverride ? 'HUMAN_CONFIRMED' : sel.verificationState === 'SAMPLED' ? 'SAMPLED' : 'UNVERIFIED';
    }

    const revokeAiRec = !alreadyRetractedSource && (hasRevoked || hasNarrowed) && !d.humanOverride && !d.humanLocked;
    const retractCode = hasRevoked ? 'EVIDENCE_REVOKED' : 'EVIDENCE_NARROWED';
    const retractSummary = hasRevoked
      ? '原引用证据已被撤销或失效，AI 推荐结论已自动撤回，请重新获取并确认视听证据'
      : '原引用证据范围已缩窄或不再完整，AI 推荐结论已自动撤回，请重新获取并确认视听证据';

    return {
      ...d,
      ...(revokeAiRec
        ? {
            decisionType: 'needs_review' as const,
            confidence: undefined,
            reasonCodes: [retractCode],
            reasonSummary: retractSummary,
          }
        : {}),
      evidenceRefs: (alreadyRetractedEvidence || alreadyRetractedSource) && !d.evidenceRefs.length ? [] : refs,
      visualInspectionMode: sel.visualInspectionMode ?? 'none',
      audioCoverage: sel.audioVerified === 'not_applicable' ? 'not_applicable' : (sel.audioCoverageRatio ?? 0),
      factLevel,
      validity,
      missingEvidence,
      uncertainties:
        alreadyRetractedSource
          ? [...new Set(['源素材已变更或候选已失效，原决策需重新核查', ...d.uncertainties])]
          : hasRevokedOrNarrowed
            ? [
                ...new Set([
                  hasNarrowed && !hasRevoked
                    ? '引用的证据范围已缩窄，原判断已撤回'
                    : '引用的证据已被撤销或过期，原判断已降级',
                  ...d.uncertainties,
                ]),
              ]
            : sel.verificationState !== 'VERIFIED'
              ? [...new Set(['当前仅具备抽样或部分证据，尚不能确认完整动作或声音', ...d.uncertainties])]
              : d.uncertainties,
    };
  });

  const decBySelectId = new Map(decisions.map((d) => [d.selectId, d]));
  const comparisonGroups: TakeComparisonGroup[] = effective.comparisonGroups.map((g) => {
    if (g.humanLocked || g.humanPrimarySelectIds?.length) return g;
    const dropped: string[] = [];
    const keptPrimary = g.primarySelectIds.filter((sid) => {
      const dec = decBySelectId.get(sid);
      const sel = selectById.get(sid);
      const broken =
        !sel ||
        sel.stale ||
        dec?.validity === 'invalidated_evidence_revoked' ||
        dec?.validity === 'invalidated_source_changed' ||
        (dec !== undefined && dec.comparisonGroupId === g.comparisonGroupId && dec.decisionType !== 'preferred');
      if (broken) {
        dropped.push(sid);
        return false;
      }
      return true;
    });
    if (!dropped.length) return g;
    const nextAlt = [...new Set([...g.alternativeSelectIds, ...dropped.filter((sid) => !selectById.get(sid)?.stale)])];
    return {
      ...g,
      primarySelectIds: keptPrimary,
      alternativeSelectIds: nextAlt,
      outcome: keptPrimary.length ? g.outcome : 'INSUFFICIENT_EVIDENCE',
      summary: keptPrimary.length ? g.summary : '原主选证据已撤销或失效，暂不保留自动主选结论，需重新核查',
    };
  });

  const relations: CandidateRelation[] = effective.relations.map((rel) => {
    const fromSel = selectById.get(rel.fromSelectId);
    const toSel = selectById.get(rel.toSelectId);
    if (!fromSel || !toSel) {
      return { ...rel, validity: 'invalidated_target_missing' };
    }
    const combinedVer = `${fromSel.sourceHash}:${toSel.sourceHash}`;
    if (fromSel.stale || toSel.stale || combinedVer !== rel.sourceVersion) {
      return { ...rel, validity: 'invalidated_source_changed' };
    }
    const evBroken = rel.evidenceIds.some((evId) => {
      const led = byId.get(evId);
      if (led) return led.state !== 'CONFIRMED' || (led.sourceHash !== fromSel.sourceHash && led.sourceHash !== toSel.sourceHash);
      const vf = visionMap.get(evId);
      if (vf) return vf.sourceHash !== fromSel.sourceHash && vf.sourceHash !== toSel.sourceHash;
      return true;
    });
    if (evBroken) {
      return { ...rel, validity: 'invalidated_evidence_revoked', needsExtraEvidence: true };
    }
    return { ...rel, validity: 'valid' };
  });

  const techGaps = computeTechnicalGaps(effective.events, selectById, relations);
  const existingNonTech = effective.storyGaps.filter((g) => g.origin !== 'TECHNICAL_OBSERVATION');
  const storyGaps = [...existingNonTech, ...techGaps];

  return {
    ...effective,
    libraryRevision: libRev,
    selectsRevision: selRev,
    comparisonGroups,
    relations,
    decisions,
    storyGaps,
  };
}

function summarizeDecisions(manifestData: DecisionsManifest) {
  return {
    totalEvents: manifestData.events.length,
    totalComparisonGroups: manifestData.comparisonGroups.length,
    totalRelations: manifestData.relations.length,
    totalDecisions: manifestData.decisions.length,
    validDecisions: manifestData.decisions.filter((d) => d.validity === 'valid').length,
    degradedDecisions: manifestData.decisions.filter((d) => d.validity === 'degraded_sampled').length,
    invalidatedDecisions: manifestData.decisions.filter(
      (d) => d.validity === 'invalidated_evidence_revoked' || d.validity === 'invalidated_source_changed',
    ).length,
    humanLockedDecisions: manifestData.decisions.filter((d) => d.humanLocked).length,
    openStoryGaps: manifestData.storyGaps.filter((g) => !g.resolved).length,
  };
}

export async function getDecisionsManifest(
  v: Vault,
  opts: {
    eventId?: string;
    comparisonGroupId?: string;
    selectId?: string;
    decisionType?: string;
    summaryOnly?: boolean;
    offset?: number;
    limit?: number;
    fields?: string[];
    knownRevision?: string;
  } = {},
) {
  const {
    libRev,
    evRev,
    srcState,
    liveSelRev,
    storedDec,
    liveDecRev: liveRev,
    byId,
    confirmedVisionFrameMap,
    liveSelects,
  } = await loadLiveDecisionsContext(v);
  const liveKey = `${liveRev}:${liveSelRev}:${libRev}:${evRev}:${srcState.sourceRevision}`;
  if (
    opts.knownRevision &&
    !srcState.invalid.size &&
    (opts.knownRevision === liveRev || opts.knownRevision === liveKey)
  ) {
    return {
      mode: 'DECISIONS' as const,
      projectId: v.id,
      decisionRevision: liveRev,
      selectsRevision: liveSelRev,
      libraryRevision: libRev,
      timelineUntouched: true,
      unchanged: true,
    };
  }

  const reconciled = reconcileDecisionsLive(
    v,
    storedDec,
    liveSelects,
    readShots(v),
    byId,
    confirmedVisionFrameMap,
    libRev,
    liveSelRev,
  );

  const filteredDecisions = reconciled.decisions.filter((d) => {
    if (opts.eventId && d.eventId !== opts.eventId) return false;
    if (opts.comparisonGroupId && d.comparisonGroupId !== opts.comparisonGroupId) return false;
    if (opts.selectId && d.selectId !== opts.selectId) return false;
    if (opts.decisionType && d.decisionType !== opts.decisionType) return false;
    return true;
  });

  const offset = Math.max(0, opts.offset ?? 0);
  const sliced = opts.summaryOnly
    ? []
    : opts.limit !== undefined
      ? filteredDecisions.slice(offset, offset + opts.limit)
      : filteredDecisions;

  const decisions = opts.fields?.length
    ? sliced.map((row) =>
        Object.fromEntries(
          opts.fields!.map((k) => [k, Object.hasOwn(row, k) ? row[k as keyof StructuredShotDecision] : null]),
        ),
      )
    : sliced;

  return {
    mode: 'DECISIONS' as const,
    version: reconciled.version,
    projectId: v.id,
    decisionRevision: liveRev,
    selectsRevision: liveSelRev,
    libraryRevision: libRev,
    timelineUntouched: true,
    organizationMode: reconciled.organizationMode,
    summary: summarizeDecisions(reconciled),
    events: reconciled.events.map((e) => ({
      eventId: e.eventId,
      name: e.name,
      narrativeRole: e.narrativeRole,
      chronologicalOrder: e.chronologicalOrder,
      humanOrder: e.humanOrder,
      narrativeOrder: e.narrativeOrder,
      selectCount: e.selectIds.length,
      humanLocked: e.humanLocked,
    })),
    comparisonGroups: opts.summaryOnly
      ? reconciled.comparisonGroups.map((g) => ({
          comparisonGroupId: g.comparisonGroupId,
          title: g.title,
          outcome: g.outcome,
          candidateCount: g.candidateSelectIds.length,
          humanLocked: g.humanLocked,
        }))
      : reconciled.comparisonGroups.filter((g) => !opts.comparisonGroupId || g.comparisonGroupId === opts.comparisonGroupId),
    relations: opts.summaryOnly ? [] : reconciled.relations,
    decisions,
    storyGaps: reconciled.storyGaps,
    continuityChecks: opts.summaryOnly ? [] : reconciled.continuityChecks,
    ...(opts.limit !== undefined || opts.summaryOnly
      ? {
          paging: {
            offset,
            returned: decisions.length,
            total: filteredDecisions.length,
            nextOffset: offset + decisions.length < filteredDecisions.length ? offset + decisions.length : null,
          },
        }
      : {}),
    updatedAt: reconciled.updatedAt,
  };
}

export async function submitDecisionsBatch(v: Vault, rawInput: unknown) {
  const input = decisionsSubmitInputSchema.parse(rawInput);
  return v.lock(async () => {
    const libRev = libraryRevision(v);
    const storedSel = readStoredManifest(v);
    const evRev = evidenceStateRevision(v);
    const srcState = await inspectLiveSourceState(v, storedSel);
    const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
    const storedDec = readStoredDecisions(v, libRev, liveSelRev);
    const liveDecRev = computeLiveDecisionRevision(storedDec, libRev, liveSelRev, evRev, srcState.sourceRevision);
    const reqHash = digest(input);
    const idemMap = v.get<Record<string, { payloadHash: string; result: Record<string, unknown> }>>(
      DECISIONS_IDEM_KEY,
      {},
    );

    if (input.idempotencyKey && idemMap[input.idempotencyKey]) {
      const prior = idemMap[input.idempotencyKey];
      if (prior.payloadHash !== reqHash) {
        throw Error(`幂等键 ${input.idempotencyKey} 已存在但载荷不同，拒绝覆盖`);
      }
      const { byId, confirmedVisionFrameMap, coverage } = collectConfirmedEvidence(v);
      const liveSelects = reconcileSelectItems(v, storedSel, srcState.invalid, coverage, srcState.sourceStats);
      const reconciled = reconcileDecisionsLive(
        v,
        storedDec,
        liveSelects,
        readShots(v),
        byId,
        confirmedVisionFrameMap,
        libRev,
        liveSelRev,
      );
      const summary = summarizeDecisions(reconciled);
      return {
        ...prior.result,
        duplicate: true,
        decisionRevision: liveDecRev,
        selectsRevision: liveSelRev,
        libraryRevision: libRev,
        staleSnapshot:
          prior.result.decisionRevision !== liveDecRev ||
          prior.result.selectsRevision !== liveSelRev ||
          prior.result.libraryRevision !== libRev ||
          JSON.stringify(prior.result.summary) !== JSON.stringify(summary),
        currentDecisionRevision: liveDecRev,
        currentSelectsRevision: liveSelRev,
        currentLibraryRevision: libRev,
        summary,
        comparisonGroups: reconciled.comparisonGroups,
        relations: reconciled.relations,
        decisions: reconciled.decisions,
        storyGaps: reconciled.storyGaps,
      };
    }

    assertLiveDecisionRevisions(
      { libRev, liveSelRev, liveDecRev },
      {
        expectedLibraryRevision: input.expectedLibraryRevision,
        expectedSelectsRevision: input.expectedSelectsRevision,
        expectedDecisionRevision: input.expectedDecisionRevision,
      },
      '提交过期决策',
    );

    const liveSelects = await reconcileLiveSelects(v, storedSel);
    const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));
    const { byId, confirmedVisionFrameMap } = collectConfirmedEvidence(v);
    const shots = readShots(v);
    const now = Date.now();

    const validateEvidenceIds = (evIds: string[], targetSelect?: SelectItem) => {
      for (const evId of evIds) {
        const led = byId.get(evId);
        if (led) {
          if (led.projectId && led.projectId !== v.id) {
            throw Error(`证据 ${evId} 不属于当前工程 ${v.id}`);
          }
          if (led.state !== 'CONFIRMED') {
            throw Error(`证据 ${evId} 状态为 ${led.state}，必须先经 evidence.ack 确认`);
          }
          if (targetSelect && led.sourceHash !== targetSelect.sourceHash) {
            throw Error(`证据 ${evId} 对应的素材版本已过期`);
          }
          continue;
        }
        const vf = confirmedVisionFrameMap.get(evId);
        if (vf) {
          if (targetSelect && vf.sourceHash !== targetSelect.sourceHash) {
            throw Error(`视觉证据帧 ${evId} 对应的素材版本已过期`);
          }
          continue;
        }
        throw Error(`证据 ${evId} 不存在或未经确认，拒绝引用`);
      }
    };

    const requireSelect = (sid: string) => {
      const s = selectById.get(sid);
      if (!s) throw Error(`精选条目 ${sid} 不存在，请先通过 selects.submit 建立精选`);
      if (s.stale) throw Error(`精选条目 ${sid} 源素材已变更失效，请先重新索引`);
      return s;
    };

    const preservedHumanItems: Array<{ kind: string; id: string; reason: string }> = [];
    const humanLockedPrimarySet = new Set<string>();
    const humanLockedNonPrimarySet = new Set<string>();
    for (const d of storedDec.decisions) {
      if (d.humanLocked || d.humanOverride) {
        if (d.decisionType === 'preferred') humanLockedPrimarySet.add(d.selectId);
        else humanLockedNonPrimarySet.add(d.selectId);
      }
    }
    for (const g of storedDec.comparisonGroups) {
      if (g.humanLocked || g.humanPrimarySelectIds?.length) {
        for (const sid of g.humanPrimarySelectIds ?? []) humanLockedPrimarySet.add(sid);
      }
    }

    // 1. Comparison Groups
    const groupMap = new Map<string, TakeComparisonGroup>();
    if (input.replace) {
      for (const g of storedDec.comparisonGroups) {
        if (g.humanLocked) {
          groupMap.set(g.comparisonGroupId, g);
          preservedHumanItems.push({ kind: 'comparisonGroup', id: g.comparisonGroupId, reason: '人工锁定比较组已保留' });
        }
      }
    } else {
      for (const g of storedDec.comparisonGroups) groupMap.set(g.comparisonGroupId, g);
    }

    const batchGroupIds = new Set<string>();
    for (const g of input.comparisonGroups) {
      const cid = g.comparisonGroupId ?? shortId('cmp', v.id, ...[...g.candidateSelectIds].sort());
      if (batchGroupIds.has(cid)) throw Error(`同一批次存在重复 comparisonGroupId：${cid}`);
      batchGroupIds.add(cid);
      for (const sid of g.candidateSelectIds) requireSelect(sid);
      for (const sid of [...g.primarySelectIds, ...g.alternativeSelectIds, ...g.complementarySelectIds]) {
        if (!g.candidateSelectIds.includes(sid)) {
          throw Error(`比较组 ${cid} 中的 ${sid} 未列在 candidateSelectIds 内`);
        }
      }
      const existing = groupMap.get(cid);
      if (existing?.humanLocked) {
        preservedHumanItems.push({ kind: 'comparisonGroup', id: cid, reason: '人工锁定主选，拒绝被 AI 覆盖' });
        continue;
      }
      const lockedPrimariesInGroup = g.candidateSelectIds.filter((sid) => humanLockedPrimarySet.has(sid));
      let nextPrimary = g.primarySelectIds.filter((sid) => !humanLockedNonPrimarySet.has(sid));
      let nextAlternative = [...g.alternativeSelectIds];
      const nextComplementary = [...g.complementarySelectIds];
      let nextOutcome = g.outcome;
      let nextHumanPrimary: string[] | undefined;
      if (lockedPrimariesInGroup.length > 0) {
        const displaced = nextPrimary.filter((sid) => !lockedPrimariesInGroup.includes(sid));
        nextPrimary = [...lockedPrimariesInGroup];
        nextHumanPrimary = [...lockedPrimariesInGroup];
        nextAlternative = [
          ...new Set([
            ...nextAlternative.filter((sid) => !nextPrimary.includes(sid) && !nextComplementary.includes(sid)),
            ...displaced.filter((sid) => !nextComplementary.includes(sid)),
          ]),
        ];
        if (nextOutcome === 'SINGLE_PRIMARY' && nextAlternative.length > 0) {
          nextOutcome = 'PRIMARY_WITH_ALTERNATIVES';
        }
        preservedHumanItems.push({
          kind: 'comparisonGroup',
          id: cid,
          reason: `比较组候选包含人工锁定主选 (${lockedPrimariesInGroup.join(',')})，已按人工主选统一组内主备关系`,
        });
      }
      groupMap.set(cid, {
        comparisonGroupId: cid,
        eventId: g.eventId,
        title: g.title,
        candidateSelectIds: g.candidateSelectIds,
        outcome: nextOutcome,
        primarySelectIds: nextPrimary,
        alternativeSelectIds: nextAlternative,
        complementarySelectIds: nextComplementary,
        alignments: g.alignments,
        semanticDimensions: g.semanticDimensions,
        summary: g.summary,
        humanLocked: false,
        ...(nextHumanPrimary ? { humanPrimarySelectIds: nextHumanPrimary } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    }

    // 2. Candidate Relations
    const relMap = new Map<string, CandidateRelation>();
    if (input.replace) {
      for (const r of storedDec.relations) {
        if (r.humanLocked) {
          relMap.set(r.relationId, r);
          preservedHumanItems.push({ kind: 'relation', id: r.relationId, reason: '人工锁定关系已保留' });
        }
      }
    } else {
      for (const r of storedDec.relations) relMap.set(r.relationId, r);
    }

    const batchRelIds = new Set<string>();
    for (const r of input.relations) {
      candidateRelationInputSchema.parse(r);
      if (r.origin === 'HUMAN_CONFIRMED') {
        throw Error('MCP 代理禁止伪造 HUMAN_CONFIRMED 关系来源');
      }
      const fromSel = requireSelect(r.fromSelectId);
      const toSel = requireSelect(r.toSelectId);
      validateEvidenceIds(r.evidenceIds);
      const rid = r.relationId ?? shortId('rel', r.fromSelectId, r.toSelectId, r.relationType);
      if (batchRelIds.has(rid)) throw Error(`同一批次存在重复 relationId：${rid}`);
      batchRelIds.add(rid);
      const existing = relMap.get(rid);
      if (existing?.humanLocked) {
        preservedHumanItems.push({ kind: 'relation', id: rid, reason: '人工锁定关系，拒绝覆盖' });
        continue;
      }
      const durationDeltaMs = (fromSel.endMs - fromSel.startMs) - (toSel.endMs - toSel.startMs);
      const protectionConstraints: string[] = [];
      if (fromSel.protectDialogue || toSel.protectDialogue) protectionConstraints.push('对白完整保护');
      if (fromSel.protectAmbience || toSel.protectAmbience) protectionConstraints.push('环境声保护');
      relMap.set(rid, {
        relationId: rid,
        fromSelectId: r.fromSelectId,
        toSelectId: r.toSelectId,
        fromRange: r.fromRange ?? { startMs: fromSel.startMs, endMs: fromSel.endMs },
        toRange: r.toRange ?? { startMs: toSel.startMs, endMs: toSel.endMs },
        relationType: r.relationType,
        directional: r.directional,
        origin: r.origin,
        basis: r.basis,
        tradeoff: r.tradeoff,
        durationDeltaMs,
        protectionConstraints,
        hasEnoughHandles: toSel.availableHeadMs >= 200 && toSel.availableTailMs >= 200,
        evidenceIds: r.evidenceIds,
        sourceVersion: `${fromSel.sourceHash}:${toSel.sourceHash}`,
        needsHumanReview: r.needsHumanReview,
        needsExtraEvidence: r.needsExtraEvidence,
        validity: 'valid',
        humanLocked: false,
        updatedAt: now,
      });
    }

    // 3. Structured Decisions
    const decMap = new Map<string, StructuredShotDecision>();
    if (input.replace) {
      for (const d of storedDec.decisions) {
        if (d.humanLocked || d.humanOverride) {
          decMap.set(d.decisionId, d);
          preservedHumanItems.push({ kind: 'decision', id: d.decisionId, reason: '人工决策/锁定在 replace 中受保护' });
        }
      }
    } else {
      for (const d of storedDec.decisions) decMap.set(d.decisionId, d);
    }

    const batchDecIds = new Set<string>();
    const batchSelectDecs = new Set<string>();
    for (const d of input.decisions) {
      const sel = requireSelect(d.selectId);
      for (const relSid of d.relatedSelectIds) requireSelect(relSid);
      for (const alt of d.alternatives) requireSelect(alt.selectId);
      validateEvidenceIds(d.evidenceIds, sel);

      if (d.claimAudioVerified && sel.audioVerified === false) {
        throw Error(`精选 ${sel.selectId} 含音轨但未完成 audio_snippet 确认，禁止提交音频已确认结论`);
      }
      if ((d.requireVerified || d.claimFullAction) && sel.verificationState !== 'VERIFIED') {
        throw Error(
          `精选 ${sel.selectId} 当前证据状态为 ${sel.verificationState}（${sel.visualInspectionMode ?? 'none'}），不能提交完整动作/已验证决策；请补充 evidence.motion`,
        );
      }

      const did = d.decisionId ?? shortId('dec', v.id, d.selectId);
      if (batchDecIds.has(did)) throw Error(`同一批次存在重复 decisionId：${did}`);
      if (batchSelectDecs.has(d.selectId)) throw Error(`同一批次对同一 selectId 提交了重复决策：${d.selectId}`);
      batchDecIds.add(did);
      batchSelectDecs.add(d.selectId);

      const existing = decMap.get(did) ?? [...decMap.values()].find((x) => x.selectId === d.selectId);
      if (existing && (existing.humanLocked || existing.humanOverride)) {
        preservedHumanItems.push({ kind: 'decision', id: existing.decisionId, reason: '人工已锁定或覆写该决策，拒绝被 AI 覆盖' });
        continue;
      }
      if (existing && existing.decisionId !== did) {
        throw Error(`决策身份冲突：selectId ${d.selectId} 已绑定决策 ${existing.decisionId}，不能改绑为 ${did}`);
      }
      if (sel.humanLocked && sel.humanDecision === 'exclude' && d.decisionType === 'preferred') {
        preservedHumanItems.push({ kind: 'select', id: sel.selectId, reason: '人工已锁定排除该素材，不能设为 AI 主选' });
        continue;
      }
      let effectiveDecisionType = d.decisionType;
      for (const grp of groupMap.values()) {
        const grpLockedPrimaries = grp.humanPrimarySelectIds?.length
          ? grp.humanPrimarySelectIds
          : grp.humanLocked
            ? grp.primarySelectIds
            : [];
        if (
          (grp.humanLocked || grp.humanPrimarySelectIds?.length) &&
          grpLockedPrimaries.length &&
          grp.candidateSelectIds.includes(sel.selectId) &&
          !grpLockedPrimaries.includes(sel.selectId) &&
          effectiveDecisionType === 'preferred'
        ) {
          effectiveDecisionType = 'alternative';
          preservedHumanItems.push({
            kind: 'comparisonGroup',
            id: grp.comparisonGroupId,
            reason: `比较组 ${grp.comparisonGroupId} 已由人工锁定主选，${sel.selectId} 降为备选`,
          });
        }
      }

      const missingEvidence = buildMissingEvidenceForSelect(sel);
      const factLevel: FactLevel =
        sel.verificationState === 'VERIFIED'
          ? 'AGENT_INFERENCE'
          : sel.verificationState === 'SAMPLED'
            ? 'SAMPLED'
            : 'UNVERIFIED';
      const validity: StructuredShotDecision['validity'] =
        sel.verificationState === 'VERIFIED' ? 'valid' : 'degraded_sampled';
      const evIds = d.evidenceIds.length ? d.evidenceIds : sel.evidenceIds;
      const evRefs = buildEvidenceRefSummary(evIds, byId, confirmedVisionFrameMap);
      const uncertainties = [...d.uncertainties];
      if (sel.verificationState === 'SAMPLED') {
        uncertainties.push('仅依据抽样视觉证据，动作完整性待连续片段确认');
      } else if (sel.verificationState === 'UNVERIFIED') {
        uncertainties.push('缺少完整视觉/音频确认，当前仅作待复核建议');
      }

      const alternatives = d.alternatives.map((alt) => {
        const altSel = selectById.get(alt.selectId)!;
        return {
          ...alt,
          durationDeltaMs: (sel.endMs - sel.startMs) - (altSel.endMs - altSel.startMs),
        };
      });

      decMap.set(did, {
        decisionId: did,
        projectId: v.id,
        comparisonGroupId: d.comparisonGroupId,
        eventId: d.eventId,
        selectId: d.selectId,
        relatedSelectIds: d.relatedSelectIds,
        decisionType: effectiveDecisionType,
        recommendedRole: d.recommendedRole,
        reasonCodes: d.reasonCodes,
        reasonSummary: d.reasonSummary,
        evidenceRefs: evRefs,
        sourceHash: sel.sourceHash,
        sourceRanges: [{ startMs: sel.startMs, endMs: sel.endMs }],
        visualInspectionMode: sel.visualInspectionMode ?? 'none',
        audioCoverage: sel.audioVerified === 'not_applicable' ? 'not_applicable' : (sel.audioCoverageRatio ?? 0),
        factLevel,
        confidence: d.confidence,
        uncertainties: [...new Set(uncertainties)],
        tradeoffs: d.tradeoffs,
        missingEvidence,
        alternatives,
        decisionSource: 'external_agent',
        humanLocked: false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        revision: shortId('ditem', did, now, d.reasonSummary),
        validity,
      });
    }

    // 4. Story Gaps & Continuity Checks
    const gapMap = new Map<string, StoryGapRecord>();
    if (!input.replace) {
      for (const g of storedDec.storyGaps) {
        if (g.origin !== 'TECHNICAL_OBSERVATION') gapMap.set(g.gapId, g);
      }
    }
    for (const g of input.storyGaps) {
      for (const sid of g.affectedSelectIds) requireSelect(sid);
      const gid = g.gapId ?? shortId('gap', v.id, g.gapType, g.eventId ?? 'all', g.description);
      gapMap.set(gid, {
        gapId: gid,
        eventId: g.eventId,
        gapType: g.gapType,
        origin: 'AGENT_INFERENCE',
        description: g.description,
        affectedSelectIds: g.affectedSelectIds,
        suggestedNextOp: g.suggestedNextOp,
        resolved: g.resolved,
        updatedAt: now,
      });
    }

    const continuityList: NarrativeContinuityNote[] = input.replace ? [] : [...storedDec.continuityChecks];
    for (const c of input.continuityChecks) {
      requireSelect(c.fromSelectId);
      requireSelect(c.toSelectId);
      validateEvidenceIds(c.evidenceIds);
      const idx = continuityList.findIndex(
        (x) => x.fromSelectId === c.fromSelectId && x.toSelectId === c.toSelectId && x.code === c.code,
      );
      const nextNote: NarrativeContinuityNote = {
        fromSelectId: c.fromSelectId,
        toSelectId: c.toSelectId,
        dimension: c.dimension,
        origin: 'AGENT_INFERENCE',
        severity: c.intentionalBreak ? 'INTENTIONAL' : c.severity,
        code: c.code,
        message: c.message,
        ...(c.intentionalBreak ? { intentionalBreak: { allowed: true, reason: c.intentionalBreak.reason, source: 'agent' } } : {}),
        evidenceIds: c.evidenceIds,
      };
      if (idx >= 0) continuityList[idx] = nextNote;
      else continuityList.push(nextNote);
    }

    for (const grp of groupMap.values()) {
      const grpDecs = [...decMap.values()].filter(
        (d) =>
          grp.candidateSelectIds.includes(d.selectId) &&
          (d.comparisonGroupId === grp.comparisonGroupId || !d.comparisonGroupId),
      );
      if (grp.humanLocked || grp.humanPrimarySelectIds?.length) {
        for (const d of grpDecs) {
          if (
            !d.humanLocked &&
            !d.humanOverride &&
            d.decisionType === 'preferred' &&
            !grp.primarySelectIds.includes(d.selectId)
          ) {
            decMap.set(d.decisionId, { ...d, decisionType: 'alternative', updatedAt: now });
          }
        }
      }
      let primaries = [...grp.primarySelectIds];
      let alts = [...grp.alternativeSelectIds];
      let comps = [...grp.complementarySelectIds];
      let changedGroup = false;
      for (const d of decMap.values()) {
        if (!grp.candidateSelectIds.includes(d.selectId)) continue;
        if (d.comparisonGroupId !== grp.comparisonGroupId && !(d.humanLocked && d.decisionType === 'preferred')) {
          continue;
        }
        const curDec = decMap.get(d.decisionId) ?? d;
        if (curDec.decisionType !== 'preferred' && primaries.includes(curDec.selectId)) {
          primaries = primaries.filter((id) => id !== curDec.selectId);
          if (
            (curDec.decisionType === 'alternative' ||
              curDec.decisionType === 'fallback' ||
              curDec.decisionType === 'replacement') &&
            !alts.includes(curDec.selectId) &&
            !comps.includes(curDec.selectId)
          ) {
            alts.push(curDec.selectId);
          } else if (curDec.decisionType === 'complementary' && !comps.includes(curDec.selectId)) {
            comps.push(curDec.selectId);
            alts = alts.filter((id) => id !== curDec.selectId);
          }
          changedGroup = true;
        } else if (
          curDec.decisionType === 'preferred' &&
          curDec.humanLocked &&
          !primaries.includes(curDec.selectId)
        ) {
          primaries.push(curDec.selectId);
          alts = alts.filter((id) => id !== curDec.selectId);
          comps = comps.filter((id) => id !== curDec.selectId);
          changedGroup = true;
        }
      }
      if (changedGroup) {
        const nextOutcome =
          primaries.length === 0 &&
          (grp.outcome === 'SINGLE_PRIMARY' || grp.outcome === 'PRIMARY_WITH_ALTERNATIVES')
            ? 'INSUFFICIENT_EVIDENCE'
            : grp.outcome;
        groupMap.set(grp.comparisonGroupId, {
          ...grp,
          primarySelectIds: [...new Set(primaries)],
          alternativeSelectIds: [...new Set(alts)],
          complementarySelectIds: [...new Set(comps)],
          outcome: nextOutcome,
          updatedAt: now,
        });
      }
    }

    const nextDecisions = [...decMap.values()];
    const nextGroups = [...groupMap.values()];
    const nextRelations = [...relMap.values()];
    const nextManifest: DecisionsManifest = {
      ...storedDec,
      libraryRevision: libRev,
      selectsRevision: liveSelRev,
      evidenceRevision: evRev,
      sourceRevision: srcState.sourceRevision,
      events: storedDec.events,
      comparisonGroups: nextGroups,
      relations: nextRelations,
      decisions: nextDecisions,
      storyGaps: [...gapMap.values()],
      continuityChecks: continuityList,
      updatedAt: now,
      revision: shortId('decrev', storedDec.revision, libRev, liveSelRev, evRev, srcState.sourceRevision, nextDecisions, nextGroups, nextRelations),
    };

    const reconciled = reconcileDecisionsLive(
      v,
      nextManifest,
      liveSelects,
      shots,
      byId,
      confirmedVisionFrameMap,
      libRev,
      liveSelRev,
    );
    v.put(DECISIONS_KEY, reconciled);

    const summary = summarizeDecisions(reconciled);
    const response = {
      duplicate: false,
      timelineUntouched: true,
      decisionRevision: reconciled.revision,
      selectsRevision: liveSelRev,
      libraryRevision: libRev,
      preservedHumanItems,
      summary,
      comparisonGroups: reconciled.comparisonGroups,
      relations: reconciled.relations,
      decisions: reconciled.decisions,
      storyGaps: reconciled.storyGaps,
    };
    if (input.idempotencyKey) {
      idemMap[input.idempotencyKey] = { payloadHash: reqHash, result: response };
      v.put(DECISIONS_IDEM_KEY, idemMap);
    }
    return response;
  });
}

export async function listEvents(
  v: Vault,
  opts: {
    organizationMode?: NarrativeOrganizationMode;
    offset?: number;
    limit?: number;
    knownRevision?: string;
  } = {},
) {
  const {
    libRev,
    evRev,
    srcState,
    liveSelRev,
    storedDec,
    liveDecRev: liveRev,
    byId,
    confirmedVisionFrameMap,
    liveSelects,
  } = await loadLiveDecisionsContext(v);
  const liveKey = `${liveRev}:${liveSelRev}:${libRev}:${evRev}:${srcState.sourceRevision}`;
  if (
    opts.knownRevision &&
    !srcState.invalid.size &&
    (opts.knownRevision === liveRev || opts.knownRevision === liveKey)
  ) {
    return {
      mode: 'EVENTS' as const,
      projectId: v.id,
      decisionRevision: liveRev,
      selectsRevision: liveSelRev,
      timelineUntouched: true,
      unchanged: true,
    };
  }
  const reconciled = reconcileDecisionsLive(
    v,
    storedDec,
    liveSelects,
    readShots(v),
    byId,
    confirmedVisionFrameMap,
    libRev,
    liveSelRev,
  );

  const ordered = [...reconciled.events].sort((a, b) => {
    if (opts.organizationMode === 'chronological') {
      return a.chronologicalOrder - b.chronologicalOrder || a.eventId.localeCompare(b.eventId);
    }
    const orderA = a.humanOrder ?? a.narrativeOrder;
    const orderB = b.humanOrder ?? b.narrativeOrder;
    return orderA - orderB || a.chronologicalOrder - b.chronologicalOrder;
  });

  const offset = Math.max(0, opts.offset ?? 0);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 50));
  const paged = ordered.slice(offset, offset + limit).map((e) => ({
    ...e,
    gapCount: reconciled.storyGaps.filter((g) => g.eventId === e.eventId && !g.resolved).length,
  }));

  return {
    mode: 'EVENTS' as const,
    projectId: v.id,
    decisionRevision: liveRev,
    selectsRevision: liveSelRev,
    libraryRevision: libRev,
    timelineUntouched: true,
    organizationMode: opts.organizationMode ?? reconciled.organizationMode,
    total: ordered.length,
    offset,
    returned: paged.length,
    events: paged,
  };
}

export async function getEventDetail(v: Vault, eventId: string) {
  const {
    libRev,
    liveSelRev,
    storedDec,
    liveDecRev,
    byId,
    confirmedVisionFrameMap,
    liveSelects,
  } = await loadLiveDecisionsContext(v);
  const reconciled = reconcileDecisionsLive(
    v,
    storedDec,
    liveSelects,
    readShots(v),
    byId,
    confirmedVisionFrameMap,
    libRev,
    liveSelRev,
  );
  const ev = reconciled.events.find((e) => e.eventId === eventId);
  if (!ev) throw Error('事件不存在：' + eventId);
  const idSet = new Set(ev.selectIds);
  return {
    mode: 'EVENT_DETAIL' as const,
    projectId: v.id,
    decisionRevision: liveDecRev,
    selectsRevision: liveSelRev,
    timelineUntouched: true,
    event: ev,
    selects: liveSelects.filter((s) => idSet.has(s.selectId)),
    comparisonGroups: reconciled.comparisonGroups.filter((g) => g.eventId === ev.eventId || ev.comparisonGroupIds.includes(g.comparisonGroupId)),
    decisions: reconciled.decisions.filter((d) => d.eventId === ev.eventId || idSet.has(d.selectId)),
    relations: reconciled.relations.filter((r) => idSet.has(r.fromSelectId) || idSet.has(r.toSelectId)),
    storyGaps: reconciled.storyGaps.filter((g) => g.eventId === ev.eventId),
    continuityChecks: reconciled.continuityChecks.filter((c) => idSet.has(c.fromSelectId) && idSet.has(c.toSelectId)),
  };
}

export async function submitEventsBatch(v: Vault, rawInput: unknown) {
  const input = eventsSubmitInputSchema.parse(rawInput);
  return v.lock(async () => {
    const libRev = libraryRevision(v);
    const storedSel = readStoredManifest(v);
    const evRev = evidenceStateRevision(v);
    const srcState = await inspectLiveSourceState(v, storedSel);
    const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
    const storedDec = readStoredDecisions(v, libRev, liveSelRev);
    const liveDecRev = computeLiveDecisionRevision(storedDec, libRev, liveSelRev, evRev, srcState.sourceRevision);
    const reqHash = digest(input);
    const idemMap = v.get<Record<string, { payloadHash: string; result: Record<string, unknown> }>>(
      DECISIONS_IDEM_KEY,
      {},
    );
    const idemKey = input.idempotencyKey ? `evt:${input.idempotencyKey}` : undefined;
    if (idemKey && idemMap[idemKey]) {
      const prior = idemMap[idemKey];
      if (prior.payloadHash !== reqHash) {
        throw Error(`幂等键 ${input.idempotencyKey} 已存在但载荷不同，拒绝覆盖`);
      }
      const { byId, confirmedVisionFrameMap, coverage } = collectConfirmedEvidence(v);
      const liveSelects = reconcileSelectItems(v, storedSel, srcState.invalid, coverage, srcState.sourceStats);
      const reconciled = reconcileDecisionsLive(
        v,
        storedDec,
        liveSelects,
        readShots(v),
        byId,
        confirmedVisionFrameMap,
        libRev,
        liveSelRev,
      );
      return {
        ...prior.result,
        duplicate: true,
        decisionRevision: liveDecRev,
        selectsRevision: liveSelRev,
        libraryRevision: libRev,
        staleSnapshot:
          prior.result.decisionRevision !== liveDecRev ||
          prior.result.selectsRevision !== liveSelRev ||
          prior.result.libraryRevision !== libRev,
        currentDecisionRevision: liveDecRev,
        currentSelectsRevision: liveSelRev,
        currentLibraryRevision: libRev,
        events: reconciled.events,
        storyGaps: reconciled.storyGaps,
      };
    }

    assertLiveDecisionRevisions(
      { libRev, liveSelRev, liveDecRev },
      {
        expectedLibraryRevision: input.expectedLibraryRevision,
        expectedSelectsRevision: input.expectedSelectsRevision,
        expectedDecisionRevision: input.expectedDecisionRevision,
      },
      '提交过期事件',
    );

    const liveSelects = await reconcileLiveSelects(v, storedSel);
    const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));
    const shots = readShots(v);
    const shotById = new Map(shots.map((s) => [s.shotId, s]));
    const now = Date.now();

    const baseEvents = storedDec.events.length
      ? storedDec.events
      : synthesizeCompatibilityManifest(v, liveSelects, libRev, storedSel.revision, shots).events;
    const eventMap = new Map<string, NarrativeEvent>();
    const preservedHumanEvents: string[] = [];
    if (input.replace) {
      for (const ev of baseEvents) {
        if (ev.humanLocked) {
          eventMap.set(ev.eventId, ev);
          preservedHumanEvents.push(ev.eventId);
        }
      }
    } else {
      for (const ev of baseEvents) eventMap.set(ev.eventId, ev);
    }

    const batchIds = new Set<string>();
    const assignments = new Map<string, { eventGroup: string; eventOrder?: number }>();
    const lockedSelectOwners = new Map<string, string>();
    for (const ev of eventMap.values()) {
      if (!ev.humanLocked) continue;
      for (const sid of [...ev.selectIds, ...ev.audioSelectIds]) {
        lockedSelectOwners.set(sid, ev.eventId);
      }
    }

    const tempEvents: NarrativeEvent[] = [];
    for (let idx = 0; idx < input.events.length; idx++) {
      const e = input.events[idx];
      for (const sid of [...e.selectIds, ...e.audioSelectIds]) {
        const s = selectById.get(sid);
        if (!s) throw Error(`精选条目 ${sid} 不存在`);
        if (s.stale) throw Error(`精选条目 ${sid} 源素材已变更失效`);
      }
      const eid = e.eventId ?? shortId('evt', v.id, e.name, ...e.selectIds);
      if (batchIds.has(eid)) throw Error(`同一批次存在重复 eventId：${eid}`);
      batchIds.add(eid);

      const existing = eventMap.get(eid);
      if (existing?.humanLocked) {
        if (!preservedHumanEvents.includes(eid)) preservedHumanEvents.push(eid);
        continue;
      }

      // Protect selectIds/audioSelectIds already owned by a humanLocked event from being stolen/re-grouped by AI.
      const allowedSelects: string[] = [];
      for (const sid of [...new Set(e.selectIds)]) {
        const owner = lockedSelectOwners.get(sid);
        if (owner && owner !== eid) {
          if (!preservedHumanEvents.includes(owner)) preservedHumanEvents.push(owner);
        } else {
          allowedSelects.push(sid);
        }
      }
      const allowedAudio: string[] = [];
      for (const sid of [...new Set(e.audioSelectIds)]) {
        const owner = lockedSelectOwners.get(sid);
        if (owner && owner !== eid) {
          if (!preservedHumanEvents.includes(owner)) preservedHumanEvents.push(owner);
        } else {
          allowedAudio.push(sid);
        }
      }
      if (!existing && !allowedSelects.length && !allowedAudio.length) {
        continue;
      }

      const relShots = allowedSelects
        .map((sid) => {
          const sel = selectById.get(sid);
          return sel?.shotId ? shotById.get(sel.shotId) : undefined;
        })
        .filter((x): x is ShotRecord => Boolean(x));
      const timeInfo = deriveReliability(relShots);
      if (e.timeReliabilityOverride) {
        timeInfo.timeReliability = e.timeReliabilityOverride;
      }
      if (e.deviceNotes?.length) {
        timeInfo.deviceNotes = [...new Set([...(timeInfo.deviceNotes ?? []), ...e.deviceNotes])];
      }

      const evObj: NarrativeEvent = {
        eventId: eid,
        name: e.name,
        summary: e.summary,
        chronologicalOrder: idx,
        captureTimeInfo: timeInfo,
        humanOrder: existing?.humanOrder,
        narrativeOrder: e.narrativeOrder ?? idx,
        narrativeRole: e.narrativeRole,
        organizationMode: e.organizationMode ?? input.organizationMode ?? 'chronological',
        selectIds: allowedSelects,
        comparisonGroupIds: [...new Set(e.comparisonGroupIds)],
        audioSelectIds: allowedAudio,
        humanLocked: false,
        humanNote: existing?.humanNote,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      eventMap.set(eid, evObj);
      tempEvents.push(evObj);

      for (const sid of [...evObj.selectIds, ...evObj.audioSelectIds]) {
        assignments.set(sid, { eventGroup: evObj.name, eventOrder: evObj.humanOrder ?? evObj.narrativeOrder });
      }
    }

    // Remove reassigned selectIds/audioSelectIds from older non-locked events not in this batch, and prune empty ones.
    const claimedSelects = new Set<string>();
    for (const evObj of tempEvents) {
      for (const sid of evObj.selectIds) claimedSelects.add(sid);
      for (const sid of evObj.audioSelectIds) claimedSelects.add(sid);
    }
    for (const [eid, ev] of eventMap) {
      if (batchIds.has(eid) || ev.humanLocked) continue;
      const remaining = ev.selectIds.filter((sid) => !claimedSelects.has(sid));
      const remainingAudio = ev.audioSelectIds.filter((sid) => !claimedSelects.has(sid));
      if (remaining.length !== ev.selectIds.length || remainingAudio.length !== ev.audioSelectIds.length) {
        if (!remaining.length && !remainingAudio.length) {
          eventMap.delete(eid);
        } else {
          eventMap.set(eid, { ...ev, selectIds: remaining, audioSelectIds: remainingAudio });
        }
      }
    }

    // Recompute independent chronologicalOrder from real earliestCaptureTime (unknown stays at end in creation order)
    const allEvents = [...eventMap.values()];
    const chronoSorted = [...allEvents].sort((a, b) => {
      const ta = a.captureTimeInfo.earliestCaptureTime;
      const tb = b.captureTimeInfo.earliestCaptureTime;
      if (ta && tb) return ta.localeCompare(tb);
      if (ta) return -1;
      if (tb) return 1;
      return a.createdAt - b.createdAt;
    });
    const chronoRank = new Map(chronoSorted.map((e, i) => [e.eventId, i]));
    const finalizedEvents = allEvents.map((e) => ({
      ...e,
      chronologicalOrder: chronoRank.get(e.eventId) ?? e.chronologicalOrder,
    }));

    syncSelectEventAssignmentsLocked(v, assignments, now, false, srcState.sourceRevision);
    const afterSyncSel = readStoredManifest(v);
    const nextSelRev = computeLiveSelectsRevision(afterSyncSel, libRev, evRev, srcState.sourceRevision);
    const { byId, confirmedVisionFrameMap } = collectConfirmedEvidence(v);
    const nextManifest: DecisionsManifest = {
      ...storedDec,
      libraryRevision: libRev,
      selectsRevision: nextSelRev,
      evidenceRevision: evRev,
      sourceRevision: srcState.sourceRevision,
      organizationMode: input.organizationMode ?? storedDec.organizationMode,
      events: finalizedEvents,
      updatedAt: now,
      revision: shortId('decrev', storedDec.revision, libRev, nextSelRev, evRev, srcState.sourceRevision, finalizedEvents),
    };
    const reconciled = reconcileDecisionsLive(
      v,
      nextManifest,
      liveSelects,
      shots,
      byId,
      confirmedVisionFrameMap,
      libRev,
      nextSelRev,
    );
    v.put(DECISIONS_KEY, reconciled);

    const response = {
      duplicate: false,
      timelineUntouched: true,
      decisionRevision: reconciled.revision,
      selectsRevision: nextSelRev,
      libraryRevision: libRev,
      preservedHumanEvents,
      events: reconciled.events,
      storyGaps: reconciled.storyGaps,
    };
    if (idemKey) {
      idemMap[idemKey] = { payloadHash: reqHash, result: response };
      v.put(DECISIONS_IDEM_KEY, idemMap);
    }
    return response;
  });
}

export async function validateSelectsSequence(
  v: Vault,
  opts: {
    selectIds?: string[];
    eventId?: string;
    intentionalBreaks?: Array<{ fromId: string; toId: string; reason: string; source?: 'agent' | 'human' }>;
  },
) {
  const {
    libRev,
    liveSelRev,
    storedDec,
    byId,
    confirmedVisionFrameMap,
    liveSelects,
  } = await loadLiveDecisionsContext(v);
  const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));
  const shots = readShots(v);
  const shotById = new Map(shots.map((s) => [s.shotId, s]));
  const reconciledDec = reconcileDecisionsLive(
    v,
    storedDec,
    liveSelects,
    shots,
    byId,
    confirmedVisionFrameMap,
    libRev,
    liveSelRev,
  );

  let ids = opts.selectIds ?? [];
  if (!ids.length && opts.eventId) {
    const ev = reconciledDec.events.find((e) => e.eventId === opts.eventId);
    if (!ev) throw Error('事件不存在：' + opts.eventId);
    ids = ev.selectIds;
  }
  if (!ids.length) throw Error('请提供 selectIds 或 eventId');

  const findings: NarrativeContinuityNote[] = [];
  const missingSelectIds: string[] = [];
  const breakMap = new Map<string, { reason: string; source: 'agent' | 'human' }>();
  for (const br of opts.intentionalBreaks ?? []) {
    breakMap.set(`${br.fromId}|${br.toId}`, { reason: br.reason, source: br.source ?? 'agent' });
  }

  for (let i = 0; i < ids.length; i++) {
    const cur = selectById.get(ids[i]);
    if (!cur) {
      missingSelectIds.push(ids[i]);
      continue;
    }
    if (cur.audioVerified === false) {
      findings.push({
        fromSelectId: cur.selectId,
        toSelectId: cur.selectId,
        dimension: 'sound',
        origin: 'TECHNICAL_OBSERVATION',
        severity: 'WARNING',
        code: 'UNHEARD_AUDIO',
        message: `${cur.sourcePath} [${cur.startMs}-${cur.endMs}ms] 含音轨但尚未听取 audio_snippet 证据`,
        evidenceIds: cur.evidenceIds,
      });
    }
    const assetLines = transcripts(v, cur.assetId);
    const partialDialogue = assetLines.some(
      (l) => l.startMs < cur.endMs && l.endMs > cur.startMs && (l.startMs < cur.startMs || l.endMs > cur.endMs),
    );
    if (partialDialogue && !cur.protectDialogue) {
      findings.push({
        fromSelectId: cur.selectId,
        toSelectId: cur.selectId,
        dimension: 'sound',
        origin: 'TECHNICAL_OBSERVATION',
        severity: 'WARNING',
        code: 'DIALOGUE_TRUNCATED',
        message: `精选区间 [${cur.startMs}-${cur.endMs}ms] 与转写对白句段边界交叉且未开启 protectDialogue`,
        evidenceIds: cur.evidenceIds,
      });
    }

    if (i > 0) {
      const prev = selectById.get(ids[i - 1]);
      if (!prev) continue;
      const br = breakMap.get(`${prev.selectId}|${cur.selectId}`);
      if (prev.sourceHash === cur.sourceHash && prev.startMs === cur.startMs && prev.endMs === cur.endMs) {
        findings.push({
          fromSelectId: prev.selectId,
          toSelectId: cur.selectId,
          dimension: 'emotion_narrative',
          origin: br ? (br.source === 'human' ? 'HUMAN_CONFIRMED' : 'AGENT_INFERENCE') : 'TECHNICAL_OBSERVATION',
          severity: br ? 'INTENTIONAL' : 'WARNING',
          code: 'DUPLICATE_ADJACENT',
          message: br ? `保留有意重复对照（${br.reason}）` : '相邻精选引用相同素材相同区间',
          ...(br ? { intentionalBreak: { allowed: true, reason: br.reason, source: br.source } } : {}),
          evidenceIds: [],
        });
      }

      const prevShot = prev.shotId ? shotById.get(prev.shotId) : undefined;
      const curShot = cur.shotId ? shotById.get(cur.shotId) : undefined;
      if (prevShot && curShot) {
        const transFindings = evaluateTransitionContinuity(prevShot, curShot, {
          fromRange: { startMs: prev.startMs, endMs: prev.endMs },
          toRange: { startMs: cur.startMs, endMs: cur.endMs },
          toStyle: br ? { allowContinuityBreak: true, continuityBreakReason: br.reason } : undefined,
        });
        for (const tf of transFindings) {
          findings.push({
            fromSelectId: prev.selectId,
            toSelectId: cur.selectId,
            dimension: tf.code === 'AUDIO_MISMATCH' ? 'sound' : tf.code === 'ACTION_TRUNCATED' ? 'action' : 'spatial',
            origin: br ? (br.source === 'human' ? 'HUMAN_CONFIRMED' : 'AGENT_INFERENCE') : 'TECHNICAL_OBSERVATION',
            severity: tf.severity,
            code: tf.code,
            message: tf.message,
            ...(br && tf.severity === 'INTENTIONAL'
              ? { intentionalBreak: { allowed: true, reason: br.reason, source: br.source } }
              : {}),
            evidenceIds: [],
          });
        }
      }

      // Check J/L cut handle availability when adjacent shots both have audio
      if (prev.audioVerified !== 'not_applicable' && cur.audioVerified !== 'not_applicable') {
        const hasAudioHandle = prev.availableTailMs >= 300 || cur.availableHeadMs >= 300;
        if (hasAudioHandle) {
          findings.push({
            fromSelectId: prev.selectId,
            toSelectId: cur.selectId,
            dimension: 'sound',
            origin: 'TECHNICAL_OBSERVATION',
            severity: 'SUGGESTION',
            code: 'JL_CUT_HANDLE_AVAILABLE',
            message: `前后片段具备可用余量（前尾 +${prev.availableTailMs}ms / 后头 -${cur.availableHeadMs}ms），支持 J/L-Cut 声桥过渡`,
            evidenceIds: [],
          });
        }
      }
    }
  }

  return {
    valid: missingSelectIds.length === 0 && !findings.some((f) => f.severity === 'WARNING'),
    missingSelectIds,
    findings,
  };
}

export async function updateDecisionsByHuman(v: Vault, rawInput: unknown) {
  const input = decisionsHumanUpdateInputSchema.parse(rawInput);
  return v.lock(async () => {
    const libRev = libraryRevision(v);
    const storedSel = readStoredManifest(v);
    const evRev = evidenceStateRevision(v);
    const srcState = await inspectLiveSourceState(v, storedSel);
    const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
    const storedDec = readStoredDecisions(v, libRev, liveSelRev);
    const liveDecRev = computeLiveDecisionRevision(storedDec, libRev, liveSelRev, evRev, srcState.sourceRevision);
    const liveSelects = await reconcileLiveSelects(v, storedSel);
    const shots = readShots(v);
    const { byId, confirmedVisionFrameMap } = collectConfirmedEvidence(v);
    const effective =
      storedDec.events.length || storedDec.comparisonGroups.length || storedDec.decisions.length
        ? storedDec
        : synthesizeCompatibilityManifest(v, liveSelects, libRev, storedSel.revision, shots);

    assertLiveDecisionRevisions(
      { libRev, liveSelRev, liveDecRev },
      {
        expectedSelectsRevision: input.expectedSelectsRevision,
        expectedDecisionRevision: input.expectedDecisionRevision,
      },
      '人工更新决策',
    );

    const now = Date.now();
    const prefs = readStoredPreferences(v);
    const corrections = [...prefs.corrections];
    const rules = [...prefs.rules];
    let nextManifest: DecisionsManifest = { ...effective, updatedAt: now };

    const recordCorrection = (
      targetType: HumanCorrectionRecord['targetType'],
      targetId: string,
      beforeDecision: string,
      afterDecision: string,
    ) => {
      corrections.push({
        correctionId: shortId('cor', v.id, targetId, now),
        targetType,
        targetId,
        beforeDecision,
        afterDecision,
        scope: input.preferenceScope ?? 'item',
        timestamp: now,
        reason: input.reason,
        manifestRevision: effective.revision,
        source: 'human',
        allowPreferenceSuggestion: Boolean(input.allowPreferenceSuggestion),
      });
    };

    const upsertHumanDecisionForSelect = (
      sel: SelectItem,
      nextType: DecisionType,
      unlock: boolean,
      reason?: string,
      groupId?: string,
    ) => {
      const idx = nextManifest.decisions.findIndex((d) => d.selectId === sel.selectId);
      if (idx >= 0) {
        const cur = nextManifest.decisions[idx];
        recordCorrection('decision', cur.decisionId, cur.decisionType, unlock ? 'unset' : nextType);
        const list = [...nextManifest.decisions];
        list[idx] = {
          ...cur,
          decisionType: nextType,
          humanLocked: !unlock,
          humanOverride: unlock
            ? undefined
            : { decision: nextType, reason, updatedAt: now, actor: 'human' },
          decisionSource: unlock ? 'external_agent' : 'human',
          factLevel: unlock ? cur.factLevel : 'HUMAN_CONFIRMED',
          updatedAt: now,
        };
        nextManifest.decisions = list;
      } else if (!unlock) {
        const did = shortId('dec', v.id, sel.selectId);
        recordCorrection('decision', did, 'none', nextType);
        nextManifest.decisions = [
          ...nextManifest.decisions,
          {
            decisionId: did,
            projectId: v.id,
            comparisonGroupId: groupId ?? input.comparisonGroupId,
            eventId: input.eventId,
            selectId: sel.selectId,
            relatedSelectIds: [],
            decisionType: nextType,
            recommendedRole: input.narrativeRole ?? 'UNKNOWN',
            reasonCodes: ['HUMAN_SELECTED'],
            reasonSummary: reason || '人工直接指定决策',
            evidenceRefs: buildEvidenceRefSummary(sel.evidenceIds, byId, confirmedVisionFrameMap),
            sourceHash: sel.sourceHash,
            sourceRanges: [{ startMs: sel.startMs, endMs: sel.endMs }],
            visualInspectionMode: sel.visualInspectionMode ?? 'none',
            audioCoverage: sel.audioVerified === 'not_applicable' ? 'not_applicable' : (sel.audioCoverageRatio ?? 0),
            factLevel: 'HUMAN_CONFIRMED',
            uncertainties: [],
            tradeoffs: [],
            missingEvidence: buildMissingEvidenceForSelect(sel),
            alternatives: [],
            decisionSource: 'human',
            humanOverride: { decision: nextType, reason, updatedAt: now, actor: 'human' },
            humanLocked: true,
            createdAt: now,
            updatedAt: now,
            revision: shortId('ditem', did, now),
            validity: sel.stale ? 'invalidated_source_changed' : 'valid',
          },
        ];
      }
    };

    const syncComparisonGroupsForSelect = (
      sid: string,
      nextType: DecisionType,
      unlock: boolean,
      targetGroupId?: string,
    ) => {
      nextManifest.comparisonGroups = nextManifest.comparisonGroups.map((grp) => {
        if (targetGroupId && grp.comparisonGroupId !== targetGroupId) return grp;
        if (!grp.candidateSelectIds.includes(sid)) return grp;
        if (unlock) {
          const nextHumanPrimary = grp.humanPrimarySelectIds?.filter((id) => id !== sid);
          return {
            ...grp,
            humanPrimarySelectIds: nextHumanPrimary?.length ? nextHumanPrimary : undefined,
            humanLocked: Boolean(nextHumanPrimary?.length),
            updatedAt: now,
          };
        }
        if (nextType === 'preferred') {
          const demoted = grp.primarySelectIds.filter((id) => {
            if (id === sid) return false;
            const d = nextManifest.decisions.find((x) => x.selectId === id);
            return !(d?.humanLocked && d.decisionType === 'preferred');
          });
          // Demote unlocked old AI primary decisions in this group to alternative so decisions & groups agree
          if (demoted.length) {
            nextManifest.decisions = nextManifest.decisions.map((d) =>
              demoted.includes(d.selectId) && !d.humanLocked
                ? { ...d, decisionType: 'alternative', updatedAt: now }
                : d,
            );
          }
          const keptHumanPrimaries = grp.primarySelectIds.filter((id) => id !== sid && !demoted.includes(id));
          const nextPrimary = [...new Set([...keptHumanPrimaries, sid])];
          const nextAlt = grp.candidateSelectIds.filter(
            (id) => !nextPrimary.includes(id) && !grp.complementarySelectIds.includes(id),
          );
          return {
            ...grp,
            primarySelectIds: nextPrimary,
            alternativeSelectIds: nextAlt,
            complementarySelectIds: grp.complementarySelectIds.filter((id) => id !== sid),
            humanPrimarySelectIds: nextPrimary,
            humanLocked: true,
            updatedAt: now,
          };
        }
        const nextPrimary = grp.primarySelectIds.filter((id) => id !== sid);
        const nextHumanPrimary = grp.humanPrimarySelectIds?.filter((id) => id !== sid);
        const nextAlt = grp.alternativeSelectIds.filter((id) => id !== sid);
        const nextComp = grp.complementarySelectIds.filter((id) => id !== sid);
        if (nextType === 'alternative' || nextType === 'fallback' || nextType === 'replacement') {
          nextAlt.push(sid);
        } else if (nextType === 'complementary') {
          nextComp.push(sid);
        }
        return {
          ...grp,
          primarySelectIds: nextPrimary,
          alternativeSelectIds: [...new Set(nextAlt)],
          complementarySelectIds: [...new Set(nextComp)],
          humanPrimarySelectIds: nextHumanPrimary?.length ? nextHumanPrimary : undefined,
          humanLocked: true,
          updatedAt: now,
        };
      });
    };

    if (input.action === 'set_decision') {
      if (!input.selectId && !input.decisionId) throw Error('需要 selectId 或 decisionId');
      const idx = nextManifest.decisions.findIndex(
        (d) => (input.decisionId ? d.decisionId === input.decisionId : d.selectId === input.selectId),
      );
      const sel = liveSelects.find((s) => s.selectId === (input.selectId ?? nextManifest.decisions[idx]?.selectId));
      if (!sel) throw Error('对应的精选条目不存在');
      const nextType: DecisionType = input.decisionType ?? 'preferred';
      upsertHumanDecisionForSelect(sel, nextType, input.unlock, input.reason, input.comparisonGroupId);
      syncComparisonGroupsForSelect(sel.selectId, nextType, input.unlock, input.comparisonGroupId);
    } else if (input.action === 'set_primary') {
      if (!input.comparisonGroupId || !input.selectId) throw Error('set_primary 需要 comparisonGroupId 和 selectId');
      const idx = nextManifest.comparisonGroups.findIndex((g) => g.comparisonGroupId === input.comparisonGroupId);
      if (idx < 0) throw Error('比较组不存在：' + input.comparisonGroupId);
      const grp = nextManifest.comparisonGroups[idx];
      if (!grp.candidateSelectIds.includes(input.selectId)) throw Error('selectId 不在该比较组候选中');
      const sel = liveSelects.find((s) => s.selectId === input.selectId);
      if (!sel) throw Error('对应的精选条目不存在');
      recordCorrection('comparison_group', grp.comparisonGroupId, grp.primarySelectIds.join(','), input.selectId);
      syncComparisonGroupsForSelect(input.selectId, 'preferred', input.unlock, grp.comparisonGroupId);
      upsertHumanDecisionForSelect(sel, 'preferred', input.unlock, input.reason || '人工指定主选', grp.comparisonGroupId);
    } else if (input.action === 'set_relation') {
      if (!input.relationId && (!input.selectId || !input.targetSelectId)) {
        throw Error('set_relation 需要 relationId 或 selectId + targetSelectId');
      }
      const rid =
        input.relationId ??
        shortId('rel', input.selectId!, input.targetSelectId!, input.relationType ?? 'ALTERNATIVE');
      const idx = nextManifest.relations.findIndex((r) => r.relationId === rid);
      const nextStatus = input.decisionType ?? 'alternative';
      if (idx >= 0) {
        const cur = nextManifest.relations[idx];
        recordCorrection('relation', rid, cur.humanStatus ?? cur.relationType, input.unlock ? 'unset' : nextStatus);
        const rels = [...nextManifest.relations];
        rels[idx] = {
          ...cur,
          ...(input.relationType ? { relationType: input.relationType } : {}),
          humanStatus: input.unlock ? undefined : nextStatus,
          humanLocked: !input.unlock,
          origin: input.unlock ? cur.origin : 'HUMAN_CONFIRMED',
          updatedAt: now,
        };
        nextManifest.relations = rels;
      } else {
        const fromSel = liveSelects.find((s) => s.selectId === input.selectId);
        const toSel = liveSelects.find((s) => s.selectId === input.targetSelectId);
        if (!fromSel || !toSel) throw Error('关系源或目标 selectId 不存在');
        recordCorrection('relation', rid, 'none', nextStatus);
        nextManifest.relations = [
          ...nextManifest.relations,
          {
            relationId: rid,
            fromSelectId: fromSel.selectId,
            toSelectId: toSel.selectId,
            fromRange: { startMs: fromSel.startMs, endMs: fromSel.endMs },
            toRange: { startMs: toSel.startMs, endMs: toSel.endMs },
            relationType: input.relationType ?? 'ALTERNATIVE',
            directional: true,
            origin: 'HUMAN_CONFIRMED',
            basis: input.reason || '人工建立替代/互补关系',
            durationDeltaMs: (fromSel.endMs - fromSel.startMs) - (toSel.endMs - toSel.startMs),
            protectionConstraints: [],
            hasEnoughHandles: toSel.availableHeadMs >= 200 && toSel.availableTailMs >= 200,
            evidenceIds: [],
            sourceVersion: `${fromSel.sourceHash}:${toSel.sourceHash}`,
            needsHumanReview: false,
            needsExtraEvidence: false,
            validity: 'valid',
            humanStatus: nextStatus,
            humanLocked: !input.unlock,
            updatedAt: now,
          },
        ];
      }
    } else if (input.action === 'update_event') {
      if (!input.eventId) throw Error('update_event 需要 eventId');
      const idx = nextManifest.events.findIndex((e) => e.eventId === input.eventId);
      if (idx < 0) throw Error('事件不存在：' + input.eventId);
      const cur = nextManifest.events[idx];
      recordCorrection('event', cur.eventId, cur.name, input.eventName ?? cur.name);
      const nextEv: NarrativeEvent = {
        ...cur,
        name: input.eventName ?? cur.name,
        narrativeRole: input.narrativeRole ?? cur.narrativeRole,
        humanNote: input.reason !== undefined ? input.reason : cur.humanNote,
        humanLocked: !input.unlock,
        updatedAt: now,
      };
      const events = [...nextManifest.events];
      events[idx] = nextEv;
      nextManifest.events = events;
      if (input.eventName) {
        const assigns = new Map<string, { eventGroup: string; eventOrder?: number }>();
        for (const sid of [...cur.selectIds, ...cur.audioSelectIds]) {
          assigns.set(sid, { eventGroup: nextEv.name });
        }
        syncSelectEventAssignmentsLocked(v, assigns, now, true, srcState.sourceRevision);
      }
    } else if (input.action === 'reorder_events') {
      if (!input.eventOrder?.length) throw Error('reorder_events 需要 eventOrder');
      const orderIdx = new Map(input.eventOrder.map((id, i) => [id, i]));
      recordCorrection('event', 'order', nextManifest.events.map((e) => e.eventId).join(','), input.eventOrder.join(','));
      nextManifest.events = nextManifest.events.map((e) => ({
        ...e,
        humanOrder: orderIdx.get(e.eventId) ?? e.humanOrder,
        humanLocked: true,
        updatedAt: now,
      }));
    } else if (input.action === 'update_preference') {
      if (!input.preferenceKey || !input.preferenceStatement) {
        throw Error('update_preference 需要 preferenceKey 与 preferenceStatement');
      }
      const pid = input.preferenceId ?? shortId('pref', v.id, input.preferenceScope ?? 'project', input.preferenceKey);
      const rule: ScopedPreferenceRule = {
        preferenceId: pid,
        scope: input.preferenceScope ?? 'project',
        targetId: input.preferenceTargetId,
        genre: input.preferenceGenre,
        key: input.preferenceKey,
        statement: input.preferenceStatement,
        active: input.preferenceActive ?? true,
        origin: 'human_confirmed',
        confirmedByHuman: true,
        reason: input.reason,
        createdAt: now,
        updatedAt: now,
      };
      const idx = rules.findIndex((r) => r.preferenceId === pid);
      if (idx >= 0) rules[idx] = { ...rules[idx], ...rule, createdAt: rules[idx].createdAt };
      else rules.push(rule);
      recordCorrection('preference', pid, idx >= 0 ? rules[idx].statement : 'none', rule.statement);
    } else if (input.action === 'reset_preference') {
      if (!input.preferenceId) throw Error('reset_preference 需要 preferenceId');
      const idx = rules.findIndex((r) => r.preferenceId === input.preferenceId);
      if (idx >= 0) {
        recordCorrection('preference', input.preferenceId, rules[idx].statement, 'removed');
        rules.splice(idx, 1);
      }
    }

    const nextPrefRev = shortId('prefrev', prefs.revision, rules, corrections);
    v.put(PREFS_KEY, {
      ...prefs,
      revision: nextPrefRev,
      rules,
      corrections,
      updatedAt: now,
    });

    const latestSel = readStoredManifest(v);
    const latestEvRev = evidenceStateRevision(v);
    const latestLiveSelRev = computeLiveSelectsRevision(latestSel, libRev, latestEvRev, srcState.sourceRevision);
    nextManifest.selectsRevision = latestLiveSelRev;
    nextManifest.evidenceRevision = latestEvRev;
    nextManifest.sourceRevision = srcState.sourceRevision;
    nextManifest.revision = shortId(
      'decrev',
      effective.revision,
      libRev,
      latestLiveSelRev,
      latestEvRev,
      srcState.sourceRevision,
      nextManifest.events,
      nextManifest.comparisonGroups,
      nextManifest.relations,
      nextManifest.decisions,
    );
    const reconciled = reconcileDecisionsLive(
      v,
      nextManifest,
      await reconcileLiveSelects(v, latestSel),
      shots,
      byId,
      confirmedVisionFrameMap,
      libRev,
      latestLiveSelRev,
    );
    v.put(DECISIONS_KEY, reconciled);

    return {
      timelineUntouched: true,
      decisionRevision: reconciled.revision,
      selectsRevision: latestLiveSelRev,
      preferenceRevision: nextPrefRev,
      summary: summarizeDecisions(reconciled),
      events: reconciled.events,
      comparisonGroups: reconciled.comparisonGroups,
      relations: reconciled.relations,
      decisions: reconciled.decisions,
      preferences: { rules, corrections: corrections.slice(-10) },
    };
  });
}

export async function reconcileStoredDecisionsAfterEvidenceChange(v: Vault, now = Date.now()) {
  const stored = v.get<DecisionsManifest | null>(DECISIONS_KEY, null);
  if (!stored) return { changed: false };
  const libRev = libraryRevision(v);
  const storedSel = readStoredManifest(v);
  const evRev = evidenceStateRevision(v);
  const srcState = await inspectLiveSourceState(v, storedSel);
  const liveSelRev = computeLiveSelectsRevision(storedSel, libRev, evRev, srcState.sourceRevision);
  const { byId, confirmedVisionFrameMap, coverage } = collectConfirmedEvidence(v);
  const liveSelects = reconcileSelectItems(v, storedSel, srcState.invalid, coverage, srcState.sourceStats);
  const selectById = new Map(liveSelects.map((s) => [s.selectId, s]));

  let changed = false;
  const decisions: StructuredShotDecision[] = stored.decisions.map((d) => {
    if (d.humanOverride || d.humanLocked) return d;
    const sel = selectById.get(d.selectId);
    if (!sel || sel.stale || sel.sourceHash !== d.sourceHash) {
      if (
        d.validity === 'invalidated_source_changed' &&
        d.decisionType === 'needs_review' &&
        d.evidenceRefs.length === 0 &&
        d.factLevel === 'STALE'
      ) {
        return d;
      }
      changed = true;
      return {
        ...d,
        decisionType: 'needs_review',
        confidence: undefined,
        reasonCodes: ['SOURCE_CHANGED'],
        reasonSummary: '源素材已变更或候选已失效，原 AI 推荐结论已失效，需重新索引并核查',
        evidenceRefs: [],
        factLevel: 'STALE',
        validity: 'invalidated_source_changed',
        visualInspectionMode: sel?.visualInspectionMode ?? 'none',
        audioCoverage: sel?.audioVerified === 'not_applicable' ? 'not_applicable' : 0,
        uncertainties: [...new Set(['源素材已变更或候选已失效，原决策需重新核查', ...d.uncertainties])],
        missingEvidence: sel ? buildMissingEvidenceForSelect(sel) : [],
        updatedAt: now,
        revision: shortId('ditem', d.decisionId, now, 'source_changed'),
      };
    }

    const { hasRevoked, hasNarrowed } = evaluateDecisionEvidenceStatus(d, sel, byId, confirmedVisionFrameMap);
    if (!hasRevoked && !hasNarrowed) return d;

    changed = true;
    const retractCode = hasRevoked ? 'EVIDENCE_REVOKED' : 'EVIDENCE_NARROWED';
    const retractSummary = hasRevoked
      ? '原引用证据已被撤销或失效，AI 推荐结论已自动撤回，请重新获取并确认视听证据'
      : '原引用证据范围已缩窄或不再完整，AI 推荐结论已自动撤回，请重新获取并确认视听证据';
    return {
      ...d,
      decisionType: 'needs_review',
      confidence: undefined,
      reasonCodes: [retractCode],
      reasonSummary: retractSummary,
      evidenceRefs: [],
      visualInspectionMode: sel.visualInspectionMode ?? 'none',
      audioCoverage: sel.audioVerified === 'not_applicable' ? 'not_applicable' : (sel.audioCoverageRatio ?? 0),
      factLevel: sel.verificationState === 'SAMPLED' ? 'SAMPLED' : 'UNVERIFIED',
      validity: 'invalidated_evidence_revoked',
      missingEvidence: buildMissingEvidenceForSelect(sel),
      uncertainties: [
        ...new Set([
          hasNarrowed && !hasRevoked
            ? '引用的证据范围已缩窄，原判断已撤回'
            : '引用的证据已被撤销或过期，原判断已降级',
          ...d.uncertainties,
        ]),
      ],
      updatedAt: now,
      revision: shortId('ditem', d.decisionId, now, retractCode),
    };
  });

  const decBySelectId = new Map(decisions.map((d) => [d.selectId, d]));
  const comparisonGroups: TakeComparisonGroup[] = stored.comparisonGroups.map((g) => {
    if (g.humanLocked || g.humanPrimarySelectIds?.length) return g;
    const dropped: string[] = [];
    const keptPrimary = g.primarySelectIds.filter((sid) => {
      const dec = decBySelectId.get(sid);
      const sel = selectById.get(sid);
      const broken =
        !sel ||
        sel.stale ||
        dec?.validity === 'invalidated_evidence_revoked' ||
        dec?.validity === 'invalidated_source_changed' ||
        (dec !== undefined && dec.comparisonGroupId === g.comparisonGroupId && dec.decisionType !== 'preferred');
      if (broken) {
        dropped.push(sid);
        return false;
      }
      return true;
    });
    if (!dropped.length) return g;
    changed = true;
    const nextAlt = [...new Set([...g.alternativeSelectIds, ...dropped.filter((sid) => !selectById.get(sid)?.stale)])];
    return {
      ...g,
      primarySelectIds: keptPrimary,
      alternativeSelectIds: nextAlt,
      outcome: keptPrimary.length ? g.outcome : 'INSUFFICIENT_EVIDENCE',
      summary: keptPrimary.length ? g.summary : '原主选证据已撤销或失效，暂不保留自动主选结论，需重新核查',
      updatedAt: now,
    };
  });

  if (!changed) return { changed: false };
  const revision = shortId(
    'decrev',
    stored.revision,
    libRev,
    liveSelRev,
    evRev,
    srcState.sourceRevision,
    decisions,
    comparisonGroups,
  );
  v.put(DECISIONS_KEY, {
    ...stored,
    revision,
    libraryRevision: libRev,
    selectsRevision: liveSelRev,
    evidenceRevision: evRev,
    sourceRevision: srcState.sourceRevision,
    comparisonGroups,
    decisions,
    updatedAt: now,
  });
  return { changed: true, revision };
}

export function getPreferences(
  v: Vault,
  opts: { scope?: string; targetId?: string; includeSuggestions?: boolean } = {},
) {
  const prefs = readStoredPreferences(v);
  const styleConfig = getStyleDnaConfig(v);
  const rules = prefs.rules.filter((r) => {
    if (opts.scope && r.scope !== opts.scope) return false;
    if (opts.targetId && r.targetId !== opts.targetId) return false;
    if (opts.includeSuggestions === false && !r.confirmedByHuman) return false;
    return true;
  });
  return {
    version: prefs.version,
    projectId: v.id,
    preferenceRevision: prefs.revision,
    learningConfig: styleConfig,
    rules,
    globalConfirmedPreferences: readGlobalUserPreferences(),
    recentCorrections: prefs.corrections.slice(-20),
    policyNote: '单次人工选择默认仅影响当前条目；长期偏好须由用户在 Studio 明确确认。MCP 代理不得伪造人工操作，不跨项目读取未授权素材。',
  };
}

export async function suggestPreferences(v: Vault, rawInput: unknown) {
  const input = preferenceSuggestInputSchema.parse(rawInput);
  return v.lock(async () => {
    const styleConfig = getStyleDnaConfig(v);
    if (input.scope === 'long_term' && !styleConfig.enabled) {
      throw Error('长期风格学习已关闭，不能写入长期偏好建议');
    }
    const prefs = readStoredPreferences(v);
    const now = Date.now();
    const pid = shortId('pref', v.id, input.scope, input.targetId ?? '', input.key);
    const idx = prefs.rules.findIndex((r) => r.preferenceId === pid);
    if (idx >= 0 && prefs.rules[idx].confirmedByHuman) {
      return {
        updated: false,
        preservedHumanRule: prefs.rules[idx],
        reason: '人工已确认该偏好规则，拒绝被 AI 建议覆盖',
      };
    }
    const rule: ScopedPreferenceRule = {
      preferenceId: pid,
      scope: input.scope,
      targetId: input.targetId,
      genre: input.genre,
      key: input.key,
      statement: input.statement,
      active: false,
      origin: 'agent_suggested',
      confirmedByHuman: false,
      reason: input.reason,
      createdAt: idx >= 0 ? prefs.rules[idx].createdAt : now,
      updatedAt: now,
    };
    const nextRules = [...prefs.rules];
    if (idx >= 0) nextRules[idx] = rule;
    else nextRules.push(rule);
    const nextRev = shortId('prefrev', prefs.revision, nextRules);
    v.put(PREFS_KEY, {
      ...prefs,
      revision: nextRev,
      rules: nextRules,
      updatedAt: now,
    });
    return {
      updated: true,
      preferenceRevision: nextRev,
      rule,
      note: '已保存为待人工确认的偏好建议（confirmedByHuman=false）',
    };
  });
}
