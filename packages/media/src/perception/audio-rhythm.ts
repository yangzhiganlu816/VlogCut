import { getFfmpegPath } from '../ffmpeg.js';
import { runMedia } from './runtime.js';
export async function audioRhythm(file: string) {
  const energy: number[] = [];
  let tail: Buffer = Buffer.alloc(0);
  // 10 ms RMS，流式解析，跨数据块保留不完整的采样窗。
  await runMedia(
    getFfmpegPath(),
    ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'],
    (chunk) => {
      const data = Buffer.concat([tail, chunk]);
      let i = 0;
      for (; i + 640 <= data.length; i += 640) {
        let sum = 0;
        for (let k = i; k < i + 640; k += 4) sum += data.readFloatLE(k) ** 2;
        energy.push(Math.sqrt(sum / 160));
      }
      tail = data.subarray(i);
    },
  );
  const onset = energy.map((x, i) => Math.max(0, x - (energy[i - 1] ?? 0)));
  const beats: number[] = [];
  for (let i = 0; i < onset.length; i++) {
    const window = onset.slice(Math.max(0, i - 30), i + 31),
      mean = window.reduce((a, b) => a + b, 0) / window.length;
    if (
      onset[i] < Math.max(0.0001, mean * 3) ||
      onset[i] < Math.max(...onset.slice(Math.max(0, i - 12), i + 13))
    )
      continue;
    if (i / 100 - (beats.at(-1) ?? -1) >= 0.28) beats.push(i / 100);
  }
  let bpm = 0,
    peak = 0;
  for (let lag = 30; lag <= 100; lag++) {
    let score = 0;
    for (let i = lag; i < onset.length; i++) score += onset[i] * onset[i - lag];
    if (score > peak) {
      peak = score;
      bpm = Math.round(6000 / lag);
    }
  }
  const levels: number[] = [];
  for (let i = 0; i < energy.length; i += 400) {
    const part = energy.slice(i, i + 400);
    levels.push(part.reduce((a, b) => a + b, 0) / part.length);
  }
  const avg = levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length);
  const energySections = levels.map((v, i) => ({
    start: i * 4,
    end: Math.min(i * 4 + 4, energy.length / 100),
    energy: v > avg * 1.12 ? 'high' : 'low',
    suggestedShotSec: v > avg * 1.12 ? 1.6 : i === 0 || i === levels.length - 1 ? 4.8 : 3.2,
  }));
  return { beats, bpm, energySections };
}
