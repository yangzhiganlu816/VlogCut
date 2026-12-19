import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addClip,
  addMarker,
  addTrack,
  applyBatchOps,
  applyJumpCut,
  applyLutToClip,
  applyPipLayout,
  applyVlogProfile,
  BUILTIN_CUBE_LUTS,
  buildPiecewiseKeyframeExpr,
  closeGapAfter,
  closeTrackGaps,
  copyPasteGrade,
  createEmptyProject,
  cutClipToBeats,
  deleteClip,
  deleteClipKeyframe,
  duplicateClip,
  evaluateClipTransformAt,
  evaluateCubicBezier,
  generateBuiltinCubeLutContent,
  generateCollageBrollHtml,
  generateOpenFilmSceneHtml,
  generateVlogBlueprint,
  parseCubeLut,
  parseFilmHtml,
  parseSrt,
  reframeProject,
  serializeFilmHtml,
  setInOutRange,
  SFX_CATALOG,
  SHOTCRAFT_CARDS,
  splitClip,
  splitClipAtPlayhead,
  splitKaraokeTokens,
  TEXT_PRESETS,
  trimClipToPlayhead,
  updateClip,
  updateTrack,
  upsertClipKeyframe,
  VLOG_DURATION_TIERS,
  VLOG_GENRE_PROFILES,
} from '../index.js';

