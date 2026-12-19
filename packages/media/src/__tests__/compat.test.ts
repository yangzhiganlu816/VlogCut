import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addClip,
  applyVlogProfile,
  createEmptyProject,
  setInOutRange,
  VLOG_DURATION_TIERS,
  VLOG_GENRE_PROFILES,
} from '@vlogcut/core';
import {
  detectGpuCapabilities,
  execBinary,
  exportJianyingDraft,
  getFfmpegPath,
  probeMedia,
  renderProjectToMp4,
} from '../index.js';

async function synthVideo(
  outPath: string,
  opts: {
    size?: string;
    fps?: number;
    dur?: number;
    withAudio?: boolean;
    sampleRate?: number;
    vcodec?: string;
    extraArgs?: string[];
  } = {}
) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const args = [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${opts.size ?? '640x360'}:rate=${opts.fps ?? 30}:duration=${opts.dur ?? 1.5}`,
  ];
  if (opts.withAudio !== false) {
    args.push(
      '-f',
      'lavfi',
      '-i',
      `aevalsrc='0.2*sin(2*PI*440*t)':s=${opts.sampleRate ?? 44100}:d=${opts.dur ?? 1.5}`
    );
  }
  args.push('-c:v', opts.vcodec ?? 'libx264');
  if (!opts.vcodec || opts.vcodec === 'libx264') {
    args.push('-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  }
  if (opts.extraArgs) args.push(...opts.extraArgs);
  if (opts.withAudio !== false) {
    args.push('-c:a', opts.vcodec === 'libvpx-vp9' ? 'libopus' : 'aac');
  }
  args.push('-shortest', outPath);

  const res = await execBinary(getFfmpegPath(), args);
  if (res.code !== 0) throw new Error(`synthVideo(${outPath}) failed: ${res.stderr}`);
}

async function synthPng(outPath: string) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=#00e0c6:s=320x180:d=0.1',
    '-frames:v',
    '1',
    outPath,
  ]);
  if (res.code !== 0) throw new Error(`synthPng failed: ${res.stderr}`);
}

async function synthWav(outPath: string, dur = 2) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc='0.15*sin(2*PI*330*t)':s=48000:d=${dur}`,
    outPath,
  ]);
  if (res.code !== 0) throw new Error(`synthWav failed: ${res.stderr}`);
}

