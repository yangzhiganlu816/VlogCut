import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
  clusterMedia,
  execBinary,
  extractLightweightAudio,
  generateContactSheet,
  generateFullFrame,
  getFfmpegPath,
  getFfprobePath,
  getTierZero,
  probeMediaMetadata,
} from '../index.js';

test('FFmpeg/ffprobe 环境变量优先于用户配置，未配置使用内置路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-config-'));
  const keys = ['VLOGCUT_FFMPEG_PATH', 'VLOGCUT_FFPROBE_PATH', 'VLOGCUT_CONFIG_PATH'];
  const old = keys.map((key) => process.env[key]);
  try {
    keys.forEach((k) => delete process.env[k]);
    const config = (process.env.VLOGCUT_CONFIG_PATH = path.join(dir, 'config.json'));
    const ff = getFfmpegPath(),
      fp = getFfprobePath();
    fs.writeFileSync(config, JSON.stringify({ ffmpegPath: process.execPath, ffprobePath: process.execPath }));
    assert.equal(getFfmpegPath(), process.execPath);
    assert.equal(getFfprobePath(), process.execPath);
    process.env.VLOGCUT_FFMPEG_PATH = ff;
    process.env.VLOGCUT_FFPROBE_PATH = fp;
    assert.equal(getFfmpegPath(), ff);
    assert.equal(getFfprobePath(), fp);
    process.env.VLOGCUT_FFMPEG_PATH = path.join(dir, 'missing');
    assert.throws(getFfmpegPath, /无效/);
  } finally {
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('纯 CPU 感知：拍摄位置与设备、跨日聚类、切镜静音、高清拼图缓存和 ASR 音频', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-scenes-'));
  const file = path.join(dir, '实测 A.mp4');
  try {
    const made = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=black:s=640x360:r=24:d=1[a];color=white:s=640x360:r=24:d=1[b];[a][b]concat=n=2:v=1:a=0',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1,apad=pad_dur=1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-metadata',
      'creation_time=2025-05-01T00:00:00Z',
      '-metadata',
      'com.apple.quicktime.model=Camera A',
      '-metadata',
      'com.apple.quicktime.location.ISO6709=+31.2304+121.4737/',
      '-movflags',
      'use_metadata_tags',
      file,
    ]);
    assert.equal(made.code, 0, made.stderr);
    const zero = await getTierZero(file, { transcript: '完整文本'.repeat(1000) });
    const m = zero.metadata;
    assert.equal(m.date, '2025-05-01');
    assert.equal(m.deviceModel, 'Camera A');
    assert.equal(m.gps?.latitude, 31.2304);
    assert.equal(m.fps, 24);
    assert.equal(zero.visionTokens, 0);
    assert.equal(zero.transcript?.length, 4000);
    assert.equal(zero.sceneCuts.length, 1);
    assert.ok(Math.abs(zero.sceneCuts[0] - 1) < 0.05);
    assert.ok(zero.silences.some((s) => s.duration > 0.9));
    assert.ok(zero.volume && zero.volume.peakDb > zero.volume.meanDb);
    const index = clusterMedia([
      m,
      { ...m, capturedAt: '2025-05-01T01:30:00Z' },
      { ...m, capturedAt: '2025-05-01T03:00:01Z' },
      { ...m, date: '2025-05-02', capturedAt: '2025-05-02T00:00:00Z' },
    ]);
    assert.deepEqual(
      index.days.map((d) => d.groups.map((g) => g.length)),
      [[2, 1], [1]],
    );
    const [audio, frame, sheet, large] = await Promise.all([
      extractLightweightAudio(file, dir),
      generateFullFrame(file, 1.1, dir),
      generateContactSheet(file, { cacheDir: dir }),
      generateContactSheet(file, { cacheDir: dir, grid: 4 }),
    ]);
    const wav = fs.readFileSync(audio);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal((await probeMediaMetadata(audio)).timeSource, 'mtime');
    assert.deepEqual([frame.width, frame.height], [640, 360]);
    for (const image of [sheet, large]) {
      const meta = await probeMediaMetadata(image.imagePath);
      assert.equal(meta.width, 1536);
      assert.equal(meta.height, 1536);
      assert.equal(image.quality, 82);
      assert.equal(image.timestamps.length, image.grid ** 2);
      assert.ok(image.timestamps.at(-1)!.timeSec < 2);
    }
    const before = fs.statSync(sheet.imagePath).mtimeMs;
    assert.equal((await generateContactSheet(file, { cacheDir: dir })).imagePath, sheet.imagePath);
    assert.equal(fs.statSync(sheet.imagePath).mtimeMs, before);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 10000));
    assert.notEqual((await generateContactSheet(file, { cacheDir: dir })).imagePath, sheet.imagePath);
    console.log(
      'Tier0:',
      m.capturedAt,
      zero.sceneCuts,
      zero.silences,
      zero.volume,
      'JPEG bytes:',
      fs.statSync(sheet.imagePath).size,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