test('film.html round-trip preserves tracks, overrides, locked flag, and Chinese text', () => {
  let doc = createEmptyProject('test-1', '周末探店 Vlog', 1920, 1080, 30);
  doc = updateTrack(doc, 'track-main', { locked: false }, 'human').project;
  doc = addClip(doc, {
    id: 'clip-v1',
    trackId: 'track-main',
    type: 'video',
    name: '开场口播',
    src: 'assets/talk.mp4',
    at: 0,
    inPoint: 1.5,
    outPoint: 6.5,
    speed: 1,
    volume: 0.9,
    overrides: [{ at: 'h1', text: '手动保留标题', style: { color: '#00e0c6' } }],
  }).project;
  doc = addClip(doc, {
    id: 'clip-sub1',
    trackId: 'track-text',
    type: 'subtitle',
    name: '第一句',
    at: 0.5,
    inPoint: 0,
    outPoint: 2.5,
    text: {
      content: '哈喽大家好，今天去咖啡馆！',
      fontFamily: '"Microsoft YaHei", sans-serif',
      fontSize: 48,
      color: '#ffe44d',
      strokeColor: '#000000',
      strokeWidth: 4,
      bold: true,
      align: 'center',
    },
  }).project;
  doc = updateTrack(doc, 'track-text', { locked: true }, 'human').project;

  const html = serializeFilmHtml(doc);
  assert.match(html, /width=1920, height=1080/);
  assert.match(html, /assets\/talk\.mp4#t=1\.5,6\.5/);
  assert.match(html, /locked/);

  const parsed = parseFilmHtml(html, { id: 'test-1' });
  assert.equal(parsed.name, '周末探店 Vlog');
  assert.equal(parsed.width, 1920);
  assert.equal(parsed.height, 1080);

  const textTrack = parsed.tracks.find((t) => t.id === 'track-text');
  assert.ok(textTrack?.locked);
  assert.equal(textTrack?.clips[0]?.text?.content, '哈喽大家好，今天去咖啡馆！');

  const mainTrack = parsed.tracks.find((t) => t.id === 'track-main');
  assert.equal(mainTrack?.clips[0]?.inPoint, 1.5);
  assert.equal(mainTrack?.clips[0]?.outPoint, 6.5);
  assert.equal(mainTrack?.clips[0]?.overrides?.[0]?.text, '手动保留标题');
});

test('locked track blocks AI mutations while allowing human mutations', () => {
  let doc = createEmptyProject('test-2', 'Lock Test');
  doc = updateTrack(doc, 'track-main', { locked: true }, 'human').project;

  assert.throws(
    () =>
      addClip(
        doc,
        { trackId: 'track-main', type: 'video', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 3 },
        'antigravity'
      ),
    /locked/i
  );

  const humanRes = addClip(
    doc,
    { trackId: 'track-main', type: 'video', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 3 },
    'human'
  );
  assert.equal(humanRes.project.tracks.find((t) => t.id === 'track-main')?.clips.length, 1);
});

test('split, ripple delete, and auto jump-cut update downstream clips accurately', () => {
  let doc = createEmptyProject('test-3', 'Cut Test');
  doc = addClip(doc, {
    id: 'v1',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/v1.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 10,
  }).project;
  doc = addClip(doc, {
    id: 'v2',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/v2.mp4',
    at: 10,
    inPoint: 0,
    outPoint: 4,
  }).project;

  const splitRes = splitClip(doc, 'v1', 4, 'antigravity');
  const mainClips = splitRes.project.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(mainClips.length, 3);
  assert.equal(mainClips[0].duration, 4);
  assert.equal(mainClips[1].at, 4);
  assert.equal(mainClips[1].inPoint, 4);
  assert.equal(mainClips[1].duration, 6);

  const delRes = deleteClip(splitRes.project, mainClips[0].id, { ripple: true }, 'codex');
  const afterDel = delRes.project.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(afterDel.length, 2);
  assert.equal(afterDel[0].at, 0);
  assert.equal(afterDel[1].at, 6);

  const jcRes = applyJumpCut(
    delRes.project,
    afterDel[0].id,
    [
      { start: 4.2, end: 5.5 },
      { start: 7.0, end: 9.0 },
    ],
    { ripple: true },
    'antigravity'
  );
  const afterJc = jcRes.project.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(afterJc.length, 3);
  assert.equal(afterJc[0].duration, 1.3);
  assert.equal(afterJc[1].at, 1.3);
  assert.equal(afterJc[1].duration, 2);
  assert.equal(afterJc[2].at, 3.3);
});

test('parseSrt extracts multi-line Chinese subtitles', () => {
  const srt = `1
00:00:00,500 --> 00:00:02,400
今天天气超好

2
00:00:03,000 --> 00:00:05,250
我们出发去海边`;
  const items = parseSrt(srt);
  assert.equal(items.length, 2);
  assert.equal(items[0].start, 0.5);
  assert.equal(items[0].end, 2.4);
  assert.equal(items[1].text, '我们出发去海边');
});

test('Editroom & SeeCut v2 ops: markers, range, closeGaps, duplicate, grade, reframe, pip, beats, shotcards', () => {
  assert.ok(SHOTCRAFT_CARDS.length >= 24);
  assert.equal(SFX_CATALOG.length, 6);

  let doc = createEmptyProject('v2-test', 'V2 Test', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'v1',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 2,
    inPoint: 0,
    outPoint: 6,
    audioEq: 'clear-voice',
    filter: { presetId: 'teal-orange', brightness: -0.02, contrast: 1.16, saturation: 1.18, warmth: 0.12 },
  }).project;

  doc = duplicateClip(doc, 'v1', 'antigravity').project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips.length, 2);

  doc = closeTrackGaps(doc, 'track-main', 'codex').project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips[0].at, 0);
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips[1].at, 6);

  const dupId = doc.tracks.find((t) => t.id === 'track-main')!.clips[1].id;
  doc = copyPasteGrade(doc, 'v1', [dupId], 'antigravity').project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips[1].filter.presetId, 'teal-orange');

  doc = addMarker(doc, { time: 3.5, label: '高潮卡点' }).project;
  doc = setInOutRange(doc, { inPoint: 0.5, outPoint: 8.5 }).project;

  const html = serializeFilmHtml(doc);
  const reparsed = parseFilmHtml(html, { id: 'v2-test' });
  assert.equal(reparsed.markers?.[0]?.label, '高潮卡点');
  assert.equal(reparsed.inOutRange?.outPoint, 8.5);
  assert.equal(reparsed.tracks.find((t) => t.id === 'track-main')!.clips[0].audioEq, 'clear-voice');

  doc = reframeProject(doc, 1080, 1920, 'codex').project;
  assert.equal(doc.aspectRatio, '9:16');
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips[0].transform.width, 1080);

  doc = applyPipLayout(doc, 'v1', 'pip-bottom-right', 'antigravity').project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips[0].transform.borderRadius, 24);

  doc = cutClipToBeats(doc, 'v1', [1.5, 3.0, 4.5], 'antigravity').project;
  assert.ok(doc.tracks.find((t) => t.id === 'track-main')!.clips.length >= 5);

  const collage = generateCollageBrollHtml({ title: '思维之镜' });
  assert.match(collage, /window\.film\s*=/);
  assert.match(collage, /思维之镜/);
});

