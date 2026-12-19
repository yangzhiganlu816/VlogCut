import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execBinary, getFfmpegPath, getFfprobePath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { libraryRevision, startIndex } from '../intelligence/library.js';
import { updateSelectByHuman } from '../intelligence/selects.js';

// Regression fixtures for VC-310-A-EVIDENCE-INVARIANTS-FIX.
// All media are freshly generated 30fps 9s synthetic test patterns; semantic
// text in items is protocol-simulation only, not a claim of real understanding.
type Any = Record<string, any>;

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const range = (startMs: number, endMs: number) => ({ startMs, endMs });

async function fixture(mode: 'silent' | 'av' | 'both' = 'silent') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc310a-inv-'));
  const projectId = 'inv';
  const store = new ProjectStore(dir);
  store.createProject({ id: projectId, name: 'VC-310-A 证据不变量回归' });
  const assetsDir = path.join(dir, projectId, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const ff = getFfmpegPath();
  const silentFile = path.join(assetsDir, 'silent-grid.mp4');
  const avFile = path.join(assetsDir, 'tone-fixture.mp4');
  if (mode !== 'av') {
    await runMedia(ff, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=9',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-an', silentFile,
    ]);
  }
  if (mode !== 'silent') {
    await runMedia(ff, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=9',
      '-f', 'lavfi', '-i', 'sine=frequency=739:sample_rate=48000:d=9',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:a', 'aac', '-shortest', avFile,
    ]);
  }
  const v = new Vault(store, projectId);
  await startIndex(v, undefined, true);
  const assets = (await executeIntelligence(store, projectId, 'library.assets', { limit: 50 })) as {
    rows: Any[];
  };
  const silentAsset = mode !== 'av' ? assets.rows.find((r) => r.sourcePath.endsWith('silent-grid.mp4')) : undefined;
  const avAsset = mode !== 'silent' ? assets.rows.find((r) => r.sourcePath.endsWith('tone-fixture.mp4')) : undefined;
  if (mode !== 'av') assert.ok(silentAsset, 'silent fixture asset must be indexed');
  if (mode !== 'silent') assert.ok(avAsset, 'av fixture asset must be indexed');
  const shots = (await executeIntelligence(store, projectId, 'shots.list', { limit: 100 })) as {
    rows: Any[];
  };
  const pick = (assetId: string | undefined) =>
    shots.rows
      .filter((s) => s.assetId === assetId)
      .sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs))[0];
  const silentShot = pick(silentAsset?.assetId);
  const avShot = pick(avAsset?.assetId);
  if (mode !== 'av') {
    assert.ok(silentShot);
    assert.equal(silentShot.startMs, 0);
    assert.equal(silentShot.endMs, 9000);
  }
  if (mode !== 'silent') {
    assert.ok(avShot);
    assert.equal(avShot.startMs, 0);
    assert.equal(avShot.endMs, 9000);
  }
  return { dir, projectId, store, v, ff, silentFile, avFile, silentAsset, avAsset, silentShot, avShot };
}

