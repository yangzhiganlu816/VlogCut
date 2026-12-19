import { getFfmpegPath } from '../ffmpeg.js';
import { runMedia } from './runtime.js';
import type { MediaMetadata } from './metadata.js';
import type { Quality, AudioInfo } from '@vlogcut/core/intelligence';
import { analyzeMotionAndExposure } from './motion-analysis.js';
import { extractMomentCandidates } from './moment-analysis.js';
import { detectAudioEvents } from './audio-events.js';

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const db = (value: number) => Math.max(-120, 20 * Math.log10(value || 1e-6));
const round = (x: number) => Number(x.toFixed(4));
let capability: { bin: string; promise: Promise<string[]> } | undefined;
export function mediaFilters() {
  const bin = getFfmpegPath();
  if (capability?.bin === bin) return capability.promise;
  const promise = runMedia(bin, ['-hide_banner', '-filters']).then((r) =>
    [
      'select',
      'showinfo',
      'volumedetect',
      'silencedetect',
      'ebur128',
      'blackdetect',
      'freezedetect',
      'blurdetect',
      'signalstats',
      'drawtext',
    ].filter((n) => new RegExp('\\s' + n + '\\s').test(r.stdout.toString())),
  );
  capability = { bin, promise };
  promise.catch(() => {
    capability = undefined;
  });
  return promise;
}
const w = 128,
  h = 72,
  size = w * h;
