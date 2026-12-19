import test from 'node:test';
import assert from 'node:assert/strict';
import { countTokens } from 'gpt-tokenizer';
import {
  brief,
  storyOrder,
  compilePlan,
  strategies,
  brollFor,
  parseTranscript,
  sentences,
  suggestions,
  mapSegment,
  transcriptEdit,
  searchShots,
  type ShotRecord,
  type EditPlan,
} from '../intelligence/index.js';
import { createEmptyProject, defaultClipForDoc, serializeFilmHtml } from '../index.js';
import { encodeCompactList, decodeCompactList, getTimelineDigest } from '../token-optimizer/index.js';
const rows: ShotRecord[] = Array.from({ length: 120 }, (_, i) => ({
  shotId: 's' + i,
  assetId: 'a' + Math.floor(i / 10),
  sourceHash: 'test' + i,
  sourcePath: 'assets/' + Math.floor(i / 10) + '.mp4',
  startMs: 30000 * (i % 10),
  endMs: 30000 * (1 + (i % 10)),
  durationMs: 30000,
  captureTime: new Date(i * 100000).toISOString(),
  date: '2026-12-16',
  captureTimeSource: 'mtime',
  kind: 'video',
  technicalScore: 0.73,
  scene: '街景' + i,
  audioFeatures: { state: 'unclassified' },
  fingerprints: [],
  reasons: [],
  status: 'confirmed',
  analysisVersion: '3',
}));
const doc = createEmptyProject('tokens', '量化工程');
const tokens = (x: unknown) => countTokens(typeof x === 'string' ? x : JSON.stringify(x));
test('同义 Token 比较：120 镜头、50 片段、10 章与 20 条对白证据', () => {
  const dataset = rows.map((s, i) => ({
    shotId: s.shotId,
    assetId: s.assetId,
    startMs: s.startMs,
    endMs: s.endMs,
    durationMs: s.durationMs,
    technicalScore: s.technicalScore,
    scene: s.scene,
    confidence: 0.93,
    status: s.status,
    evidenceId: 'e' + i,
  }));
  const encoded = encodeCompactList('shots', dataset, { shared: true });
  assert.deepEqual(decodeCompactList(encoded, 'shots'), dataset);
  const chapters = Array.from({ length: 10 }, (_, i) => ({
    id: 'c' + i,
    name: `章节 ${i}`,
    shotIds: rows.slice(i * 5, i * 5 + 5).map((s) => s.shotId),
  }));
  const plan: EditPlan = {
    version: 1,
    projectId: doc.id,
    baseRevision: 'r1',
    libraryRevision: 'lib',
    planId: 'test',
    variant: 'A',
    brief: brief.parse({ topic: '城市记录', targetDurationSec: 500 }),
    chapters,
    explanation: '时间顺序',
    warnings: [],
  };
  const result = compilePlan(doc, plan, rows);
  const low = result.doc.tracks[0].clips.map((c) => ({
    op: 'add_clip',
    type: c.type,
    id: c.id,
    src: c.src,
    at: c.at,
    inPoint: c.inPoint,
    outPoint: c.outPoint,
    volume: c.volume,
    name: c.name,
    trackId: 'test-A-Roll',
  }));
  assert.equal(low.length, 50);
  const full = getTimelineDigest(result.doc),
    delta = getTimelineDigest(result.doc, full.revision);
  const refs = Array.from({ length: 20 }, (_, i) => {
    const text = `看看街景${i}。`;
    const match = brollFor(text, rows.slice(0, 20));
    assert.equal(match?.shot.shotId, 's' + i);
    return { text, shotId: match?.shot.shotId, reason: match?.reason };
  });
  const links = encodeCompactList('pairs', refs);
  assert.deepEqual(decodeCompactList(links, 'pairs'), refs);
  console.log(
    'TOKEN_DOD',
    JSON.stringify({
      json: tokens(dataset),
      toon: tokens(encoded),
      plan: tokens(plan),
      ops: tokens(low),
      full: tokens(full),
      delta: tokens(delta),
      pairsJson: tokens(refs),
      pairsToon: tokens(links),
    }),
  );
  assert.ok(tokens(encoded) <= tokens(dataset) * 0.5);
  assert.ok(tokens(plan) <= tokens(low) * 0.4);
  assert.ok(tokens(delta) <= tokens(full) * 0.1);
});
test('五种目标时长和 13 个题材稳定编译、保护与短缺', () => {
  assert.ok(Object.keys(strategies).length >= 12);
  const structures = new Set<string>();
  for (const [genre, time] of [
    ['daily-lifestyle', 30],
    ['food-explore', 180],
    ['travel-documentary', 480],
    ['talking-head-knowledge', 900],
    ['study-desk-cozy', 1800],
  ] as const) {
    const b = brief.parse({
      topic: '叙事',
      genre,
      targetDurationSec: time,
      aspectRatio: time === 30 ? '9:16' : '16:9',
    });
    const p: EditPlan = {
      version: 1,
      projectId: doc.id,
      baseRevision: '1',
      libraryRevision: '1',
      planId: 'auto',
      variant: 'A',
      brief: b,
      ...storyOrder(rows, b, 'A'),
      warnings: [],
    };
    const r = compilePlan(doc, p, rows);
    assert.equal(serializeFilmHtml(r.doc), serializeFilmHtml(compilePlan(doc, p, rows).doc));
    assert.ok(Math.abs(r.durationMs - 1000 * time) <= time * 30);
    let cursor = 0;
    for (const d of r.decisions) {
      assert.equal(d.atMs, cursor);
      cursor += d.durationMs;
      const shot = rows.find((s) => s.shotId === d.shotId)!;
      assert.ok(d.startMs >= shot.startMs && d.endMs <= shot.endMs);
    }
    structures.add(r.decisions.map((d) => d.durationMs).join(','));
    if (time === 30) assert.equal(r.doc.height, 1920);
    if (time === 1800) assert.ok(r.decisions.length > 12);
    assert.throws(() =>
      compilePlan(doc, { ...p, chapters: [{ id: 'x', name: 'x', shotIds: ['missing'] }] }, rows),
    );
  }
  assert.equal(structures.size, 5);
  const big = Array.from({ length: 1500 }, (_, i) => ({
    ...rows[i % 120],
    shotId: 's' + i,
    scene: '海边' + i,
  }));
  const now = performance.now();
  assert.equal(searchShots(big, '海边').length, 1500);
  console.log('SEARCH_1500_MS', performance.now() - now);
});
test('文稿导入、时码、裁剪、倒放、变速、重复引用与建议不默认执行', () => {
  const raw = '1\n00:00:00,200 --> 00:00:01,100\n嗯，React 组件。\n\n2\n00:00:01,400 --> 00:00:02,000\n重新来';
  const parsed = parseTranscript(raw);
  assert.equal(parsed[0].startMs, 200);
  assert.deepEqual(parseTranscript('WEBVTT\n\n' + raw.replaceAll(',', '.')), parsed);
  assert.deepEqual(parseTranscript(JSON.stringify(parsed)), parsed);
  assert.equal(sentences('这是 UI。第二句！Hello. Next').length, 4);
  const lines = parsed.map((l, i) => ({
    ...l,
    segmentId: 'line' + i,
    source: 'file',
    assetId: 'a',
    sourceHash: 'h',
  }));
  assert.equal(suggestions(lines).length, 2);
  const clip = defaultClipForDoc(doc, {
    type: 'video',
    id: 'one',
    src: 'assets/source.mp4',
    at: 2,
    inPoint: 0.5,
    outPoint: 4.5,
    speed: 2,
    fadeIn: 0.1,
    fadeOut: 0.2,
  });
  assert.deepEqual(mapSegment(clip, parsed[0]), {
    clipId: 'one',
    atMs: 2000,
    endMs: 2300,
    partial: true,
    reverse: false,
  });
  assert.equal(mapSegment({ ...clip, reverse: true }, parsed[0])?.atMs, 3700);
  const instance = structuredClone(doc);
  instance.tracks[0].clips = [clip, { ...clip, id: 'two', at: 4 }];
  const changed = transcriptEdit(instance, clip.src!, lines, 'subtitles');
  assert.equal(changed.tracks[0].clips.length, 4);
  assert.throws(() => transcriptEdit(instance, clip.src!, lines, 'cut'), /多次引用/);
  const cut = transcriptEdit(instance, clip.src!, [lines[1]], 'cut', 'one');
  assert.equal(cut.tracks[0].clips.length, 3);
  assert.equal(cut.tracks[0].clips[2].at, 3.7);
  assert.equal(clip.at, 2);
});

