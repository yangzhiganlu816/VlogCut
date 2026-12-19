import crypto from 'node:crypto';
import {
  applyPartialEdit,
  clipFingerprint,
  resolvePartialScopeRange,
  summarizeProjectAudio,
  threeWayMergeTimeline,
  type PartialEditRequest,
  type PartialEditScope,
  type TimelineDiffEntry,
} from '@vlogcut/core/intelligence';
import { parseFilmHtml, type ProjectDocument } from '@vlogcut/core';
import { Vault, digest } from './vault.js';
import { readShots, transcripts, manifest } from './library.js';
import { project } from './plans.js';
import { watch } from './watch.js';
import { versionInfo } from '../history.js';

export type EditTransactionStatus = 'staged' | 'committed' | 'cancelled' | 'expired' | 'conflicted';

export interface EditTransaction {
  transactionId: string;
  projectId: string;
  op: PartialEditRequest['op'];
  sessionId?: string;
  baseRevision: string;
  requestHash: string;
  canonicalRequest: Record<string, unknown>;
  proposedDocumentHash: string;
  dependencyHash: string;
  affectedTrackIds: string[];
  affectedClipIds: string[];
  affectedRanges: Array<{ startMs: number; endMs: number }>;
  createdAt: number;
  expiresAt: number;
  status: EditTransactionStatus;
  committedRevision?: string;
}

interface StagedPartialPreview {
  transaction: EditTransaction;
  previewId: string;
  baseRevision: string;
  baseDoc: ProjectDocument;
  proposedDoc: ProjectDocument;
  rangeMs: { startMs: number; endMs: number };
  deltaMs: number;
  diff: TimelineDiffEntry[];
  op: PartialEditRequest['op'];
  reason?: string;
  watchFile?: string;
  createdAt: number;
}

let txNonce = 0;

function canonicalValue(val: unknown): unknown {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalValue);
  const rec = val as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(rec).sort()) {
    if (rec[k] !== undefined) sorted[k] = canonicalValue(rec[k]);
  }
  return sorted;
}

function canonicalHash(val: unknown): string {
  return digest(JSON.stringify(canonicalValue(val)));
}

function buildCanonicalRequest(req: Partial<PartialEditRequest> & { op: PartialEditRequest['op'] }): Record<string, unknown> {
  return {
    op: req.op,
    mode: req.mode ?? 'LOCK_DURATION',
    scope: req.scope ?? {},
    replacements: req.replacements ?? [],
    orderClipIds: req.orderClipIds ?? [],
    speed: req.speed ?? null,
    volume: req.volume ?? null,
    fadeInSec: req.fadeInSec ?? null,
    fadeOutSec: req.fadeOutSec ?? null,
    lookPreset: req.lookPreset ?? null,
  };
}

function docSemanticHash(doc: ProjectDocument): string {
  return canonicalHash({
    id: doc.id,
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    aspectRatio: doc.aspectRatio,
    markers: doc.markers ?? [],
    protections: doc.protections ?? [],
    creationState: doc.creationState ?? '',
    tracks: doc.tracks.map((t) => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      role: t.role ?? '',
      locked: Boolean(t.locked),
      hidden: Boolean(t.hidden),
      muted: Boolean(t.muted),
      clips: t.clips.map((c) => [c.id, clipFingerprint(c)]),
    })),
  });
}