function cleanup(f: { store: ProjectStore; dir: string }) {
  f.store.closeAllWatchers();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

const ledgerOf = (f: Any) => (f.v as Vault).get<Record<string, Any>>('evidence-ledger', {});
const manifestOf = (f: Any): Any => (f.v as Vault).get<Any>('selects/manifest', {});
const media = (f: Any, shot: Any, mode: string, startMs: number, endMs: number, more: Any = {}) =>
  executeIntelligence(f.store, f.projectId, 'evidence.motion', {
    shotId: shot.shotId, mode, startMs, endMs, ...more,
  }) as Promise<Any>;
const ackEv = (f: Any, ids: string[], visibleRange?: Any, options: Any = {}) =>
  executeIntelligence(f.store, f.projectId, 'evidence.ack', {
    acks: ids.map((evidenceId) => ({
      evidenceId,
      ...(visibleRange ? { visibleRange } : {}),
      verified: true,
      ...options,
    })),
  }) as Promise<Any>;
const getSelects = (f: Any) =>
  executeIntelligence(f.store, f.projectId, 'selects.get', {}) as Promise<Any>;
const submit = (f: Any, items: Any[], more: Any = {}) =>
  executeIntelligence(f.store, f.projectId, 'selects.submit', {
    expectedLibraryRevision: libraryRevision(f.v),
    items,
    ...more,
  }) as Promise<Any>;
const itemOf = (res: Any, selectId: string) => {
  const item = (res.items ?? []).find((i: Any) => i.selectId === selectId);
  assert.ok(item, `missing item ${selectId}`);
  return item;
};
const fileSnap = (files: string[]) =>
  files.map((file) => (fs.existsSync(file) ? `${sha256(file)}:${fs.statSync(file).mtimeMs}` : 'missing'));
const selectsFiles = (f: Any) => [f.v.file('selects/manifest'), f.v.file('selects/idempotency')];
const notesOff = (item: Any) => {
  assert.equal(item.aestheticNote, undefined);
  assert.equal(item.semanticNote, undefined);
};
async function probeDuration(file: string) {
  const res = await execBinary(getFfprobePath(), [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file,
  ]);
  assert.equal(res.code, 0, res.stderr);
  return Number(JSON.parse(res.stdout.toString('utf8')).format.duration);
}
function makeItem(shot: Any, selectId: string, startMs: number, endMs: number, more: Any = {}) {
  return {
    selectId,
    assetId: shot.assetId,
    shotId: shot.shotId,
    startMs,
    endMs,
    eventGroup: '最初分组',
    ...more,
  };
}

test('VC-310-A invariants: frame_sequence uses real delivered tile frames/timestamps only', async () => {
  const f = await fixture('silent');
  try {
    const { v, silentAsset, silentShot } = f;
    assert.ok(silentAsset);
    const lib = libraryRevision(v);
    const e = await media(f, silentShot, 'frame_sequence', 8860, 8970, { fps: 24 });
    const source = await execBinary(getFfprobePath(), [
      '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries',
      'frame=best_effort_timestamp_time', '-of', 'json', f.silentFile,
    ]);
    assert.equal(source.code, 0, source.stderr);
    const frames: { best_effort_timestamp_time: string }[] = JSON.parse(source.stdout.toString('utf8')).frames;
    const sourcePts = new Set(frames.map((frame) => Math.round(Number(frame.best_effort_timestamp_time) * 1000)));
    assert.deepEqual(e.sampledTimesMs, [8867, 8900, 8933], '尾部网格必须返回真实源帧 PTS');
    assert.ok(e.sampledTimesMs.every((t: number) => sourcePts.has(t) && t >= 8860 && t < 8970));
    assert.equal(e.startMs, 8867);
    assert.equal(e.endMs, 8933);
    assert.equal(e.requestedStartMs, 8860);
    assert.equal(e.requestedEndMs, 8970);
    const led = ledgerOf(f)[e.evidenceId];
    assert.deepEqual(led.meta.sampledTimesMs, e.sampledTimesMs);
    assert.equal(led.meta.sourceStartMs, 8867);
    assert.equal(led.meta.sourceEndMs, 8933);

    // Count non-empty tiles by decoding the delivered JPEG itself.
    const jpg = path.join(f.dir, f.projectId, led.path);
    const dec = await execBinary(getFfmpegPath(), [
      '-v', 'error', '-i', jpg, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);
    assert.equal(dec.code, 0, dec.stderr);
    assert.equal(dec.stdout.length, e.width * e.height * 3);
    let occupied = 0;
    for (let ty = 0; ty < 3; ty++) {
      for (let tx = 0; tx < 3; tx++) {
        let max = 0;
        const ox = tx * 480;
        const oy = ty * 270;
        for (let y = oy + 32; y < oy + 236; y += 12) {
          for (let x = ox + 30; x < ox + 450; x += 12) {
            const k = (y * e.width + x) * 3;
            max = Math.max(max, dec.stdout[k], dec.stdout[k + 1], dec.stdout[k + 2]);
          }
        }
        if (max > 40) occupied++;
      }
    }
    assert.equal(occupied, 3);
    assert.equal(e.sampledTimesMs.length, occupied, 'reported samples must equal real tiles');

    // Wide ack is clamped to the actual captured span.
    const ack = await ackEv(f, [e.evidenceId], range(8800, 9100));
    assert.equal(ack.records[0].state, 'CONFIRMED');
    assert.deepEqual(ack.records[0].meta.visibleRange, range(8867, 8933));

    const ghost = itemOf(
      await submit(f, [
        makeItem(silentShot, 'tail-ghost-grid', 8980, 9000, {
          evidenceIds: [e.evidenceId],
          aestheticNote: '协议模拟：边界外不得造点',
        }),
      ]),
      'tail-ghost-grid',
    );
    assert.equal(ghost.verificationState, 'UNVERIFIED');
    assert.equal(ghost.visualSampledFrames, 0);
    assert.equal(ghost.visualCoverageRatio, 0);
    assert.equal(ghost.aestheticNote, undefined);

    // Cache hit must be equally valid and report the same real timestamps.
    const e2 = await media(f, silentShot, 'frame_sequence', 8860, 8970, { fps: 24 });
    assert.equal(e2.evidenceId, e.evidenceId);
    assert.equal(e2.image, e.image);
    assert.deepEqual(e2.sampledTimesMs, e.sampledTimesMs);
    fs.writeFileSync(jpg + '.json', '{损坏的生成元数据');
    const regenerated = await media(f, silentShot, 'frame_sequence', 8860, 8970, { fps: 24 });
    assert.deepEqual(regenerated.sampledTimesMs, e.sampledTimesMs);
    assert.equal(regenerated.evidenceId, e.evidenceId);
    assert.equal(regenerated.state, 'CONFIRMED');
    assert.deepEqual(JSON.parse(fs.readFileSync(jpg + '.json', 'utf8')), e.sampledTimesMs);

    // Preserved 8fps positive / gap negative.
    const e8 = await media(f, silentShot, 'frame_sequence', 3110, 4110, { fps: 8 });
    assert.deepEqual(e8.sampledTimesMs, [3133, 3233, 3367, 3500, 3600, 3733, 3867, 4000]);
    assert.ok(e8.sampledTimesMs.every((t: number) => sourcePts.has(t)));
    const ack8 = await ackEv(f, [e8.evidenceId], range(0, 9000));
    assert.deepEqual(ack8.records[0].meta.visibleRange, range(3133, 4000));
    const grid = await submit(f, [
      makeItem(silentShot, 'grid-hit', 3110, 4110, {
        evidenceIds: [e8.evidenceId],
        aestheticNote: '协议模拟：网格不得通过',
      }),
      makeItem(silentShot, 'grid-gap', 3236, 3359, {
        evidenceIds: [e8.evidenceId],
        aestheticNote: '协议模拟：空隙不得通过',
      }),
    ]);
    const hit = itemOf(grid, 'grid-hit');
    const gap = itemOf(grid, 'grid-gap');
    assert.equal(hit.verificationState, 'SAMPLED');
    assert.equal(hit.visualCoverageRatio, 0);
    assert.equal(hit.visualSampledFrames, 8);
    notesOff(hit);
    assert.equal(gap.verificationState, 'UNVERIFIED');
    assert.equal(gap.visualSampledFrames, 0);
    assert.equal(gap.visualCoverageRatio, 0);
    notesOff(gap);

    // An old frame_sequence record lacking reliable sample metadata cannot contribute points.
    const ledger = ledgerOf(f);
    ledger[e.evidenceId].generationVersion = 'ev-3.0';
    v.put('evidence-ledger', ledger);
    await assert.rejects(() => ackEv(f, [e.evidenceId], range(0, 9000)), /真实捕获范围/);
    const oldClock = itemOf(await submit(f, [makeItem(silentShot, 'legacy-fps-clock', 8860, 8970, {
      evidenceIds: [e.evidenceId],
    })]), 'legacy-fps-clock');
    assert.equal(oldClock.verificationState, 'UNVERIFIED');
    assert.equal(oldClock.visualSampledFrames, 0);
    ledger[e.evidenceId].generationVersion = led.generationVersion;
    delete ledger[e.evidenceId].meta.sampledTimesMs;
    v.put('evidence-ledger', ledger);
    await assert.rejects(() => ackEv(f, [e.evidenceId], range(0, 9000)), /真实捕获范围/);
    const legacy = itemOf(
      await submit(f, [
        makeItem(silentShot, 'tail-legacy-grid', 8984, 9000, {
          evidenceIds: [e.evidenceId],
          aestheticNote: '协议模拟：旧记录不补点',
        }),
      ]),
      'tail-legacy-grid',
    );
    assert.equal(legacy.verificationState, 'UNVERIFIED');
    assert.equal(legacy.visualSampledFrames, 0);
    assert.equal(legacy.visualCoverageRatio, 0);
    assert.equal(legacy.aestheticNote, undefined);

    // Short span near tail reports at most the one real frame; beyond-last-frame yields no points.
    const eShort = await media(f, silentShot, 'frame_sequence', 8960, 8970, { fps: 24 });
    assert.ok(eShort.sampledTimesMs.length >= 1 && eShort.sampledTimesMs.length <= 1);
    assert.ok(eShort.sampledTimesMs.every((t: number) => t >= 8960 && t < 8970));
    await assert.rejects(
      () => media(f, silentShot, 'frame_sequence', 8994, 9000, { fps: 24 }),
      /未产生|未在指定位置产生有效输出|输出为空|empty/,
    );
    assert.ok(silentAsset.assetId);
    assert.equal(lib.length > 0, true);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: audio_snippet reports actual generated WAV range and tail clamp', async () => {
  const f = await fixture('both');
  try {
    const { silentShot, avShot } = f;
    const normal = await media(f, avShot, 'audio_snippet', 950, 1750);
    assert.equal(normal.startMs, 950);
    assert.equal(normal.endMs, 1750);
    let led = ledgerOf(f)[normal.evidenceId];
    assert.equal(led.meta.sourceStartMs, 950);
    assert.equal(led.meta.sourceEndMs, 1750);
    const normalProbe = await probeDuration(path.join(f.dir, f.projectId, normal.audioPath));
    assert.equal(normalProbe, 0.8);
    const normalAck = await ackEv(f, [normal.evidenceId], range(0, 9000));
    assert.deepEqual(normalAck.records[0].meta.visibleRange, range(950, 1750));

    const short = await media(f, avShot, 'audio_snippet', 2210, 2320);
    assert.equal(short.requestedStartMs, 2210);
    assert.equal(short.requestedEndMs, 2320);
    assert.equal(short.startMs, 2210);
    assert.equal(short.endMs, 2710);
    led = ledgerOf(f)[short.evidenceId];
    assert.equal(led.meta.sourceStartMs, 2210);
    assert.equal(led.meta.sourceEndMs, 2710);
    const shortProbe = await probeDuration(path.join(f.dir, f.projectId, short.audioPath));
    assert.equal(shortProbe, 0.5);
    assert.equal(short.endMs, short.startMs + Math.round(shortProbe * 1000));
    const shortAck = await ackEv(f, [short.evidenceId], range(0, 9000));
    assert.deepEqual(shortAck.records[0].meta.visibleRange, range(2210, 2710));

    // Tail clamp: available media ends at 9000ms, never over-report past it.
    const tail = await media(f, avShot, 'audio_snippet', 8800, 8900);
    assert.equal(tail.requestedStartMs, 8800);
    assert.equal(tail.requestedEndMs, 8900);
    assert.equal(tail.startMs, 8800);
    assert.equal(tail.endMs, 9000);
    led = ledgerOf(f)[tail.evidenceId];
    assert.equal(led.meta.sourceStartMs, 8800);
    assert.equal(led.meta.sourceEndMs, 9000);
    const tailProbe = await probeDuration(path.join(f.dir, f.projectId, tail.audioPath));
    assert.equal(tailProbe, 0.2);
    assert.equal(tail.endMs, tail.startMs + Math.round(tailProbe * 1000));
    const tailAck = await ackEv(f, [tail.evidenceId], range(8400, 9600));
    assert.deepEqual(tailAck.records[0].meta.visibleRange, range(8800, 9000));

    const tail2 = await media(f, avShot, 'audio_snippet', 8960, 8970);
    assert.equal(tail2.endMs, 9000);
    led = ledgerOf(f)[tail2.evidenceId];
    assert.equal(led.meta.sourceStartMs, 8960);
    assert.equal(led.meta.sourceEndMs, 9000);
    const tail2Probe = await probeDuration(path.join(f.dir, f.projectId, tail2.audioPath));
    assert.equal(tail2.endMs, tail2.startMs + Math.round(tail2Probe * 1000));
    const tail2Ack = await ackEv(f, [tail2.evidenceId], range(0, 9000));
    assert.deepEqual(tail2Ack.records[0].meta.visibleRange, range(8960, 9000));

    // Control: motion_clip request [8780,8970) delivers actual [8500,9000), video 0.5s.
    const motion = await media(f, silentShot, 'motion_clip', 8780, 8970);
    assert.deepEqual(
      [motion.startMs, motion.endMs, motion.durationMs, motion.requestedStartMs, motion.requestedEndMs],
      [8500, 9000, 500, 8780, 8970],
    );
    const motionLed = ledgerOf(f)[motion.evidenceId];
    assert.deepEqual(
      [motionLed.sourceTimeMs, motionLed.meta.sourceStartMs, motionLed.meta.sourceEndMs],
      [8500, 8500, 9000],
    );
    const motionAck = await ackEv(f, [motion.evidenceId], range(8400, 9000));
    assert.deepEqual(motionAck.records[0].meta.visibleRange, range(8500, 9000));
    const motionProbe = await probeDuration(path.join(f.dir, f.projectId, motion.videoPath));
    assert.equal(motionProbe, 0.5);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: 延迟起播音轨按真实样本定位，不把空白前缀算成证据', async () => {
  const f = await fixture('silent');
  try {
    const file = path.join(f.dir, f.projectId, 'assets', 'delayed-tone.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-v', 'error', '-i', f.silentFile, '-f', 'lavfi', '-itsoffset', '1.25', '-i',
      'sine=frequency=857:sample_rate=48000:d=7.75', '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy', '-c:a', 'aac', file,
    ]);
    await startIndex(f.v, undefined, true);
    const shots = (await executeIntelligence(f.store, f.projectId, 'shots.list', { limit: 100 })) as { rows: Any[] };
    const shot = shots.rows.find((row) => row.sourcePath.endsWith('delayed-tone.mp4'));
    assert.ok(shot);
    const source = await execBinary(getFfprobePath(), [
      '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=start_time', '-of', 'json', file,
    ]);
    assert.equal(source.code, 0, source.stderr);
    const startMs = Math.round(Number(JSON.parse(source.stdout.toString('utf8')).streams[0].start_time) * 1000);
    assert.equal(startMs, 1228);
    const e = await media(f, shot, 'audio_snippet', 1000, 1600);
    const rec = ledgerOf(f)[e.evidenceId];
    assert.deepEqual([e.startMs, e.endMs, e.durationMs], [startMs, 1600, 372]);
    assert.equal(await probeDuration(path.join(f.dir, f.projectId, rec.path)), .372);
    assert.deepEqual([rec.sourceTimeMs, rec.meta.sourceStartMs, rec.meta.sourceEndMs], [startMs, startMs, 1600]);
    assert.deepEqual((await ackEv(f, [e.evidenceId], range(0, 9000))).records[0].meta.visibleRange, range(startMs, 1600));
    const repeat = await media(f, shot, 'audio_snippet', 1000, 1600);
    assert.deepEqual(repeat, { ...e, state: 'CONFIRMED' });
    const missed = itemOf(await submit(f, [makeItem(shot, 'before-audio-start', 1000, 1200, {
      evidenceIds: [e.evidenceId],
    })]), 'before-audio-start');
    assert.equal(missed.audioVerified, false);
    assert.equal(missed.audioCoverageRatio, 0);
    const oldLedger = ledgerOf(f);
    oldLedger[e.evidenceId].generationVersion = 'ev-3.0';
    f.v.put('evidence-ledger', oldLedger);
    await assert.rejects(() => ackEv(f, [e.evidenceId], range(0, 9000)), /真实捕获范围/);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: explicit revocation beats semantic-index fallback; independent valid evidence retained', async () => {
  const f = await fixture('silent');
  try {
    const { v, silentAsset, silentShot } = f;
    assert.ok(silentAsset);
    const firstBatch = (await executeIntelligence(f.store, f.projectId, 'evidence.batch', {
      shotIds: [silentShot.shotId], tier: 1, model: 'inv-sem', reason: '初次交付',
    })) as Any;
    const first = firstBatch.items[0];
    assert.ok(first.evidenceId);
    assert.equal(first.state, 'DELIVERED');
    const times = first.frames.map((x: Any) => x.timeMs);
    assert.deepEqual(first.capturedRange, range(Math.min(...times), Math.max(...times)));
    const frame = first.frames[0];
    assert.equal(frame.id, first.evidenceId);
    assert.equal(frame.timeMs, 500);
    const firstAck = await ackEv(f, [frame.id], range(0, 9000));
    assert.equal(firstAck.records[0].state, 'CONFIRMED');
    const vision = (await executeIntelligence(f.store, f.projectId, 'vision.submit', {
      taskId: first.taskId,
      shotId: silentShot.shotId,
      description: '仅用于协议回归的合成夹具标记',
      subjects: [],
      actions: [],
      confidence: 0.96,
      uncertain: false,
      evidenceFrameIds: [frame.id],
    })) as Any;
    assert.equal(vision.status, 'confirmed');

    // Historical vision.evidence shortcut still works when nothing was revoked.
    const cached = (await executeIntelligence(f.store, f.projectId, 'vision.evidence', {
      shotId: silentShot.shotId, tier: 1, model: 'inv-sem',
    })) as Any;
    assert.equal(cached.cached, true);
    assert.equal(cached.status, 'confirmed');

    // A separate valid contact sheet at the same 500ms sample must be preserved.
    const independentBatch = (await executeIntelligence(f.store, f.projectId, 'evidence.batch', {
      shotIds: [silentShot.shotId], tier: 1, model: 'inv-sem-independent', reason: '独立同时间证据',
    })) as Any;
    const independent = independentBatch.items[0];
    assert.ok(independent.evidenceId);
    assert.notEqual(independent.evidenceId, first.evidenceId);
    const independentAck = await ackEv(f, [independent.evidenceId], range(0, 9000));
    assert.equal(independentAck.records[0].state, 'CONFIRMED');

    // Batch contract for undefined / empty / whitespace / normal reason.
    const reasonCases: Array<[string, string | undefined]> = [
      ['inv-batch-1', undefined],
      ['inv-batch-2', ''],
      ['inv-batch-3', ' \t  '],
      ['inv-batch-4', '非空正常原因'],
    ];
    for (const [model, reason] of reasonCases) {
      const res = (await executeIntelligence(f.store, f.projectId, 'evidence.batch', {
        shotIds: [silentShot.shotId],
        tier: 1,
        model,
        ...(reason !== undefined ? { reason } : {}),
      })) as Any;
      assert.equal(res.count, 1);
      const item = res.items[0];
      assert.deepEqual(res.deliveredIds, [item.evidenceId]);
      assert.ok(item.evidenceId);
      const rec = ledgerOf(f)[item.evidenceId];
      assert.equal(item.state, rec.state);
      const frameTimes = item.frames.map((x: Any) => x.timeMs);
      assert.deepEqual(item.capturedRange, range(Math.min(...frameTimes), Math.max(...frameTimes)));
    }

    // Revoke the specific semantic frame id; cache shortcut must not mask it.
    const revoked = await ackEv(f, [frame.id], range(0, 9000), { verified: false });
    assert.equal(revoked.records[0].state, 'REVIEWED');
    const uncached = (await executeIntelligence(f.store, f.projectId, 'vision.evidence', {
      shotId: silentShot.shotId, tier: 1, model: 'inv-sem',
    })) as Any;
    assert.notEqual(uncached.cached, true);

    const payload = {
      expectedLibraryRevision: libraryRevision(v),
      idempotencyKey: 'revoked-semantic-key',
      items: [
        makeItem(silentShot, 'revoked-semantic-point', 480, 520, {
          aestheticNote: '协议模拟：已撤销帧不得计入',
        }),
      ],
    };
    const created = (await executeIntelligence(f.store, f.projectId, 'selects.submit', payload)) as Any;
    const item = itemOf(created, 'revoked-semantic-point');
    assert.ok(!item.evidenceIds.includes(frame.id), 'revoked frame id must not be filled into evidenceIds');
    assert.ok(item.evidenceIds.includes(independent.evidenceId), 'independent valid same-time evidence must remain');
    assert.equal(item.visualSampledFrames, 1);
    assert.equal(item.verificationState, 'SAMPLED');
    notesOff(item);

    const read = await getSelects(f);
    const readItem = itemOf(read, 'revoked-semantic-point');
    assert.ok(!readItem.evidenceIds.includes(frame.id));
    assert.ok(readItem.evidenceIds.includes(independent.evidenceId));
    assert.equal(readItem.visualSampledFrames, 1);
    assert.equal(readItem.verificationState, 'SAMPLED');
    const beforeReplay = fileSnap(selectsFiles(f));
    const replay = (await executeIntelligence(f.store, f.projectId, 'selects.submit', payload)) as Any;
    assert.equal(replay.duplicate, true);
    const replayItem = itemOf(replay, 'revoked-semantic-point');
    assert.ok(!replayItem.evidenceIds.includes(frame.id));
    assert.equal(replayItem.visualSampledFrames, 1);
    assert.equal(replayItem.verificationState, 'SAMPLED');
    assert.deepEqual(fileSnap(selectsFiles(f)), beforeReplay);

    // Explicitly citing the revoked evidence must still be rejected.
    await assert.rejects(
      () =>
        submit(f, [
          makeItem(silentShot, 'explicit-revoked-point', 480, 520, {
            evidenceIds: [frame.id],
          }),
        ]),
      /必须先通过 evidence\.ack 确认|状态为 REVIEWED/,
    );

    // Once the independent basis is revoked too, verify the state actually drops (not hard-coded).
    await ackEv(f, [independent.evidenceId], range(0, 9000), { verified: false });
    const afterAll = itemOf(
      await submit(f, [
        makeItem(silentShot, 'revoked-semantic-point', 480, 520, {
          aestheticNote: '协议模拟：无有效依据',
        }),
      ]),
      'revoked-semantic-point',
    );
    assert.equal(afterAll.verificationState, 'UNVERIFIED');
    assert.equal(afterAll.visualSampledFrames, 0);
    assert.equal(afterAll.visualCoverageRatio, 0);
    assert.ok(!afterAll.evidenceIds.includes(frame.id));
    assert.ok(!afterAll.evidenceIds.includes(independent.evidenceId));
    assert.equal(afterAll.aestheticNote, undefined);
    assert.ok(silentAsset.assetId);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: confirmed ack narrowing permanently invalidates notes; widening cannot revive; independent basis survives', async () => {
  const f = await fixture('silent');
  try {
    const { v, silentShot } = f;
    const lib = libraryRevision(v);
    const motion = await media(f, silentShot, 'motion_clip', 7750, 8450);
    assert.deepEqual([motion.startMs, motion.endMs, motion.durationMs], [7750, 8450, 700]);
    const ack = await ackEv(f, [motion.evidenceId], range(0, 9000));
    assert.deepEqual(ack.records[0].meta.visibleRange, range(7750, 8450));
    const initial = await getSelects(f);
    const req = {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: initial.selectsRevision,
      idempotencyKey: 'narrow-note-key',
      items: [
        makeItem(silentShot, 'narrowed-ack', 7750, 8450, {
          evidenceIds: [motion.evidenceId],
          aestheticNote: '协议模拟：色彩干净',
          semanticNote: '协议模拟：人物入镜',
          verified: true,
        }),
      ],
    };
    const created = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    const prior = itemOf(created, 'narrowed-ack');
    assert.equal(prior.verificationState, 'VERIFIED');
    assert.equal(prior.aestheticNote, '协议模拟：色彩干净');
    assert.equal(prior.semanticNote, '协议模拟：人物入镜');

    const human1 = (await updateSelectByHuman(v, {
      selectId: 'narrowed-ack',
      expectedSelectsRevision: created.selectsRevision,
      humanDecision: 'keep',
      humanNote: '人工保留-缩窄对照',
    })) as Any;
    assert.equal(human1.item.aestheticNote, '协议模拟：色彩干净');
    assert.equal(human1.item.humanDecision, 'keep');
    assert.equal(human1.item.humanLocked, true);

    const revBeforeNarrow = (await getSelects(f)).selectsRevision;
    // Same evidence stays CONFIRMED but its acknowledged captured window narrows.
    const narrowAck = await ackEv(f, [motion.evidenceId], range(7800, 8130));
    assert.equal(narrowAck.records[0].state, 'CONFIRMED');
    assert.deepEqual(narrowAck.records[0].meta.visibleRange, range(7800, 8130));
    const narrowed = await getSelects(f);
    assert.notEqual(narrowed.selectsRevision, revBeforeNarrow);
    const narrowedItem = itemOf(narrowed, 'narrowed-ack');
    assert.notEqual(narrowedItem.verificationState, 'VERIFIED');
    assert.equal(narrowedItem.aestheticVerified, false);
    notesOff(narrowedItem);
    assert.equal(narrowedItem.humanNote, '人工保留-缩窄对照');
    assert.equal(narrowedItem.humanDecision, 'keep');
    assert.equal(narrowedItem.humanLocked, true);
    const storedNarrow = manifestOf(f).items.find((i: Any) => i.selectId === 'narrowed-ack');
    notesOff(storedNarrow);

    // Original idempotency replay is read-only and projects current state without notes.
    const beforeReplay = fileSnap(selectsFiles(f));
    const replay = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    assert.equal(replay.duplicate, true);
    assert.equal(replay.staleSnapshot, true);
    assert.equal(replay.selectsRevision, narrowed.selectsRevision);
    assert.deepEqual(replay.summary, narrowed.summary);
    const replayItem = itemOf(replay, 'narrowed-ack');
    notesOff(replayItem);
    assert.equal(replayItem.humanNote, '人工保留-缩窄对照');
    assert.deepEqual(fileSnap(selectsFiles(f)), beforeReplay);

    // Human entry still returns no resurrected notes and preserves human fields.
    const human2 = (await updateSelectByHuman(v, {
      selectId: 'narrowed-ack',
      expectedSelectsRevision: narrowed.selectsRevision,
      humanDecision: 'keep',
      humanNote: '人工保留-缩窄对照',
    })) as Any;
    notesOff(human2.item);
    assert.equal(human2.item.humanNote, '人工保留-缩窄对照');
    assert.equal(human2.item.humanLocked, true);

    // Widening restores coverage/verification but never the invalidated old notes.
    const afterHumanRev = human2.selectsRevision;
    const wideAck = await ackEv(f, [motion.evidenceId], range(7750, 8450));
    assert.equal(wideAck.records[0].state, 'CONFIRMED');
    assert.deepEqual(wideAck.records[0].meta.visibleRange, range(7750, 8450));
    const widened = await getSelects(f);
    const widenedItem = itemOf(widened, 'narrowed-ack');
    assert.equal(widenedItem.verificationState, 'VERIFIED');
    assert.equal(widenedItem.visualCoverageRatio, 1);
    assert.equal(widenedItem.aestheticVerified, true);
    notesOff(widenedItem);
    assert.equal(widenedItem.humanNote, '人工保留-缩窄对照');
    assert.equal(widenedItem.humanDecision, 'keep');
    const beforeReplay2 = fileSnap(selectsFiles(f));
    const replay2 = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    assert.equal(replay2.duplicate, true);
    const replayItem2 = itemOf(replay2, 'narrowed-ack');
    notesOff(replayItem2);
    assert.equal(replay2.selectsRevision, widened.selectsRevision);
    assert.deepEqual(fileSnap(selectsFiles(f)), beforeReplay2);

    // Independent complete basis: narrowing one of two full-coverage evidences must not clear notes.
    const a = await media(f, silentShot, 'motion_clip', 6500, 7100);
    const b = await media(f, silentShot, 'motion_clip', 6500, 7150);
    await ackEv(f, [a.evidenceId, b.evidenceId], range(0, 9000));
    const dual = itemOf(
      await submit(f, [
        makeItem(silentShot, 'dual-basis', 6500, 7100, {
          evidenceIds: [a.evidenceId, b.evidenceId],
          aestheticNote: '双依据审美',
          semanticNote: '双依据语义',
          verified: true,
        }),
      ]),
      'dual-basis',
    );
    assert.equal(dual.verificationState, 'VERIFIED');
    assert.equal(dual.aestheticNote, '双依据审美');
    await ackEv(f, [a.evidenceId], range(6600, 6800));
    const stillDual = itemOf(await getSelects(f), 'dual-basis');
    assert.equal(stillDual.verificationState, 'VERIFIED');
    assert.equal(stillDual.aestheticNote, '双依据审美');
    assert.equal(stillDual.semanticNote, '双依据语义');
    // Narrowing the remaining basis too does invalidate the notes.
    await ackEv(f, [b.evidenceId], range(6600, 6800));
    const dropped = itemOf(await getSelects(f), 'dual-basis');
    assert.notEqual(dropped.verificationState, 'VERIFIED');
    notesOff(dropped);
    const storedDual = manifestOf(f).items.find((i: Any) => i.selectId === 'dual-basis');
    notesOff(storedDual);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: source byte replacement and restoration cannot revive old notes; resubmission works', async () => {
  const f = await fixture('silent');
  try {
    const { v, silentFile, silentShot } = f;
    const lib = libraryRevision(v);
    const motion = await media(f, silentShot, 'motion_clip', 6500, 7100);
    const ack = await ackEv(f, [motion.evidenceId], range(0, 9000));
    assert.deepEqual(ack.records[0].meta.visibleRange, range(6500, 7100));
    const initial = await getSelects(f);
    const req = {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: initial.selectsRevision,
      idempotencyKey: 'source-live-key',
      items: [
        makeItem(silentShot, 'src-note', 6500, 7100, {
          evidenceIds: [motion.evidenceId],
          aestheticNote: '协议模拟：色彩干净',
          semanticNote: '协议模拟：人物入镜',
          verified: true,
        }),
        makeItem(silentShot, 'src-human', 6600, 7050, {
          evidenceIds: [motion.evidenceId],
          aestheticNote: '协议模拟：旧审美',
          semanticNote: '协议模拟：旧语义',
          verified: true,
        }),
      ],
    };
    const created = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    assert.equal(itemOf(created, 'src-note').verificationState, 'VERIFIED');
    assert.equal(itemOf(created, 'src-human').aestheticNote, '协议模拟：旧审美');

    const originalBytes = fs.readFileSync(silentFile);
    try {
      fs.appendFileSync(silentFile, Buffer.from('QA synthesized replacement bytes'));
      const stale = await getSelects(f);
      for (const id of ['src-note', 'src-human']) {
        const it = itemOf(stale, id);
        assert.equal(it.stale, true);
        assert.equal(it.validity, 'invalidated_source_changed');
        assert.equal(it.verificationState, 'UNVERIFIED');
        notesOff(it);
      }
      assert.ok(stale.summary.stale >= 2);
      const revBeforeReplay = stale.selectsRevision;
      const filesBeforeReplay = fileSnap(selectsFiles(f));
      const replayStale = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
      assert.equal(replayStale.duplicate, true);
      assert.equal(replayStale.staleSnapshot, true);
      assert.equal(replayStale.selectsRevision, revBeforeReplay);
      assert.deepEqual(replayStale.summary, stale.summary);
      notesOff(itemOf(replayStale, 'src-note'));
      notesOff(itemOf(replayStale, 'src-human'));
      assert.deepEqual(fileSnap(selectsFiles(f)), filesBeforeReplay);
    } finally {
      fs.writeFileSync(silentFile, originalBytes);
    }

    // Bytes are restored: coverage/verification can recover, but old notes stay invalidated.
    const restored = await getSelects(f);
    for (const id of ['src-note', 'src-human']) {
      const it = itemOf(restored, id);
      assert.equal(it.stale, false);
      assert.equal(it.validity, 'valid');
      assert.equal(it.verificationState, 'VERIFIED');
      notesOff(it);
    }
    const revRestored = restored.selectsRevision;
    const filesRestored = fileSnap(selectsFiles(f));
    const replayRestored = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    assert.equal(replayRestored.duplicate, true);
    assert.equal(replayRestored.staleSnapshot, true);
    assert.equal(replayRestored.selectsRevision, revRestored);
    assert.deepEqual(replayRestored.summary, restored.summary);
    notesOff(itemOf(replayRestored, 'src-note'));
    notesOff(itemOf(replayRestored, 'src-human'));
    assert.deepEqual(fileSnap(selectsFiles(f)), filesRestored);

    // Human write/return path must not revive old notes and must keep humanNote/decision/lock.
    const human = (await updateSelectByHuman(v, {
      selectId: 'src-human',
      expectedSelectsRevision: restored.selectsRevision,
      humanDecision: 'keep',
      humanNote: '人工保留-源恢复',
    })) as Any;
    notesOff(human.item);
    assert.equal(human.item.humanNote, '人工保留-源恢复');
    assert.equal(human.item.humanDecision, 'keep');
    assert.equal(human.item.humanLocked, true);
    const afterHuman = await getSelects(f);
    notesOff(itemOf(afterHuman, 'src-human'));
    assert.equal(itemOf(afterHuman, 'src-human').humanNote, '人工保留-源恢复');
    notesOff(manifestOf(f).items.find((i: Any) => i.selectId === 'src-human'));

    // Explicitly resubmitting new notes after re-valid coverage is accepted (distinct from old notes).
    const resubmit = (await executeIntelligence(f.store, f.projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: afterHuman.selectsRevision,
      idempotencyKey: 'source-live-resubmit-key',
      items: [
        makeItem(silentShot, 'src-note', 6500, 7100, {
          evidenceIds: [motion.evidenceId],
          aestheticNote: '重新提交审美',
          semanticNote: '重新提交语义',
          verified: true,
        }),
      ],
    })) as Any;
    const fresh = itemOf(resubmit, 'src-note');
    assert.equal(fresh.verificationState, 'VERIFIED');
    assert.equal(fresh.aestheticNote, '重新提交审美');
    assert.equal(fresh.semanticNote, '重新提交语义');
    const freshRead = itemOf(await getSelects(f), 'src-note');
    assert.equal(freshRead.aestheticNote, '重新提交审美');
    assert.equal(freshRead.semanticNote, '重新提交语义');
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: full A/V verified, partial modality rejected, revocation clears notes in get/replay/human and re-ack never revives', async () => {
  const f = await fixture('av');
  try {
    const { v, avShot } = f;
    const lib = libraryRevision(v);
    const motion = await media(f, avShot, 'motion_clip', 1150, 2030);
    const audio = await media(f, avShot, 'audio_snippet', 1150, 2030);
    assert.deepEqual([motion.startMs, motion.endMs], [1150, 2030]);
    assert.deepEqual([audio.startMs, audio.endMs], [1150, 2030]);
    const initialAck = await ackEv(f, [motion.evidenceId, audio.evidenceId], range(0, 9000));
    for (const rec of initialAck.records) assert.deepEqual(rec.meta.visibleRange, range(1150, 2030));

    // Visual-only evidence on an asset with an audio track must not become VERIFIED.
    const onlyVisual = itemOf(
      await submit(f, [
        makeItem(avShot, 'av-only-visual', 1200, 2000, {
          evidenceIds: [motion.evidenceId],
          aestheticNote: '协议模拟：仅视觉不得通过',
          verified: true,
        }),
      ]),
      'av-only-visual',
    );
    assert.equal(onlyVisual.visualVerified, true);
    assert.equal(onlyVisual.audioVerified, false);
    assert.notEqual(onlyVisual.verificationState, 'VERIFIED');
    assert.equal(onlyVisual.aestheticVerified, false);
    assert.equal(onlyVisual.aestheticNote, undefined);

    const req = {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: (await getSelects(f)).selectsRevision,
      idempotencyKey: 'av-verified-key',
      items: [
        makeItem(avShot, 'av-verified', 1150, 2030, {
          evidenceIds: [motion.evidenceId, audio.evidenceId],
          aestheticNote: '协议模拟：色彩干净',
          semanticNote: '协议模拟：人物入镜',
          verified: true,
        }),
      ],
    };
    const created = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    const verified = itemOf(created, 'av-verified');
    assert.equal(verified.verificationState, 'VERIFIED');
    assert.equal(verified.visualVerified, true);
    assert.equal(verified.audioVerified, true);
    assert.equal(verified.aestheticNote, '协议模拟：色彩干净');
    assert.equal(verified.semanticNote, '协议模拟：人物入镜');

    const human1 = (await updateSelectByHuman(v, {
      selectId: 'av-verified',
      expectedSelectsRevision: created.selectsRevision,
      humanDecision: 'keep',
      humanNote: '人工保留-AV',
    })) as Any;
    assert.equal(human1.item.aestheticNote, '协议模拟：色彩干净');
    assert.equal(human1.item.humanNote, '人工保留-AV');

    // Revoke visual -> REVIEWED; get/replay/human all drop notes, human fields stay.
    const revVisual = await ackEv(f, [motion.evidenceId], range(1150, 2030), { verified: false });
    assert.equal(revVisual.records[0].state, 'REVIEWED');
    const afterVisual = await getSelects(f);
    const vItem = itemOf(afterVisual, 'av-verified');
    assert.notEqual(vItem.verificationState, 'VERIFIED');
    assert.equal(vItem.visualVerified, false);
    assert.equal(vItem.audioVerified, true);
    notesOff(vItem);
    assert.equal(vItem.humanNote, '人工保留-AV');
    assert.equal(vItem.humanDecision, 'keep');
    assert.equal(vItem.humanLocked, true);
    const replayVisual = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    assert.equal(replayVisual.duplicate, true);
    assert.deepEqual(replayVisual.summary, afterVisual.summary);
    notesOff(itemOf(replayVisual, 'av-verified'));
    const human2 = (await updateSelectByHuman(v, {
      selectId: 'av-verified',
      expectedSelectsRevision: afterVisual.selectsRevision,
      humanDecision: 'keep',
    })) as Any;
    notesOff(human2.item);
    assert.equal(human2.item.humanNote, '人工保留-AV');
    assert.equal(human2.item.humanDecision, 'keep');
    assert.equal(human2.item.humanLocked, true);

    // Re-confirming the same evidence id must not revive invalidated notes.
    await ackEv(f, [motion.evidenceId], range(1150, 2030));
    const reacked = await getSelects(f);
    const rItem = itemOf(reacked, 'av-verified');
    assert.equal(rItem.verificationState, 'VERIFIED');
    notesOff(rItem);
    assert.equal(rItem.humanNote, '人工保留-AV');
    const replayReacked = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    notesOff(itemOf(replayReacked, 'av-verified'));

    // Revoke audio as UNVERIFIED; notes remain gone, human fields preserved.
    const revAudio = await ackEv(f, [audio.evidenceId], range(1150, 2030), {
      verified: false,
      uncertain: true,
    });
    assert.equal(revAudio.records[0].state, 'UNVERIFIED');
    const afterAudio = await getSelects(f);
    const aItem = itemOf(afterAudio, 'av-verified');
    assert.equal(aItem.verificationState, 'UNVERIFIED');
    assert.equal(aItem.visualVerified, true);
    assert.equal(aItem.audioVerified, false);
    notesOff(aItem);
    assert.equal(aItem.humanNote, '人工保留-AV');
    assert.equal(aItem.humanDecision, 'keep');
    assert.equal(aItem.humanLocked, true);
    const replayAudio = (await executeIntelligence(f.store, f.projectId, 'selects.submit', req)) as Any;
    notesOff(itemOf(replayAudio, 'av-verified'));

    await ackEv(f, [audio.evidenceId], range(1150, 2030));
    const finalItem = itemOf(await getSelects(f), 'av-verified');
    assert.equal(finalItem.verificationState, 'VERIFIED');
    notesOff(finalItem);
    assert.equal(finalItem.humanNote, '人工保留-AV');
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: legacy mixed protection is losslessly retained while active projection stays intersected', async () => {
  const f = await fixture('silent');
  try {
    const { v, silentAsset, silentShot } = f;
    assert.ok(silentAsset);
    await executeIntelligence(f.store, f.projectId, 'transcript.import', {
      assetId: silentAsset.assetId,
      source: 'manual',
      raw: [
        { startMs: 300, endMs: 690, text: '旧对白合成标记' },
        { startMs: 7570, endMs: 7810, text: '新对白合成标记' },
      ],
    });
    await submit(f, [makeItem(silentShot, 'legacy-roundtrip', 1200, 1740, { eventGroup: '旧记录' })]);
    const left = range(1320, 1610);
    const right = range(4570, 4920);
    const doc = JSON.parse(fs.readFileSync(v.file('selects/manifest'), 'utf8')) as Any;
    const seeded = doc.items.find((i: Any) => i.selectId === 'legacy-roundtrip');
    delete seeded.explicitProtectedRanges;
    delete seeded.legacyProtectedRanges;
    delete seeded.legacyProtectedCandidates;
    delete seeded.protectionAmbiguity;
    seeded.protectedRanges = [left, right];
    seeded.humanNote = '旧范围来源缺失；左侧在本夹具代表人工保护';
    v.put('selects/manifest', doc);

    const before = await getSelects(f);
    const beforeItem = itemOf(before, 'legacy-roundtrip');
    assert.deepEqual(beforeItem.protectedRanges, [left, right]);
    assert.match(String(beforeItem.protectionAmbiguity), /来源|混合|歧义|无法区分/);

    // Move to the right range: active projection only intersects, but raw candidates stay intact.
    const movedRes = (await updateSelectByHuman(v, {
      selectId: 'legacy-roundtrip',
      expectedSelectsRevision: before.selectsRevision,
      startMs: 4510,
      endMs: 4860,
    })) as Any;
    const moved = movedRes.item;
    assert.deepEqual(moved.protectedRanges, [right], 'active projection must keep only intersecting legacy range');
    assert.deepEqual(moved.legacyProtectedRanges, [right]);
    assert.deepEqual(moved.legacyProtectedCandidates, [left, right], 'full legacy candidates must be preserved losslessly');
    assert.deepEqual(moved.explicitProtectedRanges, [], 'ambiguous legacy ranges must not be promoted to explicit');
    assert.match(String(moved.protectionAmbiguity), /来源|混合|歧义|无法区分/);

    // Move back: the earlier candidate must become recoverable/re-activatable, never erased.
    const returnedRes = (await updateSelectByHuman(v, {
      selectId: 'legacy-roundtrip',
      expectedSelectsRevision: movedRes.selectsRevision,
      startMs: 1200,
      endMs: 1740,
    })) as Any;
    const returned = returnedRes.item;
    assert.ok(
      returned.protectedRanges.some((r: Any) => r.startMs === left.startMs && r.endMs === left.endMs),
      'active protection for the original range must be recoverable after moving back',
    );
    assert.ok(!returned.protectedRanges.some((r: Any) => r.startMs === right.startMs && r.endMs === right.endMs));
    assert.deepEqual(returned.legacyProtectedRanges, [left]);
    assert.deepEqual(returned.legacyProtectedCandidates, [left, right]);
    assert.deepEqual(returned.explicitProtectedRanges, []);
    assert.match(String(returned.protectionAmbiguity), /来源|混合|歧义|无法区分/);
    const storedReturned = manifestOf(f).items.find((i: Any) => i.selectId === 'legacy-roundtrip');
    assert.deepEqual(storedReturned.legacyProtectedCandidates, [left, right]);
    assert.ok(storedReturned.protectedRanges.some((r: Any) => r.startMs === left.startMs));

    // Note-only / regroup change must not clear unresolved raw candidates.
    const noteOnly = (await updateSelectByHuman(v, {
      selectId: 'legacy-roundtrip',
      expectedSelectsRevision: returnedRes.selectsRevision,
      humanNote: '仅改人工备注',
      eventGroup: '组名变更',
    })) as Any;
    assert.deepEqual(noteOnly.item.legacyProtectedCandidates, [left, right]);
    assert.ok(noteOnly.item.protectedRanges.some((r: Any) => r.startMs === left.startMs));
    assert.match(String(noteOnly.item.protectionAmbiguity), /来源|混合|歧义|无法区分/);

    // Same-range AI resubmit must keep the raw legacy candidates and ambiguity.
    const resub = itemOf(
      await submit(f, [
        makeItem(silentShot, 'legacy-roundtrip', 1200, 1740, { eventGroup: 'AI 同范围重提' }),
      ]),
      'legacy-roundtrip',
    );
    assert.deepEqual(resub.legacyProtectedCandidates, [left, right]);
    assert.deepEqual(resub.legacyProtectedRanges, [left]);
    assert.ok(resub.protectedRanges.some((r: Any) => r.startMs === left.startMs));
    assert.ok(!resub.protectedRanges.some((r: Any) => r.startMs === right.startMs));
    assert.deepEqual(resub.explicitProtectedRanges, []);
    assert.match(String(resub.protectionAmbiguity), /来源|混合|歧义|无法区分/);
    // 单独种入未锁定的旧项目，确保真正执行 AI 写入，不被上一用例的人工锁短路。
    const left2 = range(1980, 2020);
    const explicit = range(2200, 2250);
    const input = makeItem(silentShot, 'legacy-ai-explicit', 1970, 2090);
    await submit(f, [input]);
    const older = manifestOf(f);
    const olderItem = older.items.find((i: Any) => i.selectId === 'legacy-ai-explicit');
    delete olderItem.explicitProtectedRanges;
    olderItem.protectedRanges = [left2, right];
    v.put('selects/manifest', older);
    const augmented = itemOf(await submit(f, [{ ...input, protectedRanges: [explicit] }]), 'legacy-ai-explicit');
    assert.deepEqual(augmented.protectedRanges, [explicit, left2]);
    assert.deepEqual(augmented.explicitProtectedRanges, [explicit]);
    assert.deepEqual(augmented.legacyProtectedRanges, [left2]);
    assert.deepEqual(augmented.legacyProtectedCandidates, [left2, right]);
    assert.ok(augmented.protectionAmbiguity);
    assert.deepEqual(manifestOf(f).items.find((i: Any) => i.selectId === 'legacy-ai-explicit').legacyProtectedCandidates, [left2, right]);

    // Modern explicit ranges survive human moves; old derived dialogue does not stick; ambience rebuilds.
    const modern = await submit(f, [
      makeItem(silentShot, 'modern-explicit', 390, 610, {
        protectDialogue: true,
        protectedRanges: [range(4870, 4980)],
      }),
      makeItem(silentShot, 'modern-ambience', 2680, 2850, { protectAmbience: true }),
    ]);
    const m1 = itemOf(modern, 'modern-explicit');
    assert.deepEqual(m1.explicitProtectedRanges, [range(4870, 4980)]);
    assert.ok(m1.protectedRanges.some((r: Any) => r.startMs === 4870 && r.endMs === 4980));
    assert.ok(m1.protectedRanges.some((r: Any) => r.startMs === 300 && r.endMs === 690));
    const m1Move = (await updateSelectByHuman(v, {
      selectId: 'modern-explicit',
      expectedSelectsRevision: (await getSelects(f)).selectsRevision,
      startMs: 7490,
      endMs: 7990,
    })) as Any;
    assert.deepEqual(m1Move.item.explicitProtectedRanges, [range(4870, 4980)]);
    assert.ok(m1Move.item.protectedRanges.some((r: Any) => r.startMs === 4870 && r.endMs === 4980));
    assert.ok(m1Move.item.protectedRanges.some((r: Any) => r.startMs === 7570 && r.endMs === 7810));
    assert.ok(!m1Move.item.protectedRanges.some((r: Any) => r.startMs === 300 && r.endMs === 690));
    const amb1 = itemOf(await getSelects(f), 'modern-ambience');
    assert.deepEqual(amb1.protectedRanges, [range(2680, 2850)]);
    const ambMove = (await updateSelectByHuman(v, {
      selectId: 'modern-ambience',
      expectedSelectsRevision: (await getSelects(f)).selectsRevision,
      startMs: 5400,
      endMs: 5880,
      padBeforeMs: 90,
      padAfterMs: 120,
    })) as Any;
    assert.deepEqual(ambMove.item.protectedRanges, [range(5310, 6000)]);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A invariants: explicit selectId never rebinds even with replace:true; human locks and identity survive', async () => {
  const f = await fixture('both');
  try {
    const { v, silentShot, avShot } = f;
    const lib = libraryRevision(v);
    await submit(f, [
      makeItem(silentShot, 'identity-core', 480, 720, { eventGroup: '初始组' }),
      makeItem(silentShot, 'unrelated-item', 3000, 3300, { eventGroup: '初始组' }),
    ]);
    const snap0 = await getSelects(f);
    const rev0 = snap0.selectsRevision;
    const files0 = fileSnap(selectsFiles(f));

    // Normal mode rejects different asset / different range without writing.
    await assert.rejects(
      () => submit(f, [makeItem(avShot, 'identity-core', 580, 860)]),
      /身份冲突/,
    );
    await assert.rejects(
      () => submit(f, [makeItem(silentShot, 'identity-core', 490, 720)]),
      /身份冲突/,
    );
    assert.deepEqual(fileSnap(selectsFiles(f)), files0);
    assert.equal((await getSelects(f)).selectsRevision, rev0);

    // replace:true must also reject explicit ID rebind to another asset with correct revisions.
    await assert.rejects(
      () =>
        submit(f, [makeItem(avShot, 'identity-core', 580, 860)], {
          replace: true,
          expectedSelectsRevision: rev0,
        }),
      /身份冲突/,
    );
    const afterRebind = await getSelects(f);
    assert.equal(afterRebind.selectsRevision, rev0);
    assert.deepEqual(itemOf(afterRebind, 'identity-core'), itemOf(snap0, 'identity-core'));
    assert.deepEqual(fileSnap(selectsFiles(f)), files0);

    // 原始显式别名也必须唯一，不能靠同范围归并绕过整批重复 ID 检查。
    for (const replace of [false, true]) {
      await assert.rejects(() => submit(f, [
        makeItem(silentShot, 'repeated-alias', 480, 720),
        makeItem(avShot, 'repeated-alias', 580, 860),
      ], { replace, expectedSelectsRevision: rev0, idempotencyKey: 'alias-guard' }), /同一批次存在重复 selectId/);
      assert.deepEqual(fileSnap(selectsFiles(f)), files0);
      assert.deepEqual(await getSelects(f), snap0);
    }

    // replace:true with a conflicting item rejects the whole batch atomically (incl. idempotency).
    await assert.rejects(
      () =>
        submit(
          f,
          [
            makeItem(silentShot, 'identity-new', 7000, 7200),
            makeItem(silentShot, 'identity-core', 500, 750),
          ],
          { replace: true, expectedSelectsRevision: rev0, idempotencyKey: 'atomic-replace-key' },
        ),
      /身份冲突/,
    );
    const afterAtomic = await getSelects(f);
    assert.equal(afterAtomic.selectsRevision, rev0);
    assert.ok(!afterAtomic.items.some((i: Any) => i.selectId === 'identity-new'));
    assert.deepEqual(fileSnap(selectsFiles(f)), files0);

    // Legitimate full replace with a new ID for a new range.
    const replaced = await submit(f, [makeItem(silentShot, 'replace-new', 5400, 5700, { eventGroup: '新组' })], {
      replace: true,
      expectedSelectsRevision: rev0,
      expectedLibraryRevision: lib,
    });
    assert.deepEqual(replaced.submittedIds, ['replace-new']);
    const afterReplace = await getSelects(f);
    assert.deepEqual(afterReplace.items.map((i: Any) => i.selectId), ['replace-new']);
    assert.deepEqual([itemOf(afterReplace, 'replace-new').startMs, itemOf(afterReplace, 'replace-new').endMs], [5400, 5700]);

    // Same asset/version/range rename/regroup reuses old ID and never duplicates.
    const renamed = await submit(f, [
      makeItem(silentShot, 'alias-attempt', 5400, 5700, { eventGroup: '改名分组' }),
    ]);
    assert.deepEqual(renamed.submittedIds, ['replace-new']);
    assert.equal(itemOf(renamed, 'replace-new').eventGroup, '改名分组');
    const afterRename = await getSelects(f);
    assert.equal(afterRename.items.length, 1);
    assert.equal(afterRename.items[0].selectId, 'replace-new');

    // Human keep/exclude/reset must persist across restart, and original idempotency IDs remain.
    const currentRev = afterRename.selectsRevision;
    const trioReq = {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: currentRev,
      idempotencyKey: 'human-trio-key',
      items: [
        makeItem(silentShot, 'human-kept', 6100, 6400, { eventGroup: '人工组' }),
        makeItem(silentShot, 'human-excluded', 6500, 6800, { eventGroup: '人工组' }),
        makeItem(silentShot, 'human-reset', 6900, 7200, { eventGroup: '人工组' }),
      ],
    };
    const trio = (await executeIntelligence(f.store, f.projectId, 'selects.submit', trioReq)) as Any;
    assert.deepEqual(trio.submittedIds, ['human-kept', 'human-excluded', 'human-reset']);
    const hKeep = (await updateSelectByHuman(v, {
      selectId: 'human-kept',
      expectedSelectsRevision: trio.selectsRevision,
      humanDecision: 'keep',
      humanNote: '人工保留',
    })) as Any;
    const hExcl = (await updateSelectByHuman(v, {
      selectId: 'human-excluded',
      expectedSelectsRevision: hKeep.selectsRevision,
      humanDecision: 'exclude',
      humanNote: '人工排除',
    })) as Any;
    const hReset1 = (await updateSelectByHuman(v, {
      selectId: 'human-reset',
      expectedSelectsRevision: hExcl.selectsRevision,
      humanDecision: 'exclude',
      humanNote: '人工重置前',
    })) as Any;
    await updateSelectByHuman(v, {
      selectId: 'human-reset',
      expectedSelectsRevision: hReset1.selectsRevision,
      humanDecision: 'unset',
      unlock: true,
    });

    f.store.closeAllWatchers();
    const restarted = new ProjectStore(f.dir);
    try {
      const restored = (await executeIntelligence(restarted, f.projectId, 'selects.get', {})) as Any;
      const rv = new Vault(restarted, f.projectId);
      for (const [id, decision, note, locked] of [
        ['human-kept', 'keep', '人工保留', true],
        ['human-excluded', 'exclude', '人工排除', true],
        ['human-reset', 'unset', '人工重置前', false],
      ] as const) {
        const it = itemOf(restored, id);
        assert.deepEqual([it.humanDecision, it.humanNote, it.humanLocked], [decision, note, locked]);
      }
      const filesBeforeReplay = fileSnap(selectsFiles(f));
      const replayHuman = (await executeIntelligence(restarted, f.projectId, 'selects.submit', trioReq)) as Any;
      assert.equal(replayHuman.duplicate, true);
      assert.deepEqual(replayHuman.submittedIds, ['human-kept', 'human-excluded', 'human-reset']);
      assert.equal(replayHuman.selectsRevision, restored.selectsRevision);
      assert.deepEqual(replayHuman.summary, restored.summary);
      assert.equal(itemOf(replayHuman, 'human-kept').humanDecision, 'keep');
      assert.equal(itemOf(replayHuman, 'human-excluded').humanDecision, 'exclude');
      assert.equal(itemOf(replayHuman, 'human-reset').humanLocked, false);
      assert.deepEqual(fileSnap(selectsFiles(f)), filesBeforeReplay);

      // AI cannot change human locks even via replace:true + alias IDs; only human ops change locks.
      const aiTrio = (await executeIntelligence(restarted, f.projectId, 'selects.submit', {
        expectedLibraryRevision: libraryRevision(rv),
        replace: true,
        items: [
          makeItem(silentShot, 'ai-keep-alias', 6100, 6400, { eventGroup: 'AI 改名' }),
          makeItem(silentShot, 'ai-exclude-alias', 6500, 6800, { eventGroup: 'AI 改名' }),
          makeItem(silentShot, 'ai-reset', 6900, 7200, { eventGroup: '重置后允许更新' }),
        ],
      })) as Any;
      assert.deepEqual(aiTrio.submittedIds, ['human-kept', 'human-excluded', 'human-reset']);
      assert.ok(!aiTrio.items.some((i: Any) => String(i.selectId).startsWith('ai-')));
      assert.deepEqual(itemOf(aiTrio, 'human-kept'), itemOf(restored, 'human-kept'));
      assert.deepEqual(itemOf(aiTrio, 'human-excluded'), itemOf(restored, 'human-excluded'));
      const resetAfter = itemOf(aiTrio, 'human-reset');
      assert.equal(resetAfter.eventGroup, '重置后允许更新');
      assert.equal(resetAfter.humanDecision, 'unset');
      assert.equal(resetAfter.humanNote, '人工重置前');
      assert.equal(resetAfter.humanLocked, false);
    } finally {
      restarted.closeAllWatchers();
    }
  } finally {
    cleanup(f);
  }
});
