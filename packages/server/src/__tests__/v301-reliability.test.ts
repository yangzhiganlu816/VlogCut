import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject, defaultClipForDoc } from '@vlogcut/core';
import { applyPartialEdit, resolvePartialScopeRange, threeWayMergeTimeline } from '@vlogcut/core/intelligence';
import { getFfmpegPath, renderProjectToMp4, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { Vault } from '../intelligence/vault.js';
import { compareReviewVersions, finishReview, getReviewContactSheet, inspectReviewAudio, inspectReviewFrame, prepareReview, submitReviewFindings } from '../intelligence/review.js';
import { acknowledgeEvidence, recordEvidence } from '../intelligence/evidence.js';
import { startStudioServer } from '../server.js';
import { WebSocket } from 'ws';
import ts from 'typescript';

function meanRms(samples: Int16Array): number {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / Math.max(1, samples.length));
}

function dftToneAmp(samples: Int16Array, freqHz: number, startSec: number, durSec = 1): number {
  const sr = 44100;
  const n = Math.floor(durSec * sr);
  const offset = Math.floor(startSec * sr);
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i * freqHz) / sr;
    const v = samples[offset + i] / 32768;
    x += v * Math.sin(a);
    y += v * Math.cos(a);
  }
  return (Math.hypot(x, y) * 2) / n;
}

test('3.0.1 BUG-01: replace_range splits overlapping clips cleanly and preserves unrelated audio tracks', () => {
  const doc = createEmptyProject('bug01', 'BUG-01', 1920, 1080, 30);
  const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
  const aTrack = doc.tracks.find((t) => t.kind === 'audio')!;
  vTrack.clips.push(
    defaultClipForDoc(doc, {
      id: 'vid-a',
      type: 'video',
      name: 'Video A',
      src: 'assets/a.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 10,
      duration: 10,
      speed: 1,
      keyframes: [
        { id: 'k0', time: 0, scale: 1, left: 0, top: 0, rotate: 0, opacity: 1, easing: 'linear' },
        { id: 'k1', time: 10, scale: 1.5, left: 0, top: 0, rotate: 0, opacity: 0.5, easing: 'linear' },
      ],
    }),
  );
  aTrack.clips.push(
    defaultClipForDoc(doc, {
      id: 'aud-b',
      type: 'audio',
      name: 'Audio B',
      src: 'assets/b.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 10,
      duration: 10,
      volume: 0.9,
    }),
  );

  const res = applyPartialEdit(doc, {
    op: 'replace_range',
    mode: 'LOCK_DURATION',
    scope: { trackId: vTrack.id, startMs: 3000, endMs: 5000 },
    replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 2000, durationMs: 2000 }],
  });

  const outV = res.doc.tracks.find((t) => t.id === vTrack.id)!.clips;
  assert.equal(outV.length, 3, 'Expected left A [0,3s), new [3,5s), right A [5,10s)');
  assert.equal(outV[0].src, 'assets/a.mp4');
  assert.equal(outV[0].at, 0);
  assert.equal(outV[0].duration, 3);
  assert.equal(outV[0].inPoint, 0);
  assert.equal(outV[0].outPoint, 3);
  assert.equal(outV[1].src, 'assets/new.mp4');
  assert.equal(outV[1].at, 3);
  assert.equal(outV[1].duration, 2);
  assert.equal(outV[2].src, 'assets/a.mp4');
  assert.equal(outV[2].at, 5);
  assert.equal(outV[2].duration, 5);
  assert.equal(outV[2].inPoint, 5);
  assert.equal(outV[2].outPoint, 10);

  const outA = res.doc.tracks.find((t) => t.id === aTrack.id)!.clips;
  assert.equal(outA.length, 1);
  assert.equal(outA[0].id, 'aud-b');
  assert.equal(outA[0].duration, 10);
});

