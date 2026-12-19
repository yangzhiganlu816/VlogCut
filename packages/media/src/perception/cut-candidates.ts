import type { Quality } from '@vlogcut/core/intelligence';

export interface CutCandidatePoint {
  timeMs: number;
  side: 'in' | 'out';
  score: number;
  reason: string;
}

export function suggestCutCandidates(
  quality: Quality,
  startMs: number,
  endMs: number,
): CutCandidatePoint[] {
  const points: CutCandidatePoint[] = [];
  const windows = quality.motionWindows ?? [];
  const focusRisks = quality.focusRiskRanges ?? [];

  const inRisk = (t: number) => focusRisks.some((r) => t >= r.startMs && t < r.endMs);

  for (const w of windows) {
    if (!w.usable || inRisk(w.startMs)) continue;
    points.push({
      timeMs: w.startMs,
      side: 'in',
      score: w.motion === 'static' ? 0.8 : 0.75,
      reason: `可用入点 (${w.motion})`,
    });
    points.push({
      timeMs: w.endMs,
      side: 'out',
      score: w.motion === 'static' ? 0.8 : 0.72,
      reason: `可用出点 (${w.motion})`,
    });
  }

  if (!points.length) {
    points.push({ timeMs: quality.usableStartMs ?? startMs, side: 'in', score: 0.6, reason: '首有效帧' });
    points.push({ timeMs: quality.usableEndMs ?? endMs, side: 'out', score: 0.6, reason: '末有效帧' });
  }

  return points.slice(0, 16);
}
