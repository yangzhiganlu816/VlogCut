import { getFfmpegPath } from '../ffmpeg.js';
import { runMedia } from './runtime.js';

export interface MusicStructureReport {
  bpmCandidates: Array<{ bpm: number; confidence: number }>;
  primaryBpm: number;
  beatGridSec: number[];
  downbeatCandidatesSec: number[];
  onsetStrength: number[];
  energyEnvelope: Array<{ timeSec: number; rms: number; low: number; mid: number; high: number }>;
  energyChangePointsSec: number[];
  phraseBoundaryCandidatesSec: number[];
  climaxCandidatesSec: Array<{ startSec: number; endSec: number; score: number }>;
  naturalEndingCandidatesSec: number[];
  repetitionSegments: Array<{ startSec: number; endSec: number; similarity: number }>;
  disclaimer: string;
}

// Pure TS radix-2 FFT (256-point) on 16kHz audio frames -> zero native AI dependencies.
function bandEnergy256(samples: Float32Array, offset: number): { low: number; mid: number; high: number } {
  const N = 256;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    re[i] = (samples[offset + i] ?? 0) * win;
  }
  // Bit reversal
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
  // Bin spacing = 16000 / 256 = 62.5 Hz. Low: 62..250Hz (bins 1..4), Mid: 250..2000Hz (bins 5..32), High: 2000..8000Hz (bins 33..127)
  let low = 0,
    mid = 0,
    high = 0;
  for (let b = 1; b < 128; b++) {
    const mag = re[b] * re[b] + im[b] * im[b];
    if (b <= 4) low += mag;
    else if (b <= 32) mid += mag;
    else high += mag;
  }
  return {
    low: Number(Math.sqrt(low / 4).toFixed(5)),
    mid: Number(Math.sqrt(mid / 28).toFixed(5)),
    high: Number(Math.sqrt(high / 95).toFixed(5)),
  };
}