function sample(buf: Buffer, prev: Buffer | undefined, t: number) {
  let under = 0,
    over = 0,
    black = 0,
    lap = 0,
    motion = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        p = buf[i];
      if (p < 24) under++;
      if (p > 241) over++;
      if (p < 9) black++;
      lap += (4 * p - buf[i - 1] - buf[i + 1] - buf[i - w] - buf[i + w]) ** 2;
      if (prev) motion += Math.abs(p - prev[i]);
    }
  let hash = 0n;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + 4) * w + x * 14 + 6;
      let diff = 0;
      for (let j = -3; j <= 3; j++)
        for (let k = -4; k <= 4; k++) diff += buf[i + j * w + k] - buf[i + j * w + k + 14];
      hash = (hash << 1n) | (diff > 0 ? 1n : 0n);
    }
  const n = (w - 2) * (h - 2);
  return {
    t,
    brightness: round(buf.reduce((a, b) => a + b, 0) / size),
    under: round(under / n),
    over: round(over / n),
    black: black / n > 0.985,
    sharp: round(Math.sqrt(lap / n)),
    motion: round(motion / n),
    hash: hash.toString(16).padStart(16, '0'),
  };
}
// 每次仅保留一帧灰度参考和不足一帧的尾部数据。高清视觉证据走独立路径。
export async function measureSource(file: string, m: MediaMetadata) {
  const frames: ReturnType<typeof sample>[] = [];
  const sound: { t: number; rms: number; peak: number }[] = [];
  const filters = await mediaFilters();
  let integrated: number | undefined, truePeak: number | undefined;
  if (m.hasVideo) {
    let previous: Buffer | undefined,
      tail: Buffer = Buffer.alloc(0);
    await runMedia(
      getFfmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-i',
        file,
        '-map',
        '0:V:0',
        '-an',
        '-vf',
        `${m.image ? '' : 'fps=4:round=up,'}scale=128:72:flags=area,format=gray`,
        '-pix_fmt',
        'gray',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      (chunk) => {
        const bytes = tail.length ? Buffer.concat([tail, chunk]) : chunk;
        let i = 0;
        while (i + size <= bytes.length) {
          const frame = bytes.subarray(i, i + size);
          frames.push(sample(frame, previous, frames.length * 250));
          previous = frame;
          i += size;
        }
        tail = bytes.subarray(i);
      },
    );
  }
  if (m.hasAudio) {
    let tail: Buffer = Buffer.alloc(0);
    const push = (b: Buffer) => {
      let energy = 0,
        peak = 0;
      for (let i = 0; i + 1 < b.length; i += 2) {
        const v = b.readInt16LE(i) / 32768;
        energy += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      sound.push({
        t: sound.length * 100,
        rms: round(db(Math.sqrt(energy / (b.length / 2)))),
        peak: round(db(peak)),
      });
    };
    const r = await runMedia(
      getFfmpegPath(),
      [
        '-hide_banner',
        '-nostats',
        '-i',
        file,
        '-map',
        '0:a:0',
        '-vn',
        ...(filters.includes('ebur128') ? ['-af', 'ebur128=peak=true:framelog=verbose'] : []),
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        's16le',
        'pipe:1',
      ],
      (chunk) => {
        const b = tail.length ? Buffer.concat([tail, chunk]) : chunk;
        let i = 0;
        for (; i + 3200 <= b.length; i += 3200) push(b.subarray(i, i + 3200));
        tail = b.subarray(i);
      },
    );
    if (tail.length) push(tail);
    const lu = r.stderr.match(/I:\s+(-?[\d.]+) LUFS/),
      tp = r.stderr.match(/Peak:\s+(-?[\d.]+) dBFS/);
    if (lu) integrated = Number(lu[1]);
    if (tp) truePeak = Number(tp[1]);
  }
  return { frames, sound, integrated, truePeak, filters };
}
export type Measurements = Awaited<ReturnType<typeof measureSource>>;
function windowRows<T extends { t: number }>(rows: T[], start: number, end: number, step: number) {
  return rows.slice(Math.ceil(start / step), Math.ceil(end / step));
}
export function technicalReport(data: Measurements, start: number, end: number, hasAudio: boolean) {
  const frames = windowRows(data.frames, start, end, 250),
    sound = windowRows(data.sound, start, end, 100);
  const motionWindows = [];
  const stableRanges: NonNullable<Quality['stableRanges']> = [];
  for (let t = start; t < end; t += 500) {
    const pair = windowRows(data.frames, t, Math.min(end, t + 500), 250);
    if (!pair.length) continue;
    const peak = Math.max(...pair.map((f) => (f.t === frames[0]?.t ? 0 : f.motion)));
    const motion = peak < 2 ? 'static' : peak < 12 ? 'gentle_move' : peak < 43 ? 'walk_follow' : 'fast_pan';
    const usable =
      motion !== 'fast_pan' &&
      !pair.some((f) => f.black || f.under > 0.96 || f.over > 0.98) &&
      !(pair.length > 1 && Math.abs(pair[0].motion - pair[1].motion) > 28 && t > start);
    const endMs = Math.min(t + 500, end);
    motionWindows.push({ startMs: t, endMs, motion, usable });
    if (!usable) continue;
    const prev = stableRanges.at(-1);
    if (prev?.endMs === t) {
      prev.endMs = endMs;
      if (peak > 12) prev.motion = motion;
    } else stableRanges.push({ startMs: t, endMs, motion });
  }
  const flags: string[] = [];
  const first = frames.find((f) => !f.black),
    last = [...frames].reverse().find((f) => !f.black);
  const sharpness = round(mean(frames.map((f) => f.sharp))),
    under = round(mean(frames.map((f) => f.under))),
    over = round(mean(frames.map((f) => f.over)));
  const motion = round(mean(frames.slice(1).map((f) => f.motion))),
    shake = round(mean(frames.slice(2).map((f, i) => Math.abs(f.motion - frames[i + 1].motion))));
  const blackRatio = round(frames.filter((f) => f.black).length / Math.max(1, frames.length));
  const freezeRatio = round(
    frames.slice(1).filter((f) => f.motion < 0.35).length / Math.max(1, frames.length - 1),
  );
  if (frames.length) {
    if (sharpness < 4) flags.push('低细节/可能失焦');
    if (under > 0.6) flags.push('低照度');
    if (over > 0.6) flags.push('高光占比高');
    if (blackRatio > 0) flags.push('黑帧候选');
    if (end - start >= 1000 && freezeRatio > 0.8) flags.push('持续静止/冻结候选');
    if (shake > 12) flags.push('运动突变');
  }
  const motionSummary = analyzeMotionAndExposure(frames, start, end);
  const quality: Quality = {
    sharpness,
    under,
    over,
    motion,
    shake,
    blackRatio,
    freezeRatio,
    flags,
    brightness: round(mean(frames.map((f) => f.brightness))),
    motionWindows,
    stableRanges,
    usableStartMs: first && !frames[0]?.black ? start : (first?.t ?? start),
    usableEndMs: last ? Math.min(end, last.t + 250) : end,
    sampleCount: frames.length,
    motionPeaksMs: motionSummary.motionPeaksMs,
    exposureDelta: motionSummary.exposureDelta,
    focusRiskRanges: motionSummary.focusRiskRanges,
    motionDirection: motionSummary.motionDirection,
  };
  const audible = sound.filter((s) => s.rms > -48);
  const usable: { startMs: number; endMs: number }[] = [];
  for (const row of audible) {
    const last = usable.at(-1);
    if (last && last.endMs === row.t) last.endMs = Math.min(end, row.t + 100);
    else usable.push({ startMs: row.t, endMs: Math.min(end, row.t + 100) });
  }
  const peakDb = sound.reduce((n, s) => Math.max(n, s.peak), -120),
    levels = sound.map((s) => s.rms).sort((a, b) => a - b);
  const audioFeatures: AudioInfo = !hasAudio
    ? { state: 'none' }
    : {
        state: audible.length ? 'unclassified' : 'silent',
        rmsDb: round(db(Math.sqrt(mean(sound.map((s) => 10 ** (s.rms / 10)))))),
        peakDb,
        silenceRatio: round(1 - audible.length / Math.max(1, sound.length)),
        clippingRisk: peakDb >= -0.1,
        dynamicDb: round(
          (levels[Math.floor(levels.length * 0.95)] ?? 0) - (levels[Math.floor(levels.length * 0.05)] ?? 0),
        ),
        usable,
      };
  const momentsResult = extractMomentCandidates(frames, sound, quality, audioFeatures, start, end);
  const audioEvents = hasAudio ? detectAudioEvents(sound, start, end).map((e) => e.note) : [];
  const fingerprints =
    frames.length <= 40
      ? frames.map((f) => f.hash)
      : Array.from({ length: 40 }, (_, i) => frames[Math.floor((i * (frames.length - 1)) / 39)].hash);
  return {
    quality,
    audioFeatures,
    fingerprints,
    ...momentsResult,
    motionDirection: motionSummary.motionDirection,
    audioEvents: audioEvents.length ? [...new Set(audioEvents)].slice(0, 6) : undefined,
    technicalScore: round(
      0.55 +
        Math.min(0.3, sharpness / 80) +
        0.15 * (1 - blackRatio) -
        (audioFeatures.clippingRisk ? 0.08 : 0),
    ),
  };
}
