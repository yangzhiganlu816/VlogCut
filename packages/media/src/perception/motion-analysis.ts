import type { TimeRange } from '@vlogcut/core/intelligence';

export interface FrameSample {
  t: number;
  brightness: number;
  under: number;
  over: number;
  black: boolean;
  sharp: number;
  motion: number;
  hash: string;
  quadrantShiftX?: number;
  quadrantShiftY?: number;
}

export interface MotionAnalysisSummary {
  motionPeaksMs: number[];
  exposureDelta: number;
  focusRiskRanges: TimeRange[];
  motionDirection: 'left' | 'right' | 'up' | 'down' | 'push' | 'pull' | 'static' | 'mixed';
}

export function analyzeMotionAndExposure(frames: FrameSample[], startMs: number, endMs: number): MotionAnalysisSummary {
  if (!frames.length) {
    return {
      motionPeaksMs: [],
      exposureDelta: 0,
      focusRiskRanges: [],
      motionDirection: 'static',
    };
  }

  const meanSharp = frames.reduce((acc, f) => acc + f.sharp, 0) / frames.length;
  const focusRiskRanges: TimeRange[] = [];
  const motionPeaksMs: number[] = [];

  let minBright = frames[0].brightness;
  let maxBright = frames[0].brightness;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.brightness < minBright) minBright = f.brightness;
    if (f.brightness > maxBright) maxBright = f.brightness;

    // Local motion peak detection (excluding hard jump / shake > 43)
    const prev = frames[i - 1]?.motion ?? 0;
    const next = frames[i + 1]?.motion ?? 0;
    if (f.motion >= 4 && f.motion < 43 && f.motion >= prev && f.motion >= next) {
      motionPeaksMs.push(f.t);
    }

    // Focus risk: sharpness drops below 45% of shot mean or below 3.2
    const blurry = f.sharp < Math.max(2.8, meanSharp * 0.45) && !f.black;
    if (blurry) {
      const fEnd = Math.min(endMs, f.t + 250);
      const last = focusRiskRanges.at(-1);
      if (last && last.endMs === f.t) last.endMs = fEnd;
      else focusRiskRanges.push({ startMs: Math.max(startMs, f.t), endMs: fEnd });
    }
  }

  const avgMotion = frames.reduce((acc, f) => acc + f.motion, 0) / frames.length;
  let motionDirection: MotionAnalysisSummary['motionDirection'] = 'static';
  if (avgMotion >= 2) {
    const sx = frames.reduce((acc, f) => acc + (f.quadrantShiftX ?? 0), 0) / frames.length;
    const sy = frames.reduce((acc, f) => acc + (f.quadrantShiftY ?? 0), 0) / frames.length;
    if (Math.abs(sx) > Math.abs(sy) * 1.4 && Math.abs(sx) > 0.8) {
      motionDirection = sx > 0 ? 'right' : 'left';
    } else if (Math.abs(sy) > Math.abs(sx) * 1.4 && Math.abs(sy) > 0.8) {
      motionDirection = sy > 0 ? 'down' : 'up';
    } else {
      motionDirection = 'mixed';
    }
  }

  return {
    motionPeaksMs: motionPeaksMs.slice(0, 12),
    exposureDelta: Number((maxBright - minBright).toFixed(2)),
    focusRiskRanges,
    motionDirection,
  };
}
