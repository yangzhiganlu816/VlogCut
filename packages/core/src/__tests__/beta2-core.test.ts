import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createEmptyProject } from '../film-html.js';
import { defaultClipForDoc } from '../timeline-ops.js';
import {
  aestheticReviewInputSchema,
  analyzeEditorialCraft,
  analyzeSoundDesign,
  BLIND_RUBRIC_WEIGHTS,
  calculateWeightedRubricScore,
  CLICHE_PATTERNS,
  computeNextAction,
  conceptCompareInputSchema,
  createDirectorSession,
  evaluateAestheticReview,
  evaluateCreativeConcepts,
  shouldSimplifyStoryboard,
  storyboardInputSchema,
  storyboardPatchSchema,
  summarizeProjectAudio,
  validateStoryboardTimeline,
  type AestheticReviewInput,
  type ConceptCompareInput,
  type ShotRecord,
} from '../intelligence/index.js';

function makeShot(id: string, assetId: string, startMs: number, endMs: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return {
    shotId: id,
    assetId,
    sourceHash: 'h-' + assetId,
    sourcePath: `assets/${assetId}.mp4`,
    startMs,
    endMs,
    durationMs: endMs - startMs,
    captureTime: '2026-04-01T08:00:00Z',
    date: '2026-04-01',
    captureTimeSource: 'exif',
    kind: 'video',
    audioFeatures: { state: 'unclassified', rmsDb: -26, peakDb: -6, usable: [{ startMs, endMs }] },
    technicalScore: 0.85,
    fingerprints: ['00ff00ff00ff00ff'],
    reasons: [],
    status: 'confirmed',
    analysisVersion: 'shots-4',
    ...extra,
  };
}

function makeConcept(id: string, overrides: Partial<ConceptCompareInput['concepts'][number]> = {}): ConceptCompareInput['concepts'][number] {
  return {
    conceptId: id,
    title: `方案 ${id}`,
    purposeFit: '清晰展现校园日常真实感受',
    narrativeStructure: '起承转合时间线',
    pacingDirection: 'natural',
    visualStyle: '自然光实拍克制色调',
    graphicsPolicy: 'none',
    audioDirection: 'dialogue_first',
    needsAnimation: false,
    needsScreenRecording: false,
    needsSubtitles: true,
    needsVoiceover: false,
    avoidList: [],
    evidenceIds: ['ev_1'],
    tradeoffs: '保留现场声呼吸，信息密度适中',
    ...overrides,
  };
}

