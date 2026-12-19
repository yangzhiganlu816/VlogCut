import { z } from 'zod';
import { id, ms, type EvidenceRecord } from '@vlogcut/core/intelligence';
import { evidenceCapturedRange, listEvidenceLedger, parseAckRange } from './evidence.js';
import { currentSource, libraryRevision, shotFor } from './library.js';
import { shortId, type Vault } from './vault.js';

const notes = z.array(z.string().trim().min(1).max(300)).max(8).default([]);
export const observationInput = z.object({
  shotId: id, evidenceId: id, expectedLibraryRevision: id,
  modality: z.enum(['visual', 'audio']),
  startMs: ms, endMs: ms.optional(),
  observed: z.string().trim().min(1).max(600),
  inference: notes, suggestions: notes, unknowns: notes,
  use: z.enum(['keep', 'reserve', 'omit', 'undecided']).default('undecided'),
}).strict();

type Input = z.output<typeof observationInput>;
type RecordRow = Input & { observationId: string; basis: string; coverage: 'point' | 'continuous' };
const key = 'observations/rows';

// 一条记录只陈述一种模态。离散帧不允许用首尾包围出虚假的连续覆盖。
function basisFor(a: Input, e: EvidenceRecord | undefined, v: Vault, sourceHash: string) {
  if (!e || e.state !== 'CONFIRMED' || !e.confirmedAt || e.shotId !== a.shotId ||
      (e.projectId && e.projectId !== v.id) || e.sourceHash !== sourceHash || e.planId || e.renderHash) return;
  const continuous = e.kind === 'motion_clip' || e.kind === 'audio_snippet';
  if (a.modality === 'audio' ? e.kind !== 'audio_snippet' : !['motion_clip','frame_sequence','full_frame','roi_frame','contact_sheet'].includes(e.kind)) return;
  const range = evidenceCapturedRange(e);
  if (!range) return;
  const ack = parseAckRange(e.meta?.visibleRange);
  const start = Math.max(range.startMs, ack?.startMs ?? range.startMs);
  const end = Math.min(range.endMs, ack?.endMs ?? range.endMs);
  if (a.startMs < start || a.startMs > end) return;
  if (continuous) {
    if (a.endMs === undefined || a.endMs <= a.startMs || a.endMs > end) return;
  } else {
    const samples = e.meta?.sampledTimesMs;
    if (a.endMs !== undefined || !(Array.isArray(samples) ? samples.includes(a.startMs) : e.sourceTimeMs === a.startMs)) return;
  }
  return { coverage: continuous ? 'continuous' as const : 'point' as const,
    basis: shortId('basis', e.evidenceId, e.sourceHash, e.confirmedAt, e.generationVersion, start, end) };
}

export async function submitObservation(v: Vault, input: Input) {
  return v.lock(async () => {
    if (libraryRevision(v) !== input.expectedLibraryRevision) throw Error('素材库版本冲突，请刷新 inspect.report');
    const shot = shotFor(v, input.shotId);
    await currentSource(v, shot);
    if (shot.excluded || input.startMs < shot.startMs || input.startMs >= shot.endMs || (input.endMs ?? 0) > shot.endMs)
      throw Error('已排除或超出源镜头范围');
    const rec = listEvidenceLedger(v, input.shotId).find(e => e.evidenceId === input.evidenceId);
    const binding = basisFor(input, rec, v, shot.sourceHash);
    if (!binding) throw Error('需已确认的同镜头、同模态证据；采样帧仅允许实际时间点，连续片段需给出覆盖范围');
    const observationId = shortId('obs', input, binding);
    const rows = v.get<RecordRow[]>(key, []);
    const duplicate = rows.some(row => row.observationId === observationId);
    if (!duplicate) v.put(key, [...rows, { ...input, observationId, ...binding }]);
    return { observationId, duplicate, coverage: binding.coverage, advisoryOnly: true };
  });
}

export async function listObservations(v: Vault, a: {shotId:string;offset:number;limit:number}) {
  const shot = shotFor(v, a.shotId);
  await currentSource(v, shot);
  const ledger = new Map(listEvidenceLedger(v, a.shotId).map(e => [e.evidenceId, e]));
  const rows = v.get<RecordRow[]>(key, []).filter(r => r.shotId === a.shotId).sort((x,y) => x.startMs-y.startMs);
  const items = rows.slice(a.offset, a.offset + a.limit).map(row => {
    const binding = basisFor(row, ledger.get(row.evidenceId), v, shot.sourceHash);
    if (shot.excluded || binding?.basis !== row.basis) return { observationId: row.observationId, status: 'STALE' };
    const { basis: _, ...item } = row;
    return { ...item, status: 'AGENT_REPORTED' };
  });
  return { shotId: a.shotId, total:rows.length, items, advisoryOnly:true,
    nextOffset: a.offset + items.length < rows.length ? a.offset + items.length : null,
    instruction:'外部观察记录仅供复核；不等价于人工选择，不覆盖锁定，不自动编入初剪。' };
}
