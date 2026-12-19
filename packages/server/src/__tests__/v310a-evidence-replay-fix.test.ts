import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { libraryRevision, startIndex } from '../intelligence/library.js';
import { updateSelectByHuman } from '../intelligence/selects.js';

type AnyRecord = Record<string, any>;

async function fixture(withAudio: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc310a-fix-'));
  const projectId = 'fix';
  const store = new ProjectStore(dir);
  store.createProject({ id: projectId, name: 'VC-310-A 修复回归' });
  const assetsDir = path.join(dir, projectId, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const file = path.join(assetsDir, withAudio ? 'av_fixture.mp4' : 'silent_fixture.mp4');
  const ff = getFfmpegPath();
  if (withAudio) {
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=352x224:r=30:d=9',
      '-f', 'lavfi', '-i', 'sine=frequency=581:sample_rate=48000:d=9',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:a', 'aac', '-shortest',
      file,
    ]);
  } else {
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=352x224:r=30:d=9',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-an',
      file,
    ]);
  }
  const v = new Vault(store, projectId);
  await startIndex(v, undefined, true);
  const assets = (await executeIntelligence(store, projectId, 'library.assets', { limit: 50 })) as {
    rows: Array<{ assetId: string; sourcePath: string; durationMs: number }>;
  };
  const asset = assets.rows.find((r) => r.sourcePath.endsWith(path.basename(file)))!;
  assert.ok(asset, 'fixture asset must be indexed');
  const shots = (await executeIntelligence(store, projectId, 'shots.list', { limit: 100 })) as {
    rows: Array<{ shotId: string; assetId: string; startMs: number; endMs: number }>;
  };
  const shot = shots.rows.find((s) => s.assetId === asset.assetId)!;
  assert.ok(shot, 'fixture shot must exist');
  assert.equal(shot.startMs, 0);
  assert.equal(shot.endMs, 9000);
  return { dir, store, projectId, v, asset, shot, file };
}

