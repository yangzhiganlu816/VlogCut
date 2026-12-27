import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addClip, createEmptyProject, defaultClipForDoc } from '@vlogcut/core';
import {
  buildAssFileContent,
  ensureDemoAssets,
  inspectStorageSpace,
  probeMedia,
  renderProjectToMp4,
  resolveProjectCacheDir,
} from '../index.js';

test('Prod upgrade media: ASS anti-orphan wrapping respects noAutoWrap', () => {
  let doc = createEmptyProject('ass-wrap', 'ASS Wrap', 1920, 1080, 30);
  doc = addClip(doc, {
    trackId: 'track-text',
    type: 'subtitle',
    at: 0,
    inPoint: 0,
    outPoint: 3,
    text: {
      presetId: 'subtitle-pill-cn',
      content: '在各方博弈下，最终敲定由非营利基金会继续控股的全新公益公司治理架构。',
      fontFamily: 'Microsoft YaHei',
      fontSize: 40,
      color: '#FFFFFF',
      backgroundColor: 'rgba(10, 14, 24, 0.74)',
    },
  }).project;
  const ass = buildAssFileContent(doc, 1920, 1080);
  assert.match(ass, /\\N/, 'Long Chinese subtitle should auto-wrap with \\N');
  assert.doesNotMatch(ass, /\\N.{1,2}$/m, 'Wrapped subtitle must not leave a 1-2 char orphan line');

  doc.tracks.find((t) => t.id === 'track-text')!.clips[0]!.text!.noAutoWrap = true;
  const unwrappedAss = buildAssFileContent(doc, 1920, 1080);
  assert.doesNotMatch(unwrappedAss, /\\N/, 'noAutoWrap=true must preserve single line');
});

test('Prod upgrade media: VLOGCUT_CACHE_DIR + 1080p Smart Render with continuous audio track', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-smart-proj-'));
  const extCache = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-smart-cache-'));
  const prevCacheEnv = process.env.VLOGCUT_CACHE_DIR;
  process.env.VLOGCUT_CACHE_DIR = extCache;
  try {
    const resolvedCache = resolveProjectCacheDir(dir, 'smart-blocks');
    assert.ok(resolvedCache.startsWith(path.resolve(extCache)), `Expected cache under VLOGCUT_CACHE_DIR, got ${resolvedCache}`);
    const space = inspectStorageSpace(extCache);
    assert.equal(space.path, path.resolve(extCache));

    await ensureDemoAssets(dir);
    const doc = createEmptyProject('smart-1080', 'Smart Render 1080p', 1920, 1080, 30);
    const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const aTrack = doc.tracks.find((t) => t.kind === 'audio')!;

    vTrack.clips = [
      defaultClipForDoc(doc, { id: 'v1', type: 'video', src: 'assets/vlog_clip_1.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2, volume: 0 }),
      defaultClipForDoc(doc, { id: 'v2', type: 'video', src: 'assets/vlog_clip_2.mp4', at: 2, inPoint: 0, outPoint: 2, duration: 2, volume: 0 }),
      defaultClipForDoc(doc, { id: 'v3', type: 'video', src: 'assets/vlog_clip_1.mp4', at: 4, inPoint: 2, outPoint: 4, duration: 2, volume: 0 }),
    ];
    // Continuous 6-second audio spanning across ALL 3 visual cuts — Smart Render must still split & cache all 3 video blocks!
    aTrack.clips = [
      defaultClipForDoc(doc, { id: 'a1', type: 'audio', src: 'assets/vlog_clip_1.mp4', at: 0, inPoint: 0, outPoint: 6, duration: 6, volume: 0.9 }),
    ];

    const cold = await renderProjectToMp4(dir, doc, {
      outputPath: 'exports/smart_cold.mp4',
      width: 1280,
      height: 720,
      fps: 30,
      loudnessTarget: 'youtube-14',
      smartRender: true,
    });
    assert.equal(cold.timings?.cacheMisses, 3);
    assert.equal(cold.timings?.cacheHits, 0);
    assert.ok(fs.existsSync(cold.outputPath));
    const coldMeta = await probeMedia(cold.outputPath);
    assert.ok((coldMeta.duration ?? 0) >= 5.8 && (coldMeta.duration ?? 0) <= 6.2, `Unexpected duration: ${coldMeta.duration}`);
    assert.equal(coldMeta.hasAudio, true);
    assert.equal(fs.existsSync(path.join(dir, '.vlogcut', 'cache', 'smart-blocks')), false, 'Smart blocks must stay in VLOGCUT_CACHE_DIR');

    // Warm render: 3/3 block hits, 0 misses
    const warm = await renderProjectToMp4(dir, doc, {
      outputPath: 'exports/smart_warm.mp4',
      width: 1280,
      height: 720,
      fps: 30,
      loudnessTarget: 'youtube-14',
      smartRender: true,
    });
    assert.equal(warm.timings?.cacheHits, 3);
    assert.equal(warm.timings?.cacheMisses, 0);
    assert.match(warm.encoderUsed, /\(cached\)/);

    // Partial edit: tweak ONLY middle clip (v2) -> 2 hits, 1 miss!
    vTrack.clips[1]!.filter = { presetId: 'warm', brightness: 0.05, contrast: 1.08, saturation: 1.15, warmth: 0.25 };
    const partial = await renderProjectToMp4(dir, doc, {
      outputPath: 'exports/smart_partial.mp4',
      width: 1280,
      height: 720,
      fps: 30,
      loudnessTarget: 'youtube-14',
      smartRender: true,
    });
    assert.equal(partial.timings?.cacheHits, 2);
    assert.equal(partial.timings?.cacheMisses, 1);
    assert.ok(fs.existsSync(partial.outputPath));
  } finally {
    if (prevCacheEnv === undefined) delete process.env.VLOGCUT_CACHE_DIR;
    else process.env.VLOGCUT_CACHE_DIR = prevCacheEnv;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(extCache, { recursive: true, force: true });
  }
});
