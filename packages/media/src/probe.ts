import fs from 'node:fs';
import path from 'node:path';
import type { MediaFileInfo } from '@vlogcut/core';
import { execBinary, getFfmpegPath, getFfprobePath } from './ffmpeg.js';

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  duration?: string;
}

interface FfprobeOutput {
  format?: {
    duration?: string;
    size?: string;
  };
  streams?: FfprobeStream[];
}

function parseFps(rate?: string): number | undefined {
  if (!rate || !rate.includes('/')) return undefined;
  const [n, d] = rate.split('/').map(Number);
  if (!n || !d) return undefined;
  return Number((n / d).toFixed(2));
}

const probeMemo = new Map<string, MediaFileInfo>();

export async function probeMedia(filePath: string, relativePath?: string): Promise<MediaFileInfo> {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const memoKey = `${path.resolve(filePath)}|${stat.size}|${stat.mtimeMs}|${relativePath ?? ''}`;
  if (ext !== '.html' && ext !== '.htm' && probeMemo.has(memoKey)) {
    return { ...probeMemo.get(memoKey)! };
  }

  if (ext === '.html' || ext === '.htm') {
    const html = fs.readFileSync(filePath, 'utf8');
    const durMatch = /duration\s*:\s*([0-9.]+)/.exec(html);
    return {
      name: path.basename(filePath),
      relativePath: relativePath ?? filePath,
      kind: 'scene',
      sizeBytes: stat.size, modifiedAtMs: stat.mtimeMs,
      duration: durMatch ? Number.parseFloat(durMatch[1]) : 3.5,
      hasVideo: true,
      hasAudio: false,
    };
  }

  const res = await execBinary(getFfprobePath(), [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);

  if (res.code !== 0) {
    throw new Error(`ffprobe failed for ${filePath}: ${res.stderr}`);
  }

  const parsed = JSON.parse(res.stdout.toString('utf8')) as FfprobeOutput;
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg');
  const anyVideo = videoStream ?? streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const isImageExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext);
  let kind: MediaFileInfo['kind'] = 'video';
  if (isImageExt) kind = 'image';
  else if (!anyVideo && audioStream) kind = 'audio';

  const rawDur =
    parsed.format?.duration ??
    anyVideo?.duration ??
    audioStream?.duration ??
    (kind === 'image' ? '5' : '0');

  const result: MediaFileInfo = {
    name: path.basename(filePath),
    relativePath: relativePath ?? filePath,
    kind,
    sizeBytes: stat.size, modifiedAtMs: stat.mtimeMs,
    duration: Number((Number.parseFloat(rawDur) || 0).toFixed(3)),
    width: anyVideo?.width,
    height: anyVideo?.height,
    fps: parseFps(anyVideo?.r_frame_rate),
    hasVideo: Boolean(anyVideo),
    hasAudio: Boolean(audioStream),
  };
  probeMemo.set(memoKey, result);
  if (probeMemo.size > 256) probeMemo.delete(probeMemo.keys().next().value!);
  return { ...result };
}

export async function extractWaveform(filePath: string, bars = 120): Promise<number[]> {
  if (!Number.isInteger(bars) || bars < 1 || bars > 4096) throw new RangeError('无效的波形采样数');
  // 流式累积能量，桶满后两两合并，内存随显示精度而非素材时长增长。
  const energy: number[] = [];
  let span = 1, count = 0, sum = 0, carry = -1;
  const sample = (value: number) => {
    sum += value * value;
    if (++count < span) return;
    energy.push(sum);
    count = sum = 0;
    if (energy.length >= bars * 16) {
      for (let i = 0; i < energy.length / 2; i++) energy[i] = energy[2 * i] + energy[2 * i + 1];
      energy.length /= 2;
      span *= 2;
    }
  };
  const res = await execBinary(getFfmpegPath(), [
    '-v',
    'error',
    '-i',
    filePath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '8000',
    '-f',
    's16le',
    'pipe:1',
  ], { consumeStdout(chunk) {
    let i = 0;
    if (carry >= 0 && chunk.length) {
      sample(carry + chunk.readInt8(0) * 256);
      carry = -1;
      i++;
    }
    for (; i + 1 < chunk.length; i += 2) sample(chunk.readInt16LE(i));
    if (i < chunk.length) carry = chunk[i];
  } });
  if (count) energy.push(sum);
  if (res.code !== 0 || !energy.length) return Array.from({ length: bars }, () => 0.08);
  const peaks = Array.from({ length: bars }, (_, i) => {
    const start = Math.floor(i * energy.length / bars);
    const end = Math.floor((i + 1) * energy.length / bars);
    let power = 0;
    for (let j = start; j < end; j++) power += energy[j];
    const samples = (end - start) * span - (end === energy.length && count ? span - count : 0);
    return samples ? Math.sqrt(power / samples) / 32768 : 0;
  });
  const maxPeak = Math.max(0.001, ...peaks);
  return peaks.map((p) => Number(Math.min(1, Math.max(0.04, p / maxPeak)).toFixed(3)));
}

export async function extractFilmstrip(filePath: string, outDir: string, count = 8): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const info = await probeMedia(filePath);
  const dur = Math.max(0.5, info.duration ?? 2);
  const fps = Math.max(0.1, count / dur);
  const pattern = path.join(outDir, 'thumb_%03d.jpg');

  await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-i',
    filePath,
    '-vf',
    `fps=${fps.toFixed(4)},scale=160:-1`,
    '-frames:v',
    String(count),
    '-q:v',
    '6',
    pattern,
  ]);

  return fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith('thumb_') && f.endsWith('.jpg'))
    .sort()
    .map((f) => path.join(outDir, f));
}

export async function captureFrame(filePath: string, timeSec: number, outPath: string): Promise<string> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-ss',
    String(Math.max(0, timeSec)),
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-q:v',
    '2',
    outPath,
  ]);
  if (res.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`Failed to capture frame at ${timeSec}s from ${filePath}: ${res.stderr}`);
  }
  return outPath;
}

export async function captureContactSheet(
  filePath: string,
  outPath: string,
  cols = 3,
  rows = 2
): Promise<string> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const info = await probeMedia(filePath);
  const dur = Math.max(1, info.duration ?? 4);
  const total = cols * rows;
  const interval = Math.max(0.2, dur / (total + 0.5));
  const res = await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-i',
    filePath,
    '-vf',
    `fps=1/${interval.toFixed(3)},scale=480:-1,tile=${cols}x${rows}`,
    '-frames:v',
    '1',
    outPath,
  ]);
  if (res.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`Failed to create contact sheet from ${filePath}: ${res.stderr}`);
  }
  return outPath;
}