function cleanup(f: { store: ProjectStore; dir: string }) {
  f.store.closeAllWatchers();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

test('VC-310-A fix: frame_sequence samples only count real sample times; hit=SAMPLED, miss=UNVERIFIED, no passing note', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, v, asset, shot } = f;
    const lib = libraryRevision(v);
    const seq = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'frame_sequence', startMs: 2400, endMs: 3400, fps: 8,
    })) as AnyRecord;
    assert.ok(Array.isArray(seq.sampledTimesMs) && seq.sampledTimesMs.length > 0, 'frame_sequence must record real sample times');
    const ack = (await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: seq.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 8500 } }],
    })) as { records: AnyRecord[] };
    const rec = ack.records[0];
    assert.ok(rec.meta.visibleRange.endMs <= Math.max(...seq.sampledTimesMs));
    const sub = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [
        {
          selectId: 'seq-hit', assetId: asset.assetId, shotId: shot.shotId, startMs: 2400, endMs: 3400,
          evidenceIds: [seq.evidenceId], verified: true, aestheticNote: '模拟：低帧率网格不该允许审美通过',
        },
        {
          selectId: 'seq-miss', assetId: asset.assetId, shotId: shot.shotId, startMs: 5000, endMs: 6000,
          evidenceIds: [seq.evidenceId], aestheticNote: '模拟：未命中样本的区间不该有备注',
        },
      ],
    })) as { items: AnyRecord[]; summary: AnyRecord };
    const hit = sub.items.find((i) => i.selectId === 'seq-hit')!;
    const miss = sub.items.find((i) => i.selectId === 'seq-miss')!;
    assert.equal(hit.verificationState, 'SAMPLED');
    assert.equal(hit.visualVerified, false);
    assert.equal(hit.aestheticVerified, false);
    assert.equal(hit.aestheticNote, undefined, 'sampled frame sequence must not keep a passing aesthetic note');
    assert.equal(hit.visualCoverageRatio, 0, 'frame_sequence must not claim continuous coverage');
    assert.ok(hit.visualSampledFrames >= 1);
    assert.equal(hit.visualInspectionMode, 'frame_sequence');
    assert.match(String(hit.samplingNotice), /不等同于完整/);
    assert.equal(miss.verificationState, 'UNVERIFIED');
    assert.equal(miss.visualSampledFrames, 0);
    assert.equal(miss.aestheticVerified, false);
    assert.equal(miss.aestheticNote, undefined);
    assert.equal(sub.summary.verifiedCount, 0);

    // Simulate a legacy frame_sequence record without reliable sample times: its
    // span must not be turned into fake sample points.
    const ledger = v.get<Record<string, AnyRecord>>('evidence-ledger', {});
    const old = ledger[seq.evidenceId];
    delete old.meta.sampledTimesMs;
    old.meta.sourceStartMs = 2400;
    old.meta.sourceEndMs = 3400;
    v.put('evidence-ledger', ledger);
    const oldSub = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'seq-legacy-span', assetId: asset.assetId, shotId: shot.shotId, startMs: 2400, endMs: 3400,
        evidenceIds: [seq.evidenceId], aestheticNote: '模拟：旧记录不能凭跨度补点',
      }],
    })) as { items: AnyRecord[] };
    const legacy = oldSub.items[0];
    assert.equal(legacy.verificationState, 'UNVERIFIED');
    assert.equal(legacy.visualSampledFrames, 0);
    assert.equal(legacy.visualCoverageRatio, 0);
    assert.equal(legacy.aestheticNote, undefined);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: motion_clip tail request returns actual clamped start consistent with ledger', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, asset, shot } = f;
    const e = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 8720, endMs: 8990,
    })) as AnyRecord;
    assert.equal(e.durationMs, 500);
    assert.equal(e.startMs, 8500, 'returned startMs must be the delivered source start');
    assert.equal(e.requestedStartMs, 8720, 'requested start must be exposed under a distinct field');
    assert.equal(e.endMs, 9000);
    const ack = (await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: e.evidenceId, verified: true, visibleRange: { startMs: 7900, endMs: 9000 } }],
    })) as { records: AnyRecord[] };
    const rec = ack.records[0];
    assert.deepEqual(rec.meta.visibleRange, { startMs: 8500, endMs: 9000 });
    assert.equal(rec.meta.sourceStartMs, 8500);
    assert.equal(rec.meta.sourceEndMs, 9000);
    assert.equal(rec.sourceTimeMs, 8500);
    assert.equal(e.startMs, rec.meta.sourceStartMs);
    // The item itself must still use the selected asset; keep the reference explicit.
    assert.ok(asset.assetId);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: video/audio revocation clears evidence notes, replay/get/human outputs stay honest and notes do not resurrect', async () => {
  const f = await fixture(true);
  try {
    const { store, projectId, v, asset, shot } = f;
    const lib = libraryRevision(v);
    const motion = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 900, endMs: 2900,
    })) as AnyRecord;
    const audio = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'audio_snippet', startMs: 900, endMs: 2900,
    })) as AnyRecord;
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [
        { evidenceId: motion.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 8500 } },
        { evidenceId: audio.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 8500 } },
      ],
    });
    const item = {
      selectId: 'av-note', assetId: asset.assetId, shotId: shot.shotId, startMs: 900, endMs: 2900,
      evidenceIds: [motion.evidenceId, audio.evidenceId], verified: true,
      aestheticNote: '模拟审美备注', semanticNote: '模拟语义备注',
    };
    const payload = { expectedLibraryRevision: lib, idempotencyKey: 'av-note-key', items: [item] };
    const first = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as { items: AnyRecord[] };
    assert.equal(first.items[0].verificationState, 'VERIFIED');
    assert.equal(first.items[0].aestheticNote, '模拟审美备注');

    // Revoke the required visual evidence.
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: motion.evidenceId, verified: false }],
    });
    const afterVisual = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    const vItem = afterVisual.items.find((i: AnyRecord) => i.selectId === 'av-note')!;
    assert.equal(vItem.verificationState, 'UNVERIFIED');
    assert.equal(vItem.visualVerified, false);
    assert.equal(vItem.audioVerified, true);
    assert.equal(vItem.aestheticVerified, false);
    assert.equal(vItem.aestheticNote, undefined, 'revoked visual must clear old aesthetic note');
    assert.equal(vItem.semanticNote, undefined, 'revoked visual must clear old semantic note');
    const replayRevoked = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
    assert.equal(replayRevoked.duplicate, true);
    assert.equal(replayRevoked.items[0].verificationState, 'UNVERIFIED');
    assert.equal(replayRevoked.items[0].aestheticNote, undefined);
    assert.equal(replayRevoked.items[0].semanticNote, undefined);

    // Human entry output must not resurrect notes and must preserve human state.
    const human = (await updateSelectByHuman(v, {
      selectId: 'av-note', expectedSelectsRevision: afterVisual.selectsRevision,
      humanDecision: 'keep', humanNote: '人工保留备注',
    })) as { item: AnyRecord; selectsRevision: string };
    assert.equal(human.item.aestheticNote, undefined);
    assert.equal(human.item.semanticNote, undefined);
    assert.equal(human.item.aestheticVerified, false);
    assert.equal(human.item.humanDecision, 'keep');
    assert.equal(human.item.humanNote, '人工保留备注');
    assert.equal(human.item.humanLocked, true);

    // Re-confirming the same evidence must NOT revive notes that were never resubmitted.
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: motion.evidenceId, verified: true, visibleRange: { startMs: 900, endMs: 2900 } }],
    });
    const revived = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    const rItem = revived.items.find((i: AnyRecord) => i.selectId === 'av-note')!;
    assert.equal(rItem.verificationState, 'VERIFIED');
    assert.equal(rItem.aestheticVerified, true);
    assert.equal(rItem.aestheticNote, undefined, 'invalidated note must not silently come back');
    assert.equal(rItem.semanticNote, undefined, 'invalidated semantic note must not silently come back');
    assert.equal(rItem.humanNote, '人工保留备注');
    assert.equal(rItem.humanDecision, 'keep');
    assert.equal(rItem.humanLocked, true);

    // Revoking the required audio must also downgrade and clear evidence notes.
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: audio.evidenceId, verified: false }],
    });
    const afterAudio = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    const aItem = afterAudio.items.find((i: AnyRecord) => i.selectId === 'av-note')!;
    assert.equal(aItem.verificationState, 'UNVERIFIED');
    assert.equal(aItem.visualVerified, true);
    assert.equal(aItem.audioVerified, false);
    assert.equal(aItem.aestheticVerified, false);
    assert.equal(aItem.aestheticNote, undefined);
    assert.equal(aItem.semanticNote, undefined);
    assert.equal(aItem.humanNote, '人工保留备注');
    assert.equal(aItem.humanDecision, 'keep');
    const replayAudio = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
    assert.equal(replayAudio.duplicate, true);
    assert.equal(replayAudio.items[0].audioVerified, false);
    assert.equal(replayAudio.items[0].aestheticNote, undefined);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: idempotent replay with original expectedSelectsRevision, live summary, stale payload/source handling', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, v, asset, shot, file } = f;
    const lib = libraryRevision(v);
    const initial = (await executeIntelligence(store, projectId, 'selects.get', {})) as { selectsRevision: string };
    const payload = {
      expectedLibraryRevision: lib,
      expectedSelectsRevision: initial.selectsRevision,
      idempotencyKey: 'idem-900',
      items: [{
        selectId: 'idem-900', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 900, endMs: 2900, eventGroup: '初组',
      }],
    };
    const first = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
    assert.equal(first.duplicate, false);
    const rev1 = first.selectsRevision;
    assert.ok(rev1);
    const get1 = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(get1.selectsRevision, rev1);
    assert.equal(get1.summary.total, 1);

    // Identical retry (including the now-stale first expectedSelectsRevision) is a replay, not a second write.
    const retry = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
    assert.equal(retry.duplicate, true);
    assert.equal(retry.selectsRevision, rev1);
    assert.equal(retry.libraryRevision, lib);
    assert.deepEqual(retry.summary, get1.summary);
    assert.deepEqual(retry.items, get1.items.filter((i: AnyRecord) => retry.submittedIds.includes(i.selectId)));
    assert.equal(retry.staleSnapshot, false);
    const get2 = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(get2.selectsRevision, rev1);
    assert.equal(get2.items.length, 1, 'replay must not write a second item');

    await assert.rejects(
      () => executeIntelligence(store, projectId, 'selects.submit', {
        ...payload,
        items: [{ ...payload.items[0], endMs: 3000 }],
      }),
      /载荷不同/,
    );

    // A later regroup/rename updates the current projection; the old replay must not present its old snapshot as current.
    const regroup = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'alias-idem', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 900, endMs: 2900, eventGroup: '新组',
      }],
    })) as AnyRecord;
    assert.equal(regroup.duplicate, false);
    const replayAfterChange = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
    const freshAfterChange = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(replayAfterChange.duplicate, true);
    assert.equal(replayAfterChange.staleSnapshot, true);
    assert.equal(replayAfterChange.selectsRevision, freshAfterChange.selectsRevision);
    assert.equal(replayAfterChange.selectsRevision, regroup.selectsRevision);
    assert.deepEqual(replayAfterChange.summary, freshAfterChange.summary);
    assert.equal(
      replayAfterChange.items.find((i: AnyRecord) => i.selectId === 'idem-900').eventGroup,
      '新组',
    );

    // A stale first write (no existing key) is still rejected.
    await assert.rejects(
      () => executeIntelligence(store, projectId, 'selects.submit', {
        ...payload,
        idempotencyKey: 'fresh-stale-key',
        expectedSelectsRevision: initial.selectsRevision,
      }),
      /精选清单版本冲突/,
    );

    // Source replaced without reindex: replay summary must match selects.get (shared live reconciliation).
    const bytes = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, Buffer.from('fixture-hash-change'));
      const live = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
      assert.ok(live.summary.stale > 0);
      const revisionBeforeReplay = live.selectsRevision;
      const replaySource = (await executeIntelligence(store, projectId, 'selects.submit', payload)) as AnyRecord;
      assert.equal(replaySource.duplicate, true);
      assert.equal(replaySource.staleSnapshot, true);
      assert.deepEqual(replaySource.summary, live.summary, 'replay summary must align with selects.get');
      assert.equal(replaySource.items[0].stale, true);
      assert.equal(replaySource.items[0].validity, 'invalidated_source_changed');
      const afterReplay = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
      assert.equal(afterReplay.selectsRevision, revisionBeforeReplay, 'read-only replay must not change revision');
      assert.equal(afterReplay.summary.stale, live.summary.stale);
    } finally {
      fs.writeFileSync(file, bytes);
    }
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: explicit selectId identity conflict rejected; rename/regroup reuses old id; human decisions preserved', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, v, asset, shot } = f;
    const lib = libraryRevision(v);
    const first = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'explicit-reused', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 5400, endMs: 5660, eventGroup: '原始组',
      }],
    })) as { selectsRevision: string; items: AnyRecord[] };
    const rev1 = first.selectsRevision;
    await assert.rejects(
      () => executeIntelligence(store, projectId, 'selects.submit', {
        expectedLibraryRevision: lib,
        items: [{
          selectId: 'explicit-reused', assetId: asset.assetId, shotId: shot.shotId,
          startMs: 5500, endMs: 5800, eventGroup: '冲突组',
        }],
      }),
      /身份冲突|已存在/,
    );
    const afterReject = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(afterReject.selectsRevision, rev1, 'rejected identity conflict must not change revision');
    const original = afterReject.items.find((i: AnyRecord) => i.selectId === 'explicit-reused')!;
    assert.equal(original.startMs, 5400);
    assert.equal(original.endMs, 5660);
    assert.equal(afterReject.items.length, 1);

    const independent = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'new-range', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 5500, endMs: 5800, eventGroup: '独立组',
      }],
    })) as AnyRecord;
    assert.ok(independent.items.some((i: AnyRecord) => i.selectId === 'new-range' && i.startMs === 5500));
    const independentGet = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(independentGet.items.length, 2);
    assert.ok(independentGet.items.some((i: AnyRecord) => i.selectId === 'new-range' && i.startMs === 5500));

    // Same asset/hash/range renamed/regrouped reuses stable selectId.
    const renamed = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'renamed-attempt', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 5400, endMs: 5660, eventGroup: '改名改组',
      }],
    })) as AnyRecord;
    assert.deepEqual(renamed.submittedIds, ['explicit-reused']);
    assert.equal(renamed.items.length, 1);
    assert.ok(!renamed.items.some((i: AnyRecord) => i.selectId === 'renamed-attempt'));
    assert.equal(renamed.items.find((i: AnyRecord) => i.selectId === 'explicit-reused').eventGroup, '改名改组');
    const renamedGet = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    assert.equal(renamedGet.items.length, 2);

    let snap = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    await updateSelectByHuman(v, {
      selectId: 'explicit-reused', expectedSelectsRevision: snap.selectsRevision,
      humanDecision: 'keep', humanNote: '人工保留原条目',
    });
    snap = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    await updateSelectByHuman(v, {
      selectId: 'new-range', expectedSelectsRevision: snap.selectsRevision,
      humanDecision: 'exclude', humanNote: '人工排除新条目',
    });
    const aiRenamed = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [
        {
          selectId: 'keep-alias', assetId: asset.assetId, shotId: shot.shotId,
          startMs: 5400, endMs: 5660, eventGroup: 'AI 改名保留',
        },
        {
          selectId: 'exclude-alias', assetId: asset.assetId, shotId: shot.shotId,
          startMs: 5500, endMs: 5800, eventGroup: 'AI 改名排除',
        },
      ],
    })) as AnyRecord;
    assert.deepEqual(aiRenamed.submittedIds.sort(), ['explicit-reused', 'new-range']);
    assert.equal(aiRenamed.items.length, 2);
    assert.ok(!aiRenamed.items.some((i: AnyRecord) => i.selectId === 'keep-alias' || i.selectId === 'exclude-alias'));
    const kept = aiRenamed.items.find((i: AnyRecord) => i.selectId === 'explicit-reused')!;
    const excluded = aiRenamed.items.find((i: AnyRecord) => i.selectId === 'new-range')!;
    assert.equal(kept.humanDecision, 'keep');
    assert.equal(kept.humanNote, '人工保留原条目');
    assert.equal(excluded.humanDecision, 'exclude');
    assert.equal(excluded.humanNote, '人工排除新条目');
    assert.equal(kept.startMs, 5400);
    assert.equal(kept.endMs, 5660);
    assert.equal(excluded.startMs, 5500);
    assert.equal(excluded.endMs, 5800);
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: batch blank reason normalized to real delivered evidence; legacy vision.evidence cache shortcut cannot restore revoked confirmation', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, v, shot } = f;
    const firstBatch = (await executeIntelligence(store, projectId, 'evidence.batch', {
      shotIds: [shot.shotId], tier: 1,
    })) as AnyRecord;
    assert.equal(firstBatch.deliveredIds.length, 1);
    const evidenceId = firstBatch.deliveredIds[0];
    const taskId = firstBatch.items[0].taskId;
    const frameId = firstBatch.items[0].frames[0].id;
    const ack = (await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 8500 } }],
    })) as { records: AnyRecord[] };
    const captured = ack.records[0].meta.visibleRange;
    const vision = (await executeIntelligence(store, projectId, 'vision.submit', {
      taskId, shotId: shot.shotId,
      description: '仅用于缓存契约回归的合成夹具标记',
      subjects: [], actions: [], confidence: 0.95, uncertain: false, evidenceFrameIds: [frameId],
    })) as AnyRecord;
    assert.equal(vision.status, 'confirmed');

    for (const reason of [undefined, '', '   ']) {
      const res = (await executeIntelligence(store, projectId, 'evidence.batch', {
        shotIds: [shot.shotId], tier: 1, ...(reason !== undefined ? { reason } : {}),
      })) as AnyRecord;
      assert.equal(res.count, 1);
      assert.deepEqual(res.deliveredIds, [evidenceId]);
      const item = res.items[0];
      assert.equal(item.evidenceId, evidenceId);
      assert.equal(item.state, 'CONFIRMED');
      assert.ok(item.capturedRange, 'batch item must expose a verifiable captured range');
      assert.deepEqual(item.capturedRange, captured);
      const ledger = v.get<Record<string, AnyRecord>>('evidence-ledger', {});
      assert.equal(ledger[evidenceId].state, 'CONFIRMED');
      assert.ok(Array.isArray(ledger[evidenceId].meta.sampledTimesMs));
    }

    // Keep the independent vision.evidence historical shortcut for confirmed tasks.
    const cached = (await executeIntelligence(store, projectId, 'vision.evidence', {
      shotId: shot.shotId, tier: 1,
    })) as AnyRecord;
    assert.equal(cached.cached, true);
    assert.equal(cached.status, 'confirmed');
    const blankCached = (await executeIntelligence(store, projectId, 'vision.evidence', {
      shotId: shot.shotId, tier: 1, reason: '   ',
    })) as AnyRecord;
    assert.equal(blankCached.cached, true);
    const normalVision = (await executeIntelligence(store, projectId, 'vision.evidence', {
      shotId: shot.shotId, tier: 1, reason: '重新交付',
    })) as AnyRecord;
    assert.ok(normalVision.frames && normalVision.frames.length > 0);
    assert.notEqual(normalVision.cached, true);

    // Revoke the confirmation: neither cache nor batch may restore it.
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId, verified: false, visibleRange: { startMs: 0, endMs: 8500 } }],
    });
    const revokedVision = (await executeIntelligence(store, projectId, 'vision.evidence', {
      shotId: shot.shotId, tier: 1,
    })) as AnyRecord;
    assert.notEqual(revokedVision.cached, true, 'cache shortcut must not mask a revoked confirmation');
    assert.ok(revokedVision.frames && revokedVision.frames.length > 0);
    const batchAfterRevoke = (await executeIntelligence(store, projectId, 'evidence.batch', {
      shotIds: [shot.shotId], tier: 1, reason: '',
    })) as AnyRecord;
    assert.equal(batchAfterRevoke.count, 1);
    assert.deepEqual(batchAfterRevoke.deliveredIds, [evidenceId]);
    assert.equal(batchAfterRevoke.items[0].evidenceId, evidenceId);
    assert.notEqual(batchAfterRevoke.items[0].state, 'CONFIRMED');
    const ledgerAfter = v.get<Record<string, AnyRecord>>('evidence-ledger', {});
    assert.notEqual(ledgerAfter[evidenceId].state, 'CONFIRMED');
  } finally {
    cleanup(f);
  }
});