test('all 7 Vlog genre profiles x 3 duration tiers apply cleanly and persist in film.html', () => {
  assert.equal(VLOG_GENRE_PROFILES.length, 7);
  assert.equal(VLOG_DURATION_TIERS.length, 3);

  for (const genre of VLOG_GENRE_PROFILES) {
    for (const tier of VLOG_DURATION_TIERS) {
      let doc = createEmptyProject('prof-test', 'Profile Test');
      doc = addClip(doc, {
        trackId: 'track-main',
        type: 'video',
        src: 'assets/a.mp4',
        at: 0,
        inPoint: 0,
        outPoint: 4,
      }).project;
      doc = addClip(doc, {
        trackId: 'track-audio',
        type: 'audio',
        src: 'assets/bgm.mp3',
        at: 0,
        inPoint: 0,
        outPoint: 4,
      }).project;

      const applied = applyVlogProfile(doc, genre.id, tier.id, 'antigravity');
      assert.equal(applied.project.width, tier.defaultWidth);
      assert.equal(applied.project.height, tier.defaultHeight);
      assert.equal(applied.project.fps, genre.defaultFps);
      assert.deepEqual(applied.project.vlogProfile, { genreId: genre.id, durationTier: tier.id });

      const reparsed = parseFilmHtml(serializeFilmHtml(applied.project), { id: 'prof-test' });
      assert.deepEqual(reparsed.vlogProfile, { genreId: genre.id, durationTier: tier.id });

      const bp = generateVlogBlueprint(genre.id, tier.id, tier.id === 'short' ? 30 : 120, '测试主题');
      assert.ok(bp.length >= 3);
    }
  }
});

test('audit regressions: opacity=0, manual original grade round-trip, duration-only updateClip, and 4:3 reframe', () => {
  let doc = createEmptyProject('reg-test', 'Regression Test', 1280, 720, 30);
  doc = addClip(doc, {
    id: 'v-zero-op',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
    transform: { left: 0, top: 0, width: 1280, height: 720, rotate: 0, opacity: 0, borderRadius: 0, objectFit: 'cover' },
    filter: { presetId: 'original', brightness: 0.14, contrast: 1.1, saturation: 0.9, warmth: 0.35, vignette: 0.2 },
  }).project;
  doc = addClip(doc, {
    id: 'sub-dur',
    trackId: 'track-text',
    type: 'subtitle',
    at: 0.5,
    inPoint: 0,
    outPoint: 1.8,
    text: { content: '字幕时长测试', fontFamily: 'sans-serif', fontSize: 44, color: '#ffffff' },
  }).project;

  doc = updateClip(doc, 'sub-dur', { duration: 4.5 }).project;
  const subAfter = doc.tracks.find((t) => t.id === 'track-text')!.clips[0];
  assert.equal(subAfter.duration, 4.5);
  assert.equal(subAfter.outPoint, 4.5);

  const reparsed = parseFilmHtml(serializeFilmHtml(doc), { id: 'reg-test' });
  const vAfter = reparsed.tracks.find((t) => t.id === 'track-main')!.clips[0];
  assert.equal(vAfter.transform.opacity, 0);
  assert.equal(vAfter.filter.brightness, 0.14);
  assert.equal(vAfter.filter.warmth, 0.35);
  assert.equal(vAfter.filter.vignette, 0.2);

  const reframed43 = reframeProject(reparsed, 1440, 1080).project;
  assert.equal(reframed43.aspectRatio, '4:3');
  const reframed720 = reframeProject(reframed43, 1280, 720).project;
  assert.equal(reframed720.aspectRatio, '16:9');
});