export async function analyzeMusicStructure(file: string): Promise<MusicStructureReport> {
  const chunks: Buffer[] = [];
  await runMedia(
    getFfmpegPath(),
    ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'],
    (chunk) => chunks.push(chunk),
  );
  const raw = Buffer.concat(chunks);
  const totalSamples = Math.floor(raw.length / 4);
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) samples[i] = raw.readFloatLE(i * 4);

  const step = 160; // 10ms at 16kHz
  const frameRms: number[] = [];
  const bands: Array<{ low: number; mid: number; high: number }> = [];
  for (let i = 0; i + 256 <= totalSamples; i += step) {
    let sum = 0;
    for (let k = 0; k < step; k++) sum += samples[i + k] * samples[i + k];
    frameRms.push(Math.sqrt(sum / step));
    if (frameRms.length % 10 === 1) {
      bands.push(bandEnergy256(samples, i));
    }
  }

  const onset = frameRms.map((x, i) => Number(Math.max(0, x - (frameRms[i - 1] ?? 0)).toFixed(6)));
  const beatGridSec: number[] = [];
  for (let i = 0; i < onset.length; i++) {
    const win = onset.slice(Math.max(0, i - 30), i + 31);
    const mean = win.reduce((a, b) => a + b, 0) / Math.max(1, win.length);
    if (
      onset[i] < Math.max(0.0001, mean * 2.8) ||
      onset[i] < Math.max(...onset.slice(Math.max(0, i - 12), i + 13))
    )
      continue;
    if (i / 100 - (beatGridSec.at(-1) ?? -1) >= 0.28) beatGridSec.push(Number((i / 100).toFixed(2)));
  }

  // Autocorrelation for top BPM candidates (60..190 BPM -> lag 31..100 in 10ms frames)
  const lagScores: Array<{ bpm: number; score: number }> = [];
  for (let lag = 31; lag <= 100; lag++) {
    let score = 0;
    for (let i = lag; i < onset.length; i++) score += onset[i] * onset[i - lag];
    lagScores.push({ bpm: Math.round(6000 / lag), score });
  }
  const maxLagScore = Math.max(1e-9, ...lagScores.map((l) => l.score));
  const bpmCandidates = lagScores
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((l) => ({ bpm: l.bpm, confidence: Number((l.score / maxLagScore).toFixed(3)) }));
  const primaryBpm = bpmCandidates[0]?.bpm ?? 0;

  // Downbeat candidates: every 4th beat or strong low-band onset
  const downbeatCandidatesSec = beatGridSec.filter((_, idx) => idx % 4 === 0);

  // 1-second energy envelope
  const energyEnvelope: MusicStructureReport['energyEnvelope'] = [];
  for (let secIdx = 0; secIdx * 100 < frameRms.length; secIdx++) {
    const slice = frameRms.slice(secIdx * 100, (secIdx + 1) * 100);
    const avgRms = slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
    const bSlice = bands.slice(secIdx * 10, (secIdx + 1) * 10);
    const avgBand = (key: 'low' | 'mid' | 'high') =>
      Number((bSlice.reduce((a, b) => a + b[key], 0) / Math.max(1, bSlice.length)).toFixed(5));
    energyEnvelope.push({
      timeSec: secIdx,
      rms: Number(avgRms.toFixed(5)),
      low: avgBand('low'),
      mid: avgBand('mid'),
      high: avgBand('high'),
    });
  }

  const avgAll = energyEnvelope.reduce((a, b) => a + b.rms, 0) / Math.max(1, energyEnvelope.length);
  const energyChangePointsSec: number[] = [];
  for (let i = 1; i < energyEnvelope.length; i++) {
    const delta = Math.abs(energyEnvelope[i].rms - energyEnvelope[i - 1].rms);
    if (delta > Math.max(0.015, avgAll * 0.45)) {
      energyChangePointsSec.push(energyEnvelope[i].timeSec);
    }
  }

  // Phrase boundary candidates (typically 4 or 8 bars, or energy shifts aligned to downbeats)
  const phraseBoundaryCandidatesSec = [
    ...new Set([
      ...downbeatCandidatesSec.filter((_, i) => i % 2 === 0),
      ...energyChangePointsSec,
    ]),
  ]
    .sort((a, b) => a - b)
    .slice(0, 32);

  // Climax candidates (high energy 4s+ windows)
  const climaxCandidatesSec: MusicStructureReport['climaxCandidatesSec'] = [];
  for (let i = 0; i + 4 <= energyEnvelope.length; i += 4) {
    const win = energyEnvelope.slice(i, i + 4);
    const mean = win.reduce((a, b) => a + b.rms, 0) / 4;
    if (mean > avgAll * 1.15) {
      climaxCandidatesSec.push({
        startSec: win[0].timeSec,
        endSec: win.at(-1)!.timeSec + 1,
        score: Number((mean / Math.max(1e-6, avgAll)).toFixed(3)),
      });
    }
  }

  // Natural ending candidates: sustained decay toward end or quiet tail
  const naturalEndingCandidatesSec: number[] = [];
  for (let i = Math.max(1, energyEnvelope.length - 10); i < energyEnvelope.length; i++) {
    if (energyEnvelope[i].rms < energyEnvelope[i - 1].rms * 0.7 && energyEnvelope[i].rms < avgAll * 0.6) {
      naturalEndingCandidatesSec.push(energyEnvelope[i].timeSec);
    }
  }
  if (energyEnvelope.length) naturalEndingCandidatesSec.push(energyEnvelope.length);

  // Simple self-similarity repetition check on 4s chunks
  const repetitionSegments: MusicStructureReport['repetitionSegments'] = [];
  for (let i = 0; i + 8 <= energyEnvelope.length; i += 4) {
    const a = energyEnvelope.slice(i, i + 4);
    const b = energyEnvelope.slice(i + 4, i + 8);
    const diff = a.reduce((acc, x, idx) => acc + Math.abs(x.rms - b[idx].rms), 0) / 4;
    const sim = Math.max(0, 1 - diff / Math.max(0.01, avgAll));
    if (sim >= 0.72) {
      repetitionSegments.push({
        startSec: a[0].timeSec,
        endSec: b.at(-1)!.timeSec + 1,
        similarity: Number(sim.toFixed(3)),
      });
    }
  }

  return {
    bpmCandidates,
    primaryBpm,
    beatGridSec,
    downbeatCandidatesSec,
    onsetStrength: onset.filter((_, i) => i % 10 === 0).slice(0, 600),
    energyEnvelope,
    energyChangePointsSec,
    phraseBoundaryCandidatesSec,
    climaxCandidatesSec,
    naturalEndingCandidatesSec: [...new Set(naturalEndingCandidatesSec)].sort((a, b) => a - b),
    repetitionSegments,
    disclaimer: '以上为 DSP 能量与节拍候选信号，音乐段落语义（如前奏/副歌）需外部 Agent 结合听感确认',
  };
}
