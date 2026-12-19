import type { Segment } from '../intelligence/contracts.js';

export function findDialogueAtCut(
  segments: Segment[],
  assetId: string,
  cutMs: number,
  paddingMs = 80,
): Segment | undefined {
  return segments.find(
    (s) => s.assetId === assetId && s.startMs - paddingMs < cutMs && s.endMs + paddingMs > cutMs,
  );
}

export function expandRangeForDialogueProtection(
  segments: Segment[],
  assetId: string,
  range: { startMs: number; endMs: number },
  maxStartMs: number,
  maxEndMs: number,
): { startMs: number; endMs: number; protectedSegments: string[] } {
  let { startMs, endMs } = range;
  const protectedSegments: string[] = [];
  for (const seg of segments) {
    if (seg.assetId !== assetId) continue;
    if (seg.endMs > startMs && seg.startMs < endMs) {
      startMs = Math.max(maxStartMs, Math.min(startMs, seg.startMs));
      endMs = Math.min(maxEndMs, Math.max(endMs, seg.endMs));
      protectedSegments.push(seg.segmentId);
    }
  }
  return { startMs, endMs, protectedSegments };
}
