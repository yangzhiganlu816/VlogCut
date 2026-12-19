import type { MomentCandidate, Quality, AudioInfo, TimeRange } from '@vlogcut/core/intelligence';
import type { FrameSample } from './motion-analysis.js';

export interface SoundSample {
  t: number;
  rms: number;
  peak: number;
}

export interface MultiMomentResult {
  moments: MomentCandidate[];
  bestStableRange?: TimeRange;
  bestMotionRange?: TimeRange;
  bestAudioRange?: TimeRange;
  bestOpeningRange?: TimeRange;
  bestClosingRange?: TimeRange;
  bestActionRange?: TimeRange;
}

function clampRange(startMs: number, endMs: number, minBound: number, maxBound: number): TimeRange {
  const s = Math.max(minBound, Math.min(maxBound - 100, Math.round(startMs)));
  const e = Math.min(maxBound, Math.max(s + 100, Math.round(endMs)));
  return { startMs: s, endMs: e };
}

export function extractMomentCandidates(
  frames: FrameSample[],
  sound: SoundSample[],
  quality: Quality,
  audio: AudioInfo,
  startMs: number,
  endMs: number,
): MultiMomentResult {
  const moments: MomentCandidate[] = [];
  const duration = endMs - startMs;

  // 1. Best stable range (longest clean stable range)
  const stableSorted = [...(quality.stableRanges ?? [])]
    .filter((r) => r.endMs - r.startMs >= 400)
    .sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs));
  const bestStableRange = stableSorted[0]
    ? { startMs: stableSorted[0].startMs, endMs: stableSorted[0].endMs }
    : undefined;
  if (bestStableRange) {
    moments.push({
      kind: 'stable',
      ...bestStableRange,
      score: 0.72,
      reason: `稳定可用区间 (${((bestStableRange.endMs - bestStableRange.startMs) / 1000).toFixed(1)}s)`,
    });
  }

  // 2. Best motion / action range (around strongest non-shake motion peak with setup + follow-through)
  const peaks = quality.motionPeaksMs ?? [];
  let bestMotionRange: TimeRange | undefined;
  let bestActionRange: TimeRange | undefined;
  if (peaks.length && frames.length >= 2) {
    let bestPeak = peaks[0];
    let bestScore = -1;
    for (const p of peaks) {
      const f = frames.find((x) => x.t === p);
      if (!f || f.black) continue;
      const sc = Math.min(35, f.motion) * (f.sharp / Math.max(1, quality.sharpness));
      if (sc > bestScore) {
        bestScore = sc;
        bestPeak = p;
      }
    }
    const halfWin = Math.min(1800, Math.max(800, Math.round(duration * 0.3)));
    bestActionRange = clampRange(bestPeak - halfWin, bestPeak + halfWin, startMs, endMs);
    bestMotionRange = clampRange(bestPeak - 1000, bestPeak + 1400, startMs, endMs);
    moments.push({
      kind: 'action',
      ...bestActionRange,
      score: 0.86,
      reason: `运动峰值中心 (${(bestPeak / 1000).toFixed(2)}s)，保留前后动作余量`,
    });
    moments.push({
      kind: 'motion',
      ...bestMotionRange,
      score: 0.8,
      reason: '动态运动高光区间',
    });
  }

  // 3. Best audio range (strongest clean audible span without clipping)
  let bestAudioRange: TimeRange | undefined;
  if (audio.state !== 'none' && audio.usable?.length && sound.length) {
    const scoredAudio = audio.usable
      .filter((r) => r.endMs - r.startMs >= 400)
      .map((r) => {
        const seg = sound.filter((s) => s.t >= r.startMs && s.t < r.endMs);
        const avgRms = seg.length ? seg.reduce((a, b) => a + b.rms, 0) / seg.length : -60;
        const maxPeak = seg.length ? Math.max(...seg.map((s) => s.peak)) : -60;
        const clipPenalty = maxPeak > -0.3 ? 15 : 0;
        return { range: r, score: avgRms - clipPenalty + Math.min(6, (r.endMs - r.startMs) / 1000) };
      })
      .sort((a, b) => b.score - a.score);
    if (scoredAudio[0]) {
      bestAudioRange = scoredAudio[0].range;
      moments.push({
        kind: 'audio',
        ...bestAudioRange,
        score: 0.78,
        reason: '有效声音/现场环境声区间',
      });
    }
  }

  // 4. Best opening & closing ranges (skip black/blur head or tail)
  const cleanFrames = frames.filter((f) => !f.black && f.under < 0.92 && f.over < 0.94);
  const bestOpeningRange =
    cleanFrames.length > 0
      ? clampRange(cleanFrames[0].t, cleanFrames[0].t + Math.min(3500, duration), startMs, endMs)
      : undefined;
  if (bestOpeningRange) {
    moments.push({
      kind: 'opening',
      ...bestOpeningRange,
      score: 0.7,
      reason: '有效首帧起幅区间，避开片头黑帧或曝光异常',
    });
  }

  const lastClean = cleanFrames.at(-1);
  const bestClosingRange = lastClean
    ? clampRange(lastClean.t + 250 - Math.min(3500, duration), lastClean.t + 250, startMs, endMs)
    : undefined;
  if (bestClosingRange) {
    moments.push({
      kind: 'closing',
      ...bestClosingRange,
      score: 0.68,
      reason: '有效落幅收尾区间',
    });
  }

  return {
    moments,
    bestStableRange,
    bestMotionRange,
    bestAudioRange,
    bestOpeningRange,
    bestClosingRange,
    bestActionRange,
  };
}