test('VlogCut compatibility suite: auto GPU, HEVC, CPU, 9:16/1:1/4K, mixed containers, Chinese paths, profiles, Jianying draft', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-compat-'));
  try {
    // 1. GPU detection check
    const gpu = await detectGpuCapabilities(true);
    assert.ok(gpu.availableEncoders.includes('libx264'));
    assert.ok(gpu.availableEncoders.includes(gpu.recommendedEncoder));
    if (gpu.availableEncoders.includes('h264_nvenc')) assert.equal(gpu.recommendedEncoder, 'h264_nvenc');
    if (process.env.VLOGCUT_CPU_ONLY === '1') assert.equal(gpu.recommendedEncoder, 'libx264');

    // Prepare mixed real media assets
    const mp4Path = path.join(tmpDir, 'assets', 'clip_30fps.mp4');
    const movPath = path.join(tmpDir, 'assets', 'clip_60fps.mov');
    const mkvPath = path.join(tmpDir, 'assets', 'broll_silent.mkv');
    const webmPath = path.join(tmpDir, 'assets', 'screen_vp9.webm');
    const pngPath = path.join(tmpDir, 'assets', 'badge.png');
    const wavPath = path.join(tmpDir, 'assets', 'voice.wav');
    const cnPath = path.join(tmpDir, 'assets', '测试 素材 (北京 旅行).mp4');

    await Promise.all([
      synthVideo(mp4Path, { size: '1280x720', fps: 30, dur: 1.5, sampleRate: 44100 }),
      synthVideo(movPath, { size: '1280x720', fps: 60, dur: 1.5, sampleRate: 48000 }),
      synthVideo(mkvPath, { size: '1280x720', fps: 24, dur: 1.5, withAudio: false }),
      synthVideo(webmPath, { size: '640x360', fps: 30, dur: 1.2, vcodec: 'libvpx-vp9', extraArgs: ['-deadline', 'realtime', '-cpu-used', '8'] }),
      synthPng(pngPath),
      synthWav(wavPath, 3.0),
      synthVideo(cnPath, { size: '1080x1920', fps: 30, dur: 1.5 }),
    ]);

    // 2. Default auto render uses RTX 3070 h264_nvenc
    let doc = createEmptyProject('compat-main', '兼容性测试工程', 1280, 720, 30);
    doc = addClip(doc, { trackId: 'track-main', type: 'video', src: 'assets/clip_30fps.mp4', at: 0, inPoint: 0, outPoint: 1.2 }).project;
    const autoRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/auto_3070.mp4', encoder: 'auto' });
    assert.ok(autoRes.encoderUsed === gpu.recommendedEncoder || autoRes.encoderUsed === 'libx264 (fallback)');
    assert.ok(fs.existsSync(autoRes.outputPath));

    // 3. HEVC NVENC render
    if (gpu.availableEncoders.includes('hevc_nvenc')) {
      const hevcRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/hevc_3070.mp4', encoder: 'hevc_nvenc' });
      assert.equal(hevcRes.encoderUsed, 'hevc_nvenc');
      assert.ok(fs.existsSync(hevcRes.outputPath));
    }

    // 4. CPU libx264 fallback render
    const cpuRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/cpu.mp4', encoder: 'libx264' });
    assert.equal(cpuRes.encoderUsed, 'libx264');
    assert.ok(fs.existsSync(cpuRes.outputPath));

    // 5. Multi-aspect & 4K renders on RTX 3070 NVENC: 9:16, 1:1, 4K
    const vertRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/vert.mp4', width: 1080, height: 1920, fps: 30 });
    const vertInfo = await probeMedia(vertRes.outputPath);
    assert.equal(vertInfo.width, 1080);
    assert.equal(vertInfo.height, 1920);

    const sqRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/square.mp4', width: 1080, height: 1080, fps: 30 });
    const sqInfo = await probeMedia(sqRes.outputPath);
    assert.equal(sqInfo.width, 1080);
    assert.equal(sqInfo.height, 1080);

    const uhdRes = await renderProjectToMp4(tmpDir, doc, { outputPath: 'exports/uhd4k.mp4', width: 3840, height: 2160, fps: 30 });
    const uhdInfo = await probeMedia(uhdRes.outputPath);
    assert.equal(uhdInfo.width, 3840);
    assert.equal(uhdInfo.height, 2160);

    // 6. Mixed containers (.mp4 + .mov + .mkv + .webm + .png + .wav) -> 60fps -14 LUFS + clear-voice EQ
    let mixed = createEmptyProject('compat-mixed', '混合格式测试', 1280, 720, 60);
    mixed = addClip(mixed, { trackId: 'track-main', type: 'video', src: 'assets/clip_30fps.mp4', at: 0, inPoint: 0, outPoint: 1.0, audioEq: 'clear-voice' }).project;
    mixed = addClip(mixed, { trackId: 'track-main', type: 'video', src: 'assets/clip_60fps.mov', at: 1.0, inPoint: 0, outPoint: 1.0 }).project;
    mixed = addClip(mixed, { trackId: 'track-main', type: 'video', src: 'assets/broll_silent.mkv', at: 2.0, inPoint: 0, outPoint: 1.0 }).project;
    mixed = addClip(mixed, { trackId: 'track-main', type: 'video', src: 'assets/screen_vp9.webm', at: 3.0, inPoint: 0, outPoint: 1.0 }).project;
    mixed = addClip(mixed, {
      trackId: 'track-text',
      type: 'image',
      src: 'assets/badge.png',
      at: 0.5,
      inPoint: 0,
      outPoint: 2.0,
      transform: { left: 40, top: 40, width: 240, height: 135, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'contain' },
    }).project;
    mixed = addClip(mixed, { trackId: 'track-audio', type: 'audio', src: 'assets/voice.wav', at: 0, inPoint: 0, outPoint: 3.0, volume: 0.5 }).project;

    const mixedRes = await renderProjectToMp4(tmpDir, mixed, {
      outputPath: 'exports/mixed_60fps.mp4',
      fps: 60,
      loudnessTarget: 'youtube-14',
    });
    const mixedInfo = await probeMedia(mixedRes.outputPath);
    assert.ok((mixedInfo.duration ?? 0) >= 3.5);
    assert.equal(mixedInfo.hasAudio, true);

    // 7. Chinese + spaces filename + Chinese ASS subtitles
    let cnDoc = createEmptyProject('compat-cn', '中文路径测试', 1080, 1920, 30);
    cnDoc = addClip(cnDoc, { trackId: 'track-main', type: 'video', src: 'assets/测试 素材 (北京 旅行).mp4', at: 0, inPoint: 0, outPoint: 1.2 }).project;
    cnDoc = addClip(cnDoc, {
      trackId: 'track-text',
      type: 'subtitle',
      at: 0.1,
      inPoint: 0,
      outPoint: 1.0,
      text: {
        content: '北京胡同 Vlog 兼容性实测！',
        fontFamily: 'Microsoft YaHei',
        fontSize: 48,
        color: '#ffe44d',
        strokeColor: '#000000',
        strokeWidth: 3,
        bold: true,
        align: 'center',
      },
    }).project;
    const cnRes = await renderProjectToMp4(tmpDir, cnDoc, { outputPath: 'exports/中文 成片.mp4' });
    assert.ok(fs.existsSync(cnRes.outputPath));

    // 8. In/Out range trimmed export
    const rangedDoc = setInOutRange(mixed, { inPoint: 0.5, outPoint: 2.0 }).project;
    const rangeRes = await renderProjectToMp4(tmpDir, rangedDoc, {
      outputPath: 'exports/range.mp4',
      useInOutRange: true,
    });
    const rangeInfo = await probeMedia(rangeRes.outputPath);
    assert.ok((rangeInfo.duration ?? 0) >= 1.2 && (rangeInfo.duration ?? 0) <= 1.9);

    // 9. Genre profiles apply & render cleanly
    const profRes = applyVlogProfile(cnDoc, VLOG_GENRE_PROFILES[1].id, VLOG_DURATION_TIERS[0].id, 'antigravity');
    const profOut = await renderProjectToMp4(tmpDir, profRes.project, { outputPath: 'exports/profile.mp4' });
    assert.ok(fs.existsSync(profOut.outputPath));

    // 10. Jianying draft export
    const jy = exportJianyingDraft(tmpDir, mixed);
    assert.equal(jy.files.length, 2);
    const parsedDraft = JSON.parse(fs.readFileSync(jy.files[0], 'utf8')) as { tracks: unknown[] };
    assert.ok(parsedDraft.tracks.length >= 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