test('Jianying Pro interaction ops: auto-target Ctrl+B split, Q/W magnetic ripple trim, and main-track magnetic insert', () => {
  let doc = createEmptyProject('jy-ops', 'Jianying Ops', 1920, 1080, 30);
  doc = addTrack(doc, { id: 'track-overlay', name: '动效叠加轨', kind: 'overlay', position: 'top' }).project;

  // Video defaults to track-main, scene defaults to track-overlay
  doc = addClip(doc, { id: 'main-1', type: 'video', src: 'assets/1.mp4', at: 0, inPoint: 0, outPoint: 6 }).project;
  doc = addClip(doc, { id: 'main-2', type: 'video', src: 'assets/2.mp4', at: 6, inPoint: 0, outPoint: 4 }).project;
  doc = addClip(doc, { id: 'sc-1', type: 'scene', src: 'scenes/intro.html', at: 0, inPoint: 0, outPoint: 3 }).project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips.length, 2);
  assert.equal(doc.tracks.find((t) => t.id === 'track-overlay')!.clips.length, 1);

  // Auto-target split at playhead (2.5s) with NO clip selected -> prioritizes track-main
  const splitRes = splitClipAtPlayhead(doc, 2.5, null);
  doc = splitRes.project;
  assert.equal(doc.tracks.find((t) => t.id === 'track-main')!.clips.length, 3);
  const rightSegId = splitRes.affectedClipIds![1];

  // Jianying Q (trim left to playhead at 3.5s) with main-track magnetic ripple=true
  // Trims 1.0s off rightSeg (2.5 -> 3.5) and shifts both rightSeg & main-2 left by 1.0s seamlessly!
  doc = trimClipToPlayhead(doc, rightSegId, 3.5, 'left', { ripple: true }).project;
  const mainClipsAfterQ = doc.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(mainClipsAfterQ[1].at, 2.5);
  assert.equal(mainClipsAfterQ[1].inPoint, 3.5);
  assert.equal(mainClipsAfterQ[1].duration, 2.5);
  assert.equal(mainClipsAfterQ[2].at, 5.0);

  // Jianying W (trim right to playhead at 4.0s) with main-track magnetic ripple=true
  // Shortens clip[1] from 2.5s (2.5..5.0) to 1.5s (2.5..4.0) and pulls clip[2] to 4.0s!
  doc = trimClipToPlayhead(doc, rightSegId, 4.0, 'right', { ripple: true }).project;
  const mainClipsAfterW = doc.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(mainClipsAfterW[1].duration, 1.5);
  assert.equal(mainClipsAfterW[2].at, 4.0);

  // Magnetic insert onto main track at cut point 2.5s ripples downstream clips right
  doc = addClip(doc, {
    id: 'inserted-broll',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/ins.mp4',
    at: 2.6,
    inPoint: 0,
    outPoint: 2,
    insertRipple: true,
  }).project;
  const packedMain = doc.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(packedMain[1].id, 'inserted-broll');
  assert.equal(packedMain[1].at, 2.5);
  assert.equal(packedMain[2].at, 4.5);
  assert.equal(packedMain[3].at, 6.0);
});

test('Keyframe cubic-bezier curve solver, split re-timing, and film.html persistence', () => {
  // Spring overshoot bezier [0.34, 1.35, 0.64, 1] must exceed 1.0 mid-curve
  assert.ok(evaluateCubicBezier(0.6, 0.34, 1.35, 0.64, 1) > 1.0);
  assert.equal(evaluateCubicBezier(0, 0.16, 1, 0.3, 1), 0);
  assert.equal(evaluateCubicBezier(1, 0.16, 1, 0.3, 1), 1);

  let doc = createEmptyProject('kf-test', 'Keyframe Test', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'kf-v1',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
  }).project;

  doc = upsertClipKeyframe(doc, 'kf-v1', {
    time: 0,
    scale: 1.0,
    left: 0,
    top: 0,
    rotate: 0,
    opacity: 1,
    easing: 'ease-out',
    bezier: [0.16, 1, 0.3, 1],
  }).project;
  doc = upsertClipKeyframe(doc, 'kf-v1', {
    time: 4,
    scale: 1.2,
    left: 80,
    top: 40,
    rotate: 6,
    opacity: 0.8,
    easing: 'linear',
  }).project;

  const clip = doc.tracks.find((t) => t.id === 'track-main')!.clips[0];
  const mid = evaluateClipTransformAt(clip, 2.0);
  // Ease-out advances faster than linear midpoint (>1.1 scale at t=2s)
  assert.ok(mid.scale > 1.12 && mid.scale < 1.2);
  assert.ok(mid.width > 1920 * 1.12);

  // film.html round-trip preserves keyframes & bezier handles
  const reparsed = parseFilmHtml(serializeFilmHtml(doc), { id: 'kf-test' });
  const reparsedClip = reparsed.tracks.find((t) => t.id === 'track-main')!.clips[0];
  assert.equal(reparsedClip.keyframes?.length, 2);
  assert.deepEqual(reparsedClip.keyframes?.[0].bezier, [0.16, 1, 0.3, 1]);

  // Split re-times keyframes cleanly onto left and right segments
  const split = splitClip(reparsed, 'kf-v1', 2.0).project;
  const [leftC, rightC] = split.tracks.find((t) => t.id === 'track-main')!.clips;
  const leftEnd = leftC.keyframes?.find((k) => Math.abs(k.time - 2.0) < 0.01);
  const rightStart = rightC.keyframes?.find((k) => Math.abs(k.time - 0) < 0.01);
  assert.ok(leftEnd, 'left segment should get an evaluated boundary key at cut');
  assert.ok(rightStart, 'right segment should get an evaluated boundary key at t=0');
  assert.ok(Math.abs((leftEnd?.scale ?? 0) - (rightStart?.scale ?? 0)) < 0.02);
  assert.ok(rightC.keyframes?.some((k) => Math.abs(k.time - 2.0) < 0.01));

  const cleared = deleteClipKeyframe(doc, 'kf-v1', '*').project;
  assert.equal(cleared.tracks.find((t) => t.id === 'track-main')!.clips[0].keyframes, undefined);
});

