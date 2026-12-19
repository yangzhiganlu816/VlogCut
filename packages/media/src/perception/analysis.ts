import path from 'node:path';
import { mediaFilters } from './quality.js';
import { getFfmpegPath } from '../ffmpeg.js';
import { probeMediaMetadata, type MediaMetadata } from './metadata.js';
import { cachedFile, runMedia } from './runtime.js';

export interface AnalysisOptions {
  threshold?: number;
  noiseDb?: number;
  minDuration?: number;
}
export async function detectScenesAndSilence(
  filePath: string,
  opts: AnalysisOptions = {},
  metadata?: MediaMetadata,
) {
  const { threshold = 0.3, noiseDb = -32, minDuration = 0.45 } = opts;
  if (
    ![threshold, noiseDb, minDuration].every(Number.isFinite) ||
    threshold < 0 ||
    threshold > 1 ||
    noiseDb > 0 ||
    minDuration <= 0
  )
    throw new RangeError('分析阈值无效');
  const m = metadata ?? (await probeMediaMetadata(filePath));
  const sceneCuts: number[] = [];
  const silences: { start: number; end: number; duration: number }[] = [];
  let volume: { meanDb: number; peakDb: number } | undefined;
  const available = await mediaFilters();
  const video = m.hasVideo && available.includes('select') && available.includes('showinfo');
  const af = [
    available.includes('silencedetect') ? 'silencedetect=noise=' + noiseDb + 'dB:d=' + minDuration : '',
    available.includes('volumedetect') ? 'volumedetect' : '',
  ].filter(Boolean);
  const degraded = ['select', 'showinfo', 'silencedetect', 'volumedetect'].filter(
    (n) => !available.includes(n),
  );
  if (!m.image && (video || (m.hasAudio && af.length))) {
    const { stderr } = await runMedia(getFfmpegPath(), [
      '-hide_banner',
      '-nostdin',
      '-nostats',
      '-i',
      path.resolve(filePath),
      ...(video
        ? ['-map', '0:V:0', '-vf', `select='gt(scene,${threshold})',showinfo`, '-fps_mode', 'vfr']
        : ['-vn']),
      ...(m.hasAudio && af.length ? ['-map', '0:a:0', '-af', af.join(',')] : ['-an']),
      '-f',
      'null',
      '-',
    ]);
    for (const match of stderr.matchAll(/Parsed_showinfo[^\r\n]*?pts_time:\s*([-+\d.eE]+)/g))
      sceneCuts.push(Number(match[1]));
    let start: number | undefined;
    for (const match of stderr.matchAll(/silence_(start|end):\s*([-+\d.eE]+)/g)) {
      if (match[1] === 'start') start = Number(match[2]);
      else if (start != null) {
        const end = Number(match[2]);
        silences.push({ start, end, duration: Number((end - start).toFixed(6)) });
        start = undefined;
      }
    }
    if (start != null && m.duration > start)
      silences.push({ start, end: m.duration, duration: m.duration - start });
    const mean = stderr.match(/mean_volume:\s*([-\d.]+) dB/),
      peak = stderr.match(/max_volume:\s*([-\d.]+) dB/);
    if (mean && peak) volume = { meanDb: Number(mean[1]), peakDb: Number(peak[1]) };
  }
  return { sceneCuts, silences, volume, degraded };
}
export async function extractLightweightAudio(
  filePath: string,
  cacheDir?: string,
  range?: { startMs: number; endMs: number },
) {
  return cachedFile(filePath, cacheDir, 'wav', ['pcm_s16le', 16000, 1, range], async (tmp) => {
    await runMedia(getFfmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      ...(range
        ? ['-ss', String(range.startMs / 1000), '-t', String((range.endMs - range.startMs) / 1000)]
        : []),
      '-i',
      path.resolve(filePath),
      '-map',
      '0:a:0',
      '-vn',
      '-map_metadata',
      '-1',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      tmp,
    ]);
  });
}
export async function getTierZero(filePath: string, opts: AnalysisOptions & { transcript?: string } = {}) {
  const metadata = await probeMediaMetadata(filePath);
  return {
    tier: 0,
    visionTokens: 0,
    metadata,
    ...(await detectScenesAndSilence(filePath, opts, metadata)),
    transcript: opts.transcript,
  };
}
