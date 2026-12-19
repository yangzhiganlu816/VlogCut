import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createEmptyProject, defaultClipForDoc, parseFilmHtml, serializeFilmHtml } from '@vlogcut/core';
import {
  brief,
  compilePlan,
  directive,
  runTechniqueAudit,
  type ShotRecord,
  type EditPlan,
} from '@vlogcut/core/intelligence';
import {
  getFfmpegPath,
  getFfprobePath,
  runMedia,
  audioRhythm,
  renderProjectToMp4,
  ensureDemoAssets,
} from '../index.js';
const doc = createEmptyProject('qa27', '手法验收', 1920, 1080, 30);
const shots: ShotRecord[] = Array.from({ length: 4 }, (_, i) => ({
  shotId: 's' + i,
  assetId: 'a' + i,
  sourcePath: 'assets/vlog_clip_1.mp4',
  sourceHash: 'f' + i,
  startMs: 0,
  endMs: 8000,
  durationMs: 8000,
  captureTime: '',
  date: '',
  captureTimeSource: 'mtime',
  kind: 'video',
  audioFeatures: { state: 'unclassified' },
  technicalScore: 0.8,
  fingerprints: [],
  reasons: [],
  status: 'confirmed',
  analysisVersion: '4',
}));
const plan: EditPlan = {
  version: 1,
  planId: 'p',
  projectId: doc.id,
  baseRevision: 'r',
  libraryRevision: 'l',
  brief: brief.parse({ topic: '校园', targetDurationSec: 11.2 }),
  variant: 'A',
  warnings: [],
  ...directive.parse({
    chapters: [{ id: 'ch', name: '春日', title: '四月 · 校园', shotIds: shots.map((x) => x.shotId) }],
    explanation: '校园漫步',
    globalStyle: { lookPreset: 'campus_fresh', titleStyle: 'minimal_fade' },
    shots: {
      s0: { motion: 'slow_push', transitionOut: 'dissolve', audioLeadSec: -0.42 },
      s1: { speedStyle: 'walk_fast', transitionOut: 'fade_black', audioLeadSec: 0.3 },
      s2: { motion: 'pan_drift', transitionOut: 'whip_blur', transitionSec: 0.25 },
    },
  }),
};
test('导演质检：机械硬切、等长、断音与合成配乐', () => {
  const flat = createEmptyProject('flat', '硬切');
  flat.tracks.find((t) => t.kind === 'video')!.clips = Array.from({ length: 8 }, (_, i) =>
    defaultClipForDoc(flat, { type: 'video', src: i + '.mp4', duration: 3.75, at: i * 3.75 }),
  );
  const codes = new Set(runTechniqueAudit(flat).map((x) => x.code));
  for (const c of ['FLAT_HARD_CUTS_ONLY', 'MONOTONOUS_PACING', 'ABRUPT_AUDIO_CUT']) assert.ok(codes.has(c));
  const rows = Array.from({ length: 8 }, (_, i) => ({
    ...shots[0],
    assetId: 'a' + i,
    shotId: 's' + i,
    sourcePath: i + '.mp4',
  }));
  const rich = compilePlan(
    doc,
    {
      ...plan,
      brief: { ...plan.brief, targetDurationSec: 30 },
      chapters: [{ id: 'c', name: '校园', shotIds: rows.map((x) => x.shotId) }],
    },
    rows,
  );
  assert.equal(rich.doc.tracks.find((t) => t.id.endsWith('A-Roll'))!.clips.length, 12);
  assert.deepEqual(runTechniqueAudit(rich.doc), []);
  assert.throws(
    () =>
      compilePlan(doc, plan, shots, {
        music: { sourcePath: 'test.wav', durationMs: 30000, sourceKind: 'synthetic' },
      }),
    /SYNTHETIC_BGM_FORBIDDEN/,
  );
});
test('实录采样节拍：120 BPM 与最近节拍吸附', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beat27-'));
  try {
    const file = path.join(dir, 'pulse.wav');
    // 仅用于检测的 500ms 节拍夹具：截取已有录音的起音，不生成波形或写入工程。
    await runMedia(getFfmpegPath(), [
      '-v',
      'error',
      '-i',
      process.env.VLOGCUT_TEST_RECORDING ?? 'C:/Windows/Media/recycle.wav',
      '-vn',
      '-af',
      'aresample=16000,atrim=duration=0.09,apad=whole_len=8000,aloop=loop=23:size=8000',
      file,
    ]);
    const r = await audioRhythm(file);
    assert.ok(Math.abs(r.bpm - 120) <= 3);
    assert.ok(r.beats.length >= 20 && r.energySections.length > 0);
    const result = compilePlan(
      doc,
      { ...plan, globalStyle: undefined, shots: undefined, snapToBeats: true },
      shots,
      { music: { sourcePath: 'music/test.wav', durationMs: 12000 }, beats: r.beats },
    );
    const cut = result.decisions.filter((x) => x.role === 'A-Roll')[1].atMs / 1000;
    assert.ok(Math.abs(cut - 2.1) <= 0.25 && r.beats.includes(cut));
    console.log('Rhythm', r.bpm, cut);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('导演时间轴：关键帧、五段变速、J/L、连续转场与全片解码', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'render27-'));
  try {
    await ensureDemoAssets(dir);
    const compiled = compilePlan(doc, plan, shots),
      timeline = parseFilmHtml(serializeFilmHtml(compiled.doc), { id: doc.id });
    const clips = timeline.tracks.flatMap((t) => t.clips),
      video = clips.filter((c) => c.type === 'video');
    assert.equal(video.length, 8);
    assert.equal(video[0].keyframes?.[1].scale, 1.08);
    assert.ok(video.some((c) => c.speed === 1.85));
    assert.equal(clips.filter((c) => c.type === 'adjustment').length, 1);
    assert.equal(video.filter((c) => c.transitionOut).length, 3);
    assert.ok(
      clips.some((c) => c.type === 'audio' && c.shotGroup === video[1].id && c.at < video[1].at - 0.4),
    );
    assert.deepEqual(runTechniqueAudit(timeline), []);
    const encoder = process.env.VLOGCUT_CPU_ONLY === '1' ? 'libx264' : 'h264_nvenc';
    const r = await renderProjectToMp4(dir, timeline, { encoder });
    assert.equal(r.encoderUsed, encoder);
    const p = await runMedia(getFfprobePath(), [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,duration',
      '-of',
      'json',
      r.outputPath,
    ]);
    const [v, a] = JSON.parse(p.stdout.toString()).streams;
    console.log('2.7 A/V', encoder, v, a, r.duration);
    assert.equal(v.codec_type, 'video');
    assert.equal(a.codec_type, 'audio');
    assert.ok(
      Math.abs(+v.duration - a.duration) <= 1 / 30 &&
        Math.abs(+v.duration - compiled.durationMs / 1000) <= 1 / 30,
    );
    const decode = await runMedia(getFfmpegPath(), [
      '-v',
      'error',
      '-xerror',
      '-i',
      r.outputPath,
      '-map',
      '0:v',
      '-vf',
      'scale=16:9,format=gray',
      '-f',
      'rawvideo',
      'pipe:1',
      '-map',
      '0:a',
      '-f',
      'null',
      '-',
    ]);
    const blackAt: number[] = [];
    for (let i = 0; i < decode.stdout.length; i += 144)
      if (Math.max(...decode.stdout.subarray(i, i + 144)) < 16) blackAt.push(i / 144 / 30);
    const fade = video.find((c) => c.transitionOut?.type === 'fade-black')!;
    assert.ok(
      blackAt.every((t) => Math.abs(t - (fade.at + fade.duration - 0.175)) < 0.15),
      JSON.stringify(blackAt),
    );
    assert.ok(decode.stdout.length / 144 >= Math.floor(r.duration * 30) - 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
