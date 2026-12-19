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

// Independent VC-310-A acceptance fixtures authored by DeepSeek Harness.
// All semantic labels here are fixture descriptions only, not claims that
// VlogCut understands the generated test pattern.
async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc310a-indep-'));
  const projectId = 'indep';
  const store = new ProjectStore(dir);
  store.createProject({ id: projectId, name: 'DeepSeek 独立验收' });
  const assetsDir = path.join(dir, projectId, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  await runMedia(getFfmpegPath(), [
    '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=10',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=10',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    path.join(assetsDir, 'long_fixture.mp4'),
  ]);
  const v = new Vault(store, projectId);
  await startIndex(v, undefined, true);
  const assets = (await executeIntelligence(store, projectId, 'library.assets', { limit: 50 })) as {
    rows: Array<{ assetId: string; sourcePath: string; durationMs: number }>;
  };
  const asset = assets.rows.find((r) => r.sourcePath.endsWith('long_fixture.mp4'))!;
  assert.ok(asset, 'fixture asset must be indexed');
  const shots = (await executeIntelligence(store, projectId, 'shots.list', { limit: 100 })) as {
    rows: Array<{ shotId: string; assetId: string; startMs: number; endMs: number }>;
  };
  const shot = shots.rows.find((s) => s.assetId === asset.assetId)!;
  assert.ok(shot, 'fixture shot must exist');
  assert.equal(shot.startMs, 0);
  assert.equal(shot.endMs, 10000);
  return { dir, store, projectId, v, asset, shot };
}