test('镜头源范围、独立对白轨、证据匹配 B-Roll、原声衔接、音乐闪避和 ASMR 禁配乐', () => {
  const original = {
    ...rows[0],
    durationMs: 4000,
    endMs: 4000,
    sourcePath: 'assets/talk.mp4',
    assetId: 'talk',
  };
  const ocean = { ...rows[1], sourcePath: 'assets/sea.mp4', assetId: 'sea', tags: ['海边'], scene: '海景' };
  const plan: EditPlan = {
    version: 1,
    projectId: doc.id,
    baseRevision: 'r1',
    libraryRevision: 'lib',
    planId: 'tracks',
    variant: 'A',
    brief: brief.parse({
      topic: '海边',
      genre: 'talking-head-knowledge',
      targetDurationSec: 4,
      musicAssetId: 'bgm',
    }),
    chapters: [{ id: 'c1', name: '海边', shotIds: ['s0', 's1'] }],
    explanation: '保留口播',
    warnings: [],
  };
  const line = {
    segmentId: 'one',
    assetId: 'talk',
    sourceHash: original.sourceHash,
    source: 'manual',
    text: '这里的海边比想象中漂亮。',
    startMs: 0,
    endMs: 4000,
  };
  const context = { music: { sourcePath: 'assets/music.wav', durationMs: 8000 }, segments: [line] };
  const r = compilePlan(doc, plan, [original, ocean], context);
  const audio = r.doc.tracks.find((t) => t.id.endsWith('Dialogue'))!.clips[0];
  assert.equal(audio.duration, 4);
  assert.equal(audio.audioEq, 'clear-voice');
  assert.equal(r.doc.tracks.find((t) => t.id.endsWith('Music'))!.clips[0].audioEq, 'auto-duck');
  assert.equal(r.doc.tracks.find((t) => t.id.endsWith('B-Roll'))!.clips[0].muted, true);
  assert.ok(r.decisions.some((d) => d.reason.includes('海边')));
  const noMusic = compilePlan(
    doc,
    { ...plan, brief: { ...plan.brief, genre: 'immersive-asmr' } },
    [original, ocean],
    context,
  );
  assert.ok(!noMusic.doc.tracks.some((t) => t.id.endsWith('Music')));
  const trimmed = compilePlan(
    doc,
    {
      ...plan,
      brief: { ...plan.brief, targetDurationSec: 2 },
      chapters: [{ id: 'a', name: '片段', shotIds: ['s0'], ranges: { s0: { startMs: 800, endMs: 2800 } } }],
    },
    [original],
  );
  assert.equal(trimmed.decisions[0].startMs, 800);
  assert.equal(trimmed.decisions[0].endMs, 2800);
  const sound = compilePlan(
    doc,
    { ...plan, brief: { ...plan.brief, genre: 'daily-lifestyle', audioOverlapMs: 100, targetDurationSec: 5 } },
    [original, ocean],
  );
  assert.ok(sound.decisions.some((d) => d.role === 'Ambience' && d.reason.includes('100ms')));
});

test('共用片头的不同素材只标局部相似，不参与最佳 Take 淘汰', async () => {
  const { rankTakes } = await import('../intelligence/index.js');
  const head = [
    '1111111111111111',
    '2222222222222222',
    '3333333333333333',
    '4444444444444444',
    '5555555555555555',
  ];
  const group = rankTakes([
    { ...rows[0], reasons: [], fingerprints: [...head, ...Array(12).fill('eeeeeeeeeeeeeeee')] },
    { ...rows[1], reasons: [], fingerprints: [...head, ...Array(12).fill('1111111111111111')] },
  ]);
  assert.equal(group[1].partialMatchId, group[0].shotId);
  assert.ok(!group.some((r) => r.bestTakeRank || r.duplicateGroupId));
});
