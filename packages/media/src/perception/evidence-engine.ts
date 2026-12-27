import fs from 'node:fs';
import path from 'node:path';
import { getFfmpegPath } from '../ffmpeg.js';
import { probeMedia } from '../probe.js';
import { cachedFile, runMedia } from './runtime.js';

export interface RoiCropOptions {
  timeSec: number;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  cacheDir?: string;
}

export async function generateRoiCrop(filePath: string, opts: RoiCropOptions) {
  const meta = await probeMedia(filePath);
  const srcW = meta.width ?? 1920;
  const srcH = meta.height ?? 1080;
  const cx = Math.max(0, Math.min(srcW - 16, Math.round(opts.x * srcW)));
  const cy = Math.max(0, Math.min(srcH - 16, Math.round(opts.y * srcH)));
  const cw = Math.max(32, Math.min(srcW - cx, Math.round(opts.w * srcW)));
  const ch = Math.max(32, Math.min(srcH - cy, Math.round(opts.h * srcH)));
  const dur = meta.duration ?? 5;
  const timeSec = Math.max(0, Math.min(Math.max(0, dur - 0.04), opts.timeSec));

  const out = await cachedFile(
    filePath,
    opts.cacheDir,
    'png',
    ['roi', timeSec, cx, cy, cw, ch],
    async (tmp) => {
      await runMedia(getFfmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-ss',
        timeSec.toFixed(3),
        '-i',
        path.resolve(filePath),
        '-vf',
        `crop=${cw}:${ch}:${cx}:${cy}`,
        '-frames:v',
        '1',
        tmp,
      ]);
    },
  );

  return {
    imagePath: out,
    width: cw,
    height: ch,
    sourceWidth: srcW,
    sourceHeight: srcH,
    timeSec,
  };
}

export interface FrameSequenceSheetOptions {
  startSec: number;
  endSec: number;
  fps?: 8 | 12 | 24;
  maxFrames?: number;
  cacheDir?: string;
}