test('2026 visual pack templates, .cube 3D LUT parser/generator, and film.html round-trip', () => {
  for (const preset of BUILTIN_CUBE_LUTS) {
    const content = generateBuiltinCubeLutContent(preset.id);
    const parsed = parseCubeLut(content);
    assert.equal(parsed.size, 17);
    assert.equal(parsed.data.length, 17 * 17 * 17 * 3);
  }
  assert.throws(() => parseCubeLut('TITLE "Bad"\nLUT_3D_SIZE 4\n0 0 0\n'));

  assert.deepEqual(splitKaraokeTokens('Hello world 2026'), ['Hello', 'world', '2026']);
  assert.deepEqual(splitKaraokeTokens('今天去喝咖啡！'), ['今天', '去喝', '咖啡！']);

  const templates = ['polaroid-frame', 'film-35mm-frame', 'rec-timecode-hud', 'xhs-editorial-title'] as const;
  for (const tpl of templates) {
    const html = generateOpenFilmSceneHtml({ template: tpl, title: 'TEST', subtitle: 'SUB', duration: 3 });
    assert.ok(html.includes('window.film'));
    assert.ok(html.includes('frame('));
  }

  let doc = createEmptyProject('trend-test', 'Trend 2026', 1080, 1920, 30);
  doc = addClip(doc, {
    id: 'v-lut',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
  }).project;
  doc = applyLutToClip(doc, 'v-lut', {
    lutPath: 'luts/fuji_classic_nc.cube',
    lutName: '富士 Classic NC',
    lutIntensity: 0.72,
    grain: 0.3,
  }).project;

  const bilingual = TEXT_PRESETS.find((t) => t.id === 'xhs-bilingual-minimal')!;
  const karaoke = TEXT_PRESETS.find((t) => t.id === 'trend-karaoke-pop')!;
  doc = addClip(doc, {
    id: 'sub-bi',
    trackId: 'track-text',
    type: 'subtitle',
    at: 0,
    inPoint: 0,
    outPoint: 2,
    text: { ...bilingual.style, content: '把今天过成电影' },
  }).project;
  doc = addClip(doc, {
    id: 'sub-karaoke',
    trackId: 'track-text',
    type: 'subtitle',
    at: 2,
    inPoint: 0,
    outPoint: 2,
    text: { ...karaoke.style, content: '逐词弹跳重点高亮' },
  }).project;

  const reparsed = parseFilmHtml(serializeFilmHtml(doc), { id: 'trend-test' });
  const vClip = reparsed.tracks.find((t) => t.id === 'track-main')!.clips[0];
  assert.equal(vClip.filter.lutPath, 'luts/fuji_classic_nc.cube');
  assert.equal(vClip.filter.lutIntensity, 0.72);
  assert.equal(vClip.filter.grain, 0.3);

  const subBi = reparsed.tracks.find((t) => t.id === 'track-text')!.clips[0];
  assert.equal(subBi.text?.secondaryContent, bilingual.style.secondaryContent);
  assert.equal(subBi.text?.animationStyle, 'editorial-fade');
  const subKara = reparsed.tracks.find((t) => t.id === 'track-text')!.clips[1];
  assert.equal(subKara.text?.animationStyle, 'karaoke-pop');
  assert.equal(subKara.text?.highlightColor, '#FFD60A');
});