function assertCommitMatchesTransaction(
  req: Partial<PartialEditRequest> & { op: PartialEditRequest['op'] },
  tx: EditTransaction,
): void {
  // 1. Operation must ALWAYS match (blocks edit.grade_only replaying an audio_only previewId!)
  if (req.op !== tx.op) {
    throw Error(`预演事务操作类型不匹配：预期 ${tx.op}，实际收到 ${req.op}`);
  }

  // 2. Determine if caller used legal short-form confirm ({ previewId, expectedRevision } only)
  const hasExplicitScope = Boolean(req.scope && Object.keys(req.scope).length > 0);
  const hasExplicitMode = req.mode !== undefined;
  const hasMutationParam =
    req.replacements !== undefined ||
    req.orderClipIds !== undefined ||
    req.speed !== undefined ||
    req.volume !== undefined ||
    req.fadeInSec !== undefined ||
    req.fadeOutSec !== undefined ||
    req.lookPreset !== undefined;

  if (!hasExplicitScope && !hasExplicitMode && !hasMutationParam) {
    return; // Valid short-form confirm
  }

  const expected = tx.canonicalRequest;
  if (hasExplicitMode && canonicalHash(req.mode) !== canonicalHash(expected.mode)) {
    throw Error(`预演事务 mode 参数不一致：预期 ${String(expected.mode)}，实际收到 ${String(req.mode)}`);
  }
  if (hasExplicitScope && canonicalHash(req.scope) !== canonicalHash(expected.scope)) {
    throw Error('预演事务 scope 作用范围与预演时不一致，拒绝提交');
  }
  if (req.volume !== undefined && canonicalHash(req.volume) !== canonicalHash(expected.volume)) {
    throw Error('预演事务 volume 参数与预演时不一致，拒绝提交');
  }
  if (req.speed !== undefined && canonicalHash(req.speed) !== canonicalHash(expected.speed)) {
    throw Error('预演事务 speed 参数与预演时不一致，拒绝提交');
  }
  if (req.fadeInSec !== undefined && canonicalHash(req.fadeInSec) !== canonicalHash(expected.fadeInSec)) {
    throw Error('预演事务 fadeInSec 参数与预演时不一致，拒绝提交');
  }
  if (req.fadeOutSec !== undefined && canonicalHash(req.fadeOutSec) !== canonicalHash(expected.fadeOutSec)) {
    throw Error('预演事务 fadeOutSec 参数与预演时不一致，拒绝提交');
  }
  if (req.lookPreset !== undefined && canonicalHash(req.lookPreset) !== canonicalHash(expected.lookPreset)) {
    throw Error('预演事务 lookPreset 参数与预演时不一致，拒绝提交');
  }
  if (req.replacements !== undefined && canonicalHash(req.replacements) !== canonicalHash(expected.replacements)) {
    throw Error('预演事务 replacements 参数与预演时不一致，拒绝提交');
  }
  if (req.orderClipIds !== undefined && canonicalHash(req.orderClipIds) !== canonicalHash(expected.orderClipIds)) {
    throw Error('预演事务 orderClipIds 参数与预演时不一致，拒绝提交');
  }
}

export function getTimelineRangeContext(v: Vault, scope: PartialEditScope) {
  const { doc, revision } = project(v);
  const resolved = resolvePartialScopeRange(doc, scope, { allowEmpty: true });
  const padMs = 4000;
  const winStart = Math.max(0, resolved.startMs - padMs);
  const winEnd = resolved.endMs + padMs;
  const ms = (s: number) => Math.round(s * 1000);

  const tracks = doc.tracks
    .map((t) => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      role: t.role,
      locked: Boolean(t.locked),
      clips: t.clips
        .filter((c) => ms(c.at + c.duration) > winStart && ms(c.at) < winEnd)
        .map((c) => ({
          id: c.id,
          type: c.type,
          name: c.name,
          src: c.src,
          atMs: ms(c.at),
          durationMs: ms(c.duration),
          inMs: ms(c.inPoint),
          outMs: ms(c.outPoint),
          speed: c.speed,
          volume: c.volume,
          muted: c.muted,
          origin: c.origin,
          shotGroup: c.shotGroup,
          transitionOut: c.transitionOut,
          text: c.text?.content,
        })),
    }))
    .filter((t) => t.clips.length > 0 || t.locked);

  const segments = manifest(v).assets.flatMap((a) => transcripts(v, a.assetId));
  const audioSummary = summarizeProjectAudio(doc, readShots(v), segments);

  return {
    projectId: v.id,
    revision,
    scope: resolved,
    tracks,
    audioSummary: {
      dialogueRanges: audioSummary.dialogueRanges.filter((d) => d.endMs > winStart && d.startMs < winEnd),
      musicPauseRanges: audioSummary.musicPauseRanges.filter((d) => d.endMs > winStart && d.startMs < winEnd),
    },
  };
}