test('VC-310-A independent A05: sampled/point/partial visual evidence cannot claim whole-action verification', async () => {
  const f = await fixture();
  try {
    const { store, projectId, v, asset, shot } = f;
    const rev = libraryRevision(v);
    const contact = (await executeIntelligence(store, projectId, 'evidence.batch', {
      shotIds: [shot.shotId], tier: 1,
    })) as { deliveredIds: string[]; items: Array<{ frames: Array<{ id: string; timeMs: number }> }> };
    assert.equal(contact.deliveredIds.length, 1);
    const contactId = contact.deliveredIds[0];
    const contactTimes = contact.items[0].frames.map((x) => x.timeMs);
    assert.ok(contactTimes.length >= 9);
    // The agent may visually review the whole contact sheet and say so. The
    // server must clamp that statement to the actually sampled span.
    const ackContact = (await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: contactId, verified: true, visibleRange: { startMs: 0, endMs: 10000 }, findings: '抽样帧看到测试图案' }],
    })) as { records: Array<{ meta: { visibleRange: { startMs: number; endMs: number } } }> };
    const ackRange = ackContact.records[0].meta.visibleRange;
    assert.ok(ackRange.startMs >= Math.min(...contactTimes));
    assert.ok(ackRange.endMs <= Math.max(...contactTimes));
    assert.ok(ackRange.endMs < 10000, 'whole-shot claim must be clamped to the real sampled span');
    const audio = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 10000,
    })) as { evidenceId: string };
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: audio.evidenceId, verified: true }],
    });
    const report = (await executeIntelligence(store, projectId, 'inspect.report', {})) as {
      assets: Array<Record<string, any>>;
      candidates: Array<Record<string, any>>;
    };
    const assetInfo = report.assets.find((a) => a.assetId === asset.assetId)!;
    assert.equal(assetInfo.visualInspectionMode, 'sampled_contact_sheet');
    assert.equal(assetInfo.visualInspected, false);
    assert.equal(assetInfo.audioInspected, true);
    assert.equal(assetInfo.inspectionStatus, 'PARTIALLY_VISUAL');
    assert.equal(assetInfo.visualSampledFrames, contactTimes.length);
    assert.match(assetInfo.samplingNotice, /不等同于完整观看/);
    const candidate = report.candidates.find((c) => c.shotId === shot.shotId)!;
    assert.equal(candidate.visualVerified, false);
    assert.equal(candidate.visualEvidenceAvailable, true);
    assert.equal(candidate.audioVerified, true);
    assert.equal(candidate.visualInspectionMode, 'sampled_contact_sheet');

    const sub = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: rev,
      items: [
        {
          selectId: 'sel_h1', assetId: asset.assetId, shotId: shot.shotId, startMs: 900, endMs: 3400,
          padBeforeMs: 300, padAfterMs: 400, takeRole: 'dialogue', eventGroup: '人物对白', protectDialogue: true,
          evidenceIds: [contactId, audio.evidenceId], verified: true, aestheticNote: '仅来自抽样画面的备注',
        },
        {
          selectId: 'sel_h2', assetId: asset.assetId, shotId: shot.shotId, startMs: 5300, endMs: 8400,
          padBeforeMs: 200, padAfterMs: 500, takeRole: 'highlight', eventGroup: '人物对白',
          evidenceIds: [contactId, audio.evidenceId], verified: true,
        },
      ],
    })) as { items: Array<Record<string, any>>; summary: Record<string, number>; eventGroups: Array<Record<string, any>> };
    const h1 = sub.items.find((i) => i.selectId === 'sel_h1')!;
    const h2 = sub.items.find((i) => i.selectId === 'sel_h2')!;
    assert.equal(h1.verificationState, 'SAMPLED');
    assert.equal(h1.visualVerified, false);
    assert.equal(h1.audioVerified, true);
    assert.equal(h1.aestheticVerified, false);
    assert.equal(h1.aestheticNote, undefined, 'sampled visual evidence must not mint aesthetic verification');
    assert.equal(h1.visualInspectionMode, 'sampled_contact_sheet');
    assert.equal(h1.visualCoverageRatio, 0);
    assert.ok(h1.visualSampledFrames >= 1);
    assert.match(h1.samplingNotice, /不等同于完整观看/);
    assert.ok(h1.unverifiedReasons.some((r: string) => r.includes('不等同于完整观看')));
    assert.equal(h2.verificationState, 'SAMPLED');
    assert.ok(h2.visualSampledFrames >= 1);
    assert.notEqual(h1.visualSampledFrames, h2.visualSampledFrames, 'sampling counts must be range-specific');
    assert.equal(sub.summary.sampledCount, 2);
    assert.equal(sub.summary.verifiedCount, 0);
    assert.ok(sub.eventGroups.every((g) => !('items' in g)), 'eventGroups must not duplicate the items array');
    const got = (await executeIntelligence(store, projectId, 'selects.get', {})) as Record<string, any>;
    assert.equal(got.items.length, 2);
    assert.equal(got.summary.sampledCount, 2);
    assert.ok(got.items.every((i: any) => i.verificationState === 'SAMPLED'));

    // A single ROI frame at 6s is not evidence for the 900-3400ms highlight.
    const roi = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'roi_frame', timeMs: 6000,
    })) as { evidenceId: string };
    const ackRoi = (await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: roi.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 10000 } }],
    })) as { records: Array<{ meta: { visibleRange: { startMs: number; endMs: number } } }> };
    assert.deepEqual(ackRoi.records[0].meta.visibleRange, { startMs: 6000, endMs: 6000 });
    await assert.rejects(
      () => executeIntelligence(store, projectId, 'selects.submit', {
        expectedLibraryRevision: rev,
        items: [{
          selectId: 'sel_point_fake', assetId: asset.assetId, shotId: shot.shotId, startMs: 900, endMs: 3400,
          evidenceIds: [roi.evidenceId], verified: true,
        }],
      }),
      /缺少已确认视觉证据/,
    );
    const afterRejected = (await executeIntelligence(store, projectId, 'selects.get', {})) as Record<string, any>;
    assert.equal(afterRejected.items.length, 2, 'rejected point-frame submission must not partially write');

    // A motion_clip only covers its real generated duration.
    const partial = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 900, endMs: 2000,
    })) as { evidenceId: string; durationMs: number };
    assert.equal(partial.durationMs, 1100);
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: partial.evidenceId, verified: true }],
    });
    const subPartial = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: rev,
      items: [{
        selectId: 'sel_partial_clip', assetId: asset.assetId, shotId: shot.shotId, startMs: 900, endMs: 3400,
        evidenceIds: [partial.evidenceId, audio.evidenceId], verified: true,
      }],
    })) as { items: Array<Record<string, any>> };
    const pi = subPartial.items[0];
    assert.equal(pi.verificationState, 'SAMPLED');
    assert.equal(pi.visualVerified, false);
    assert.equal(pi.visualInspectionMode, 'continuous');
    assert.ok(pi.visualCoverageRatio > 0.4 && pi.visualCoverageRatio < 0.5, 'real clip coverage ratio');
    assert.match(pi.samplingNotice, /未完整覆盖/);

    // Only a continuous clip covering the whole range + full audio gives VERIFIED.
    const full = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 900, endMs: 3400,
    })) as { evidenceId: string; durationMs: number };
    assert.equal(full.durationMs, 2500);
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: full.evidenceId, verified: true }],
    });
    const subFull = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: rev,
      items: [{
        selectId: 'sel_full_clip', assetId: asset.assetId, shotId: shot.shotId, startMs: 900, endMs: 3400,
        evidenceIds: [full.evidenceId, audio.evidenceId], verified: true, aestheticNote: '连续短片与整段音频均确认',
      }],
    })) as { items: Array<Record<string, any>> };
    const fi = subFull.items[0];
    assert.equal(fi.verificationState, 'VERIFIED');
    assert.equal(fi.visualVerified, true);
    assert.equal(fi.audioVerified, true);
    assert.equal(fi.visualInspectionMode, 'continuous');
    assert.equal(fi.visualCoverageRatio, 1);
    assert.equal(fi.audioCoverageRatio, 1);
    assert.equal(fi.samplingNotice, undefined);
    assert.equal(fi.aestheticNote, '连续短片与整段音频均确认');
  } finally {
    f.store.closeAllWatchers();
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('VC-310-A independent A06/A07/A08: protections rebuild, evidence revocation downgrades, stale idempotency is not current', async () => {
  const f = await fixture();
  try {
    const { store, projectId, v, asset, shot } = f;
    await executeIntelligence(store, projectId, 'transcript.import', {
      assetId: asset.assetId,
      raw: JSON.stringify([
        { startMs: 1000, endMs: 3200, text: '第一句完整对白', locked: true },
        { startMs: 5500, endMs: 8200, text: '第二句完整对白', locked: false },
      ]),
      source: 'file',
    });
    const rev = libraryRevision(v);
    const clip1 = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 1000, endMs: 3000,
    })) as { evidenceId: string };
    const aud1 = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'audio_snippet', startMs: 1000, endMs: 3000,
    })) as { evidenceId: string };
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: clip1.evidenceId, verified: true }, { evidenceId: aud1.evidenceId, verified: true }],
    });
    const firstPayload = {
      items: [{
        selectId: 'sel_a', assetId: asset.assetId, shotId: shot.shotId, startMs: 1000, endMs: 3000,
        padBeforeMs: 200, padAfterMs: 200, takeRole: 'dialogue', eventGroup: '对话',
        protectDialogue: true, evidenceIds: [clip1.evidenceId, aud1.evidenceId], verified: true,
        aestheticNote: '连续画面与对白证据已覆盖',
      }],
      expectedLibraryRevision: rev,
      idempotencyKey: 'indep-idem-k1',
    };
    const first = (await executeIntelligence(store, projectId, 'selects.submit', firstPayload)) as {
      selectsRevision: string;
      items: Array<Record<string, any>>;
    };
    const item0 = first.items[0];
    assert.equal(item0.verificationState, 'VERIFIED');
    assert.deepEqual(item0.protectedRanges, [{ startMs: 1000, endMs: 3200 }]);
    assert.equal(item0.dialogueOverlapCount, 1);

    // Human moves the highlight: old dialogue protection must not stick.
    const moved = (await updateSelectByHuman(v, {
      selectId: 'sel_a', expectedSelectsRevision: first.selectsRevision,
      startMs: 5500, endMs: 8400, padBeforeMs: 200, padAfterMs: 200, unlock: true,
    })) as { selectsRevision: string; item: Record<string, any> };
    assert.deepEqual(moved.item.protectedRanges, [{ startMs: 5500, endMs: 8200 }]);
    assert.ok(!moved.item.protectedRanges.some((r: any) => r.startMs === 1000), 'old 1000-3200 protection must be gone');
    assert.equal(moved.item.dialogueOverlapCount, 1);
    assert.equal(moved.item.verificationState, 'UNVERIFIED');
    assert.equal(moved.item.visualVerified, false);
    assert.equal(moved.item.audioVerified, false);
    assert.equal(moved.item.visualInspectionMode, 'none');
    assert.equal(moved.item.samplingNotice, undefined);

    // Turning dialogue protection off removes the dialogue ranges too.
    const unprotected = (await updateSelectByHuman(v, {
      selectId: 'sel_a', expectedSelectsRevision: moved.selectsRevision,
      protectDialogue: false, unlock: true,
    })) as { selectsRevision: string; item: Record<string, any> };
    assert.deepEqual(unprotected.item.protectedRanges, []);
    // Overlap statistics still describe the range even when protection is off.
    assert.equal(unprotected.item.dialogueOverlapCount, 1);

    const clip2 = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'motion_clip', startMs: 5500, endMs: 8400,
    })) as { evidenceId: string };
    const aud2 = (await executeIntelligence(store, projectId, 'evidence.motion', {
      shotId: shot.shotId, mode: 'audio_snippet', startMs: 5500, endMs: 8400,
    })) as { evidenceId: string };
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: clip2.evidenceId, verified: true }, { evidenceId: aud2.evidenceId, verified: true }],
    });
    const second = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: rev,
      idempotencyKey: 'indep-idem-k2',
      items: [{
        selectId: 'sel_a', assetId: asset.assetId, shotId: shot.shotId, startMs: 5500, endMs: 8400,
        padBeforeMs: 200, padAfterMs: 200, takeRole: 'highlight', eventGroup: '新事件',
        protectedRanges: [{ startMs: 5500, endMs: 6000 }],
        evidenceIds: [clip2.evidenceId, aud2.evidenceId], verified: true, aestheticNote: '新范围已重新确认',
      }],
    })) as { selectsRevision: string; items: Array<Record<string, any>>; submittedIds: string[] };
    assert.equal(second.items[0].verificationState, 'VERIFIED');
    assert.equal(second.items[0].eventGroup, '新事件');
    assert.equal(second.items[0].aestheticNote, '新范围已重新确认');
    const revAfterSecond = second.selectsRevision;

    // Replaying the first idempotency key after newer writes: duplicate:true
    // must carry the CURRENT revision/items, not masquerade the old snapshot.
    const replay = (await executeIntelligence(store, projectId, 'selects.submit', firstPayload)) as Record<string, any>;
    assert.equal(replay.duplicate, true);
    assert.equal(replay.selectsRevision, revAfterSecond);
    assert.equal(replay.staleSnapshot, true);
    assert.equal(replay.items.length, 1);
    assert.equal(replay.items[0].startMs, 5500);
    assert.equal(replay.items[0].eventGroup, '新事件');
    assert.equal(replay.summary.total, 1);

    // Revoking the visual confirmation (asset unchanged) must downgrade the
    // stored VERIFIED claim on the next read, while audio stays confirmed.
    await executeIntelligence(store, projectId, 'evidence.ack', {
      acks: [{ evidenceId: clip2.evidenceId, verified: false }],
    });
    const downgraded = (await executeIntelligence(store, projectId, 'selects.get', {})) as Record<string, any>;
    const live = downgraded.items.find((i: any) => i.selectId === 'sel_a')!;
    assert.equal(live.verificationState, 'UNVERIFIED');
    assert.equal(live.visualVerified, false);
    assert.equal(live.audioVerified, true);
    assert.equal(live.aestheticVerified, false);
    assert.equal(downgraded.summary.verifiedCount, 0);
    assert.ok(live.unverifiedReasons.some((r: string) => r.includes('视觉证据')));
    const replayAfterRevoke = (await executeIntelligence(store, projectId, 'selects.submit', firstPayload)) as Record<string, any>;
    assert.equal(replayAfterRevoke.duplicate, true);
    assert.equal(replayAfterRevoke.items[0].verificationState, 'UNVERIFIED', 'replay must expose live evidence-derived state');
    assert.equal(replayAfterRevoke.staleSnapshot, true);

    // Renaming selectId or regrouping the same range must not create a ghost duplicate.
    const renamed = (await executeIntelligence(store, projectId, 'selects.submit', {
      expectedLibraryRevision: rev,
      items: [{
        selectId: 'sel_renamed', assetId: asset.assetId, shotId: shot.shotId, startMs: 5500, endMs: 8400,
        eventGroup: '重新分组', padBeforeMs: 200, padAfterMs: 200,
        protectedRanges: [{ startMs: 5500, endMs: 6000 }],
      }],
    })) as { submittedIds: string[]; items: Array<Record<string, any>>; summary: Record<string, number> };
    assert.deepEqual(renamed.submittedIds, ['sel_a']);
    assert.equal(renamed.summary.total, 1);
    assert.equal(renamed.items[0].selectId, 'sel_a');
    assert.equal(renamed.items[0].eventGroup, '重新分组');
    // Explicit AI protectedRanges survive a human protection toggle, but old
    // generated dialogue ranges do not leak into the new range.
    assert.deepEqual(renamed.items[0].protectedRanges, [{ startMs: 5500, endMs: 6000 }]);
    const got = (await executeIntelligence(store, projectId, 'selects.get', {})) as Record<string, any>;
    assert.equal(got.items.length, 1);
  } finally {
    f.store.closeAllWatchers();
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});