test('film.html round-trip survives <, >, & in subtitle text and scene overrides', () => {
  let doc = createEmptyProject('escape-test', '转义测试', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'sub-esc',
    trackId: 'track-text',
    type: 'subtitle',
    at: 0,
    inPoint: 0,
    outPoint: 2,
    text: {
      content: '对比 A > B 且 C < D，咖啡 & 茶',
      fontFamily: 'sans-serif',
      fontSize: 44,
      color: '#ffffff',
    },
  }).project;
  doc = addClip(doc, {
    id: 'sc-esc',
    trackId: 'track-main',
    type: 'scene',
    src: 'scenes/x.html',
    at: 0,
    inPoint: 0,
    outPoint: 2,
    overrides: [{ at: '#title', text: '标题 A > B & C < D' }],
  }).project;

  const reparsed = parseFilmHtml(serializeFilmHtml(doc), { id: 'escape-test' });
  assert.equal(
    reparsed.tracks.find((t) => t.id === 'track-text')!.clips[0].text?.content,
    '对比 A > B 且 C < D，咖啡 & 茶'
  );
  assert.equal(
    reparsed.tracks.find((t) => t.id === 'track-main')!.clips[0].overrides?.[0]?.text,
    '标题 A > B & C < D'
  );
});

test('applyLutToClip preserves LUT on grain-only and honors intensity-only adjustments', () => {
  let doc = createEmptyProject('lut-keep', 'LUT Keep', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'v',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
  }).project;
  doc = applyLutToClip(doc, 'v', {
    lutPath: 'luts/fuji.cube',
    lutName: '富士',
    lutIntensity: 0.8,
    grain: 0.2,
  }).project;

  // Grain-only adjustment must NOT wipe the existing LUT.
  doc = applyLutToClip(doc, 'v', { grain: 0.5 }).project;
  let f = doc.tracks.find((t) => t.id === 'track-main')!.clips[0].filter!;
  assert.equal(f.lutPath, 'luts/fuji.cube');
  assert.equal(f.presetId, 'lut');
  assert.equal(f.grain, 0.5);
  assert.equal(f.lutIntensity, 0.8);

  // Intensity-only adjustment must update intensity and keep the LUT.
  doc = applyLutToClip(doc, 'v', { lutIntensity: 0.3 }).project;
  f = doc.tracks.find((t) => t.id === 'track-main')!.clips[0].filter!;
  assert.equal(f.lutIntensity, 0.3);
  assert.equal(f.lutPath, 'luts/fuji.cube');

  // Explicit empty-string clear removes the LUT.
  doc = applyLutToClip(doc, 'v', { lutPath: '' }).project;
  f = doc.tracks.find((t) => t.id === 'track-main')!.clips[0].filter!;
  assert.equal(f.lutPath, undefined);
  assert.equal(f.presetId, 'original');
});

test('parseSrt handles two-digit centisecond timestamps', () => {
  const srt = `1
00:00:01,50 --> 00:00:03,25
半秒精度`;
  const items = parseSrt(srt);
  assert.equal(items[0].start, 1.5);
  assert.equal(items[0].end, 3.25);
});

test('text presets carry subtitle/title category for correct clip typing', () => {
  assert.equal(TEXT_PRESETS.find((t) => t.id === 'trend-karaoke-pop')!.category, 'subtitle');
  assert.equal(TEXT_PRESETS.find((t) => t.id === 'trend-karaoke-pill')!.category, 'subtitle');
  assert.equal(TEXT_PRESETS.find((t) => t.id === 'xhs-bilingual-minimal')!.category, 'subtitle');
  assert.equal(TEXT_PRESETS.find((t) => t.id === 'vlog-title-hero')!.category, 'title');
  assert.equal(TEXT_PRESETS.find((t) => t.id === 'vlog-location-pill')!.category, 'title');
});

test('karaoke tokenizer handles mixed CJK/Latin and never emits punctuation-only tokens', () => {
  assert.deepEqual(splitKaraokeTokens('今天天气不错 hello world'), ['今天', '天气', '不错', 'hello', 'world']);
  assert.deepEqual(splitKaraokeTokens('今天天气真好！'), ['今天', '天气', '真好！']);
  assert.deepEqual(splitKaraokeTokens('Hello, world!'), ['Hello,', 'world!']);
});