// 只有证据产物和生成元数据齐备才命中缓存；缺失或损坏时重建，不从请求补造时间点。
async function cachedEvidence<T>(
  file: string,
  dir: string | undefined,
  ext: 'jpg' | 'wav',
  key: unknown,
  decode: (json: unknown) => T | undefined,
  generate: (tmp: string) => Promise<T>,
) {
  const read = (dest: string) => {
    try {
      return decode(JSON.parse(fs.readFileSync(dest + '.json', 'utf8')));
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  };
  const output = await cachedFile(file, dir, ext, key, async (tmp, dest) => {
    const metadata = await generate(tmp);
    const pending = tmp + '.json';
    try {
      fs.writeFileSync(pending, JSON.stringify(metadata));
      fs.renameSync(pending, dest + '.json');
    } finally {
      fs.rmSync(pending, { force: true });
    }
  }, (dest) => read(dest) !== undefined);
  const metadata = read(output);
  if (metadata === undefined) throw Error('证据缓存缺少有效的生成元数据，请重试');
  return { output, metadata };
}

export async function generateFrameSequenceSheet(filePath: string, opts: FrameSequenceSheetOptions) {
  const meta = await probeMedia(filePath);
  const fps = opts.fps ?? 8;
  const maxFrames = Math.min(16, Math.max(4, Math.trunc(opts.maxFrames ?? 9)));
  const startSec = Math.max(0, opts.startSec);
  const endSec = Math.min(opts.endSec, meta.duration ?? opts.endSec, startSec + maxFrames / fps);
  const span = endSec - startSec;
  if (!(span > 0)) throw Error('抽帧网格时间范围无可用画面');
  const slots = Math.min(maxFrames, Math.max(1, Math.ceil(span * fps - 1e-9)));
  const cols = maxFrames <= 4 ? 2 : maxFrames <= 9 ? 3 : 4;
  const rows = Math.ceil(maxFrames / cols);
  const firstMs = Math.ceil(startSec * 1000 - 1e-9);
  const lastMs = Math.ceil(endSec * 1000 - 1e-9) - 1;
  const decode = (value: unknown): number[] | undefined => {
    if (!Array.isArray(value) || !value.length || value.length > slots) return undefined;
    const times: number[] = [];
    for (const t of value) {
      if (typeof t !== 'number' || !Number.isInteger(t) || t < firstMs || t > lastMs ||
          (times.length && t <= times[times.length - 1])) return undefined;
      times.push(t);
    }
    return times;
  };
  const { output, metadata } = await cachedEvidence(
    filePath, opts.cacheDir, 'jpg', ['seq-source-pts-1', startSec, endSec, fps, maxFrames], decode,
    async (tmp) => {
      const font = process.platform === 'win32' ? "fontfile='C\\:/Windows/Fonts/consolab.ttf'" : "font='monospace'";
      // 按采样桶选原帧，不用会重写 PTS、也可能复制原帧的 fps 滤镜。
      // 半个源帧的相位偏移让 CFR 素材优先落在最接近目标采样点的原帧。
      const shift = Math.min(0.5, fps / (2 * (meta.fps || fps)));
      const bucket = (t: string) => 'floor((' + t + '-' + startSec + ')*' + fps + '+' + shift + '+0.000001)';
      const slot = bucket('t');
      const filter = [
        "select='gte(t," + startSec + ')*lt(t,' + endSec + ')*lt(' + slot + ',' + slots +
          ')*(isnan(prev_selected_t)+gt(' + slot + ',' + bucket('prev_selected_t') + "))'",
        'showinfo',
        'scale=480:270:force_original_aspect_ratio=decrease',
        'pad=480:270:(ow-iw)/2:(oh-ih)/2',
        'drawtext=' + font + ":text='%{pts\\:hms}':x=8:y=h-24:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.65",
        'tile=' + cols + 'x' + rows + ':nb_frames=' + maxFrames,
      ].join(',');
      let stderr = '';
      try {
        ({ stderr } = await runMedia(getFfmpegPath(), [
          '-nostdin', '-hide_banner', '-v', 'info', '-copyts', '-start_at_zero',
          '-ss', String(startSec), '-t', span.toFixed(9), '-i', path.resolve(filePath),
          '-map', '0:v:0', '-vf', filter, '-frames:v', '1', '-q:v', '2', tmp,
        ]));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // FFmpeg 8.1+/9.1 still attempts to open the mjpeg encoder when select emits 0 frames
        // (config out time_base: 0/0 -> -22 Invalid argument + "Nothing was written").
        // Classify only that unambiguous empty-selection signature; rethrow real encoder failures.
        const isZeroFilteredFrames =
          /Parsed_showinfo/i.test(msg) &&
          /No filtered frames for output stream/i.test(msg) &&
          /Nothing was written into output file/i.test(msg) &&
          /\bframe=\s*0\b/.test(msg) &&
          !/No such file|Invalid data|Permission denied/i.test(msg);
        if (isZeroFilteredFrames) {
          throw Error('抽帧网格未产生任何实际帧，不能建立采样点');
        }
        throw err;
      }
      const timeBase = /Parsed_showinfo[^\r\n]*config in time_base:\s*(\d+)\/(\d+)/.exec(stderr);
      if (!timeBase) throw Error('抽帧网格未产生任何实际帧，不能建立采样点');
      const msPerTick = 1000 * Number(timeBase[1]) / Number(timeBase[2]);
      const times = [...stderr.matchAll(/Parsed_showinfo[^\r\n]*?\bn:\s*\d+\s+pts:\s*(-?\d+)/g)]
        .map((m) => Math.min(lastMs, Math.max(firstMs, Math.round(Number(m[1]) * msPerTick))));
      const valid = decode(times);
      if (!valid) throw Error('抽帧网格未产生有效源帧时间戳，不能建立采样点');
      return valid;
    },
  );
  return {
    imagePath: output, width: cols * 480, height: rows * 270, fps, startSec, endSec,
    sampledTimesMs: metadata, sizeBytes: fs.statSync(output).size,
  };
}

const SNIPPET_SAMPLE_RATE = 16000;

export async function generateAudioSnippet(
  filePath: string,
  startMs: number,
  endMs: number,
  cacheDir?: string,
) {
  // ashowinfo 看的是要编码进 WAV 的音频，而非容器的 nominal 起点或请求长度。
  const firstAllowed = Math.round(startMs * SNIPPET_SAMPLE_RATE / 1000);
  const lastAllowed = Math.round(endMs * SNIPPET_SAMPLE_RATE / 1000);
  const decode = (value: unknown) => {
    if (typeof value !== 'object' || value === null || !('first' in value) || !('samples' in value)) return undefined;
    const { first, samples } = value;
    if (typeof first !== 'number' || typeof samples !== 'number' || !Number.isSafeInteger(first) ||
        !Number.isSafeInteger(samples) || samples <= 0 || first < firstAllowed || first + samples > lastAllowed) return undefined;
    return { first, samples };
  };
  const { output, metadata } = await cachedEvidence(
    filePath, cacheDir, 'wav', ['audio-source-pts-1', startMs, endMs, SNIPPET_SAMPLE_RATE], decode,
    async (tmp) => {
      const { stderr } = await runMedia(getFfmpegPath(), [
        '-nostdin', '-hide_banner', '-v', 'info', '-copyts', '-start_at_zero',
        '-ss', String(startMs / 1000), '-t', String((endMs - startMs) / 1000), '-i', path.resolve(filePath),
        '-map', '0:a:0', '-vn', '-map_metadata', '-1',
        '-af', 'aresample=' + SNIPPET_SAMPLE_RATE + ',atrim=start_pts=' + firstAllowed + ':end_pts=' + lastAllowed + ',ashowinfo',
        '-ac', '1', '-ar', String(SNIPPET_SAMPLE_RATE), '-c:a', 'pcm_s16le', tmp,
      ]);
      let first: number | undefined;
      let samples = 0;
      for (const m of stderr.matchAll(/Parsed_ashowinfo[^\r\n]*?\bpts:\s*(-?\d+)[^\r\n]*?\bnb_samples:(\d+)/g)) {
        const pts = Number(m[1]);
        first ??= pts;
        // 允许重采样时钟的单样本量化差，不把有真实断点的 WAV 冒充连续证据。
        if (Math.abs(pts - (first + samples)) > 1) throw Error('音频片段存在源时间断点，不能建立连续证据');
        samples += Number(m[2]);
      }
      const captured = decode({ first, samples });
      if (!captured) throw Error('音频片段未产生有效数据，不能建立证据');
      return captured;
    },
  );
  const actualStartMs = metadata.first * 1000 / SNIPPET_SAMPLE_RATE;
  const durationMs = metadata.samples * 1000 / SNIPPET_SAMPLE_RATE;
  return { audioPath: output, startMs: actualStartMs, durationMs, sampleRate: SNIPPET_SAMPLE_RATE };
}

export async function generateShortClipPreview(
  filePath: string,
  opts: { startSec: number; durationSec: number; cacheDir?: string },
) {
  const meta = await probeMedia(filePath);
  const dur = meta.duration ?? 5;
  const startSec = Math.max(0, Math.min(Math.max(0, dur - 0.5), opts.startSec));
  const durationSec = Math.max(0.5, Math.min(5, opts.durationSec, dur - startSec));

  const out = await cachedFile(
    filePath,
    opts.cacheDir,
    'mp4',
    ['short-clip', startSec, durationSec],
    async (tmp) => {
      await runMedia(getFfmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-ss',
        startSec.toFixed(3),
        '-t',
        durationSec.toFixed(3),
        '-i',
        path.resolve(filePath),
        '-vf',
        'scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2,setsar=1',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '26',
        '-pix_fmt',
        'yuv420p',
        ...(meta.hasAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
        '-movflags',
        '+faststart',
        tmp,
      ]);
    },
  );
  return {
    videoPath: out,
    startSec,
    durationSec,
    hasAudio: meta.hasAudio,
    width: 854,
    height: 480,
  };
}

export async function generateCutPointSheet(
  leftFile: string,
  leftOutSec: number,
  rightFile: string,
  rightInSec: number,
  cacheDir?: string,
) {
  const offsetsLeft = [-1.0, -0.25, -0.04].map((d) => Math.max(0, leftOutSec + d));
  const offsetsRight = [0.0, 0.25, 1.0].map((d) => Math.max(0, rightInSec + d));

  const out = await cachedFile(
    leftFile,
    cacheDir,
    'jpg',
    ['cut-sheet', leftFile, leftOutSec, rightFile, rightInSec],
    async (tmp) => {
      const font =
        process.platform === 'win32'
          ? "fontfile='C\\:/Windows/Fonts/consolab.ttf'"
          : "font='monospace'";
      const args: string[] = ['-nostdin', '-v', 'error'];
      const tags: string[] = [];
      const labels = ['L -1.0s', 'L -0.25s', 'L OUT', 'R IN', 'R +0.25s', 'R +1.0s'];

      offsetsLeft.forEach((t) => args.push('-ss', t.toFixed(3), '-i', path.resolve(leftFile)));
      offsetsRight.forEach((t) => args.push('-ss', t.toFixed(3), '-i', path.resolve(rightFile)));

      const filters: string[] = [];
      for (let i = 0; i < 6; i++) {
        filters.push(
          `[${i}:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,setsar=1,drawtext=${font}:text='${labels[i]}':x=10:y=h-26:fontsize=15:fontcolor=white:box=1:boxcolor=black@0.65[f${i}]`,
        );
        tags.push(`[f${i}]`);
      }
      filters.push(`${tags.join('')}xstack=inputs=6:layout=0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0[out]`);

      await runMedia(getFfmpegPath(), [
        ...args,
        '-filter_complex',
        filters.join(';'),
        '-map',
        '[out]',
        '-frames:v',
        '1',
        '-q:v',
        '2',
        tmp,
      ]);
    },
  );

  return {
    imagePath: out,
    width: 1440,
    height: 540,
    timestamps: {
      left: offsetsLeft,
      right: offsetsRight,
    },
  };
}

// 粗扫只提供追看线索；采样时钟不能用作实际源帧证据。
export async function scanLocalChanges(file: string, startMs: number, endMs: number) {
  if (startMs < 0 || endMs <= startMs || endMs - startMs > 30000) throw Error('变化扫描每页最多30秒');
  const width = 128, height = 72, size = width * height;
  const { stdout } = await runMedia(getFfmpegPath(), [
    '-nostdin', '-v', 'error', '-ss', (startMs / 1000).toFixed(3), '-t', ((endMs - startMs) / 1000).toFixed(3),
    '-i', file, '-an', '-vf', 'fps=10,scale=128:72:flags=area,format=gray', '-frames:v', '300', '-f', 'rawvideo', 'pipe:1',
  ]);
  const candidates: Array<{ approxMs: number; contrast: number; x: number; y: number }> = [];
  for (let offset = size; offset + size <= stdout.length; offset += size) {
    const blocks = new Float64Array(8 * 6);
    let total = 0;
    for (let j = 0; j < size; j++) {
      const delta = Math.abs(stdout[offset + j] - stdout[offset + j - size]);
      blocks[Math.floor(j / (width * 12)) * 8 + Math.floor((j % width) / 16)] += delta;
      total += delta;
    }
    const peak = Math.max(...blocks), index = blocks.indexOf(peak);
    const contrast = peak / (16 * 12) - total / size;
    if (contrast < 12) continue;
    const approxMs = startMs + offset / size * 100;
    if (approxMs < endMs) candidates.push({ approxMs, contrast: Math.round(contrast), x: index % 8, y: Math.floor(index / 8) });
  }
  const hints: Array<{approxMs:number;roi:Pick<RoiCropOptions, 'x' | 'y' | 'w' | 'h'>}> = [];
  for (const p of candidates.sort((a,b) => b.contrast - a.contrast)) {
    if (hints.some(h => Math.abs(h.approxMs - p.approxMs) < 800)) continue;
    hints.push({ approxMs: p.approxMs, roi: {
      x: Math.min(0.625, Math.max(0, (p.x - 1) / 8)), y: Math.min(0.5, Math.max(0, (p.y - 1) / 6)), w: 0.375, h: 0.5,
    } });
    if (hints.length === 3) break;
  }
  return { framesScanned: Math.floor(stdout.length / size), hints: hints.sort((a,b) => a.approxMs - b.approxMs) };
}