export function cancelPartialPreview(v: Vault, previewId: string) {
  const key = 'partial-previews/' + previewId;
  const staged = v.get<StagedPartialPreview | null>(key, null);
  if (!staged || staged.transaction.projectId !== v.id) {
    throw Error('局部编辑预演不存在或跨项目访问被拒绝');
  }
  if (staged.transaction.status === 'committed') {
    throw Error('已提交的局部编辑事务不能取消，请使用时间轴撤销');
  }
  staged.transaction.status = 'cancelled';
  v.put(key, staged);
  return { cancelled: true, previewId, transactionId: staged.transaction.transactionId, status: 'cancelled' };
}

export async function previewOrApplyPartialEdit(
  v: Vault,
  input: {
    request: Partial<PartialEditRequest> & { op: PartialEditRequest['op'] };
    expectedRevision?: string;
    previewId?: string;
    renderPreview?: boolean;
    sessionId?: string;
  },
) {
  if (input.previewId) {
    return v.lock(async () => {
      if (!input.expectedRevision) {
        throw Error('提交局部编辑必须传入 expectedRevision 校验版本');
      }
      const key = 'partial-previews/' + input.previewId;
      const staged = v.get<StagedPartialPreview | null>(key, null);
      if (!staged) throw Error('局部编辑预演不存在或已过期');
      if (staged.transaction.projectId !== v.id) {
        throw Error('预演事务属于其他工程，拒绝跨项目提交');
      }
      if (staged.transaction.status === 'cancelled') {
        throw Error('预演事务已取消，请重新预演');
      }
      if (Date.now() > staged.transaction.expiresAt || staged.transaction.status === 'expired') {
        staged.transaction.status = 'expired';
        v.put(key, staged);
        throw Error('预演事务已过期，请重新预演');
      }

      // Strictly verify op & explicit parameters BEFORE checking idempotency so spoof replays reject!
      assertCommitMatchesTransaction(input.request, staged.transaction);

      if (docSemanticHash(staged.proposedDoc) !== staged.transaction.proposedDocumentHash) {
        throw Error('预演提案哈希校验失败，预演状态可能被篡改');
      }
      if (input.expectedRevision !== staged.transaction.baseRevision) {
        throw Error('expectedRevision 与预演基线 baseRevision 不一致，禁止跳过冲突检测，请重新预演');
      }

      if (staged.transaction.status === 'committed') {
        return {
          applied: true,
          idempotent: true,
          transactionId: staged.transaction.transactionId,
          revision: staged.transaction.committedRevision,
          rangeMs: staged.rangeMs,
          deltaMs: staged.deltaMs,
        };
      }

      const { doc: currentDoc, revision: currentRevision } = project(v);
      if (currentRevision !== staged.transaction.baseRevision) {
        const merged = threeWayMergeTimeline(staged.baseDoc, currentDoc, staged.proposedDoc);
        if (!merged.merged) {
          staged.transaction.status = 'conflicted';
          v.put(key, staged);
          return {
            applied: false,
            conflict: true,
            currentRevision,
            conflicts: merged.conflicts,
            message: '检测到人工与 AI 修改同一区间或破坏人工保护，拒绝覆盖；请重新查看时间轴并规划局部调整',
          };
        }
        const snap = await v.store.saveProject(v.id, merged.doc, {
          expectedRevision: currentRevision,
          source: 'codex',
          action: 'partial_edit_merged',
          summary: `${staged.op} (三方安全合并，保留 ${merged.preservedHumanEdits} 处人工修改)`,
        });
        staged.transaction.status = 'committed';
        staged.transaction.committedRevision = snap.revision;
        v.put(key, staged);
        return {
          applied: true,
          merged: true,
          transactionId: staged.transaction.transactionId,
          preservedHumanEdits: merged.preservedHumanEdits,
          revision: snap.revision,
          diff: merged.diff,
          rangeMs: staged.rangeMs,
        };
      }

      const snap = await v.store.saveProject(v.id, staged.proposedDoc, {
        expectedRevision: currentRevision,
        source: 'codex',
        action: 'partial_edit',
        summary: staged.reason || `局部调整 ${staged.op}`,
      });
      staged.transaction.status = 'committed';
      staged.transaction.committedRevision = snap.revision;
      v.put(key, staged);
      return {
        applied: true,
        merged: false,
        transactionId: staged.transaction.transactionId,
        revision: snap.revision,
        rangeMs: staged.rangeMs,
        deltaMs: staged.deltaMs,
      };
    });
  }

  // Non-destructive preview mode
  const { doc: currentDoc, revision: currentRevision } = project(v);
  const shots = readShots(v);
  let req: PartialEditRequest = {
    ...input.request,
    mode: input.request.mode ?? 'LOCK_DURATION',
    scope: input.request.scope ?? {},
  };
  if (req.op === 'restore_range' && !req.restoreBaseDoc) {
    const entries = v.store.getHistory(v.id).versions;
    const prev = entries[0];
    if (prev) {
      const html = versionInfo(v.store.resolveSafeProjectFile(v.id, 'film.html'), prev.id).html;
      req = { ...req, restoreBaseDoc: parseFilmHtml(html, { id: v.id }) };
    }
  }
  const result = applyPartialEdit(currentDoc, req, shots);
  const canonicalReq = buildCanonicalRequest(req);
  const requestHash = canonicalHash(canonicalReq);
  const proposedDocumentHash = docSemanticHash(result.doc);
  const dependencyHash = canonicalHash({
    affectedTrackIds: result.affectedTrackIds,
    affectedClipIds: result.affectedClipIds,
    rangeMs: result.rangeMs,
  });
  const createdAt = Date.now();
  txNonce = (txNonce + 1) % 1_000_000;
  const uid = crypto
    .createHash('sha256')
    .update(JSON.stringify([v.id, currentRevision, requestHash, proposedDocumentHash, createdAt, txNonce, crypto.randomUUID()]))
    .digest('hex')
    .slice(0, 16);
  const previewId = 'pp' + uid;

  let watchFile: string | undefined;
  if (input.renderPreview) {
    const w = await watch(v, result.doc, previewId);
    watchFile = w.file;
  }

  const transaction: EditTransaction = {
    transactionId: previewId,
    projectId: v.id,
    op: req.op,
    sessionId: input.sessionId,
    baseRevision: currentRevision,
    requestHash,
    canonicalRequest: canonicalReq,
    proposedDocumentHash,
    dependencyHash,
    affectedTrackIds: result.affectedTrackIds,
    affectedClipIds: result.affectedClipIds,
    affectedRanges: [result.rangeMs],
    createdAt,
    expiresAt: createdAt + 3600_000,
    status: 'staged',
  };

  v.put('partial-previews/' + previewId, {
    transaction,
    previewId,
    baseRevision: currentRevision,
    baseDoc: currentDoc,
    proposedDoc: result.doc,
    rangeMs: result.rangeMs,
    deltaMs: result.deltaMs,
    diff: result.diff,
    op: req.op,
    reason: req.reason,
    watchFile,
    createdAt,
  } satisfies StagedPartialPreview);

  return {
    previewId,
    transactionId: transaction.transactionId,
    requestHash,
    proposedDocumentHash,
    expectedRevision: currentRevision,
    rangeMs: result.rangeMs,
    deltaMs: result.deltaMs,
    diff: result.diff,
    warnings: result.warnings,
    watchFile,
    applied: false,
    note: '未修改工程文件；传入 previewId 与 expectedRevision 提交应用',
  };
}