test('upsertClipKeyframe inherits evaluated motion instead of resetting transform to base', () => {
  let doc = createEmptyProject('kf-inherit', 'KF Inherit', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'v',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
  }).project;
  doc = updateClip(
    doc,
    'v',
    { transform: { left: 100, top: 80, width: 960, height: 540, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'cover' } },
    'human'
  ).project;
  doc = upsertClipKeyframe(doc, 'v', { time: 0, scale: 1, left: 100, top: 80, rotate: 0, opacity: 1 }, 'human').project;
  doc = upsertClipKeyframe(
    doc,
    'v',
    { time: 2, scale: 2, left: 300, top: 200, rotate: 30, opacity: 0.5 },
    'human'
  ).project;
  // Add a scale-only keyframe at the midpoint: position/rotation/opacity must follow interpolation.
  doc = upsertClipKeyframe(doc, 'v', { time: 1, scale: 1.4 }, 'human').project;
  const mid = doc.tracks.find((t) => t.id === 'track-main')!.clips[0].keyframes!.find((k) => Math.abs(k.time - 1) < 0.01)!;
  assert.ok(mid.left > 100 && mid.left < 300, `expected interpolated left, got ${mid.left}`);
  assert.ok(mid.top > 80 && mid.top < 200, `expected interpolated top, got ${mid.top}`);
  assert.ok(mid.rotate > 0 && mid.rotate < 30, `expected interpolated rotation, got ${mid.rotate}`);
  assert.ok(mid.opacity > 0.5 && mid.opacity < 1, `expected interpolated opacity, got ${mid.opacity}`);
});

test('split/trim keyframes insert evaluated boundary keys and preserve continuity', () => {
  let doc = createEmptyProject('kf-slice', 'KF Slice', 1920, 1080, 30);
  doc = addClip(doc, {
    id: 'v',
    trackId: 'track-main',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    inPoint: 0,
    outPoint: 4,
  }).project;
  doc = upsertClipKeyframe(doc, 'v', { time: 0, scale: 1, left: 0, top: 0, rotate: 0, opacity: 1, easing: 'linear' }, 'human').project;
  doc = upsertClipKeyframe(doc, 'v', { time: 4, scale: 2, left: 200, top: 0, rotate: 0, opacity: 1, easing: 'linear' }, 'human').project;
  const split = splitClip(doc, 'v', 2, 'human').project;
  const clips = split.tracks.find((t) => t.id === 'track-main')!.clips;
  assert.equal(clips.length, 2);
  const leftEnd = clips[0].keyframes!.find((k) => Math.abs(k.time - 2) < 0.01)!;
  const rightStart = clips[1].keyframes!.find((k) => Math.abs(k.time - 0) < 0.01)!;
  assert.ok(Math.abs(leftEnd.scale - 1.5) < 0.02);
  assert.ok(Math.abs(rightStart.scale - 1.5) < 0.02);
  const trimmed = trimClipToPlayhead(doc, 'v', 1, 'left', { ripple: false }, 'human').project;
  const tkf = trimmed.tracks.find((t) => t.id === 'track-main')!.clips[0].keyframes!;
  assert.ok(Math.abs(tkf[0].time) < 0.001);
  assert.ok(tkf[0].scale > 1 && tkf[0].scale < 1.5);
});

test('batch ops apply_color_preset clears LUT while keeping grain; apply_lut preserves grade', () => {
  let doc = createEmptyProject('batch-grade', 'Batch Grade', 1920, 1080, 30);
  for (const id of ['a', 'b']) {
    doc = addClip(doc, {
      id,
      trackId: 'track-main',
      type: 'video',
      src: 'assets/a.mp4',
      at: id === 'a' ? 0 : 2,
      inPoint: 0,
      outPoint: 2,
    }).project;
  }
  doc = applyLutToClip(doc, 'a', { lutPath: 'luts/x.cube', lutIntensity: 0.7, grain: 0.3 }, 'human').project;
  doc = applyLutToClip(doc, 'b', { lutPath: 'luts/y.cube', lutIntensity: 0.5, grain: 0.2 }, 'human').project;
  const res = applyBatchOps(
    doc,
    [{ op: 'apply_color_preset', clipId: 'a', presetId: 'bw-doc' }, { op: 'apply_color_preset', clipId: 'b', presetId: 'bw-doc' }],
    'human'
  ).project;
  for (const c of res.tracks.find((t) => t.id === 'track-main')!.clips) {
    assert.equal(c.filter.presetId, 'bw-doc');
    assert.equal(c.filter.lutPath, undefined);
  }
  const a = res.tracks.find((t) => t.id === 'track-main')!.clips.find((c) => c.id === 'a')!;
  assert.equal(a.filter.grain, 0.3);
});

test('buildPiecewiseKeyframeExpr keeps high-precision rotation curves', () => {
  const expr = buildPiecewiseKeyframeExpr(
    [
      { t: 0, v: 0 },
      { t: 1, v: 0.0087 },
    ],
    't',
    5
  );
  assert.ok(expr.includes('0.00870'), `expected precise delta, got ${expr}`);
  assert.ok(!expr.includes('*0.00*'));
});

import { gradeSpans, speedRamp } from '../index.js';

