import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaFileInfo } from '@vlogcut/core';
import { execBinary, getFfmpegPath } from './ffmpeg.js';
import { detectGpuCapabilities } from './gpu.js';

export interface ProxyResult {
  relativePath: string;
  proxyPath: string;
  absPath: string;
  encoderUsed: string;
  elapsedMs: number;
  reused: boolean;
}

const inFlightProxies = new Map<string, Promise<ProxyResult>>();
// 全进程共享两个转码槽，同一素材仍复用同一个 Promise。
let slots = 2;
const waiting: Array<() => void> = [];
async function takeSlot() {
  if (slots > 0) { slots--; return; }
  await new Promise<void>(resolve => waiting.push(resolve));
}
function releaseSlot() {
  const next = waiting.shift();
  if (next) next(); else slots++;
}
const failedProxies = new Set<string>();

export function getProxyRelativePath(relativePath: string, targetHeight = 540): string {
  const norm = relativePath.replace(/\\/g, '/');
  const hash = crypto.createHash('sha1').update(norm).digest('hex').slice(0, 8);
  const stem = path
    .basename(norm, path.extname(norm))
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
    .slice(0, 40);
  return `.vlogcut/cache/proxies/${stem}_${hash}_${targetHeight}p.mp4`;
}

export function shouldAutoGenerateProxy(info: MediaFileInfo): boolean {
  if (info.kind !== 'video') return false;
  return (info.height ?? 0) > 540 || (info.width ?? 0) >= 1280 || info.sizeBytes >= 10 * 1024 * 1024;
}

export function getProxyStatus(
  projectDir: string,
  relativePath: string,
  targetHeight = 540
): { proxyPath?: string; proxyStatus: 'none' | 'generating' | 'ready' | 'failed' } {
  const proxyRel = getProxyRelativePath(relativePath, targetHeight);
  const key = `${path.resolve(projectDir)}::${proxyRel}`;
  if (inFlightProxies.has(key)) {
    return { proxyPath: proxyRel, proxyStatus: 'generating' };
  }
  const srcAbs = path.resolve(projectDir, relativePath);
  const proxyAbs = path.resolve(projectDir, proxyRel);
  if (fs.existsSync(proxyAbs)) {
    try {
      const pStat = fs.statSync(proxyAbs);
      const sStat = fs.existsSync(srcAbs) ? fs.statSync(srcAbs) : null;
      if (pStat.size > 1024 && sStat && pStat.mtimeMs >= sStat.mtimeMs) {
        return { proxyPath: proxyRel, proxyStatus: 'ready' };
      }
    } catch {
      // fall through
    }
  }
  if (failedProxies.has(key)) {
    return { proxyStatus: 'failed' };
  }
  return { proxyStatus: 'none' };
}

/**
 * Transcodes a high-bitrate / 4K video asset into a fast-scrubbing 540p proxy MP4.
 * Uses RTX 3070 h264_nvenc when available for 200+ fps background transcoding, with libx264 fallback.
 */
export async function generateProxyMedia(
  projectDir: string,
  relativePath: string,
  options: { targetHeight?: number; force?: boolean } = {}
): Promise<ProxyResult> {
  const targetHeight = options.targetHeight ?? 540;
  const proxyRel = getProxyRelativePath(relativePath, targetHeight);
  const srcAbs = path.resolve(projectDir, relativePath);
  const proxyAbs = path.resolve(projectDir, proxyRel);
  const key = `${path.resolve(projectDir)}::${proxyRel}`;

  if (!fs.existsSync(srcAbs)) {
    throw new Error(`Source video not found for proxy generation: ${relativePath}`);
  }

  if (!options.force) {
    const status = getProxyStatus(projectDir, relativePath, targetHeight);
    if (status.proxyStatus === 'ready') {
      return {
        relativePath,
        proxyPath: proxyRel,
        absPath: proxyAbs,
        encoderUsed: 'cached',
        elapsedMs: 0,
        reused: true,
      };
    }
  }

  const existingJob = inFlightProxies.get(key);
  if (existingJob) return existingJob;

  failedProxies.delete(key);

  const job = (async (): Promise<ProxyResult> => {
    await takeSlot();
    const started = Date.now();
    fs.mkdirSync(path.dirname(proxyAbs), { recursive: true });
    const tmpAbs = `${proxyAbs}.${Date.now().toString(36)}.tmp.mp4`;
    const gpu = await detectGpuCapabilities();
    const useNvenc = gpu.availableEncoders.includes('h264_nvenc');

    const scaleFilter = `scale=-2:'max(2,trunc(min(ih,${targetHeight})/2)*2)',format=yuv420p`;
    const commonHead = ['-y', '-v', 'error', '-i', srcAbs, '-vf', scaleFilter, '-g', '24'];
    const audioTail = ['-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', tmpAbs];

    const runWithEncoder = async (nvenc: boolean) => {
      const videoArgs = nvenc
        ? ['-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '28', '-b:v', '1800k', '-maxrate', '3000k']
        : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-maxrate', '3000k', '-bufsize', '6000k'];
      return execBinary(getFfmpegPath(), [...commonHead, ...videoArgs, ...audioTail]);
    };

    try {
      let encoderUsed = useNvenc ? 'h264_nvenc' : 'libx264';
      let res = await runWithEncoder(useNvenc);
      if ((res.code !== 0 || !fs.existsSync(tmpAbs)) && useNvenc) {
        encoderUsed = 'libx264 (fallback)';
        res = await runWithEncoder(false);
      }
      if (res.code !== 0 || !fs.existsSync(tmpAbs)) {
        throw new Error(`Proxy generation failed (code ${res.code}): ${res.stderr.slice(-500)}`);
      }
      fs.renameSync(tmpAbs, proxyAbs);
      return {
        relativePath,
        proxyPath: proxyRel,
        absPath: proxyAbs,
        encoderUsed,
        elapsedMs: Date.now() - started,
        reused: false,
      };
    } catch (err) {
      failedProxies.add(key);
      if (fs.existsSync(tmpAbs)) {
        try {
          fs.unlinkSync(tmpAbs);
        } catch {
          // ignore
        }
      }
      throw err;
    }
  })().finally(() => {
    inFlightProxies.delete(key);
    releaseSlot();
  });

  inFlightProxies.set(key, job);
  return job;
}
