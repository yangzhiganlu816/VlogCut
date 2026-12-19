import fs from 'node:fs';
import path from 'node:path';
import {
  generateContactSheet,
  generateCutPointSheet,
  generateFrameSequenceSheet,
  generateFullFrame,
  generateRoiCrop,
  generateShortClipPreview,
  generateAudioSnippet,
  sourceHash,
} from '@vlogcut/media';
import type { EvidenceAck, EvidenceRecord, EvidenceState, ShotRecord } from '@vlogcut/core/intelligence';
import { Vault, shortId } from './vault.js';
import { currentSource, libraryRevision, readShots, shotFor } from './library.js';
import { cacheInfo, evidence as legacyShotEvidence } from './vision.js';

const EVIDENCE_VERSION = 'ev-3.0';
// 旧网格曾存过 fps 滤镜时钟，不能继承为真实源 PTS 的已确认记录。
const SOURCE_PTS_VERSION = 'ev-source-pts-1';

/**
 * The source-time range the evidence artifact was actually generated from.
 * Old records without capture metadata fall back to their single source frame
 * (conservative: a point frame must never be treated as a whole-shot view).
 */
export function evidenceCapturedRange(rec: EvidenceRecord): { startMs: number; endMs: number } | null {
  const m = rec.meta ?? {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const sampleTimes = Array.isArray(m.sampledTimesMs)
    ? m.sampledTimesMs.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
    : [];
  if (rec.kind === 'frame_sequence') {
    // Only real recorded sample times count. Legacy records without sample
    // times must not turn their requested span into verifiable points.
    if (rec.generationVersion !== SOURCE_PTS_VERSION || m.verifiedSampledTimes !== true) return null;
    if (!sampleTimes.length) return null;
    return { startMs: Math.min(...sampleTimes), endMs: Math.max(...sampleTimes) };
  }
  if (rec.kind === 'contact_sheet') {
    if (sampleTimes.length) return { startMs: Math.min(...sampleTimes), endMs: Math.max(...sampleTimes) };
    if (Number.isFinite(rec.sourceTimeMs)) return { startMs: rec.sourceTimeMs, endMs: rec.sourceTimeMs };
    return null;
  }
  if (rec.kind === 'audio_snippet') {
    // Audio generation may extend to the generator's minimum duration or be
    // clamped at the tail; only records carrying both generated boundaries are
    // verifiable. Review-session audio evidence records the generated full
    // preview timeline range instead of source-boundary fields.
    const generatedStart = num(m.sourceStartMs);
    const generatedEnd = num(m.sourceEndMs);
    if (rec.generationVersion === SOURCE_PTS_VERSION && generatedStart !== undefined &&
        generatedEnd !== undefined && generatedEnd > generatedStart) {
      return { startMs: generatedStart, endMs: generatedEnd };
    }
    if (
      m.inspectionMode === 'continuous_audio' &&
      Number.isFinite(rec.timelineStartMs) &&
      Number.isFinite(rec.timelineEndMs)
    ) {
      return { startMs: rec.timelineStartMs!, endMs: rec.timelineEndMs! };
    }
    return null;
  }
  const startMs = num(m.sourceStartMs) ?? rec.sourceTimeMs;
  const endMs = num(m.sourceEndMs) ?? startMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return { startMs, endMs };
}

export function parseAckRange(raw: unknown): { startMs: number; endMs: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { startMs?: unknown; endMs?: unknown };
  const s = Number(r.startMs);
  const e = Number(r.endMs);
  return Number.isFinite(s) && Number.isFinite(e) && e >= s ? { startMs: s, endMs: e } : undefined;
}

function readLedger(v: Vault): Record<string, EvidenceRecord> {
  return v.get<Record<string, EvidenceRecord>>('evidence-ledger', {});
}

export async function recordEvidence(v: Vault, rec: EvidenceRecord): Promise<EvidenceRecord> {
  return v.lock(async () => {
    const ledger = readLedger(v);
    const existing = ledger[rec.evidenceId];
    const keepReview = existing?.state === 'CONFIRMED' || existing?.state === 'REVIEWED';
    const next: EvidenceRecord = existing
      ? {
          ...existing,
          ...rec,
          projectId: rec.projectId ?? existing.projectId ?? v.id,
          state: keepReview ? existing.state : rec.state,
          // Re-generating the identical artifact must not erase the actual
          // confirmation window/findings attached to a confirmed record, while
          // refreshed generation metadata (e.g. verified sample timestamps)
          // comes from the newly generated artifact.
          meta: keepReview ? { ...existing.meta, ...rec.meta } : rec.meta,
        }
      : { ...rec, projectId: rec.projectId ?? v.id };
    ledger[rec.evidenceId] = next;
    v.put('evidence-ledger', ledger);
    return next;
  });
}

export async function markEvidenceDelivered(v: Vault, evidenceIds: string[]) {
  if (!evidenceIds.length) return;
  await v.lock(async () => {
    const ledger = readLedger(v);
    const now = Date.now();
    let changed = false;
    for (const id of evidenceIds) {
      const rec = ledger[id];
      if (rec && rec.state === 'AVAILABLE') {
        rec.state = 'DELIVERED';
        rec.deliveredAt = now;
        changed = true;
      }
    }
    if (changed) v.put('evidence-ledger', ledger);
  });
}

export function evidenceStateRevision(v: Vault): string {
  const ledger = readLedger(v);
  const ledgerRows = Object.keys(ledger)
    .sort()
    .map((id) => {
      const rec = ledger[id];
      return [
        rec.evidenceId,
        rec.state,
        rec.sourceHash ?? '',
        rec.kind,
        rec.modality ?? '',
        evidenceCapturedRange(rec),
        parseAckRange(rec.meta?.visibleRange) ?? null,
      ];
    });
  const semanticIndex = v.get<Record<string, string>>('semantic-index', {});
  const semanticRows = Object.keys(semanticIndex)
    .sort()
    .map((shotId) => {
      const semKey = semanticIndex[shotId];
      const sem = v.get<{ uncertain?: boolean; evidence?: Array<{ id: string }> } | null>(
        'semantics/' + semKey,
        null,
      );
      return [shotId, semKey, Boolean(sem?.uncertain), (sem?.evidence ?? []).map((e) => e.id)];
    });
  return shortId('evrev', ledgerRows, semanticRows);
}

export async function acknowledgeEvidence(v: Vault, acks: EvidenceAck[]) {
  return v.lock(async () => {
    const ledger = readLedger(v);
    const now = Date.now();
    const updated: EvidenceRecord[] = [];
    for (const ack of acks) {
      const rec = ledger[ack.evidenceId];
      if (!rec) throw Error('证据不存在或已失效：' + ack.evidenceId);
      if (rec.projectId && rec.projectId !== v.id) {
        throw Error('证据所属工程不匹配：' + ack.evidenceId);
      }
      if (ack.visibleRange && ack.visibleRange.endMs <= ack.visibleRange.startMs) {
        throw Error('visibleRange 范围无效：' + ack.evidenceId);
      }
      // A confirmation can never extend an artifact beyond what was captured.
      // Clamp the acknowledged window to the actual generated range (or sample span).
      let visibleRange: { startMs: number; endMs: number } | undefined;
      if (ack.visibleRange) {
        const captured = evidenceCapturedRange(rec);
        if (!captured) throw Error('证据缺少可核验的真实捕获范围：' + ack.evidenceId);
        const startMs = Math.max(ack.visibleRange.startMs, captured.startMs);
        const endMs = Math.min(ack.visibleRange.endMs, captured.endMs);
        if (endMs < startMs) {
          throw Error(
            `visibleRange 与证据实际捕获范围 [${captured.startMs}, ${captured.endMs}] 无交集：${ack.evidenceId}`,
          );
        }
        visibleRange = { startMs, endMs };
      }
      const nextState: EvidenceState = ack.uncertain
        ? 'UNVERIFIED'
        : ack.verified
          ? 'CONFIRMED'
          : 'REVIEWED';
      rec.state = nextState;
      rec.reviewedAt = rec.reviewedAt ?? now;
      if (nextState === 'CONFIRMED') rec.confirmedAt = Math.max(now, (rec.confirmedAt ?? 0) + 1);
      rec.meta = {
        ...rec.meta,
        ...(visibleRange ? { visibleRange } : {}),
        ...(ack.findings !== undefined ? { findings: ack.findings } : {}),
      };
      updated.push(rec);
    }
    v.put('evidence-ledger', ledger);
    // Any acknowledgement write may revoke/weaken a confirmation or narrow or
    // widen its real captured window. Re-derive affected manifest items from
    // the live evidence ledger and current range, then permanently drop only
    // the evidence-derived notes whose real basis is no longer complete.
    if (updated.length) {
      const { reconcileStoredSelectsAfterEvidenceChange } = await import('./selects.js');
      await reconcileStoredSelectsAfterEvidenceChange(v, now);
      const { reconcileStoredDecisionsAfterEvidenceChange } = await import('./decisions.js');
      await reconcileStoredDecisionsAfterEvidenceChange(v, now);
    }
    return { acknowledged: updated.length, records: updated };
  });
}

export function listEvidenceLedger(v: Vault, shotId?: string) {
  const rows = Object.values(readLedger(v));
  return shotId ? rows.filter((r) => r.shotId === shotId) : rows;
}

export async function batchShotEvidence(
  v: Vault,
  shotIds: string[],
  options: { tier?: 1 | 2; model?: string; reason?: string; includeImages?: boolean } = {},
) {
  const tier = options.tier ?? 1;
  const model = options.model ?? 'external';
  // Whitespace-only reasons (including "") are normalized to the batch default,
  // so the legacy single-shot cache shortcut can never make batch claim a
  // delivery without a real evidenceId.
  const normalizedReason = (options.reason ?? '').trim() || '批量视觉证据';
  const items = [];
  const deliveredIds: string[] = [];

  for (const shotId of shotIds.slice(0, 8)) {
    const s = shotFor(v, shotId);
    if (s.kind === 'audio') continue;
    const res = await legacyShotEvidence(v, shotId, tier, undefined, model, normalizedReason);
    if ('cached' in res && res.cached) {
      // Defensive contract for any legacy cache hit: never fabricate an ID or
      // claim CONFIRMED. Reference an existing real ledger record when present.
      const existing = listEvidenceLedger(v, shotId)
        .filter(
          (r) =>
            r.sourceHash === s.sourceHash &&
            (tier === 1 ? r.kind === 'contact_sheet' : r.kind === 'full_frame'),
        )
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
      if (existing) {
        deliveredIds.push(existing.evidenceId);
        items.push({
          ...res,
          evidenceId: existing.evidenceId,
          state: existing.state,
          capturedRange: evidenceCapturedRange(existing) ?? undefined,
        });
      } else {
        items.push({ ...res, deliveryStatus: 'not_delivered' });
      }
      continue;
    }
    const imgRel = res.image!;
    const hash = await sourceHash(v.store.resolveSafeProjectFile(v.id, imgRel));
    const rec: EvidenceRecord = {
      evidenceId: res.frames?.[0]?.id ?? shortId('ev', shotId, hash),
      assetId: s.assetId,
      shotId: s.shotId,
      kind: tier === 1 ? 'contact_sheet' : 'full_frame',
      state: 'DELIVERED',
      sourceHash: s.sourceHash,
      sourceTimeMs: res.frames?.[0]?.timeMs ?? s.startMs,
      resolution: { width: res.width!, height: res.height! },
      qualityTier: tier,
      generationVersion: EVIDENCE_VERSION,
      path: imgRel,
      mimeType: tier === 1 ? 'image/jpeg' : 'image/png',
      createdAt: Date.now(),
      deliveredAt: Date.now(),
      meta:
        tier === 1
          ? {
              captureMode: 'sampled_contact_sheet',
              sampledTimesMs: (res.frames ?? []).map((f) => f.timeMs),
              sourceStartMs: res.frames?.[0]?.timeMs ?? s.startMs,
              sourceEndMs: res.frames?.at(-1)?.timeMs ?? res.frames?.[0]?.timeMs ?? s.startMs,
            }
          : {
              captureMode: 'point_frames',
              sampledTimesMs: [res.frames?.[0]?.timeMs ?? s.startMs],
              sourceStartMs: res.frames?.[0]?.timeMs ?? s.startMs,
              sourceEndMs: res.frames?.[0]?.timeMs ?? s.startMs,
            },
    };
    const storedRec = await recordEvidence(v, rec);
    deliveredIds.push(storedRec.evidenceId);
    items.push({
      ...res,
      evidenceId: storedRec.evidenceId,
      state: storedRec.state,
      capturedRange: evidenceCapturedRange(storedRec) ?? undefined,
    });
  }

  return {
    count: items.length,
    deliveredIds,
    items,
    note: '返回图像仅表示 DELIVERED，需调用 vision.submit 或 evidence.ack 确认可见内容',
  };
}

export async function generateCutEvidence(
  v: Vault,
  leftShotId: string,
  rightShotId: string,
  options: { leftOutMs?: number; rightInMs?: number } = {},
) {
  const left = shotFor(v, leftShotId);
  const right = shotFor(v, rightShotId);
  const leftFile = await currentSource(v, left);
  const rightFile = await currentSource(v, right);
  const leftOutMs = options.leftOutMs ?? left.bestRange?.endMs ?? left.endMs;
  const rightInMs = options.rightInMs ?? right.bestRange?.startMs ?? right.startMs;

  const cacheDir = path.join(v.project, '.vlogcut', 'cache', 'intelligence');
  const sheet = await generateCutPointSheet(leftFile, leftOutMs / 1000, rightFile, rightInMs / 1000, cacheDir);
  const rel = '.vlogcut/cache/intelligence/' + path.basename(sheet.imagePath);
  const evidenceId = shortId('ecut', leftShotId, rightShotId, leftOutMs, rightInMs);

  const rec = await recordEvidence(v, {
    evidenceId,
    shotId: leftShotId,
    assetId: left.assetId,
    kind: 'cut',
    state: 'DELIVERED',
    sourceHash: `${left.sourceHash}:${right.sourceHash}`,
    sourceTimeMs: leftOutMs,
    resolution: { width: sheet.width, height: sheet.height },
    qualityTier: 2,
    generationVersion: EVIDENCE_VERSION,
    path: rel,
    mimeType: 'image/jpeg',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: { leftShotId, rightShotId, leftOutMs, rightInMs },
  });

  const audioJumpDb =
    left.audioFeatures.state !== 'none' && right.audioFeatures.state !== 'none'
      ? Number(Math.abs((left.audioFeatures.rmsDb ?? -30) - (right.audioFeatures.rmsDb ?? -30)).toFixed(2))
      : undefined;

  return {
    evidenceId: rec.evidenceId,
    state: rec.state,
    image: rel,
    width: sheet.width,
    height: sheet.height,
    timestamps: sheet.timestamps,
    audioJumpDb,
    sameSourceJumpRisk: left.assetId === right.assetId && Math.abs(rightInMs - leftOutMs) < 1500,
    leftShot: { shotId: left.shotId, outMs: leftOutMs, audioState: left.audioFeatures.state },
    rightShot: { shotId: right.shotId, inMs: rightInMs, audioState: right.audioFeatures.state },
  };
}

export async function generateMotionEvidence(
  v: Vault,
  shotId: string,
  mode: 'frame_sequence' | 'motion_clip' | 'roi_frame' | 'audio_snippet',
  options: {
    startMs?: number;
    endMs?: number;
    fps?: 8 | 12 | 24;
    timeMs?: number;
    roi?: { x: number; y: number; w: number; h: number };
  } = {},
) {
  const s: ShotRecord = shotFor(v, shotId);
  const file = await currentSource(v, s);
  const cacheDir = path.join(v.project, '.vlogcut', 'cache', 'intelligence');
  const startMs = Math.max(s.startMs, options.startMs ?? s.bestActionRange?.startMs ?? s.startMs);
  const endMs = Math.min(s.endMs, options.endMs ?? Math.min(s.endMs, startMs + 3000));

  if (mode === 'audio_snippet') {
    if (s.audioFeatures.state === 'none') throw Error('该镜头没有音轨');
    if (endMs <= startMs) throw Error('音频证据区间无效');
    const requestedStartMs = startMs;
    const requestedEndMs = endMs;
    const generationEndMs = Math.min(s.endMs, Math.max(startMs + 500, endMs));
    if (generationEndMs <= startMs) throw Error('音频证据区间无效');
    const snippet = await generateAudioSnippet(file, startMs, generationEndMs, path.join(v.project, '.vlogcut', 'cache', 'audio'));
    const actualStartMs = snippet.startMs;
    const generatedDurationMs = snippet.durationMs;
    const actualEndMs = actualStartMs + generatedDurationMs;
    const rel = path.relative(v.project, snippet.audioPath).replace(/\\/g, '/');
    const evidenceId = shortId('eaud', SOURCE_PTS_VERSION, shotId, actualStartMs, actualEndMs);
    const rec = await recordEvidence(v, {
      evidenceId,
      shotId,
      assetId: s.assetId,
      kind: 'audio_snippet',
      state: 'DELIVERED',
      sourceHash: s.sourceHash,
      sourceTimeMs: actualStartMs,
      resolution: { width: 0, height: 0 },
      qualityTier: 2,
      generationVersion: SOURCE_PTS_VERSION,
      path: rel,
      mimeType: 'audio/wav',
      meta: {
        captureMode: 'continuous',
        sourceStartMs: actualStartMs,
        sourceEndMs: actualEndMs,
        requestedStartMs,
        requestedEndMs,
        generatedDurationMs,
      },
      createdAt: Date.now(),
      deliveredAt: Date.now(),
    });
    return {
      evidenceId: rec.evidenceId,
      state: rec.state,
      audioPath: rel,
      startMs: actualStartMs,
      endMs: actualEndMs,
      durationMs: actualEndMs - actualStartMs,
      requestedStartMs,
      requestedEndMs,
      sampleRate: snippet.sampleRate,
    };
  }

  if (s.kind === 'audio') throw Error('音频没有画面');

  if (mode === 'roi_frame') {
    const timeMs = options.timeMs ?? Math.floor((s.startMs + s.endMs) / 2);
    const roi = options.roi ?? { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
    const crop = await generateRoiCrop(file, { timeSec: timeMs / 1000, ...roi, cacheDir });
    const rel = '.vlogcut/cache/intelligence/' + path.basename(crop.imagePath);
    const evidenceId = shortId('eroi', shotId, timeMs, roi);
    const rec = await recordEvidence(v, {
      evidenceId,
      shotId,
      assetId: s.assetId,
      kind: 'roi_frame',
      state: 'DELIVERED',
      sourceHash: s.sourceHash,
      sourceTimeMs: timeMs,
      resolution: { width: crop.width, height: crop.height },
      qualityTier: 3,
      generationVersion: EVIDENCE_VERSION,
      path: rel,
      mimeType: 'image/png',
      createdAt: Date.now(),
      deliveredAt: Date.now(),
    });
    return {
      evidenceId: rec.evidenceId,
      state: rec.state,
      image: rel,
      width: crop.width,
      height: crop.height,
      timeMs,
    };
  }

  if (mode === 'motion_clip') {
    const durSec = Math.max(0.5, Math.min(5, (endMs - startMs) / 1000));
    const clip = await generateShortClipPreview(file, {
      startSec: startMs / 1000,
      durationSec: durSec,
      cacheDir: path.join(v.project, '.vlogcut', 'cache', 'motion-clips'),
    });
    const rel = '.vlogcut/cache/motion-clips/' + path.basename(clip.videoPath);
    const actualStartMs = Math.round(clip.startSec * 1000);
    const actualEndMs = Math.round((clip.startSec + clip.durationSec) * 1000);
    const evidenceId = shortId('emov', shotId, actualStartMs, actualEndMs);
    const rec = await recordEvidence(v, {
      evidenceId,
      shotId,
      assetId: s.assetId,
      kind: 'motion_clip',
      state: 'DELIVERED',
      sourceHash: s.sourceHash,
      sourceTimeMs: actualStartMs,
      resolution: { width: clip.width, height: clip.height },
      qualityTier: 2,
      generationVersion: EVIDENCE_VERSION,
      path: rel,
      mimeType: 'video/mp4',
      createdAt: Date.now(),
      deliveredAt: Date.now(),
      meta: {
        captureMode: 'continuous',
        sourceStartMs: actualStartMs,
        sourceEndMs: actualEndMs,
        hasAudio: clip.hasAudio,
      },
    });
    return {
      evidenceId: rec.evidenceId,
      state: rec.state,
      videoPath: rel,
      startMs: actualStartMs,
      endMs: actualEndMs,
      durationMs: actualEndMs - actualStartMs,
      requestedStartMs: startMs,
      requestedEndMs: endMs,
      hasAudio: clip.hasAudio,
    };
  }

  // frame_sequence
  const seq = await generateFrameSequenceSheet(file, {
    startSec: startMs / 1000,
    endSec: endMs / 1000,
    fps: options.fps ?? 8,
    cacheDir,
  });
  const rel = '.vlogcut/cache/intelligence/' + path.basename(seq.imagePath);
  const evidenceId = shortId('eseq', SOURCE_PTS_VERSION, shotId, startMs, endMs, seq.fps);
  const sampledTimesMs = seq.sampledTimesMs;
  const actualStartMs = sampledTimesMs[0];
  const actualEndMs = sampledTimesMs[sampledTimesMs.length - 1];
  const rec = await recordEvidence(v, {
    evidenceId,
    shotId,
    assetId: s.assetId,
    kind: 'frame_sequence',
    state: 'DELIVERED',
    sourceHash: s.sourceHash,
    sourceTimeMs: actualStartMs,
    resolution: { width: seq.width, height: seq.height },
    qualityTier: 2,
    generationVersion: SOURCE_PTS_VERSION,
    path: rel,
    mimeType: 'image/jpeg',
    createdAt: Date.now(),
    deliveredAt: Date.now(),
    meta: {
      captureMode: 'frame_sequence',
      sampledTimesMs,
      verifiedSampledTimes: true,
      sourceStartMs: actualStartMs,
      sourceEndMs: actualEndMs,
      fps: seq.fps,
    },
  });
  return {
    evidenceId: rec.evidenceId,
    state: rec.state,
    image: rel,
    width: seq.width,
    height: seq.height,
    fps: seq.fps,
    startMs: actualStartMs,
    endMs: actualEndMs,
    requestedStartMs: startMs,
    requestedEndMs: endMs,
    sampledTimesMs,
  };
}
