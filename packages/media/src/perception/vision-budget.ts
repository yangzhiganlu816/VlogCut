import path from 'node:path';
import { getFfmpegPath } from '../ffmpeg.js';
import { probeMediaMetadata } from './metadata.js';
import { cachedFile, runMedia } from './runtime.js';

// FFmpeg MJPEG 的 qscale 并非百分比。在 q=8 时传入 JPEG 标准基表按 Q82 缩放的 AC 量化值。
const quality = 82;
const quantize = (matrix: number[]) =>
  matrix.map((x) => Math.max(1, Math.round((x * (200 - 2 * quality)) / 100))).join(',');
const luma = quantize([
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22,
  29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103,
  121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
]);
const chroma = quantize([
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  ...Array(32).fill(99),
]);
function timecode(time: number) {
  const cs = Math.round(time * 100);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(cs / 360000))}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
}
export interface SheetOptions {
  startMs?: number;
  endMs?: number;
  grid?: 3 | 4;
  cacheDir?: string;
}
export async function generateContactSheet(
  filePath: string,
  { grid = 3, cacheDir, startMs = 0, endMs }: SheetOptions = {},
) {
  if (grid !== 3 && grid !== 4) throw new RangeError('拼图仅支持 3×3 或 4×4');
  const info = await probeMediaMetadata(filePath);
  if (!info.hasVideo) throw new Error('素材没有画面');
  const width = 1536,
    height = 1536,
    side = width / grid;
  const count = grid * grid;
  const duration = info.image ? 0 : ((endMs ?? info.duration * 1000) - startMs) / 1000;
  if (
    startMs < 0 ||
    !Number.isFinite(duration) ||
    (!info.image && startMs / 1000 + duration > info.duration + 0.001)
  )
    throw new RangeError('拼图范围超界');
  if (!info.image && duration <= 0) throw new Error('无法确定视频时长');
  const timestamps = Array.from({ length: count }, (_, index) => {
    const timeSec = (startMs + Math.floor(((index + 0.5) * duration * 1000) / count)) / 1000;
    return { index, row: Math.floor(index / grid), column: index % grid, timeSec, timecode: timecode(timeSec) };
  });
  const imagePath = await cachedFile(
    filePath,
    cacheDir,
    'jpg',
    ['sheet-v3', startMs, grid, width, height, quality, duration],
    async (tmp) => {
      const font =
        process.platform === 'win32' ? "fontfile='C\\:/Windows/Fonts/consolab.ttf'" : "font='monospace'";
      const labels = timestamps.map(
        ({ index, timecode }) =>
          `drawtext=${font}:text='${timecode.replaceAll(':', '\\:')}':fontsize=${grid === 3 ? 26 : 21}:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=5:x=12:y=h-th-12:enable='eq(n,${index})'`,
      );
      const filters = [
        'setpts=PTS-STARTPTS',
        'tpad=stop_mode=clone:stop=-1',
        `fps=${count}/${duration || 1}:round=near`,
        `trim=end_frame=${count}`,
        `scale=${side - 4}:${side - 4}:force_original_aspect_ratio=decrease:flags=lanczos`,
        `pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=0x121418`,
        'setsar=1',
        ...labels,
        `tile=${grid}x${grid}`,
      ];
      await runMedia(getFfmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        ...(info.image ? [] : ['-ss', String(startMs / 1000), '-t', String(duration)]),
        '-i',
        path.resolve(filePath),
        '-map',
        '0:V:0',
        '-an',
        '-vf',
        filters.join(','),
        '-frames:v',
        '1',
        '-map_metadata',
        '-1',
        '-c:v',
        'mjpeg',
        '-q:v',
        '8',
        '-intra_matrix',
        luma,
        '-chroma_intra_matrix',
        chroma,
        '-pix_fmt',
        'yuvj444p',
        tmp,
      ]);
    },
  );
  return { tier: 1, imagePath, grid, width, height, quality, timestamps };
}
export async function generateFullFrame(
  filePath: string,
  timeSec = 0,
  cacheDir?: string,
  opts: { format?: 'png' | 'jpg'; maxEdge?: number } = {},
) {
  if (!Number.isFinite(timeSec) || timeSec < 0) throw new RangeError('时间点无效');
  const format = opts.format ?? 'png';
  const maxEdge = opts.maxEdge && opts.maxEdge > 0 ? Math.round(opts.maxEdge) : undefined;
  const vf = maxEdge
    ? ['-vf', `scale='if(gt(iw,ih),min(iw,${maxEdge}),-2)':'if(gt(iw,ih),-2,min(ih,${maxEdge}))'`]
    : [];
  const imagePath = await cachedFile(
    filePath,
    cacheDir,
    format,
    ['frame-v2', timeSec, format, maxEdge ?? 0],
    async (tmp) => {
      await runMedia(getFfmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-ss',
        String(timeSec),
        '-i',
        path.resolve(filePath),
        '-map',
        '0:V:0',
        ...vf,
        '-frames:v',
        '1',
        ...(format === 'jpg' ? ['-q:v', '2'] : []),
        '-map_metadata',
        '-1',
        tmp,
      ]);
    },
  );
  const { width, height } = await probeMediaMetadata(imagePath);
  return { tier: 2, imagePath, timeSec, width: width!, height: height! };
}