test('3.0.1 BUG-02: dual-track unmuted 440Hz/880Hz PCM verification against baseline', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-bug02-'));
  try {
    const ffmpeg = getFfmpegPath();
    const proj = path.join(dir, 'p1');
    fs.mkdirSync(path.join(proj, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'exports'), { recursive: true });

    const toneSrc = path.join(proj, 'assets', 'tone.mp4');
    await runMedia(ffmpeg, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=320x240:r=30:d=10',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=10',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      toneSrc,
    ]);
    await runMedia(ffmpeg, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:sample_rate=44100:duration=10',
      path.join(proj, 'assets', 'other.wav'),
    ]);

    const doc = createEmptyProject('p1', 'BUG-02', 320, 240, 30);
    const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const aTrack = doc.tracks.find((t) => t.kind === 'audio')!;
    vTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'v-main',
        type: 'video',
        src: 'assets/tone.mp4',
        at: 0,
        inPoint: 0,
        outPoint: 10,
        duration: 10,
        volume: 1,
      }),
    );
    // Both tracks remain UNMUTED so real mix separation is verified via 440Hz vs 880Hz DFT!
    aTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'a-other',
        type: 'audio',
        src: 'assets/other.wav',
        at: 0,
        inPoint: 0,
        outPoint: 10,
        duration: 10,
        volume: 0.9,
        muted: false,
      }),
    );

    const edited = applyPartialEdit(doc, {
      op: 'audio_only',
      mode: 'LOCK_DURATION',
      scope: { trackId: vTrack.id, startMs: 3000, endMs: 5000 },
      volume: 0.25,
    });

    const outOther = edited.doc.tracks.find((t) => t.id === aTrack.id)!.clips[0];
    assert.equal(outOther.volume, 0.9, 'Independent audio track must stay untouched');
    assert.equal(outOther.audioAutomation ?? undefined, undefined);

    const readPcm = async (d: typeof doc, mp4Name: string, pcmName: string) => {
      const outMp4 = path.join(proj, 'exports', mp4Name);
      await renderProjectToMp4(proj, d, { outputPath: `exports/${mp4Name}`, width: 320, height: 240, fps: 30, encoder: 'libx264' });
      const pcmPath = path.join(proj, 'exports', pcmName);
      await runMedia(ffmpeg, ['-y', '-i', outMp4, '-vn', '-ac', '1', '-ar', '44100', '-f', 's16le', pcmPath]);
      const buf = fs.readFileSync(pcmPath);
      return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2));
    };

    const baseAll = await readPcm(doc, 'base.mp4', 'base.pcm');
    const editAll = await readPcm(edited.doc, 'out.mp4', 'out.pcm');

    const base440 = [1, 3.5, 7].map((s) => dftToneAmp(baseAll, 440, s));
    const edit440 = [1, 3.5, 7].map((s) => dftToneAmp(editAll, 440, s));
    const edit880 = [1, 3.5, 7].map((s) => dftToneAmp(editAll, 880, s));
    const base880 = [1, 3.5, 7].map((s) => dftToneAmp(baseAll, 880, s));

    // Verify non-silent baseline and edited output
    assert.ok(base440[0] > 0.05 && base880[0] > 0.05, 'Baseline 440/880Hz tones must be active');
    assert.ok(meanRms(editAll.subarray(Math.floor(3.2 * 44100), Math.floor(4.8 * 44100))) > 0.02, 'Mid segment must remain non-silent');

    // Verify 440Hz main track drops to ~0.25x at 3.5s while 1s and 7s match baseline within 5%
    assert.ok(Math.abs(edit440[0] / base440[0] - 1) < 0.05, `440Hz 1s ratio expected ~1, got ${edit440[0] / base440[0]}`);
    assert.ok(Math.abs(edit440[1] / base440[1] - 0.25) < 0.04, `440Hz 3.5s ratio expected ~0.25, got ${edit440[1] / base440[1]}`);
    assert.ok(Math.abs(edit440[2] / base440[2] - 1) < 0.05, `440Hz 7s ratio expected ~1, got ${edit440[2] / base440[2]}`);

    // Verify independent 880Hz track remains untouched (~1.00x) across all three segments!
    for (let idx = 0; idx < 3; idx++) {
      assert.ok(Math.abs(edit880[idx] / base880[idx] - 1) < 0.05, `880Hz seg ${idx} ratio expected ~1, got ${edit880[idx] / base880[idx]}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3.0.1 BUG-03..07: Scope isolation, strict transaction binding + spoof rejection, 100-case uniqueness, 3-way merge & review evidence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-bug37-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'p1', name: '主工程' });
    store.createProject({ id: 'p2', name: '其他工程' });

    const doc = createEmptyProject('p1', '主工程');
    const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const aTrack = doc.tracks.find((t) => t.kind === 'audio')!;
    aTrack.role = 'music';
    aTrack.name = '看似环境声但实际Role是Music';
    vTrack.clips.push(
      defaultClipForDoc(doc, { id: 'c1', type: 'video', src: 'assets/a.mp4', at: 0, duration: 4, volume: 1 }),
      defaultClipForDoc(doc, { id: 'c2', type: 'video', src: 'assets/a.mp4', at: 4, duration: 4, volume: 1 }),
    );
    aTrack.clips.push(defaultClipForDoc(doc, { id: 'a1', type: 'audio', src: 'assets/a.mp4', at: 0, duration: 8, volume: 1 }));
    const snap0 = await store.saveProject('p1', doc, { source: 'human', action: 'init', summary: 'init' });

    // BUG-03: Intersection scope & role priority & explicit empty-match error
    assert.throws(
      () => resolvePartialScopeRange(doc, { trackId: vTrack.id, audioRole: 'music', startMs: 0, endMs: 4000 }),
      /作用域|匹配|有效/,
    );
    const musicScoped = resolvePartialScopeRange(doc, { audioRole: 'music', startMs: 0, endMs: 8000 });
    assert.deepEqual(musicScoped.matchedClipIds, ['a1']);

    // BUG-04: Transaction binding spoof protection (wrong op / wrong scope / wrong params must reject without mutating!)
    const preA = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      scope: { clipId: 'c1' },
      volume: 0.25,
    })) as { previewId: string; expectedRevision: string };
    const preB = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      scope: { clipId: 'c1' },
      volume: 0.8,
    })) as { previewId: string; expectedRevision: string };
    assert.notEqual(preA.previewId, preB.previewId, 'BUG-04: 0.25 vs 0.80 must not collide');

    // Spoof attack: use preA.previewId with edit.grade_only, c2, film_warm, volume:0.8 -> MUST reject cleanly twice (never commit c1 or return idempotent)
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(
        () =>
          executeIntelligence(store, 'p1', 'edit.grade_only', {
            scope: { clipId: 'c2' },
            volume: 0.8,
            lookPreset: 'film_warm',
            previewId: preA.previewId,
            expectedRevision: preA.expectedRevision,
          }),
        /一致|匹配|操作/,
      );
      const unchanged = await store.loadProject('p1');
      assert.equal(unchanged.revision, snap0.revision, 'Rejected spoof must keep exact revision');
      assert.equal(unchanged.project.tracks.find((t) => t.id === vTrack.id)!.clips[0].volume, 1, 'c1 volume must stay untouched');
    }

    // Also test same op with mismatched scope or volume
    await assert.rejects(
      () =>
        executeIntelligence(store, 'p1', 'edit.audio_only', {
          scope: { clipId: 'c1' },
          volume: 0.99,
          previewId: preA.previewId,
          expectedRevision: preA.expectedRevision,
        }),
      /一致|参数/,
    );

    // 100 genuinely different proposals produce 100 distinct previewIds
    const pIds = new Set<string>([preA.previewId, preB.previewId]);
    for (let i = 0; i < 100; i++) {
      const vol = Number((0.01 * ((i % 98) + 1)).toFixed(2));
      const look = ['campus_fresh', 'film_warm', 'japanese_airy', 'night_cinematic', 'natural_clean'][i % 5];
      const targetClip = i >= 50 ? 'c2' : 'c1';
      const p = (await executeIntelligence(store, 'p1', i % 2 === 0 ? 'edit.audio_only' : 'edit.grade_only', {
        scope: { clipId: targetClip },
        ...(i % 2 === 0 ? { volume: vol } : { lookPreset: look }),
      })) as { previewId: string };
      assert.ok(!pIds.has(p.previewId), `Collision at iteration ${i}`);
      pIds.add(p.previewId);
    }

    // BUG-05: Missing expectedRevision & cross-project must throw; valid SHORT-FORM confirm ({ previewId, expectedRevision }) succeeds & replays idempotently!
    await assert.rejects(
      () => executeIntelligence(store, 'p1', 'edit.audio_only', { scope: { clipId: 'c1' }, previewId: preA.previewId }),
      /expectedRevision/,
    );
    await assert.rejects(
      () =>
        executeIntelligence(store, 'p2', 'edit.audio_only', {
          previewId: preA.previewId,
          expectedRevision: snap0.revision,
        }),
      /不存在|跨项目|失效/,
    );

    // Short-form confirm (omits scope/volume) applies preA cleanly
    const committed = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      previewId: preA.previewId,
      expectedRevision: preA.expectedRevision,
    })) as { applied: boolean; revision: string };
    assert.equal(committed.applied, true);
    const loaded = (await store.loadProject('p1')).project;
    assert.equal(loaded.tracks.find((t) => t.id === vTrack.id)!.clips[0].volume, 0.25);

    // Replay short-form -> idempotent: true; replay wrong op AFTER commit -> MUST still reject!
    const idem = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      previewId: preA.previewId,
      expectedRevision: preA.expectedRevision,
    })) as { applied: boolean; idempotent?: boolean };
    assert.equal(idem.idempotent, true);
    await assert.rejects(
      () =>
        executeIntelligence(store, 'p1', 'edit.grade_only', {
          scope: { clipId: 'c2' },
          lookPreset: 'film_warm',
          previewId: preA.previewId,
          expectedRevision: preA.expectedRevision,
        }),
      /一致|操作/,
    );

    // Passing stale/mismatched expectedRevision != staged.baseRevision must be rejected
    await assert.rejects(
      () =>
        executeIntelligence(store, 'p1', 'edit.audio_only', {
          previewId: preB.previewId,
          expectedRevision: committed.revision,
        }),
      /基线|baseRevision|一致/,
    );

    // BUG-06: 3-way merge preserves track name, track order swap, track locked, markers, overrides
    const base = createEmptyProject('m', 'M');
    const bv = base.tracks.find((t) => t.kind === 'video')!;
    bv.clips.push(
      defaultClipForDoc(base, { id: 'm1', type: 'video', src: 'assets/a.mp4', at: 0, duration: 3, volume: 1 }),
      defaultClipForDoc(base, { id: 'm2', type: 'video', src: 'assets/a.mp4', at: 3, duration: 3, volume: 1 }),
    );
    const human = structuredClone(base);
    human.tracks[0].name = '精修字幕轨名称';
    human.tracks[0].locked = true;
    const swapped0 = human.tracks[0];
    const swapped1 = human.tracks[1];
    human.tracks[0] = swapped1;
    human.tracks[1] = swapped0;
    const swappedIds = human.tracks.map((t) => t.id);
    human.markers = [{ id: 'mk1', time: 1.5, label: '人工重点标记', color: '#ff0' }];
    human.tracks.find((t) => t.kind === 'video')!.clips[1].volume = 0.4;

    const ai = applyPartialEdit(base, { op: 'audio_only', scope: { clipId: 'm1' }, volume: 0.7 }).doc;
    const mRes = threeWayMergeTimeline(base, human, ai);
    assert.equal(mRes.merged, true);
    assert.deepEqual(
      mRes.doc.tracks.map((t) => t.id),
      swappedIds,
      'BUG-06: Human track order swap must survive 3-way merge',
    );
    assert.equal(mRes.doc.tracks[1].name, '精修字幕轨名称', 'BUG-06: Track rename must survive 3-way merge');
    assert.equal(mRes.doc.tracks[1].locked, true, 'BUG-06: Track lock must survive 3-way merge');
    assert.equal(mRes.doc.markers?.length, 1, 'BUG-06: Human markers must survive 3-way merge');
    assert.equal(mRes.doc.markers?.[0].label, '人工重点标记');

    // BUG-07: strict evidence verification, modality & coverage checks, stale target invalidation, unified verdict
    const v = new Vault(store, 'p1');
    const unprepSub = submitReviewFindings(v, { issues: [], passed: true });
    assert.equal(unprepSub.verificationStatus, 'UNVERIFIED');
    assert.equal(unprepSub.passed, false);
    const unprepFin = finishReview(v, undefined, true);
    assert.equal(unprepFin.verificationStatus, 'UNVERIFIED');
    assert.equal(unprepFin.passed, false);
    assert.ok(unprepFin.humanAttentionItems.length > 0);

    // Real 2-second A/V project matching R3 reproduction scenarios
    store.createProject({ id: 'prev', name: '审片失效验证' });
    const prevAssetDir = path.join(dir, 'prev', 'assets');
    fs.mkdirSync(prevAssetDir, { recursive: true });
    const ff = getFfmpegPath();
    await runMedia(ff, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x240:r=15:d=2',
      '-f',
      'lavfi',
      '-i',
      'sine=f=440:d=2',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      path.join(prevAssetDir, 'clip.mp4'),
    ]);
    const prevDoc = createEmptyProject('prev', '审片失效验证', 320, 240, 15);
    prevDoc.tracks.find((t) => t.kind === 'video')!.clips.push(
      defaultClipForDoc(prevDoc, { id: 'rv1', type: 'video', src: 'assets/clip.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
    );
    await store.saveProject('prev', prevDoc, { source: 'human', action: 'init', summary: 'init' });
    const vRev = new Vault(store, 'prev');
    const r1 = await prepareReview(vRev, { generateSheet: false });

    // Case 1a: Nonexistent evidenceIds + capabilities booleans without watching/listening must NEVER become AUDIO_REVIEWED or passed:true
    const fakeSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      capabilities: { visual: true, audio: true },
      evidenceIds: ['NONEXISTENT_123456789'],
    });
    assert.notEqual(fakeSub.verificationStatus, 'AUDIO_REVIEWED', 'Fake evidence + capability booleans must not grant AUDIO_REVIEWED');
    assert.notEqual(fakeSub.verificationStatus, 'VISUAL_REVIEWED', 'Fake evidence must not grant VISUAL_REVIEWED');
    assert.equal(fakeSub.passed, false, 'Unverified submit must not return passed:true');
    assert.ok(!fakeSub.evidenceIds.includes('NONEXISTENT_123456789'), 'Bogus evidenceId must not be persisted');
    const fakeFin = finishReview(vRev, undefined, true, { audioVerified: true });
    assert.notEqual(fakeFin.verificationStatus, 'AUDIO_REVIEWED', 'audioVerified boolean must not fake audio confirmation');
    assert.equal(fakeFin.passed, false);

    // Case 1b: DELIVERED-only evidence (not acked via evidence.ack) & partial coverage cannot pretend full VISUAL/AUDIO_REVIEWED
    const sheet1 = (await getReviewContactSheet(vRev, undefined, 3)) as { evidenceId?: string };
    assert.ok(sheet1.evidenceId, 'review.contact_sheet must register DELIVERED evidenceId');
    const deliveredSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: [sheet1.evidenceId!],
    });
    assert.notEqual(deliveredSub.verificationStatus, 'VISUAL_REVIEWED', 'DELIVERED-only evidence must not count as VISUAL_REVIEWED');
    assert.equal(deliveredSub.passed, false);

    // Partial coverage (frame window [0, 1000) of 2000ms OR narrow visibleRange [0, 600)) => PARTIALLY_VERIFIED, passed: false
    const frame1 = (await inspectReviewFrame(vRev, 0.25)) as { evidenceId?: string };
    assert.ok(frame1.evidenceId, 'review.inspect_frame must register DELIVERED evidenceId');
    await acknowledgeEvidence(vRev, [{ evidenceId: frame1.evidenceId!, verified: true, visibleRange: { startMs: 0, endMs: 600 }, findings: '仅看前600ms' }]);
    const partSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: [frame1.evidenceId!],
      reviewedRanges: [{ startMs: 0, endMs: 600 }],
    });
    assert.equal(partSub.verificationStatus, 'PARTIALLY_VERIFIED', 'Partial coverage must mark PARTIALLY_VERIFIED');
    assert.equal(partSub.passed, false, 'Partial coverage cannot return passed:true');

    // Positive control 1: full visual contact_sheet ack -> VISUAL_REVIEWED (still passed:false while 440Hz audio is unverified)
    await acknowledgeEvidence(vRev, [{ evidenceId: sheet1.evidenceId!, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: '整片视觉检查通过' }]);
    const visSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: [sheet1.evidenceId!],
      reviewedRanges: [{ startMs: 0, endMs: 2000 }],
    });
    assert.equal(visSub.verificationStatus, 'VISUAL_REVIEWED');
    assert.equal(visSub.passed, false, 'Visual-only on A/V project cannot claim full A/V passed:true');

    // Positive control 2: full audio inspection + ack -> AUDIO_REVIEWED & passed:true
    const aud1 = (await inspectReviewAudio(vRev)) as { evidenceId?: string };
    assert.ok(aud1.evidenceId, 'review.inspect_audio must register DELIVERED audio evidenceId');
    await acknowledgeEvidence(vRev, [{ evidenceId: aud1.evidenceId!, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: '440Hz 音轨连续无异常' }]);
    const fullSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: [sheet1.evidenceId!, aud1.evidenceId!],
      reviewedRanges: [{ startMs: 0, endMs: 2000 }],
    });
    assert.equal(fullSub.verificationStatus, 'AUDIO_REVIEWED');
    assert.equal(fullSub.passed, true);
    assert.equal(fullSub.finished, true);
    const fullFin = finishReview(vRev, undefined, true);
    assert.equal(fullFin.verificationStatus, 'AUDIO_REVIEWED');
    assert.equal(fullFin.passed, true);

    // Case 2: Mutating audio via edit.audio_only WITHOUT re-running review.prepare must immediately invalidate AUDIO_REVIEWED
    const preVol = (await executeIntelligence(store, 'prev', 'edit.audio_only', {
      scope: { clipId: 'rv1' },
      volume: 0.25,
    })) as { previewId: string; expectedRevision: string };
    await executeIntelligence(store, 'prev', 'edit.audio_only', {
      previewId: preVol.previewId,
      expectedRevision: preVol.expectedRevision,
    });
    const staleFin = finishReview(vRev, undefined, true);
    assert.equal(staleFin.verificationStatus, 'UNVERIFIED', 'BUG-07: edit.audio_only revision change must invalidate AUDIO_REVIEWED without re-prepare');
    assert.equal(staleFin.passed, false);

    // Re-prepare detects new renderHash and rejects old render evidence until re-inspected & acked
    const r2 = await prepareReview(vRev, { generateSheet: false });
    assert.notEqual(r2.renderHash, r1.renderHash, 'BUG-07: audio edit must yield new renderHash');
    const oldReuseSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: [sheet1.evidenceId!, aud1.evidenceId!],
    });
    assert.notEqual(oldReuseSub.verificationStatus, 'AUDIO_REVIEWED', 'Old renderHash evidence must not certify new render');
    assert.equal(oldReuseSub.passed, false);

    // Cross-project & cross-target (planId) evidence rejection checks
    await recordEvidence(vRev, {
      evidenceId: 'ev_other_plan',
      projectId: 'prev',
      planId: 'plan_other',
      renderHash: r2.renderHash,
      modality: 'visual',
      timelineStartMs: 0,
      timelineEndMs: 2000,
      kind: 'contact_sheet',
      state: 'CONFIRMED',
      sourceHash: r2.renderHash,
      sourceTimeMs: 0,
      resolution: { width: 320, height: 240 },
      qualityTier: 1,
      generationVersion: 'rev-3.0.1',
      createdAt: Date.now(),
    });
    const crossTargetSub = submitReviewFindings(vRev, {
      issues: [],
      passed: true,
      evidenceIds: ['ev_other_plan'],
    });
    assert.equal(crossTargetSub.verificationStatus, 'UNVERIFIED');
    assert.equal(crossTargetSub.passed, false);
    assert.ok((crossTargetSub.rejectedEvidence?.length ?? 0) >= 1);

    await recordEvidence(vRev, {
      evidenceId: 'ev_other_proj',
      projectId: 'other-proj',
      renderHash: r2.renderHash,
      modality: 'visual',
      timelineStartMs: 0,
      timelineEndMs: 2000,
      kind: 'contact_sheet',
      state: 'DELIVERED',
      sourceHash: r2.renderHash,
      sourceTimeMs: 0,
      resolution: { width: 320, height: 240 },
      qualityTier: 1,
      generationVersion: 'rev-3.0.1',
      createdAt: Date.now(),
    });
    await assert.rejects(
      () => acknowledgeEvidence(vRev, [{ evidenceId: 'ev_other_proj', verified: true }]),
      /所属工程/,
    );

    // Human edit without prepareReview also invalidates active review immediately, and re-prepare refreshes renderHash
    await store.executeOp('prev', { type: 'update_clip', clipId: 'rv1', patch: { filter: { brightness: 1.25 } }, source: 'human' });
    const humanStaleFin = finishReview(vRev, undefined, true);
    assert.equal(humanStaleFin.verificationStatus, 'UNVERIFIED');
    assert.equal(humanStaleFin.passed, false);
    const r3 = await prepareReview(vRev, { generateSheet: false });
    assert.notEqual(r3.renderHash, r2.renderHash);

    // Case 3: open ERROR + passed:true -> FAILED, passed:false, finished:false; explicit passed:false -> FAILED; stagnation -> finished:true
    const errSub = submitReviewFindings(vRev, {
      issues: [
        {
          issueId: 'iss_err_1',
          startMs: 0,
          endMs: 1000,
          category: 'CONTINUITY',
          severity: 'ERROR',
          observation: '存在穿帮',
          evidenceIds: [],
          suggestedFix: '裁剪前1秒',
          confidence: 0.9,
          status: 'open',
        },
      ],
      passed: true,
    });
    assert.equal(errSub.verificationStatus, 'FAILED');
    assert.equal(errSub.passed, false, 'Open ERROR + passed:true must output passed:false');
    assert.equal(errSub.finished, false, 'Non-stagnated FAILED submit must not set finished:true');
    const errFin = finishReview(vRev, undefined, true);
    assert.equal(errFin.verificationStatus, 'FAILED');
    assert.equal(errFin.passed, false);
    assert.equal(errFin.finished, true);

    // Stagnation check: two consecutive unresolved rounds (errSub -> errSubRepeat) stop loop cleanly (finished:true, passed:false)
    const stag2 = submitReviewFindings(vRev, {
      issues: [
        {
          issueId: 'iss_err_1',
          startMs: 0,
          endMs: 1000,
          category: 'CONTINUITY',
          severity: 'ERROR',
          observation: '存在穿帮',
          evidenceIds: [],
          suggestedFix: '裁剪前1秒',
          confidence: 0.9,
          status: 'open',
        },
      ],
      passed: true,
    });
    assert.equal(stag2.stagnated, true);
    assert.equal(stag2.finished, true);
    assert.equal(stag2.passed, false);

    // Resolve issue & verify explicit passed:false -> FAILED, passed:false
    submitReviewFindings(vRev, {
      issues: [
        {
          issueId: 'iss_err_1',
          startMs: 0,
          endMs: 1000,
          category: 'CONTINUITY',
          severity: 'ERROR',
          observation: '存在穿帮',
          evidenceIds: [],
          suggestedFix: '裁剪前1秒',
          confidence: 0.9,
          status: 'resolved',
        },
      ],
      passed: false,
    });
    const expFailFin = finishReview(vRev, undefined, false);
    assert.equal(expFailFin.verificationStatus, 'FAILED');
    assert.equal(expFailFin.passed, false);

    // Legacy pre-R3 persisted session without valid evidence/revision must safely fail closed on finishReview
    vRev.put('review-sessions/legacy-plan', {
      reviewId: 'rev_legacy',
      projectId: 'prev',
      planId: 'legacy-plan',
      renderHash: 'old_hash',
      round: 1,
      maxRounds: 3,
      watchFile: 'exports/missing.mp4',
      issues: [],
      evidenceIds: ['NONEXISTENT_LEGACY'],
      reviewedRanges: [],
      capabilities: { visual: true, audio: true },
      verificationStatus: 'AUDIO_REVIEWED',
      humanAttentionItems: [],
      history: [],
      stagnated: false,
      finished: false,
      passed: true,
      updatedAt: Date.now(),
    });
    const legFin = finishReview(vRev, 'legacy-plan', true);
    assert.notEqual(legFin.verificationStatus, 'AUDIO_REVIEWED');
    assert.equal(legFin.passed, false);

    // ═══ VC-301-R4 Failing Repro Assertions (Release Gates) ═══
    // R4-1: External boolean humanApproved:true without trusted Studio human channel must NEVER pass
    store.createProject({ id: 'r4hum', name: 'R4人工放行' });
    fs.mkdirSync(path.join(dir, 'r4hum', 'assets'), { recursive: true });
    fs.copyFileSync(path.join(prevAssetDir, 'clip.mp4'), path.join(dir, 'r4hum', 'assets', 'clip.mp4'));
    const r4Doc = createEmptyProject('r4hum', 'R4人工放行', 320, 240, 15);
    r4Doc.tracks.find((t) => t.kind === 'video')!.clips.push(
      defaultClipForDoc(r4Doc, { id: 'h1', type: 'video', src: 'assets/clip.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
    );
    await store.saveProject('r4hum', r4Doc, { source: 'human', action: 'init', summary: 'init' });
    const vHum = new Vault(store, 'r4hum');
    await prepareReview(vHum, { generateSheet: false, maxRounds: 8 });
    const fakeHumFin = finishReview(vHum, undefined, true, { humanApproved: true });
    assert.notEqual(fakeHumFin.verificationStatus, 'HUMAN_APPROVED', 'R4-1: untrusted boolean humanApproved must not produce HUMAN_APPROVED');
    assert.equal(fakeHumFin.passed, false, 'R4-1: untrusted humanApproved must not pass');

    // Trusted Studio channel (without prior AI review) approves bound target & invalidates upon edit
    const srv = await startStudioServer({ projectsDir: dir, port: 0 });
    try {
      const spoofHttp = await fetch(`${srv.url}/api/projects/r4hum/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'spoof' }),
      });
      assert.equal(spoofHttp.status, 403, 'R4-1: untrusted HTTP call without Studio origin & header must be 403');

      const realHumHttp = await fetch(`${srv.url}/api/projects/r4hum/review/human-approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: srv.url,
          'x-vlogcut-confirm': 'studio',
        },
        body: JSON.stringify({ note: '创作者人工确认放行' }),
      });
      assert.equal(realHumHttp.status, 200, 'R4-1: Studio origin + x-vlogcut-confirm must succeed even without prior AI review');
      const approvedSession = finishReview(vHum, undefined, true, { humanApproved: true });
      assert.equal(approvedSession.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(approvedSession.passed, true);

      // Timeline edit invalidates human approval immediately
      await store.executeOp('r4hum', { type: 'update_clip', clipId: 'h1', patch: { volume: 0.5 }, source: 'human' });
      const afterEditHum = finishReview(vHum, undefined, true, { humanApproved: true });
      assert.notEqual(afterEditHum.verificationStatus, 'HUMAN_APPROVED', 'R4-1: edit must invalidate prior human approval');
      assert.equal(afterEditHum.passed, false);
    } finally {
      await srv.close();
    }

    // R4-2: Explicit veto persisted across default finish({}), repeated finish, reload restart, same-version re-prepare
    await prepareReview(vHum, { generateSheet: false, maxRounds: 8 });
    const humSheet = (await getReviewContactSheet(vHum, undefined, 3)) as { evidenceId: string };
    const humAud = (await inspectReviewAudio(vHum)) as { evidenceId: string };
    await acknowledgeEvidence(vHum, [
      { evidenceId: humSheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: 'full vis' },
      { evidenceId: humAud.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: 'full aud' },
    ]);
    const vetoed = submitReviewFindings(vHum, {
      issues: [],
      evidenceIds: [humSheet.evidenceId, humAud.evidenceId],
      reviewedRanges: [{ startMs: 0, endMs: 2000 }],
      passed: false,
    });
    assert.equal(vetoed.verificationStatus, 'FAILED');
    assert.equal(vetoed.passed, false);

    // Omitting passed (undefined) must NOT flip veto into AUDIO_REVIEWED / true
    const afterDefaultFin = finishReview(vHum, undefined, undefined);
    assert.equal(afterDefaultFin.verificationStatus, 'FAILED', 'R4-2: default finish must preserve explicit veto');
    assert.equal(afterDefaultFin.passed, false);
    const repeatFinTrue = finishReview(vHum, undefined, true);
    assert.equal(repeatFinTrue.verificationStatus, 'FAILED', 'R4-2: repeated finish(true) must not wash out veto');
    assert.equal(repeatFinTrue.passed, false);

    // Simulate process restart via fresh ProjectStore instance
    const storeRestart = new ProjectStore(dir);
    try {
      const vRestart = new Vault(storeRestart, 'r4hum');
      const restartFin = finishReview(vRestart, undefined, undefined);
      assert.equal(restartFin.verificationStatus, 'FAILED', 'R4-2: persisted veto must survive restart');
      assert.equal(restartFin.passed, false);

      // Re-preparing same unchanged version must NOT wash out veto
      await prepareReview(vRestart, { generateSheet: false, maxRounds: 8 });
      const rePrepFin = finishReview(vRestart, undefined, undefined);
      assert.equal(rePrepFin.verificationStatus, 'FAILED', 'R4-2: same-version prepareReview must not clear explicit veto');
      assert.equal(rePrepFin.passed, false);

      // Explicit recovery: re-submit with explicit passed:true + full confirmed evidence recovers
      const recovered = submitReviewFindings(vRestart, {
        issues: [],
        evidenceIds: [humSheet.evidenceId, humAud.evidenceId],
        reviewedRanges: [{ startMs: 0, endMs: 2000 }],
        passed: true,
      });
      assert.equal(recovered.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(recovered.passed, true);
      const recFin = finishReview(vRestart, undefined, undefined);
      assert.equal(recFin.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(recFin.passed, true);
    } finally {
      storeRestart.closeAllWatchers();
    }

    // R4-3: Coverage edge cases (90% [0,1800) on 2000ms must NOT pass; overlaps, middle gaps, tail gap, silent video)
    store.createProject({ id: 'r4edge', name: 'R4覆盖边界' });
    fs.mkdirSync(path.join(dir, 'r4edge', 'assets'), { recursive: true });
    await runMedia(ff, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=green:s=320x240:r=15:d=2',
      '-c:v',
      'libx264',
      '-an',
      path.join(dir, 'r4edge', 'assets', 'silent.mp4'),
    ]);
    const silDoc = createEmptyProject('r4edge', 'R4覆盖边界', 320, 240, 15);
    silDoc.tracks.find((t) => t.kind === 'video')!.clips.push(
      defaultClipForDoc(silDoc, { id: 's1', type: 'video', src: 'assets/silent.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
    );
    await store.saveProject('r4edge', silDoc, { source: 'human', action: 'init', summary: 'init' });
    const vEdge = new Vault(store, 'r4edge');
    await prepareReview(vEdge, { generateSheet: false, maxRounds: 8 });
    const eSheet = (await getReviewContactSheet(vEdge, undefined, 3)) as { evidenceId: string };

    // 90% [0, 1800) -> must be PARTIALLY_VERIFIED & passed:false + uncover [1800, 2000]
    await acknowledgeEvidence(vEdge, [
      { evidenceId: eSheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 1800 }, findings: '90% 抽检' },
    ]);
    const sub90 = submitReviewFindings(vEdge, {
      issues: [],
      passed: true,
      evidenceIds: [eSheet.evidenceId],
      reviewedRanges: [{ startMs: 0, endMs: 1800 }],
    });
    assert.notEqual(sub90.verificationStatus, 'VISUAL_REVIEWED', 'R4-3: 90% [0,1800) must not claim full VISUAL_REVIEWED');
    assert.equal(sub90.verificationStatus, 'PARTIALLY_VERIFIED');
    assert.equal(sub90.passed, false, 'R4-3: 90% [0,1800) must not return passed:true');
    assert.ok(
      ((sub90 as { uncoveredVisualRanges?: Array<{ startMs: number; endMs: number }> }).uncoveredVisualRanges ?? []).some(
        (r) => r.startMs === 1800 && r.endMs === 2000,
      ),
      'R4-3: uncovered [1800, 2000) must be listed explicitly',
    );

    // Also test A/V 90% on r4hum (2000ms with audio) -> not AUDIO_REVIEWED / passed:false
    await acknowledgeEvidence(vHum, [
      { evidenceId: humSheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 1800 }, findings: '90%' },
      { evidenceId: humAud.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 1800 }, findings: '90%' },
    ]);
    const av90 = submitReviewFindings(vHum, {
      issues: [],
      passed: true,
      evidenceIds: [humSheet.evidenceId, humAud.evidenceId],
      reviewedRanges: [{ startMs: 0, endMs: 1800 }],
    });
    assert.notEqual(av90.verificationStatus, 'AUDIO_REVIEWED', 'R4-3: 90% A/V [0,1800) must not pass as AUDIO_REVIEWED');
    assert.equal(av90.passed, false);

    // Overlapping intervals [0,1200) + [500,1500) + middle gap [0,800)+[1200,2000) + tail gap [0,1900) on full ack
    await acknowledgeEvidence(vEdge, [
      { evidenceId: eSheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: '全片' },
    ]);
    const overlapSub = submitReviewFindings(vEdge, {
      issues: [],
      passed: true,
      evidenceIds: [eSheet.evidenceId],
      reviewedRanges: [
        { startMs: 0, endMs: 1200 },
        { startMs: 500, endMs: 1500 },
      ],
    });
    assert.equal(overlapSub.verificationStatus, 'PARTIALLY_VERIFIED', 'R4-3: overlapping 0.75 span must stay PARTIALLY_VERIFIED');
    assert.equal(overlapSub.passed, false);

    const midGapSub = submitReviewFindings(vEdge, {
      issues: [],
      passed: true,
      evidenceIds: [eSheet.evidenceId],
      reviewedRanges: [
        { startMs: 0, endMs: 800 },
        { startMs: 1200, endMs: 2000 },
      ],
    });
    assert.equal(midGapSub.verificationStatus, 'PARTIALLY_VERIFIED', 'R4-3: middle gap must stay PARTIALLY_VERIFIED');
    assert.equal(midGapSub.passed, false);

    const tailGapSub = submitReviewFindings(vEdge, {
      issues: [],
      passed: true,
      evidenceIds: [eSheet.evidenceId],
      reviewedRanges: [{ startMs: 0, endMs: 1900 }],
    });
    assert.equal(tailGapSub.verificationStatus, 'PARTIALLY_VERIFIED', 'R4-3: 100ms tail gap must stay PARTIALLY_VERIFIED');
    assert.equal(tailGapSub.passed, false);

    // Full [0,2000) on silent video-only project -> VISUAL_REVIEWED, passed:true (never AUDIO_REVIEWED), marks contact sheet sampling
    const silentFullSub = submitReviewFindings(vEdge, {
      issues: [],
      passed: true,
      evidenceIds: [eSheet.evidenceId],
      reviewedRanges: [{ startMs: 0, endMs: 2000 }],
    });
    assert.equal(silentFullSub.verificationStatus, 'VISUAL_REVIEWED');
    assert.equal(silentFullSub.passed, true);
    assert.equal((silentFullSub as { isSampledVisualOnly?: boolean }).isSampledVisualOnly, true);

    // ═══ VC-301-R4.1 Failing Repro: compareReviewVersions must match submit/finish after human approval + open blocking issue ═══
    store.createProject({ id: 'r41cmp', name: 'R4.1 compare一致性' });
    fs.mkdirSync(path.join(dir, 'r41cmp', 'assets'), { recursive: true });
    fs.copyFileSync(path.join(prevAssetDir, 'clip.mp4'), path.join(dir, 'r41cmp', 'assets', 'clip.mp4'));
    const r41Doc = createEmptyProject('r41cmp', 'R4.1 compare一致性', 320, 240, 15);
    r41Doc.tracks.find((t) => t.kind === 'video')!.clips.push(
      defaultClipForDoc(r41Doc, { id: 'c41', type: 'video', src: 'assets/clip.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
    );
    await store.saveProject('r41cmp', r41Doc, { source: 'human', action: 'init', summary: 'init' });
    const v41 = new Vault(store, 'r41cmp');
    await prepareReview(v41, { generateSheet: false, maxRounds: 6 });

    const srv41 = await startStudioServer({ projectsDir: dir, port: 0 });
    try {
      const humOk = await fetch(`${srv41.url}/api/projects/r41cmp/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ note: 'R4.1 人工确认放行' }),
      });
      assert.equal(humOk.status, 200);
      const cmpInit = compareReviewVersions(v41);
      assert.equal(cmpInit.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(cmpInit.passed, true);

      // 1. Add open ERROR without passed -> submit, compare, finish({}), compare must ALL be FAILED / false & keep 1 open
      const subErr = submitReviewFindings(v41, {
        issues: [
          {
            issueId: 'r41_err',
            startMs: 0,
            endMs: 1000,
            category: 'CONTINUITY',
            severity: 'ERROR',
            observation: 'R4.1 open ERROR',
            evidenceIds: [],
            suggestedFix: '修复穿帮',
            confidence: 0.9,
            status: 'open',
          },
        ],
      });
      assert.equal(subErr.verificationStatus, 'FAILED');
      assert.equal(subErr.passed, false);

      const cmpAfterErr = compareReviewVersions(v41);
      assert.equal(cmpAfterErr.openIssues.length, 1);
      assert.equal(cmpAfterErr.verificationStatus, 'FAILED', 'R4.1: compare must NOT stay HUMAN_APPROVED with open ERROR');
      assert.equal(cmpAfterErr.passed, false, 'R4.1: compare must NOT return passed:true with open ERROR');
      assert.equal(cmpAfterErr.humanApprovedTrusted, true, 'R4.1: historical human approval record remains distinguishable');

      const finAfterErr = finishReview(v41, undefined, undefined);
      assert.equal(finAfterErr.verificationStatus, 'FAILED');
      assert.equal(finAfterErr.passed, false);

      const cmpAfterFinErr = compareReviewVersions(v41);
      assert.equal(cmpAfterFinErr.openIssues.length, 1);
      assert.equal(cmpAfterFinErr.verificationStatus, 'FAILED');
      assert.equal(cmpAfterFinErr.passed, false);

      // 2. Resolve ERROR, then add open WARNING -> must also block submit, compare, finish({})
      submitReviewFindings(v41, {
        issues: [
          {
            issueId: 'r41_err',
            startMs: 0,
            endMs: 1000,
            category: 'CONTINUITY',
            severity: 'ERROR',
            observation: 'R4.1 open ERROR',
            evidenceIds: [],
            suggestedFix: '修复穿帮',
            confidence: 0.9,
            status: 'resolved',
          },
          {
            issueId: 'r41_warn',
            startMs: 0,
            endMs: 1000,
            category: 'AUDIO',
            severity: 'WARNING',
            observation: 'R4.1 open WARNING',
            evidenceIds: [],
            suggestedFix: '调整音量',
            confidence: 0.85,
            status: 'open',
          },
        ],
      });
      const cmpWarn = compareReviewVersions(v41);
      assert.equal(cmpWarn.openIssues.length, 1);
      assert.equal(cmpWarn.verificationStatus, 'FAILED', 'R4.1: open WARNING must make compare FAILED');
      assert.equal(cmpWarn.passed, false);

      // 3. Resolve WARNING + add non-blocking SUGGESTION -> submit, compare, finish({}) ALL allow HUMAN_APPROVED / true
      const subSug = submitReviewFindings(v41, {
        issues: [
          {
            issueId: 'r41_warn',
            startMs: 0,
            endMs: 1000,
            category: 'AUDIO',
            severity: 'WARNING',
            observation: 'R4.1 open WARNING',
            evidenceIds: [],
            suggestedFix: '调整音量',
            confidence: 0.85,
            status: 'resolved',
          },
          {
            issueId: 'r41_sug',
            startMs: 500,
            endMs: 1000,
            category: 'PACING',
            severity: 'SUGGESTION',
            observation: '可选微调建议',
            evidenceIds: [],
            suggestedFix: '可略收紧',
            confidence: 0.7,
            status: 'open',
          },
        ],
      });
      assert.equal(subSug.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(subSug.passed, true);
      const cmpSug = compareReviewVersions(v41);
      assert.equal(cmpSug.openIssues.length, 1);
      assert.equal(cmpSug.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(cmpSug.passed, true);
      const finSug = finishReview(v41, undefined, undefined);
      assert.equal(finSug.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(finSug.passed, true);

      // 4. Explicit veto passed:false after human approval -> submit, compare, finish({}) ALL FAILED / false
      const vetoAfterHum = submitReviewFindings(v41, { issues: [], passed: false });
      assert.equal(vetoAfterHum.verificationStatus, 'FAILED');
      assert.equal(vetoAfterHum.passed, false);
      const cmpVeto = compareReviewVersions(v41);
      assert.equal(cmpVeto.verificationStatus, 'FAILED');
      assert.equal(cmpVeto.passed, false);
      const finVeto = finishReview(v41, undefined, undefined);
      assert.equal(finVeto.verificationStatus, 'FAILED');
      assert.equal(finVeto.passed, false);

      // 5. Re-approve by human then mutate timeline -> compare & finish({}) must both invalidate to UNVERIFIED / false
      const humOk2 = await fetch(`${srv41.url}/api/projects/r41cmp/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ note: '二次放行后再改片测试' }),
      });
      assert.equal(humOk2.status, 200);
      await store.executeOp('r41cmp', { type: 'update_clip', clipId: 'c41', patch: { volume: 0.4 }, source: 'human' });
      const cmpStale = compareReviewVersions(v41);
      assert.equal(cmpStale.verificationStatus, 'UNVERIFIED');
      assert.equal(cmpStale.passed, false);
      assert.equal(cmpStale.targetValid, false);
      assert.equal(cmpStale.humanApprovedTrusted, false);
      const finStale = finishReview(v41, undefined, undefined);
      assert.equal(finStale.verificationStatus, 'UNVERIFIED');
      assert.equal(finStale.passed, false);

      // 6. Studio QAPane markIssue strict-schema regression:
      // review.compare openIssues carry source & round; raw spread fails strict review.submit,
      // while whitelisted fields (resolved/intentional/ignored) succeed via HTTP /intelligence.
      const humOk3 = await fetch(`${srv41.url}/api/projects/r41cmp/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ note: 'QAPane 按钮放行前置' }),
      });
      assert.equal(humOk3.status, 200);
      await fetch(`${srv41.url}/api/projects/r41cmp/intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({
          op: 'review.submit',
          args: {
            issues: [
              {
                issueId: 'qa_ui_1',
                startMs: 0,
                endMs: 900,
                category: 'TECHNICAL',
                severity: 'ERROR',
                observation: 'Studio QAPane 解决测试',
                suggestedFix: '点击已解决',
                confidence: 0.9,
                status: 'open',
              },
            ],
          },
        }),
      });
      const cmpOpenUi = compareReviewVersions(v41);
      const issFromCompare = cmpOpenUi.openIssues.find((i) => i.issueId === 'qa_ui_1')!;
      assert.ok(issFromCompare && 'source' in issFromCompare && 'round' in issFromCompare);

      const badRes = await fetch(`${srv41.url}/api/projects/r41cmp/intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ op: 'review.submit', args: { issues: [{ ...issFromCompare, status: 'resolved' }] } }),
      });
      assert.equal(badRes.status, 400);

      for (const nextStatus of ['intentional', 'ignored', 'resolved'] as const) {
        const cleanRes = await fetch(`${srv41.url}/api/projects/r41cmp/intelligence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv41.url, 'x-vlogcut-confirm': 'studio' },
          body: JSON.stringify({
            op: 'review.submit',
            args: {
              issues: [
                {
                  issueId: issFromCompare.issueId,
                  startMs: issFromCompare.startMs,
                  endMs: issFromCompare.endMs,
                  category: issFromCompare.category,
                  severity: issFromCompare.severity,
                  observation: issFromCompare.observation,
                  evidenceIds: issFromCompare.evidenceIds,
                  suggestedFix: issFromCompare.suggestedFix,
                  confidence: issFromCompare.confidence,
                  status: nextStatus,
                },
              ],
            },
          }),
        });
        assert.equal(cleanRes.status, 200, `clean status=${nextStatus} must succeed`);
      }
      const cmpAfterUiResolve = compareReviewVersions(v41);
      assert.equal(cmpAfterUiResolve.verificationStatus, 'HUMAN_APPROVED');
      assert.equal(cmpAfterUiResolve.passed, true);
    } finally {
      await srv41.close();
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3.0.1 Studio QAPane 外部审片变更实时通知与 3->2->1->0 恢复回归', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-qa-ws-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  try {
    store.createProject({ id: 'qaws', name: 'QA实时通知回归' });
    fs.mkdirSync(path.join(dir, 'qaws', 'assets'), { recursive: true });
    await runMedia(ff, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x240:r=15:d=3',
      '-c:v',
      'libx264',
      '-an',
      path.join(dir, 'qaws', 'assets', 'clip_qa.mp4'),
    ]);
    const doc = createEmptyProject('qaws', 'QA实时通知回归', 320, 240, 15);
    doc.tracks.find((t) => t.kind === 'video')!.clips.push(
      defaultClipForDoc(doc, { id: 'q1', type: 'video', src: 'assets/clip_qa.mp4', at: 0, inPoint: 0, outPoint: 3, duration: 3 }),
    );
    await store.saveProject('qaws', doc, { source: 'human', action: 'init', summary: 'init' });
    const v = new Vault(store, 'qaws');
    await prepareReview(v, { generateSheet: false, maxRounds: 6 });

    const srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const wsUrl = srv.url.replace(/^http/, 'ws') + '/ws';
    const ws = new WebSocket(wsUrl);
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('ws connect timeout')), 4000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { event: string; payload: Record<string, unknown> };
        if (msg.event === 'connected') {
          clearTimeout(timer);
          resolve();
        } else {
          events.push(msg);
        }
      });
      ws.on('error', reject);
    });
    const waitEvent = async (pred: (m: { event: string; payload: Record<string, unknown> }) => boolean, timeoutMs = 1500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const idx = events.findIndex(pred);
        if (idx !== -1) return events.splice(idx, 1)[0];
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('Timed out waiting for matching WS event; received=' + JSON.stringify(events));
    };

    try {
      const hum = await fetch(`${srv.url}/api/projects/qaws/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ note: '人工确认放行' }),
      });
      assert.equal(hum.status, 200);
      const humEvt = await waitEvent((m) => m.event === 'review:updated' && m.payload.projectId === 'qaws');
      assert.equal(humEvt.payload.op, 'review.human-approve');

      // External review.submit adds 3 open ERROR issues (probe1..probe3)
      const sub3 = await fetch(`${srv.url}/api/projects/qaws/intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({
          op: 'review.submit',
          args: {
            issues: [1, 2, 3].map((i) => ({
              issueId: `probe${i}`,
              startMs: i * 100,
              endMs: i * 100 + 80,
              category: 'TECHNICAL',
              severity: 'ERROR',
              observation: `probe error ${i}`,
              status: 'open',
            })),
          },
        }),
      });
      assert.equal(sub3.status, 200);
      const subEvt = await waitEvent((m) => m.event === 'review:updated' && m.payload.projectId === 'qaws');
      assert.equal(subEvt.payload.op, 'review.submit');

      events.length = 0;
      const cmp3Res = await fetch(`${srv.url}/api/projects/qaws/intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ op: 'review.compare', args: {} }),
      });
      assert.equal(cmp3Res.status, 200);
      const cmp3 = (await cmp3Res.json()) as {
        verificationStatus: string;
        passed: boolean;
        openIssues: Array<Record<string, unknown>>;
      };
      assert.equal(cmp3.verificationStatus, 'FAILED');
      assert.equal(cmp3.passed, false);
      assert.equal(cmp3.openIssues.length, 3);

      // Raw issue with source/round must be rejected 400 and must NOT emit review:updated
      const rawBad = await fetch(`${srv.url}/api/projects/qaws/intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({
          op: 'review.submit',
          args: { issues: [{ ...cmp3.openIssues[0], status: 'resolved' }] },
        }),
      });
      assert.equal(rawBad.status, 400);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(
        events.filter((m) => m.event === 'review:updated').length,
        0,
        'read-only review.compare & 400 review.submit must not broadcast review:updated',
      );

      // 3 -> 2 -> 1 -> 0 resolution regression: first two stay FAILED, final restores HUMAN_APPROVED
      const statuses: Array<'resolved' | 'intentional' | 'ignored'> = ['resolved', 'intentional', 'ignored'];
      for (let idx = 0; idx < statuses.length; idx++) {
        const iss = cmp3.openIssues[idx] as {
          issueId: string;
          startMs: number;
          endMs: number;
          category: string;
          severity: string;
          observation: string;
        };
        const res = await fetch(`${srv.url}/api/projects/qaws/intelligence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
          body: JSON.stringify({
            op: 'review.submit',
            args: {
              issues: [
                {
                  issueId: iss.issueId,
                  startMs: iss.startMs,
                  endMs: iss.endMs,
                  category: iss.category,
                  severity: iss.severity,
                  observation: iss.observation,
                  evidenceIds: [],
                  suggestedFix: '',
                  confidence: 0.8,
                  status: statuses[idx],
                },
              ],
            },
          }),
        });
        assert.equal(res.status, 200);
        await waitEvent((m) => m.event === 'review:updated' && m.payload.op === 'review.submit');
        const cmpStep = (await (
          await fetch(`${srv.url}/api/projects/qaws/intelligence`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
            body: JSON.stringify({ op: 'review.compare', args: {} }),
          })
        ).json()) as { verificationStatus: string; passed: boolean; openIssues: unknown[] };
        assert.equal(cmpStep.openIssues.length, 2 - idx);
        if (idx < 2) {
          assert.equal(cmpStep.verificationStatus, 'FAILED');
          assert.equal(cmpStep.passed, false);
        } else {
          assert.equal(cmpStep.verificationStatus, 'HUMAN_APPROVED');
          assert.equal(cmpStep.passed, true);
        }
      }
    } finally {
      ws.close();
      await srv.close();
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3.0.1 Studio QAPane reviewSyncController 防旧请求迟到、失败清空旧放行与目标保留回归', async () => {
  const syncTsPath = path.resolve(process.cwd(), 'apps', 'studio', 'src', 'components', 'reviewSync.ts');
  const source = fs.readFileSync(syncTsPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = (await import(`data:text/javascript;base64,${Buffer.from(transpiled, 'utf8').toString('base64')}`)) as {
    createReviewSyncController: (
      fetcher: (projectId: string, args: { planId?: string }) => Promise<Record<string, unknown>>,
      onState: (s: {
        reviewData: Record<string, unknown> | null;
        error: string;
        hasLoadError: boolean;
        targetPlanId?: string;
      }) => void,
    ) => {
      setProject(projectId: string, planId?: string): void;
      invalidate(): void;
      load(projectId: string, opts?: { planId?: string; clearError?: boolean }): Promise<Record<string, unknown> | null>;
      getState(): {
        reviewData: Record<string, unknown> | null;
        error: string;
        hasLoadError: boolean;
        targetPlanId?: string;
      };
    };
  };

  let latest: ReturnType<ReturnType<typeof mod.createReviewSyncController>['getState']> = {
    reviewData: null,
    error: '',
    hasLoadError: false,
  };
  let resolvers: Array<{
    args: { planId?: string };
    resolve: (v: Record<string, unknown>) => void;
    reject: (e: Error) => void;
  }> = [];

  const ctrl = mod.createReviewSyncController(
    (_projectId, args) =>
      new Promise((resolve, reject) => {
        resolvers.push({ args, resolve, reject });
      }),
    (s) => {
      latest = s;
    },
  );

  // 1. Initial load returns HUMAN_APPROVED with target planId
  ctrl.setProject('p1');
  const pInit = ctrl.load('p1');
  resolvers.shift()!.resolve({ verificationStatus: 'HUMAN_APPROVED', passed: true, planId: 'plan_A', openIssues: [] });
  await pInit;
  assert.equal(ctrl.getState().reviewData?.verificationStatus, 'HUMAN_APPROVED');
  assert.equal(ctrl.getState().targetPlanId, 'plan_A');
  assert.equal(latest.reviewData?.verificationStatus, 'HUMAN_APPROVED');

  // 2. Race: slow stale request (#1 -> HUMAN_APPROVED) vs newer request (#2 -> FAILED)
  const pStale = ctrl.load('p1');
  const staleReq = resolvers.shift()!;
  assert.equal(staleReq.args.planId, 'plan_A', 'explicit refresh preserves current target planId');
  const pFresh = ctrl.load('p1');
  const freshReq = resolvers.shift()!;

  freshReq.resolve({
    verificationStatus: 'FAILED',
    passed: false,
    planId: 'plan_A',
    openIssues: [{ issueId: 'probe1' }],
  });
  await pFresh;
  assert.equal(ctrl.getState().reviewData?.verificationStatus, 'FAILED');
  assert.equal(ctrl.getState().reviewData?.passed, false);

  staleReq.resolve({ verificationStatus: 'HUMAN_APPROVED', passed: true, planId: 'plan_A', openIssues: [] });
  await pStale;
  assert.equal(ctrl.getState().reviewData?.verificationStatus, 'FAILED', 'late stale response must not restore HUMAN_APPROVED');
  assert.equal(ctrl.getState().reviewData?.passed, false);

  // 3. Fetch failure clears previous HUMAN_APPROVED and shows error, while still preserving targetPlanId for retry
  const pReset = ctrl.load('p1');
  resolvers.shift()!.resolve({ verificationStatus: 'HUMAN_APPROVED', passed: true, planId: 'plan_A', openIssues: [] });
  await pReset;
  assert.equal(ctrl.getState().reviewData?.verificationStatus, 'HUMAN_APPROVED');

  const pFail = ctrl.load('p1');
  resolvers.shift()!.reject(new Error('network down'));
  await pFail;
  assert.equal(ctrl.getState().reviewData, null, 'fetch failure must clear stale HUMAN_APPROVED');
  assert.equal(ctrl.getState().error, 'network down');
  assert.equal(ctrl.getState().hasLoadError, true);

  // Retry after failure still passes preserved targetPlanId and clears error on success
  const pRecover = ctrl.load('p1', { clearError: true });
  const recoverReq = resolvers.shift()!;
  assert.equal(recoverReq.args.planId, 'plan_A');
  recoverReq.resolve({ verificationStatus: 'FAILED', passed: false, planId: 'plan_A', openIssues: [{ issueId: 'probe1' }] });
  await pRecover;
  assert.equal(ctrl.getState().reviewData?.verificationStatus, 'FAILED');
  assert.equal(ctrl.getState().error, '');
  assert.equal(ctrl.getState().hasLoadError, false);

  // 4. Switching project invalidates in-flight request from old project
  const pOldProj = ctrl.load('p1');
  const oldProjReq = resolvers.shift()!;
  ctrl.setProject('p2');
  assert.equal(ctrl.getState().reviewData, null);
  assert.equal(ctrl.getState().targetPlanId, undefined);
  oldProjReq.resolve({ verificationStatus: 'HUMAN_APPROVED', passed: true, planId: 'plan_A', openIssues: [] });
  await pOldProj;
  assert.equal(ctrl.getState().reviewData, null, 'project switch must discard old project in-flight response');
});
