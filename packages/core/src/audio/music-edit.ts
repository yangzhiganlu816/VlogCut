export interface MusicPhraseCandidate {
  startSec: number;
  endSec: number;
  energy: 'low' | 'medium' | 'high';
  climaxCandidate?: boolean;
  naturalEndingCandidate?: boolean;
}

export function selectMusicTrimRange(
  phrases: MusicPhraseCandidate[],
  targetDurationSec: number,
  options: { preferClimaxAtRatio?: number } = {},
): { inSec: number; outSec: number; fadeInSec: number; fadeOutSec: number; reason: string } {
  if (!phrases.length) {
    return {
      inSec: 0,
      outSec: targetDurationSec,
      fadeInSec: 0.15,
      fadeOutSec: Math.min(0.8, targetDurationSec * 0.2),
      reason: '无乐句分段，按目标时长起点截取并自然淡出',
    };
  }
  const totalAvailable = phrases.at(-1)!.endSec;
  if (totalAvailable <= targetDurationSec) {
    return {
      inSec: 0,
      outSec: totalAvailable,
      fadeInSec: 0.15,
      fadeOutSec: Math.min(0.8, totalAvailable * 0.15),
      reason: '音乐短于目标时长，完整使用到结尾候选',
    };
  }

  const naturalEnd = phrases.find((p) => p.naturalEndingCandidate && p.endSec >= targetDurationSec * 0.85);
  if (naturalEnd) {
    const inSec = Math.max(0, naturalEnd.endSec - targetDurationSec);
    return {
      inSec: Number(inSec.toFixed(3)),
      outSec: Number((inSec + targetDurationSec).toFixed(3)),
      fadeInSec: inSec > 0 ? 0.35 : 0.1,
      fadeOutSec: 0.4,
      reason: '对齐可用乐句自然结束候选区间',
    };
  }

  const climax = phrases.find((p) => p.climaxCandidate);
  if (climax && options.preferClimaxAtRatio !== undefined) {
    const desiredClimaxAt = targetDurationSec * options.preferClimaxAtRatio;
    const inSec = Math.max(0, Math.min(totalAvailable - targetDurationSec, climax.startSec - desiredClimaxAt));
    return {
      inSec: Number(inSec.toFixed(3)),
      outSec: Number((inSec + targetDurationSec).toFixed(3)),
      fadeInSec: inSec > 0 ? 0.35 : 0.1,
      fadeOutSec: 0.6,
      reason: '对齐音乐高潮候选到成片重点位置',
    };
  }

  return {
    inSec: 0,
    outSec: targetDurationSec,
    fadeInSec: 0.12,
    fadeOutSec: 0.6,
    reason: '从首乐句切入，按目标时长平滑淡出',
  };
}
