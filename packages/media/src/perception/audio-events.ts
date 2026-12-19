import type { SoundSample } from './moment-analysis.js';

export interface AudioEventCandidate {
  kind: 'sudden_silence' | 'clipping_risk' | 'transient_burst' | 'ambience_floor';
  startMs: number;
  endMs: number;
  peakDb: number;
  rmsDb: number;
  note: string;
}

export function detectAudioEvents(sound: SoundSample[], startMs: number, endMs: number): AudioEventCandidate[] {
  const events: AudioEventCandidate[] = [];
  if (!sound.length) return events;

  for (let i = 0; i < sound.length; i++) {
    const s = sound[i];
    if (s.peak >= -0.2) {
      events.push({
        kind: 'clipping_risk',
        startMs: Math.max(startMs, s.t),
        endMs: Math.min(endMs, s.t + 100),
        peakDb: s.peak,
        rmsDb: s.rms,
        note: '峰值接近 0 dBFS，存在爆音风险',
      });
    }
    const prev = sound[i - 1];
    if (prev && prev.rms > -28 && s.rms < -52) {
      events.push({
        kind: 'sudden_silence',
        startMs: Math.max(startMs, s.t),
        endMs: Math.min(endMs, s.t + 200),
        peakDb: s.peak,
        rmsDb: s.rms,
        note: '音量骤降，注意切点断音感',
      });
    } else if (prev && s.rms - prev.rms > 16 && s.rms > -26) {
      events.push({
        kind: 'transient_burst',
        startMs: Math.max(startMs, s.t),
        endMs: Math.min(endMs, s.t + 100),
        peakDb: s.peak,
        rmsDb: s.rms,
        note: '瞬态声响（笑声/脚步/关门/敲击候选）',
      });
    }
  }
  return events.slice(0, 24);
}
