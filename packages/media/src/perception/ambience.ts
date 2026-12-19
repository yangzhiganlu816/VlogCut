import type { AudioInfo } from '@vlogcut/core/intelligence';

export interface AmbienceContinuityAssessment {
  compatible: boolean;
  levelDiffDb: number;
  recommendedCrossfadeSec: number;
  reason: string;
}

export function assessAmbienceContinuity(a: AudioInfo, b: AudioInfo): AmbienceContinuityAssessment {
  if (a.state === 'none' || b.state === 'none') {
    return {
      compatible: false,
      levelDiffDb: 0,
      recommendedCrossfadeSec: 0,
      reason: '至少一侧无音轨，无需环境声衔接',
    };
  }
  const rmsA = a.rmsDb ?? -36;
  const rmsB = b.rmsDb ?? -36;
  const diff = Number(Math.abs(rmsA - rmsB).toFixed(2));
  if (diff <= 6) {
    return {
      compatible: true,
      levelDiffDb: diff,
      recommendedCrossfadeSec: 0.12,
      reason: '环境底噪电平接近，可用短淡化平滑衔接',
    };
  }
  return {
    compatible: false,
    levelDiffDb: diff,
    recommendedCrossfadeSec: 0.32,
    reason: `环境电平差异 ${diff}dB，建议 0.32s 交叉淡化或 J/L Cut 声桥`,
  };
}