test('Beta2 evaluateCreativeConcepts: cliche patterns, distinctness, constraints, and schema refinements', () => {
  assert.equal(CLICHE_PATTERNS.length, 6);

  // All 6 cliche patterns trigger antiTemplateWarnings
  const clicheSnippets = [
    '采用绿色科技感视觉',
    '紫蓝渐变背景包装',
    '满屏卡片堆砌布局',
    'PPT式翻页动画',
    '每句话加机械贴纸',
    '默认机械TTS配音',
  ];
  for (const snippet of clicheSnippets) {
    const res = evaluateCreativeConcepts({
      userGoal: '测试反模板护栏',
      platform: 'bilibili',
      concepts: [
        makeConcept('c1', { visualStyle: snippet }),
        makeConcept('c2', { narrativeStructure: '对比结构', pacingDirection: 'brisk', audioDirection: 'ambience_bridge' }),
      ],
      selectedConceptId: 'c1',
      selectionReason: '测试触发',
      rejectedTechniques: [],
      hasAuthorizedMusic: false,
      activePreferences: [],
    });
    assert.equal(res.antiTemplateWarnings.length, 1, `Expected cliche warning for: ${snippet}`);
  }

  // Distinctness check: fails when differing only on visualStyle
  const fakeCompare = evaluateCreativeConcepts({
    userGoal: '比较两个方案',
    platform: 'general',
    concepts: [
      makeConcept('c1', { visualStyle: '暖色胶片' }),
      makeConcept('c2', { visualStyle: '冷色清透' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '测试假对比',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.equal(fakeCompare.distinctnessCheck.passed, false);
  assert.ok(fakeCompare.distinctnessCheck.warnings.length >= 1);

  // Distinctness check: passes with structural diffs (>= 2 dimensions)
  const realCompare = evaluateCreativeConcepts({
    userGoal: '实质差异方案对比',
    platform: 'youtube',
    concepts: [
      makeConcept('c1'),
      makeConcept('c2', {
        narrativeStructure: '倒叙开场悬念',
        pacingDirection: 'measured',
        audioDirection: 'ambience_bridge',
      }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '时间线叙事更贴合日常 Vlog',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: ['避免过度转场'],
  });
  assert.equal(realCompare.distinctnessCheck.passed, true);
  assert.equal(realCompare.discardedConcepts.length, 1);
  assert.ok(realCompare.preferenceAlignmentNotes[0].includes('1 条明确偏好'));

  // hasAuthorizedMusic gate
  const noMusic = evaluateCreativeConcepts({
    userGoal: '音乐门禁',
    platform: 'general',
    concepts: [
      makeConcept('c1', { audioDirection: 'authorized_music' }),
      makeConcept('c2', { pacingDirection: 'brisk', narrativeStructure: '双线交叉' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '音乐驱动',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.ok(noMusic.constraintIssues.some((m) => m.includes('authorized_music')));

  const withMusic = evaluateCreativeConcepts({
    userGoal: '音乐门禁通过',
    platform: 'general',
    concepts: [
      makeConcept('c1', { audioDirection: 'authorized_music' }),
      makeConcept('c2', { pacingDirection: 'brisk', narrativeStructure: '双线交叉' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '音乐驱动',
    rejectedTechniques: [],
    hasAuthorizedMusic: true,
    activePreferences: [],
  });
  assert.equal(withMusic.constraintIssues.length, 0);

  // justificationForGraphics gate + needsVoiceover + rejectedTechniques
  const gfxFail = evaluateCreativeConcepts({
    userGoal: '图解与旁白门禁',
    platform: 'general',
    concepts: [
      makeConcept('c1', {
        graphicsPolicy: 'openfilm_mixed',
        needsAnimation: true,
        needsVoiceover: true,
        visualStyle: '快节奏混剪',
      }),
      makeConcept('c2', { pacingDirection: 'calm', narrativeStructure: '长镜头随行' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '需要解释原理',
    rejectedTechniques: ['openfilm_mixed'],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.ok(gfxFail.constraintIssues.some((m) => m.includes('justificationForGraphics')));
  assert.ok(gfxFail.constraintIssues.some((m) => m.includes('voiceover')));
  assert.ok(gfxFail.constraintIssues.some((m) => m.includes('openfilm_mixed')));

  const gfxPass = evaluateCreativeConcepts({
    userGoal: '图解理由充分',
    platform: 'general',
    concepts: [
      makeConcept('c1', {
        graphicsPolicy: 'selective_diagram',
        needsAnimation: true,
        justificationForGraphics: '实拍无法直观展示后台数据流向，需用简图辅助理解',
      }),
      makeConcept('c2', { pacingDirection: 'calm', narrativeStructure: '长镜头随行' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '结构说明更清楚',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.equal(gfxPass.constraintIssues.length, 0);

  // Schema refinements: duplicate conceptId, invalid selectedConceptId, and .shape preserved
  assert.ok(conceptCompareInputSchema.shape && 'concepts' in conceptCompareInputSchema.shape);
  assert.throws(() =>
    conceptCompareInputSchema.parse({
      userGoal: '重复 ID',
      concepts: [makeConcept('dup'), makeConcept('dup', { pacingDirection: 'brisk' })],
      selectedConceptId: 'dup',
      selectionReason: '测试',
    }),
  );
  assert.throws(() =>
    conceptCompareInputSchema.parse({
      userGoal: '不存在主选',
      concepts: [makeConcept('c1'), makeConcept('c2', { pacingDirection: 'brisk' })],
      selectedConceptId: 'c_missing',
      selectionReason: '测试',
    }),
  );

  // Regression: downstream z.object({ ...conceptCompareInputSchema.shape }) drops .superRefine;
  // evaluateCreativeConcepts must still reject duplicate conceptId and missing selectedConceptId.
  const shapeOnlySchema = z.object({ ...conceptCompareInputSchema.shape });
  const unrefinedDup = shapeOnlySchema.parse({
    userGoal: 'shape spread bypass test',
    concepts: [makeConcept('dup_id'), makeConcept('dup_id', { pacingDirection: 'brisk', narrativeStructure: '对比结构' })],
    selectedConceptId: 'dup_id',
    selectionReason: '测试',
  });
  assert.throws(() => evaluateCreativeConcepts(unrefinedDup), /重复.*conceptId/);

  const unrefinedMissing = shapeOnlySchema.parse({
    userGoal: 'shape spread missing selected',
    concepts: [makeConcept('c1'), makeConcept('c2', { pacingDirection: 'brisk', narrativeStructure: '对比结构' })],
    selectedConceptId: 'missing_id',
    selectionReason: '测试',
  });
  assert.throws(() => evaluateCreativeConcepts(unrefinedMissing), /selectedConceptId/);

  // Regression: CLICHE_PATTERNS must inspect purposeFit and justificationForGraphics
  const purposeCliche = evaluateCreativeConcepts({
    userGoal: '检查 purposeFit 模板检测',
    platform: 'bilibili',
    concepts: [
      makeConcept('c1', { purposeFit: '用紫蓝渐变和满屏卡片打造炫酷开场' }),
      makeConcept('c2', { narrativeStructure: '对比结构', pacingDirection: 'brisk', audioDirection: 'ambience_bridge' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '测试',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.ok(purposeCliche.antiTemplateWarnings.some((w) => w.ruleId === 'gradient_bg'));
  assert.ok(purposeCliche.antiTemplateWarnings.some((w) => w.ruleId === 'card_spam'));

  const gfxCliche = evaluateCreativeConcepts({
    userGoal: '检查 justificationForGraphics 模板检测',
    platform: 'bilibili',
    concepts: [
      makeConcept('c1', {
        graphicsPolicy: 'selective_diagram',
        needsAnimation: true,
        justificationForGraphics: '需要PPT式翻页动画和绿色科技元素补充说明',
      }),
      makeConcept('c2', { narrativeStructure: '对比结构', pacingDirection: 'brisk', audioDirection: 'ambience_bridge' }),
    ],
    selectedConceptId: 'c1',
    selectionReason: '测试',
    rejectedTechniques: [],
    hasAuthorizedMusic: false,
    activePreferences: [],
  });
  assert.ok(gfxCliche.antiTemplateWarnings.some((w) => w.ruleId === 'ppt_anim'));
  assert.ok(gfxCliche.antiTemplateWarnings.some((w) => w.ruleId === 'green_tech'));
});

test('Beta2 storyboard: schema validation, timeline warnings, simplification, and patch strictness', () => {
  const validSb = storyboardInputSchema.parse({
    title: '校园日常分镜',
    userGoal: '自然记录一天',
    scenes: [
      {
        sceneId: 'sc1',
        startMs: 0,
        endMs: 2500,
        sourceRefs: [{ shotId: 's1', inMs: 0, outMs: 2500 }],
        visualContent: '清晨走进校园大门',
        narrativePurpose: '建立时间与空间',
        rationale: '光线自然、人物步态完整',
      },
      {
        sceneId: 'sc2',
        startMs: 2500,
        endMs: 5500,
        sourceRefs: [{ shotId: 's2' }],
        visualContent: '图书馆桌面翻开笔记本',
        narrativePurpose: '进入学习状态',
        rationale: '翻书动作自然衔接',
      },
    ],
  });
  assert.equal(validSb.explanation, '');
  assert.equal(validSb.scenes.length, 2);

  // Rejects empty scenes, endMs <= startMs, empty sourceRef, outMs <= inMs, duplicate sceneId
  assert.throws(() => storyboardInputSchema.parse({ title: 'a', userGoal: 'b', scenes: [] }));
  assert.throws(() =>
    storyboardInputSchema.parse({
      title: 'a',
      userGoal: 'b',
      scenes: [
        {
          sceneId: 'sc1',
          startMs: 1000,
          endMs: 1000,
          sourceRefs: [{ shotId: 's1' }],
          visualContent: 'v',
          narrativePurpose: 'p',
          rationale: 'r',
        },
      ],
    }),
  );
  assert.throws(() =>
    storyboardInputSchema.parse({
      title: 'a',
      userGoal: 'b',
      scenes: [
        {
          sceneId: 'sc1',
          startMs: 0,
          endMs: 1000,
          sourceRefs: [{}],
          visualContent: 'v',
          narrativePurpose: 'p',
          rationale: 'r',
        },
      ],
    }),
  );
  assert.throws(() =>
    storyboardInputSchema.parse({
      title: 'a',
      userGoal: 'b',
      scenes: [
        {
          sceneId: 'sc1',
          startMs: 0,
          endMs: 1000,
          sourceRefs: [{ shotId: 's1', inMs: 500, outMs: 400 }],
          visualContent: 'v',
          narrativePurpose: 'p',
          rationale: 'r',
        },
      ],
    }),
  );
  assert.throws(() =>
    storyboardInputSchema.parse({
      title: 'a',
      userGoal: 'b',
      scenes: [
        {
          sceneId: 'sc_dup',
          startMs: 0,
          endMs: 1000,
          sourceRefs: [{ shotId: 's1' }],
          visualContent: 'v1',
          narrativePurpose: 'p1',
          rationale: 'r1',
        },
        {
          sceneId: 'sc_dup',
          startMs: 1000,
          endMs: 2000,
          sourceRefs: [{ shotId: 's2' }],
          visualContent: 'v2',
          narrativePurpose: 'p2',
          rationale: 'r2',
        },
      ],
    }),
  );

  // validateStoryboardTimeline: unsorted, >250ms gap, <500ms duration, overlap warning
  const tl = validateStoryboardTimeline([
    { ...validSb.scenes[1], startMs: 1200, endMs: 1600 }, // overlaps sc1 (0..2500) & < 500ms
    { ...validSb.scenes[0], startMs: 0, endMs: 2500 },
    { ...validSb.scenes[1], sceneId: 'sc3', startMs: 3200, endMs: 5000 }, // >250ms gap after 2500
  ]);
  assert.equal(tl.totalDurationMs, 5000);
  assert.ok(tl.warnings.some((w) => w.includes('时间重叠')));
  assert.ok(tl.warnings.some((w) => w.includes('空隙')));
  assert.ok(tl.warnings.some((w) => w.includes('400ms')));

  assert.equal(shouldSimplifyStoryboard('simple', 10), true);
  assert.equal(shouldSimplifyStoryboard('standard', 4), true);
  assert.equal(shouldSimplifyStoryboard('standard', 5), false);

  const patch = storyboardPatchSchema.parse({ sceneId: 'sc1', patch: { status: 'approved', startMs: 100 } });
  assert.equal(patch.patch.status, 'approved');
  assert.throws(() => storyboardPatchSchema.parse({ sceneId: 'sc1', patch: { unknownField: 1 } }));
});

test('Beta2 analyzeEditorialCraft: ShotRecord fields, pacing, scales, B-roll, conflicts, and capping', () => {
  // Empty and 0/NaN durations
  const empty = analyzeEditorialCraft([]);
  assert.equal(empty.shotCount, 0);
  assert.deepEqual(empty.issues, []);

  const zeroShots = Array.from({ length: 5 }, (_, i) =>
    makeShot(`z${i}`, `az${i}`, 0, 0, { durationMs: i === 0 ? Number.NaN : 0 }),
  );
  const zeroRes = analyzeEditorialCraft(zeroShots);
  assert.equal(zeroRes.mechanicalPacingRisk, false);
  assert.equal(Number.isFinite(zeroRes.durationStats.meanMs), true);

  // Uniform pacing triggers mechanicalPacingRisk & no_breathing_room; allowUniformPacing suppresses
  const uniformShots = Array.from({ length: 5 }, (_, i) =>
    makeShot(`u${i}`, `au${i}`, 0, 2000, { shotScale: i % 2 === 0 ? 'wide' : 'close' }),
  );
  const uniformRes = analyzeEditorialCraft(uniformShots);
  assert.equal(uniformRes.mechanicalPacingRisk, true);
  assert.ok(uniformRes.issues.some((x) => x.code === 'no_breathing_room'));
  assert.equal(analyzeEditorialCraft(uniformShots, { allowUniformPacing: true }).mechanicalPacingRisk, false);

  // Varied CV passes mechanicalPacingRisk
  const variedShots = [1000, 3500, 1200, 5000, 1800].map((d, i) => makeShot(`v${i}`, `av${i}`, 0, d));
  assert.equal(analyzeEditorialCraft(variedShots).mechanicalPacingRisk, false);

  // Scale monotony: 3+ identical shotScale triggers; unknown does not
  const monoShots = [
    makeShot('m1', 'am1', 0, 2000, { shotScale: 'medium' }),
    makeShot('m2', 'am2', 0, 2000, { shotScale: 'medium' }),
    makeShot('m3', 'am3', 0, 2000, { shotScale: 'medium' }),
    makeShot('m4', 'am4', 0, 2000, { shotScale: 'unknown' }),
    makeShot('m5', 'am5', 0, 2000, { shotScale: 'unknown' }),
    makeShot('m6', 'am6', 0, 2000, { shotScale: 'unknown' }),
  ];
  const monoRes = analyzeEditorialCraft(monoShots);
  assert.equal(monoRes.issues.filter((x) => x.code === 'scale_monotony').length, 1);

  // B-roll imbalance and ShotRecord recommendedUsage/narrativeRole/audioRole checks
  const sixAroll = Array.from({ length: 6 }, (_, i) =>
    makeShot(`a${i}`, `aa${i}`, 0, 1500 + i * 500, {
      audioRole: 'dialogue',
      recommendedUsage: ['B-roll'], // voice-primary must not be miscounted as B-roll
    }),
  );
  assert.ok(analyzeEditorialCraft(sixAroll).issues.some((x) => x.code === 'broll_imbalance'));

  const withBroll = [
    ...sixAroll.slice(0, 5),
    makeShot('b1', 'ab1', 0, 2200, { audioRole: 'ambience', recommendedUsage: ['B-roll'] }),
  ];
  assert.equal(analyzeEditorialCraft(withBroll).issues.some((x) => x.code === 'broll_imbalance'), false);

  const withDetailRole = [
    ...sixAroll.slice(0, 5),
    makeShot('b2', 'ab2', 0, 2200, { narrativeRole: ['DETAIL'] }),
  ];
  assert.equal(analyzeEditorialCraft(withDetailRole).issues.some((x) => x.code === 'broll_imbalance'), false);

  // Action/dialogue cut risks, repeated_info, direction_conflict (push/pull), jl_cut_opportunity, callback_opportunity
  const richShots = [
    makeShot('r1', 'ar1', 0, 600, {
      scene: 'campus',
      shotScale: 'wide',
      motionDirection: 'push',
      audioRole: 'dialogue',
      actionTriplets: [{ shotId: 'r1', action: 'turn', actionRange: [100, 500], confidence: 0.9, evidenceIds: ['e1'] }],
    }),
    makeShot('r2', 'ar2', 0, 2000, {
      scene: 'cafe',
      shotScale: 'close',
      motionDirection: 'pull',
    }),
    makeShot('r3', 'ar1', 50, 2050, {
      scene: 'cafe',
      shotScale: 'medium',
      cameraMotion: 'up',
    }),
    makeShot('r4', 'ar4', 0, 2500, {
      scene: 'park',
      shotScale: 'wide',
      cameraMotion: 'down',
    }),
  ];
  const richRes = analyzeEditorialCraft(richShots);
  const codes = new Set(richRes.issues.map((i) => i.code));
  assert.ok(codes.has('action_cut_risk'));
  assert.ok(codes.has('dialogue_cut_risk'));
  assert.ok(codes.has('repeated_info'));
  assert.ok(codes.has('direction_conflict'));
  assert.ok(codes.has('jl_cut_opportunity'));
  assert.ok(codes.has('callback_opportunity'));

  // Undefined scene must not trigger jl_cut_opportunity
  const noSceneShots = [
    makeShot('ns1', 'ans1', 0, 2000),
    makeShot('ns2', 'ans2', 0, 2000),
  ];
  assert.equal(analyzeEditorialCraft(noSceneShots).issues.some((i) => i.code === 'jl_cut_opportunity'), false);
});

test('Beta2 analyzeSoundDesign & subpath exports (@vlogcut/core/audio & @vlogcut/core/intelligence)', async () => {
  const audioMod = await import('@vlogcut/core/audio');
  const intelMod = await import('@vlogcut/core/intelligence');
  assert.equal(audioMod.analyzeSoundDesign, analyzeSoundDesign);
  assert.equal(intelMod.analyzeSoundDesign, analyzeSoundDesign);

  const doc = createEmptyProject('snd-1', 'Sound Design Test');
  doc.tracks = [
    {
      id: 't-dlg',
      name: 'Dialogue',
      kind: 'video',
      role: 'dialogue',
      clips: [
        defaultClipForDoc(doc, { id: 'd1', type: 'video', src: 'assets/d1.mp4', at: 1, inPoint: 0, outPoint: 3, duration: 2, volume: 1 }),
        // Close second dialogue clip within 600ms (0.3s gap) to test interval merging in duckingPlans
        defaultClipForDoc(doc, { id: 'd2', type: 'video', src: 'assets/d2.mp4', at: 3.3, inPoint: 0, outPoint: 2, duration: 2, volume: 1 }),
        // Large silence gap (>1500ms) + volume jump (>=6dB)
        defaultClipForDoc(doc, { id: 'd3', type: 'video', src: 'assets/d3.mp4', at: 8, inPoint: 0, outPoint: 2, duration: 2, volume: 0.25 }),
      ],
    },
    {
      id: 't-vo',
      name: 'Voiceover',
      kind: 'audio',
      role: 'voiceover',
      clips: [
        defaultClipForDoc(doc, { id: 'vo1', name: 'tts_demo', type: 'audio', src: 'assets/tts_line.mp3', at: 11, inPoint: 0, outPoint: 2, duration: 2, volume: 0.9 }),
      ],
    },
    {
      id: 't-bgm',
      name: 'BGM Track',
      kind: 'audio',
      role: 'music',
      clips: [
        defaultClipForDoc(doc, { id: 'm1', type: 'audio', src: 'assets/bgm.mp3', at: 0, inPoint: 0, outPoint: 10, duration: 10, volume: 0.8 }),
      ],
    },
    {
      id: 't-amb',
      name: 'Ambience',
      kind: 'audio',
      role: 'ambience',
      clips: [
        defaultClipForDoc(doc, { id: 'amb1', type: 'audio', src: 'assets/amb1.wav', at: 0, inPoint: 0, outPoint: 2, duration: 2, volume: 0.5 }),
        defaultClipForDoc(doc, { id: 'amb2', type: 'audio', src: 'assets/amb2.wav', at: 2, inPoint: 0, outPoint: 2, duration: 2, volume: 0.5 }),
      ],
    },
    {
      id: 't-fol',
      name: 'Foley',
      kind: 'audio',
      role: 'foley',
      clips: [
        defaultClipForDoc(doc, { id: 'fol1', type: 'audio', src: 'assets/fol1.wav', at: 4, inPoint: 0, outPoint: 2, duration: 2, volume: 0.5 }),
      ],
    },
    {
      id: 't-sfx',
      name: 'SFX',
      kind: 'audio',
      role: 'sfx',
      clips: [
        defaultClipForDoc(doc, { id: 'sfx1', type: 'audio', src: 'assets/whoosh.wav', at: 6, inPoint: 0, outPoint: 1, duration: 1, volume: 0.6 }),
      ],
    },
  ];

  const shots = [
    makeShot('s_noisy', 'noisy', 0, 2000, {
      audioRole: 'ambience',
      audioFeatures: { state: 'unclassified', rmsDb: -9.5, peakDb: -0.5 },
    }),
  ];

  const res = analyzeSoundDesign(doc, shots, [], { hasAuthorizedMusic: false });
  assert.equal(res.layers.Dialogue.length, 3);
  assert.equal(res.layers.Voiceover.length, 1);
  assert.equal(res.layers.Music.length, 1);
  assert.equal(res.layers.Ambience.length, 2);
  assert.equal(res.layers.Foley.length, 1);
  assert.equal(res.layers.SFX.length, 1);

  assert.equal(res.duckingPlans.length, 1);
  const pts = res.duckingPlans[0].suggestedAutomation;
  // Because d1 (1..3s) and d2 (3.3..5.3s) are merged, there must be no full-volume spike between t=1 and t=5.3
  const midSpike = pts.find((p) => p.time > 1 && p.time < 5.3 && p.volume > 0.5);
  assert.equal(midSpike, undefined, 'Merged close dialogue intervals must not spike music volume mid-speech');
  for (let i = 1; i < pts.length; i++) {
    assert.ok(pts[i].time >= pts[i - 1].time, 'Automation keyframes must be monotonically ordered');
  }

  assert.ok(res.bridges.length >= 1);
  const issueCodes = new Set(res.issues.map((i) => i.code));
  assert.ok(issueCodes.has('music_dialogue_overlap'));
  assert.ok(issueCodes.has('silence_gap'));
  assert.ok(issueCodes.has('volume_jump'));
  assert.ok(issueCodes.has('tts_warning'));
  assert.ok(issueCodes.has('noise_floor_high'));
  assert.ok(res.policyNote.includes('无授权配乐'));

  const authRes = analyzeSoundDesign(doc, shots, [], { hasAuthorizedMusic: true });
  assert.ok(authRes.policyNote.includes('已授权配乐'));

  // Regression: summarizeProjectAudio must recognize track.role === 'dialogue'/'voiceover' consistently with analyzeSoundDesign,
  // and duckingPlans must emit strictly increasing timestamps when dialogue spans music clip boundaries.
  const roleDoc = createEmptyProject('snd-role', 'Role & Boundary Ducking Test');
  roleDoc.tracks = [
    {
      id: 't-role-dlg',
      name: 'Track A',
      kind: 'video',
      role: 'dialogue',
      clips: [
        defaultClipForDoc(roleDoc, { id: 'rd1', type: 'video', src: 'assets/rd1.mp4', at: 0, inPoint: 0, outPoint: 3, duration: 3, volume: 1 }),
      ],
    },
    {
      id: 't-role-vo',
      name: 'Track B',
      kind: 'audio',
      role: 'voiceover',
      clips: [
        defaultClipForDoc(roleDoc, { id: 'rvo1', type: 'audio', src: 'assets/rvo1.wav', at: 2.5, inPoint: 0, outPoint: 2, duration: 2, volume: 0.9 }),
      ],
    },
    {
      id: 't-role-bgm',
      name: 'Track C',
      kind: 'audio',
      role: 'music',
      clips: [
        defaultClipForDoc(roleDoc, { id: 'rm1', type: 'audio', src: 'assets/rm1.mp3', at: 0, inPoint: 0, outPoint: 3, duration: 3, volume: 0.8 }),
      ],
    },
  ];
  const roleSummary = summarizeProjectAudio(roleDoc);
  assert.equal(roleSummary.dialogueRanges.length, 2);
  assert.equal(roleSummary.dialogueRanges[0].role, 'Dialogue');
  assert.equal(roleSummary.dialogueRanges[1].role, 'Voiceover');
  assert.equal(roleSummary.musicDialogueConflicts.length, 2);

  const roleDesign = analyzeSoundDesign(roleDoc);
  assert.equal(roleDesign.summary.dialogueRanges.length, 2);
  assert.equal(roleDesign.layers.Dialogue.length, 1);
  assert.equal(roleDesign.layers.Voiceover.length, 1);
  assert.equal(roleDesign.duckingPlans.length, 1);
  const boundaryPts = roleDesign.duckingPlans[0].suggestedAutomation;
  assert.ok(boundaryPts.length >= 2);
  assert.ok(boundaryPts[0].volume < 0.8, 'Music starting inside dialogue must start already ducked');
  for (let i = 1; i < boundaryPts.length; i++) {
    assert.ok(boundaryPts[i].time > boundaryPts[i - 1].time, `Duplicate or non-increasing timestamp at index ${i}`);
  }
});

test('Beta2 evaluateAestheticReview & calculateWeightedRubricScore: anti-false-pass gates and 8-dim rubric', () => {
  const dims = [
    'hook_strength',
    'template_cliche',
    'visual_repetition',
    'mobile_readability',
    'motion_info_value',
    'meaningless_transition',
    'rhythm_mechanical',
    'sound_naturalness',
    'intent_alignment',
  ] as const;

  const fullPassInput: AestheticReviewInput = {
    checks: dims.map((dimension) => ({
      dimension,
      verdict: 'pass',
      observation: `${dimension} 实测画面/声音自然`,
      evidenceIds: ['ev_confirmed_1'],
    })),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '仅保留必要信息字幕',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: true,
  };

  const passRes = evaluateAestheticReview(fullPassInput);
  assert.equal(passRes.passed, true);
  assert.equal(passRes.honestyLabel, 'actual_multimodal_checked');
  assert.equal(passRes.missingDimensions.length, 0);

  // Block on unverified verdict
  const unverifiedRes = evaluateAestheticReview({
    ...fullPassInput,
    checks: fullPassInput.checks.map((c, idx) =>
      idx === 0 ? { ...c, verdict: 'unverified', evidenceIds: [] } : c,
    ),
  });
  assert.equal(unverifiedRes.passed, false);
  assert.ok(unverifiedRes.blockedReasons.some((r) => r.includes('unverified')));

  // Block on technicalDecodeOnly: true (honestyLabel must be unverified_blocked)
  const decodeOnlyRes = evaluateAestheticReview({ ...fullPassInput, technicalDecodeOnly: true });
  assert.equal(decodeOnlyRes.passed, false);
  assert.equal(decodeOnlyRes.honestyLabel, 'unverified_blocked');

  // Block on visualEvidenceInspected: false
  const noVisualRes = evaluateAestheticReview({ ...fullPassInput, visualEvidenceInspected: false });
  assert.equal(noVisualRes.passed, false);
  assert.equal(noVisualRes.honestyLabel, 'unverified_blocked');

  // Block on sound_naturalness pass with !audioEvidenceInspected
  const noAudioRes = evaluateAestheticReview({ ...fullPassInput, audioEvidenceInspected: false });
  assert.equal(noAudioRes.passed, false);
  assert.equal(noAudioRes.honestyLabel, 'visual_only_audio_unverified');
  assert.ok(noAudioRes.blockedReasons.some((r) => r.includes('sound_naturalness')));

  // Block on pass with empty evidenceIds
  const noEvPassRes = evaluateAestheticReview({
    ...fullPassInput,
    checks: fullPassInput.checks.map((c, idx) => (idx === 0 ? { ...c, evidenceIds: [] } : c)),
  });
  assert.equal(noEvPassRes.passed, false);

  // Regression: block smuggling passed:true via all not_applicable with empty evidenceIds
  const allNaRes = evaluateAestheticReview({
    checks: dims.map((dimension) => ({
      dimension,
      verdict: 'not_applicable' as const,
      observation: '跳过',
      evidenceIds: [],
    })),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '无装饰',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: false,
  });
  assert.equal(allNaRes.passed, false);
  assert.ok(allNaRes.blockedReasons.some((r) => r.includes('not_applicable')));

  // Regression: block bypassing core visual dimensions via not_applicable even when another dimension passes
  const coreNaRes = evaluateAestheticReview({
    checks: dims.map((dimension) => ({
      dimension,
      verdict: dimension === 'template_cliche' ? ('pass' as const) : ('not_applicable' as const),
      observation: dimension === 'template_cliche' ? '无模板感' : '跳过',
      evidenceIds: dimension === 'template_cliche' ? ['ev_1'] : [],
    })),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '无装饰',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: false,
  });
  assert.equal(coreNaRes.passed, false);
  assert.ok(coreNaRes.blockedReasons.some((r) => r.includes('hook_strength')));

  // Valid silent video: sound_naturalness is not_applicable while core & visual dimensions pass with evidence
  const silentVideoRes = evaluateAestheticReview({
    checks: dims.map((dimension) => ({
      dimension,
      verdict: dimension === 'sound_naturalness' ? ('not_applicable' as const) : ('pass' as const),
      observation: dimension === 'sound_naturalness' ? '纯无声空镜视频' : '画面与节奏符合要求',
      evidenceIds: dimension === 'sound_naturalness' ? [] : ['ev_visual_1'],
    })),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '无冗余包装',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: false,
  });
  assert.equal(silentVideoRes.passed, true);
  assert.equal(silentVideoRes.honestyLabel, 'visual_only_audio_unverified');

  // Calling audioEvidenceInspected:true with sound_naturalness=not_applicable must NOT report actual_multimodal_checked
  const fakeMultimodalRes = evaluateAestheticReview({
    checks: dims.map((dimension) => ({
      dimension,
      verdict: dimension === 'sound_naturalness' ? ('not_applicable' as const) : ('pass' as const),
      observation: dimension === 'sound_naturalness' ? 'N/A' : '画面通过',
      evidenceIds: dimension === 'sound_naturalness' ? [] : ['ev_visual_1'],
    })),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '无冗余包装',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: true,
  });
  assert.equal(fakeMultimodalRes.honestyLabel, 'visual_only_audio_unverified');

  // Missing dimensions + issue + subtractionCheck removableElements
  const reworkRes = evaluateAestheticReview({
    checks: [
      {
        dimension: 'hook_strength',
        verdict: 'issue',
        observation: '前 3 秒节奏拖沓',
        evidenceIds: ['ev_1'],
        startMs: 0,
        endMs: 3000,
      },
    ],
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: false,
      removableElements: ['开场装饰贴纸'],
      note: '贴纸可删',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: true,
  });
  assert.equal(reworkRes.passed, false);
  assert.equal(reworkRes.requiresRework, true);
  assert.equal(reworkRes.missingDimensions.length, 8);
  assert.equal(reworkRes.issuesToRework.length, 2);

  // Schema time range refinement
  assert.throws(() =>
    aestheticReviewInputSchema.parse({
      ...fullPassInput,
      checks: [{ dimension: 'hook_strength', verdict: 'issue', observation: 'bad range', startMs: 1000, endMs: 500, evidenceIds: [] }],
    }),
  );

  // Blind rubric weights sum to 100 & weighted scoring
  const weightSum = Object.values(BLIND_RUBRIC_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.equal(weightSum, 100);

  const agentScore = calculateWeightedRubricScore({
    materialSelection: 8,
    narrativeStructure: 8,
    editingRhythm: 7,
    visualAesthetic: 8,
    shotContinuity: 9,
    soundDesign: 7,
    intentMatch: 8,
    technicalQuality: 9,
    evaluatorType: 'agent_self_review',
  });
  // (8*20 + 8*15 + 7*15 + 8*15 + 9*10 + 7*10 + 8*10 + 9*5) / 10 = 79.0
  assert.equal(agentScore.scoreOutOf100, 79);
  assert.equal(agentScore.isBlindHumanVerified, false);
  assert.ok(agentScore.warning);

  const selfDeclaredHuman = calculateWeightedRubricScore({
    materialSelection: 9,
    narrativeStructure: 9,
    editingRhythm: 9,
    visualAesthetic: 9,
    shotContinuity: 9,
    soundDesign: 9,
    intentMatch: 9,
    technicalQuality: 9,
    evaluatorType: 'human_blind_review',
  });
  assert.equal(selfDeclaredHuman.scoreOutOf100, 90);
  assert.equal(selfDeclaredHuman.isBlindHumanVerified, false);
  assert.equal(selfDeclaredHuman.verificationTier, 'self_declared_unverified');
  assert.ok(selfDeclaredHuman.warning);

  const verifiedHuman = calculateWeightedRubricScore(
    {
      materialSelection: 9,
      narrativeStructure: 9,
      editingRhythm: 9,
      visualAesthetic: 9,
      shotContinuity: 9,
      soundDesign: 9,
      intentMatch: 9,
      technicalQuality: 9,
      evaluatorType: 'human_blind_review',
    },
    { hasVerifiedIndependentRecord: true },
  );
  assert.equal(verifiedHuman.scoreOutOf100, 90);
  assert.equal(verifiedHuman.isBlindHumanVerified, true);
  assert.equal(verifiedHuman.verificationTier, 'independent_verified');
  assert.equal(verifiedHuman.warning, undefined);
});

test('Beta2 computeNextAction: all 14 Beta 2 ops covered while preserving STYLE-01 and 3.1-A/B/C gates', () => {
  const baseSession = createDirectorSession({
    sessionId: 'd_b2',
    projectId: 'p_b2',
    actor: 'codex',
    brief: {
      topic: 'Beta 2 路由',
      genre: 'daily-lifestyle',
      targetDurationSec: 30,
      narrativeMode: 'chronological',
      mood: [],
      storyStrength: 0.6,
      mustInclude: [],
      mustAvoid: [],
      lockedShotIds: [],
      styleStrength: 1,
      audioOverlapMs: 0,
      preserveDialogue: true,
      matchBroll: true,
      deduplicate: true,
    },
    projectRevision: 'rev1',
    libraryRevision: 'lib1',
  });

  const shots = [makeShot('s1', 'a1', 0, 3000)];

  // Preserve 3.1-A/B/C: INSPECT_ONLY and SELECTS must NEVER include story.create
  for (const mode of ['INSPECT_ONLY', 'SELECTS'] as const) {
    const s = { ...baseSession, workflowMode: mode, stage: 'EVIDENCE_READY' as const };
    const next = computeNextAction({
      session: s,
      shots,
      pendingShotIds: ['s1'],
      availableEvidenceIds: ['e1'],
      projectRevision: 'rev1',
    });
    assert.equal(next.allowedActions.includes('story.create'), false, `${mode} must not allow story.create`);
  }

  // SELECTS_READY retains 3.1-A/B/C ops + preferences.manage
  const selectsReady = computeNextAction({
    session: { ...baseSession, workflowMode: 'SELECTS', stage: 'SELECTS_READY' },
    shots,
    pendingShotIds: [],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  for (const op of ['selects.get', 'selects.submit', 'decisions.submit', 'events.submit', 'preferences.get', 'preferences.manage']) {
    assert.ok(selectsReady.allowedActions.includes(op), `SELECTS_READY missing ${op}`);
  }

  // STORY_DESIGN preserves STYLE-01 (knowledge.direction) and exposes Beta 2 planning ops
  const storyDesign = computeNextAction({
    session: { ...baseSession, stage: 'STORY_DESIGN' },
    shots,
    pendingShotIds: [],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  for (const op of [
    'knowledge.direction',
    'knowledge.concepts',
    'storyboard.create',
    'storyboard.get',
    'storyboard.update',
    'storyboard.preview',
    'scene.validate',
    'scene.create_editable',
    'scene.update_overrides',
    'scene.preview_frame',
    'craft.analyze',
    'audio.design',
    'preferences.manage',
    'story.create',
  ]) {
    assert.ok(storyDesign.allowedActions.includes(op), `STORY_DESIGN missing ${op}`);
  }

  // PREVIEW_READY / REVIEWING
  const reviewing = computeNextAction({
    session: { ...baseSession, stage: 'REVIEWING' },
    shots,
    pendingShotIds: [],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  for (const op of ['review.aesthetic', 'review.rubric', 'scene.preview_frame', 'storyboard.get', 'preferences.manage']) {
    assert.ok(reviewing.allowedActions.includes(op), `REVIEWING missing ${op}`);
  }

  // REVISING
  const revising = computeNextAction({
    session: { ...baseSession, stage: 'REVISING' },
    shots,
    pendingShotIds: [],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  for (const op of ['scene.update_overrides', 'scene.preview_frame', 'storyboard.update', 'review.aesthetic']) {
    assert.ok(revising.allowedActions.includes(op), `REVISING missing ${op}`);
  }

  // VERIFIED
  const verified = computeNextAction({
    session: { ...baseSession, stage: 'VERIFIED' },
    shots,
    pendingShotIds: [],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  assert.ok(verified.allowedActions.includes('review.rubric'));
  assert.ok(verified.allowedActions.includes('preferences.manage'));

  // All 14 Beta 2 ops covered across stages
  const allBeta2Ops = [
    'knowledge.concepts',
    'storyboard.create',
    'storyboard.get',
    'storyboard.update',
    'storyboard.preview',
    'scene.validate',
    'scene.create_editable',
    'scene.update_overrides',
    'scene.preview_frame',
    'craft.analyze',
    'audio.design',
    'review.aesthetic',
    'review.rubric',
    'preferences.manage',
  ];
  const combined = new Set([
    ...selectsReady.allowedActions,
    ...storyDesign.allowedActions,
    ...reviewing.allowedActions,
    ...revising.allowedActions,
    ...verified.allowedActions,
  ]);
  for (const op of allBeta2Ops) {
    assert.ok(combined.has(op), `Beta 2 op missing from next-action stages: ${op}`);
  }
});