test('2.2 调整层：仅影响下方画面，按区间启用，隐藏与序列化不污染原片', () => {
  const source = addClip(createEmptyProject('layer','调色'), {id:'v',type:'video',src:'assets/a.mp4',duration:6}).project;
  const adjusted = applyBatchOps(source, [{op:'add_adjustment', id:'a', at:1, duration:2,filter:{brightness:0.2, grain:0.4, lutPath:'luts/look.cube'}}]).project;
  const doc = parseFilmHtml(serializeFilmHtml(adjusted));
  const clip = doc.tracks.find(t => t.id === 'track-main')!.clips[0];
  assert.equal(doc.tracks[0].clips[0].type,'adjustment');
  const spans = gradeSpans(doc,'track-main',clip);
  assert.deepEqual(spans.map(s => [s.start,s.end,s.grade.brightness]), [[0,1,0],[1,3,0.2],[3,6,0]]);
  assert.equal(spans[1].grade.lutPath,'luts/look.cube');
  assert.equal(clip.filter.lutPath,undefined);
  assert.equal(gradeSpans(doc,doc.tracks[0].id,clip).length,1);
  doc.tracks[0].hidden = true;
  assert.equal(gradeSpans(doc,'track-main',clip).length,1);
});

test('2.2 分段变速：倒放、同轨联动、边界和锁定保护', () => {
  let doc = addClip(createEmptyProject('ramp','分段'), {id:'v',type:'video',reverse:true,inPoint:2,outPoint:8,src:'assets/v.mp4'}).project;
  doc = addClip(doc,{id:'next',type:'video',at:7,src:'assets/v.mp4'}).project;
  const parts = speedRamp(doc,'v',[2,1,0.5]).project.tracks[1].clips;
  assert.deepEqual(parts.slice(0,3).map(c => [c.at,c.duration,c.inPoint,c.outPoint]),[[0,1,6,8],[1,2,4,6],[3,4,2,4]]);
  assert.equal(parts[3].at,8);
  assert.equal(doc.tracks[1].clips.length,2);
  assert.throws(() => speedRamp(doc,'v',[0,1]));
  doc.tracks[1].locked = true;
  assert.throws(() => speedRamp(doc,'v',[2,1],'codex'), /locked/);
});


test('FIX2：新旧闭隙共用锁定保护，批量失败不影响其他轨道', () => {
  let doc = createEmptyProject('gap-fix2', '闭隙');
  for (const [id, at] of [['left', 0], ['right', 3]] as const) {
    doc = addClip(doc, { id, at, type: 'video', trackId: 'track-main', src: 'assets/v.mp4', inPoint: 0, outPoint: 1 }).project;
  }
  const track = doc.tracks.find(t => t.id === 'track-main')!;
  const another = structuredClone(track);
  another.id = 'other';
  another.clips.forEach(c => c.id += '-other');
  doc.tracks.unshift(another);
  for (const mode of ['track', 'protected', 'timing']) {
    track.locked = mode === 'track';
    track.clips[1].origin = mode === 'protected' ? 'HUMAN_PROTECTED' : 'AI_SUGGESTED';
    track.clips[1].editLock = { timing: mode === 'timing' };
    const before = structuredClone(doc);
    assert.throws(() => closeGapAfter(doc, 'left'));
    assert.throws(() => closeTrackGaps(doc));
    assert.throws(() => closeTrackGaps(doc, track.id, 'codex'));
    assert.deepEqual(doc, before);
    assert.equal(closeTrackGaps(doc, 'other').project.tracks[0].clips[1].at, 1);
  }
  track.clips[1].editLock = {};
  assert.throws(() => closeTrackGaps(doc, ''));
  assert.equal(closeGapAfter(doc, 'left').project.tracks.find(t => t.id === track.id)!.clips[1].at, 1);
  assert.equal(closeTrackGaps(doc).project.tracks.find(t => t.id === track.id)!.clips[1].at, 1);
});

test('DeepSeek Harness 与 Claude Code 不能解锁或改写人工锁轨',()=>{
  const doc=createEmptyProject('host-lock','宿主保护');
  doc.tracks.find(t=>t.id==='track-main')!.locked=true;
  for(const actor of ['dsh','claude-code'] as const){
    assert.throws(()=>updateTrack(doc,'track-main',{locked:false},actor));
    assert.throws(()=>addClip(doc,{type:'video',trackId:'track-main',src:'assets/demo.mp4',at:0,inPoint:0,outPoint:2},actor));
  }
});
