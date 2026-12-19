import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject } from '../film-html.js';
import { defaultClipForDoc } from '../timeline-ops.js';
import {
  applyPartialEdit,
  buildShotGraphIndex,
  buildTaskGraph,
  compilePlan,
  computeNextAction,
  createDirectorSession,
  directive,
  findRelatedShots,
  normalizeDirective,
  runTechniqueAudit,
  suggestNextShots,
  summarizeProjectAudio,
  threeWayMergeTimeline,
  validateShotSequence,
  type EditPlan,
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
    fingerprints: ['00ff00ff00ff00ff', '00ff00ff00ff00fe', '00ff00ff00ff00fd'],
    reasons: [],
    status: 'confirmed',
    analysisVersion: 'shots-4',
    ...extra,
  };
}

test('3.0 Intent DSL, ActionTriplet protection, and Intent-vs-Effect audit', () => {
  const doc = createEmptyProject('v3-intent', '意图测试', 1920, 1080, 30);
  const shots = [
    makeShot('s01', 'a1', 0, 6000, {
      scene: 'campus',
      shotScale: 'wide',
      bestOpeningRange: { startMs: 200, endMs: 4200 },
      actionTriplets: [
        {
          shotId: 's01',
          action: '走进教学楼',
          setup: [500, 1000],
          actionRange: [1000, 3200],
          reaction: [3200, 3800],
          protectedRange: [1000, 3200],
          confidence: 0.92,
          evidenceIds: ['e1'],
        },
      ],
    }),
    makeShot('s02', 'a2', 0, 5000, {
      scene: 'campus',
      shotScale: 'close',
      bestAudioRange: { startMs: 1000, endMs: 4500 },
    }),
    makeShot('s03', 'a3', 0, 4000, { scene: 'cafe', shotScale: 'detail' }),
    makeShot('s04', 'a4', 0, 4000, { scene: 'cafe', shotScale: 'medium' }),
    makeShot('s05', 'a5', 0, 4000, { scene: 'park', shotScale: 'wide' }),
  ];

  const rawDir = directive.parse({
    allowStaticCuts: true,
    chapters: [
      {
        id: 'c01',
        name: '校园清晨',
        sequence: ['s01', 's02', 's03', 's04', 's05'],
        intent: 'establish_place',
        rhythm: 'medium',
        preserve: ['natural-sound'],
        overrides: {
          s02: { intent: 'emotional_pause', duration: 3.5, motion: 'static', naturalSound: 'preserve' },
        },
      },
    ],
    explanation: '静态硬切与自然留白叙事',
  });

  const norm = normalizeDirective(rawDir);
  assert.equal(norm.chapters[0].shotIds.length, 5);
  assert.equal(norm.shots?.s02.preferredDurationSec, 3.5);

  const plan: EditPlan = {
    version: 1,
    projectId: doc.id,
    baseRevision: 'r0',
    libraryRevision: 'l0',
    planId: 'p01',
    variant: 'Agent',
    brief: {
      topic: '校园清晨',
      genre: 'daily-lifestyle',
      targetDurationSec: 18,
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
    warnings: [],
    ...rawDir,
  };

  const compiled = compilePlan(doc, plan, shots);
  const firstClip = compiled.doc.tracks.find((t) => t.kind === 'video')!.clips[0];
  assert.ok(firstClip.inPoint * 1000 <= 1000 && firstClip.outPoint * 1000 >= 3200, 'ActionTriplet protectedRange must remain intact');

  // Intentional static hard cuts MUST NOT trigger FLAT_HARD_CUTS_ONLY
  const audit = runTechniqueAudit(compiled.doc, shots, { plan });
  assert.ok(!audit.some((i) => i.code === 'FLAT_HARD_CUTS_ONLY'));
});

test('3.0 Shot Relationship Graph scales to 5000 shots and suggests continuity', () => {
  const shots: ShotRecord[] = [];
  for (let i = 0; i < 5000; i++) {
    shots.push(
      makeShot(`s${i}`, `a${i % 400}`, (i % 10) * 1000, (i % 10) * 1000 + 3000, {
        scene: `scene_${i % 50}`,
        shotScale: i % 3 === 0 ? 'wide' : i % 3 === 1 ? 'medium' : 'close',
        subjects: [`subj_${i % 80}`],
        motionDirection: i % 2 === 0 ? 'right' : 'left',
      }),
    );
  }
  const t0 = performance.now();
  const idx = buildShotGraphIndex(shots);
  const rel = findRelatedShots(shots, 's0', { limit: 6 });
  const elapsedMs = performance.now() - t0;
  assert.equal(idx.byId.size, 5000);
  assert.ok(rel.length > 0);
  assert.ok(elapsedMs < 250, `Expected <250ms on 5000 shots, got ${elapsedMs.toFixed(1)}ms`);

  const suggestions = suggestNextShots(shots.slice(0, 20), { afterShotId: 's0', intent: 'detail', limit: 4 });
  assert.equal(suggestions.length, 4);
  const valid = validateShotSequence(shots.slice(0, 20), ['s0', 's1']);
  assert.equal(valid.missingShotIds.length, 0);
});

test('3.0 Partial Re-editing (LOCK_DURATION / RIPPLE) and 3-Way Merge conflict safety', () => {
  const base = createEmptyProject('p3', '局部重剪');
  const vTrack = base.tracks.find((t) => t.kind === 'video')!;
  vTrack.clips = [
    defaultClipForDoc(base, { id: 'c1', type: 'video', src: 'assets/a1.mp4', at: 0, inPoint: 0, outPoint: 4, duration: 4 }),
    defaultClipForDoc(base, { id: 'c2', type: 'video', src: 'assets/a2.mp4', at: 4, inPoint: 0, outPoint: 4, duration: 4 }),
    defaultClipForDoc(base, { id: 'c3', type: 'video', src: 'assets/a3.mp4', at: 8, inPoint: 0, outPoint: 4, duration: 4 }),
  ];
  const shots = [makeShot('s1', 'a1', 0, 8000), makeShot('s2', 'a2', 0, 8000), makeShot('s3', 'a3', 0, 8000)];

  // 1. LOCK_DURATION replacement on [4000, 8000] leaves c3 at 8s untouched
  const locked = applyPartialEdit(
    base,
    {
      op: 'replace_range',
      mode: 'LOCK_DURATION',
      scope: { startMs: 4000, endMs: 8000 },
      replacements: [{ shotId: 's1', inMs: 1000, outMs: 5000 }],
    },
    shots,
  );
  const lockedClips = locked.doc.tracks.find((t) => t.kind === 'video')!.clips;
  assert.equal(lockedClips.length, 3);
  assert.equal(lockedClips[2].at, 8);
  assert.equal(locked.deltaMs, 0);

  // 2. RIPPLE retime on c2 shifts c3 downstream
  const rip = applyPartialEdit(
    base,
    { op: 'retime', mode: 'RIPPLE', scope: { clipId: 'c2' }, speed: 2 },
    shots,
  );
  const ripClips = rip.doc.tracks.find((t) => t.kind === 'video')!.clips;
  assert.equal(ripClips[1].duration, 2);
  assert.equal(ripClips[2].at, 6);

  // 3. 3-way merge: human edited c3 (non-overlapping with AI's LOCK_DURATION c2 change) -> safe merge!
  const humanNonConflict = structuredClone(base);
  humanNonConflict.tracks.find((t) => t.kind === 'video')!.clips[2].volume = 0.5;
  const safeMerge = threeWayMergeTimeline(base, humanNonConflict, locked.doc);
  assert.equal(safeMerge.merged, true);
  assert.equal(safeMerge.doc.tracks.find((t) => t.kind === 'video')!.clips[2].volume, 0.5);

  // 4. 3-way merge: human also edited c2 (or downstream rippled clip) -> conflict detected, refuses silent overwrite!
  const humanConflict = structuredClone(base);
  humanConflict.tracks.find((t) => t.kind === 'video')!.clips[1].volume = 0.2;
  const conflictMerge = threeWayMergeTimeline(base, humanConflict, rip.doc);
  assert.equal(conflictMerge.merged, false);
  assert.ok(conflictMerge.conflicts.length > 0);
});

test('3.0 Director Session, TaskGraph, NextAction & AudioSummary', () => {
  const session = createDirectorSession({
    sessionId: 'd01',
    projectId: 'p01',
    actor: 'codex',
    brief: {
      topic: '测试',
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
  const tasks = buildTaskGraph({
    assetCount: 2,
    shots: [makeShot('s1', 'a1', 0, 5000, { status: 'pending' })],
    pendingVisionCount: 1,
    hasPlan: false,
    hasPreview: false,
    hasWatch: false,
    reviewRound: 0,
    maxReviewRounds: 3,
    openReviewIssues: 0,
    isApplied: false,
    hasExport: false,
    isVerified: false,
  });
  session.tasks = tasks;
  session.stage = 'SEMANTIC_REVIEW';
  const next = computeNextAction({
    session,
    shots: [makeShot('s1', 'a1', 0, 5000, { status: 'pending' })],
    pendingShotIds: ['s1'],
    availableEvidenceIds: ['e1'],
    projectRevision: 'rev1',
  });
  assert.equal(next.nextAction, 'evidence.batch');
  assert.deepEqual(next.candidates, ['s1']);

  const doc = createEmptyProject('aud', '声音摘要');
  doc.tracks[0].clips.push(
    defaultClipForDoc(doc, { id: 'v1', type: 'video', src: 'assets/a1.mp4', at: 0, duration: 4, audioEq: 'clear-voice' }),
  );
  const audSum = summarizeProjectAudio(doc, [makeShot('s1', 'a1', 0, 5000)]);
  assert.equal(audSum.dialogueRanges.length, 1);
});
