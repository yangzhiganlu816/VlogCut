import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject, defaultClipForDoc } from '@vlogcut/core';
import {
  analyzeMusicStructure,
  ensureDemoAssets,
  execBinary,
  generateCutPointSheet,
  generateFrameSequenceSheet,
  generateRoiCrop,
  generateShortClipPreview,
  getFfmpegPath,
  measureSource,
  probeMediaMetadata,
  renderProjectToMp4,
  technicalReport,
} from '../index.js';

test('3.0 Media: multi-moments, cut sheet, ROI crop, frame sequence, short AV clip, music DSP & block preview cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-v3-media-'));
  try {
    await ensureDemoAssets(dir);
    const clip1 = path.join(dir, 'assets', 'vlog_clip_1.mp4');
    const clip2 = path.join(dir, 'assets', 'vlog_clip_2.mp4');
    const meta1 = await probeMediaMetadata(clip1);
    const measured = await measureSource(clip1, meta1);
    const rep = technicalReport(measured, 0, Math.round(meta1.duration * 1000), meta1.hasAudio);
    assert.ok(rep.moments.length >= 2);
    assert.ok(rep.bestOpeningRange);
    assert.ok(rep.bestClosingRange);

    const cacheDir = path.join(dir, '.vlogcut', 'cache', 'intelligence');
    const roi = await generateRoiCrop(clip1, { timeSec: 1.0, x: 0.2, y: 0.2, w: 0.5, h: 0.5, cacheDir });
    assert.ok(fs.existsSync(roi.imagePath));
    assert.ok(roi.width >= 32 && roi.height >= 32);

    const seq = await generateFrameSequenceSheet(clip1, { startSec: 0.5, endSec: 2.0, fps: 8, cacheDir });
    assert.ok(fs.existsSync(seq.imagePath));

    const cutSheet = await generateCutPointSheet(clip1, 2.5, clip2, 0.5, cacheDir);
    assert.ok(fs.existsSync(cutSheet.imagePath));

    const shortClip = await generateShortClipPreview(clip1, { startSec: 0.5, durationSec: 1.5, cacheDir });
    assert.ok(fs.existsSync(shortClip.videoPath));

    // Beat fixture WAV for music DSP structure analysis (no synthetic BGM in project)
    const wav = path.join(dir, 'beat-fixture.wav');
    const r = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0.6*sin(2*PI*440*t)*exp(-12*mod(t,0.5))':s=16000:d=4",
      wav,
    ]);
    assert.equal(r.code, 0, r.stderr);
    const music = await analyzeMusicStructure(wav);
    assert.ok(music.bpmCandidates.length > 0);
    assert.ok(music.energyEnvelope.length >= 3);

    // 480p Block Preview Cache: cold vs warm vs single-clip edit
    const doc = createEmptyProject('prev3', '缓存测试', 1920, 1080, 30);
    const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
    vTrack.clips = [
      defaultClipForDoc(doc, { id: 'c1', type: 'video', src: 'assets/vlog_clip_1.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
      defaultClipForDoc(doc, { id: 'c2', type: 'video', src: 'assets/vlog_clip_2.mp4', at: 2, inPoint: 0, outPoint: 2, duration: 2 }),
    ];
    const cold = await renderProjectToMp4(dir, doc, {
      width: 854,
      height: 480,
      fps: 15,
      crf: 28,
      fastPreview: true,
      preferProxy: true,
      useBlockCache: true,
    });
    assert.equal(cold.timings?.cacheMisses, 2);

    const warm = await renderProjectToMp4(dir, doc, {
      width: 854,
      height: 480,
      fps: 15,
      crf: 28,
      fastPreview: true,
      preferProxy: true,
      useBlockCache: true,
    });
    assert.equal(warm.timings?.cacheHits, 2);
    assert.equal(warm.timings?.cacheMisses, 0);

    // Modify ONLY clip 2 -> block 1 hits cache, only block 2 re-renders!
    vTrack.clips[1].inPoint = 0.5;
    vTrack.clips[1].outPoint = 2.5;
    const partial = await renderProjectToMp4(dir, doc, {
      width: 854,
      height: 480,
      fps: 15,
      crf: 28,
      fastPreview: true,
      preferProxy: true,
      useBlockCache: true,
    });
    assert.equal(partial.timings?.cacheHits, 1);
    assert.equal(partial.timings?.cacheMisses, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
