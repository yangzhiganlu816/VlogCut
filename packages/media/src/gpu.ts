import type { GpuCapabilities, VideoEncoderMode } from '@vlogcut/core';
import { execBinary, getFfmpegPath } from './ffmpeg.js';

let cachedGpu: GpuCapabilities | null = null;

async function probeNvidiaSmi(): Promise<{ name: string; driverVersion?: string; vramMb?: number } | null> {
  try {
    const res = await execBinary('nvidia-smi', [
      '--query-gpu=name,driver_version,memory.total',
      '--format=csv,noheader,nounits',
    ]);
    if (res.code !== 0) return null;
    const firstLine = res.stdout
      .toString('utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (!firstLine) return null;
    const [name, driverVersion, mem] = firstLine.split(',').map((s) => s.trim());
    if (!name) return null;
    const vramMb = mem ? Number.parseInt(mem, 10) : undefined;
    return {
      name,
      driverVersion,
      vramMb: Number.isFinite(vramMb) ? vramMb : undefined,
    };
  } catch {
    return null;
  }
}

async function testEncoderWorks(encoder: string): Promise<boolean> {
  try {
    const res = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=256x256:r=30:d=0.1',
      '-frames:v',
      '1',
      '-c:v',
      encoder,
      '-pix_fmt',
      'yuv420p',
      '-f',
      'null',
      '-',
    ]);
    return res.code === 0;
  } catch {
    return false;
  }
}

/**
 * Detects GPU hardware and validates real FFmpeg NVENC/QSV/AMF encoders.
 * Prioritizes RTX 3070 / NVIDIA NVENC H.264 by default when available.
 */
export async function detectGpuCapabilities(forceRefresh = false): Promise<GpuCapabilities> {

  if (process.env.VLOGCUT_CPU_ONLY === '1') return { vendor: 'cpu', detectedGpu: null, availableEncoders: ['libx264'], recommendedEncoder: 'libx264' };
  if (cachedGpu && !forceRefresh) return cachedGpu;
  const nvidia = await probeNvidiaSmi();
  const encRes = await execBinary(getFfmpegPath(), ['-hide_banner', '-encoders']);
  const encText = encRes.stdout.toString('utf8');

  const candidateList: string[] = [];
  if (encText.includes('h264_nvenc') && (await testEncoderWorks('h264_nvenc'))) {
    candidateList.push('h264_nvenc');
  }
  if (encText.includes('hevc_nvenc') && (await testEncoderWorks('hevc_nvenc'))) {
    candidateList.push('hevc_nvenc');
  }
  if (encText.includes('h264_qsv') && (await testEncoderWorks('h264_qsv'))) {
    candidateList.push('h264_qsv');
  }
  if (encText.includes('h264_amf') && (await testEncoderWorks('h264_amf'))) {
    candidateList.push('h264_amf');
  }
  if (process.platform === 'darwin' && encText.includes('h264_videotoolbox') && await testEncoderWorks('h264_videotoolbox')) candidateList.push('h264_videotoolbox');
  candidateList.push('libx264');

  const hasNvenc = candidateList.includes('h264_nvenc');
  const vendor: GpuCapabilities['vendor'] =
    nvidia || hasNvenc
      ? 'nvidia'
      : candidateList.includes('h264_amf')
      ? 'amd'
      : candidateList.includes('h264_qsv')
      ? 'intel'
      : 'cpu';

  cachedGpu = {
    detectedGpu: nvidia?.name ?? (hasNvenc ? 'NVIDIA NVENC GPU' : null),
    vendor,
    driverVersion: nvidia?.driverVersion,
    vramMb: nvidia?.vramMb,
    availableEncoders: candidateList,
    recommendedEncoder: hasNvenc ? 'h264_nvenc' : candidateList.includes('h264_qsv') ? 'h264_qsv' :
      candidateList.includes('h264_amf') ? 'h264_amf' : candidateList.includes('h264_videotoolbox') ? 'h264_videotoolbox' : 'libx264',
  };
  return cachedGpu;
}

export function buildVideoEncoderArgs(
  mode: VideoEncoderMode | undefined,
  crf: number,
  gpu: GpuCapabilities,
  fastPreview = false,
): { encoderUsed: string; args: string[] } {
  const requested = !mode || mode === 'auto' ? gpu.recommendedEncoder : mode;

  if (['h264_qsv', 'h264_amf', 'h264_videotoolbox'].includes(requested) && gpu.availableEncoders.includes(requested)) {
    const q = String(Math.max(14, Math.min(36, crf)));
    const quality = requested === 'h264_qsv' ? ['-global_quality', q] : requested === 'h264_amf'
      ? ['-rc','cqp','-qp_i',q,'-qp_p',q] : ['-q:v',String(100 - Number(q) * 2)];
    return { encoderUsed: requested, args: ['-c:v', requested, ...quality, '-pix_fmt', 'nv12'] };
  }
  if (requested === 'h264_nvenc' && gpu.availableEncoders.includes('h264_nvenc')) {
    if (fastPreview) {
      return {
        encoderUsed: 'h264_nvenc',
        args: [
          '-c:v',
          'h264_nvenc',
          '-preset',
          'p1',
          '-tune',
          'll',
          '-rc',
          'vbr',
          '-cq',
          String(Math.max(18, Math.min(36, crf))),
          '-b:v',
          '0',
          '-bf',
          '0',
          '-pix_fmt',
          'yuv420p',
        ],
      };
    }
    // Tuned for RTX 30-series (RTX 3070 7th-gen Ampere NVENC): p4 HQ VBR with Spatial+Temporal AQ & B-frames
    return {
      encoderUsed: 'h264_nvenc',
      args: [
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        String(Math.max(12, Math.min(34, crf))),
        '-b:v',
        '0',
        '-spatial-aq',
        '1',
        '-temporal-aq',
        '1',
        '-bf',
        '3',
        '-pix_fmt',
        'yuv420p',
      ],
    };
  }

  if (requested === 'hevc_nvenc' && gpu.availableEncoders.includes('hevc_nvenc')) {
    return {
      encoderUsed: 'hevc_nvenc',
      args: [
        '-c:v',
        'hevc_nvenc',
        '-preset',
        'p4',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        String(Math.max(14, Math.min(36, crf + 2))),
        '-b:v',
        '0',
        '-spatial-aq',
        '1',
        '-bf',
        '3',
        '-tag:v',
        'hvc1',
        '-pix_fmt',
        'yuv420p',
      ],
    };
  }

  return {
    encoderUsed: 'libx264',
    args: ['-c:v', 'libx264', '-preset', fastPreview ? 'ultrafast' : 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p'],
  };
}