test('VC-310-A fix: legacy mixed protectedRanges compatibility keeps overlapping ambiguous ranges without treating all as explicit or clearing all', async () => {
  const f = await fixture(false);
  try {
    const { store, projectId, v, asset, shot } = f;
    const lib = libraryRevision(v);
    await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: lib,
      items: [{
        selectId: 'legacy-mixed', assetId: asset.assetId, shotId: shot.shotId,
        startMs: 1000, endMs: 3000, eventGroup: '旧记录',
      }],
    });
    // Simulate a pre-separation manifest item: only combined protectedRanges exist.
    const stored = v.get<AnyRecord>('selects/manifest', {});
    const item = stored.items.find((i: AnyRecord) => i.selectId === 'legacy-mixed');
    delete item.explicitProtectedRanges;
    delete item.legacyProtectedRanges;
    item.protectedRanges = [{ startMs: 800, endMs: 1750 }, { startMs: 3500, endMs: 3800 }];
    v.put('selects/manifest', stored);

    const read = (await executeIntelligence(store, projectId, 'selects.get', {})) as AnyRecord;
    const readItem = read.items.find((i: AnyRecord) => i.selectId === 'legacy-mixed')!;
    assert.match(String(readItem.protectionAmbiguity), /来源|混合|歧义/);

    const moved = (await updateSelectByHuman(v, {
      selectId: 'legacy-mixed', expectedSelectsRevision: read.selectsRevision,
      startMs: 3000, endMs: 5000, protectDialogue: false,
    })) as { item: AnyRecord; selectsRevision: string };
    const after = moved.item;
    assert.equal(after.startMs, 3000);
    assert.equal(after.endMs, 5000);
    assert.deepEqual(after.protectedRanges, [{ startMs: 3500, endMs: 3800 }]);
    assert.deepEqual(after.legacyProtectedRanges, [{ startMs: 3500, endMs: 3800 }]);
    // Active projection only intersects, but the complete legacy candidate
    // set must remain losslessly stored and recoverable.
    assert.deepEqual(after.legacyProtectedCandidates, [{ startMs: 800, endMs: 1750 }, { startMs: 3500, endMs: 3800 }]);
    assert.ok(!after.protectedRanges.some((r: AnyRecord) => r.startMs === 800), 'stale non-overlapping legacy range must not stick');
    assert.ok(!(after.explicitProtectedRanges ?? []).some((r: AnyRecord) => r.startMs === 3500), 'legacy range must not be treated as explicit');
    assert.match(String(after.protectionAmbiguity), /来源|混合|歧义/);
    const back = (await updateSelectByHuman(v, {
      selectId: 'legacy-mixed', expectedSelectsRevision: moved.selectsRevision,
      startMs: 1000, endMs: 3000, protectDialogue: false,
    })) as { item: AnyRecord };
    assert.deepEqual(back.item.protectedRanges, [{ startMs: 800, endMs: 1750 }]);
    assert.deepEqual(back.item.legacyProtectedRanges, [{ startMs: 800, endMs: 1750 }]);
    assert.deepEqual(back.item.legacyProtectedCandidates, [{ startMs: 800, endMs: 1750 }, { startMs: 3500, endMs: 3800 }]);
    assert.deepEqual(back.item.explicitProtectedRanges, []);
    assert.match(String(back.item.protectionAmbiguity), /来源|混合|歧义/);
  } finally {
    cleanup(f);
  }
});
