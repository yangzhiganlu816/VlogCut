import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addClip, addMarker, addTrack, createEmptyProject, updateTrack } from '@vlogcut/core';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { updateSelectByHuman } from '../intelligence/selects.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { startStudioServer } from '../server.js';
import { libraryRevision, startIndex } from '../intelligence/library.js';
import { project } from '../intelligence/plans.js';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('VC-310-A: INSPECT_ONLY & SELECTS 完整主链路、多高光、保护区、证据诚实性与冲突回归', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310a-srv-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'vc310a', name: 'VC-310-A 验收工程' });
    const projDir = path.join(dir, 'vc310a');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    // 1) Similar opening (0..2s) + different action ending (2..4s) without hard cut
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i',
      "testsrc2=s=320x240:r=15:d=4,drawbox=x=0:y=0:w='if(gte(t,2),180,0)':h=240:color=black@0.9:t=fill",
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'take_open_a.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i',
      "testsrc2=s=320x240:r=15:d=4,drawbox=x=140:y=0:w='if(gte(t,2),180,0)':h=240:color=white@0.9:t=fill",
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'take_open_b.mp4'),
    ]);

    // 2) Low-light valuable shot (must remain advisory, never auto-trashed)
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=#080c12:s=320x240:r=15:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'low_light.mp4'),
    ]);

    // 3) Long shot with continuous dialogue (10s, multiple highlights)
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=10',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=10',
      '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'long_dialogue.mp4'),
    ]);

    // 4) Exact duplicate files
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=yellow:s=320x240:r=15:d=2',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'dup_1.mp4'),
    ]);
    fs.copyFileSync(path.join(assetsDir, 'dup_1.mp4'), path.join(assetsDir, 'dup_2.mp4'));

    // 5) Pure ambience audio asset
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', path.join(assetsDir, 'ambience_rain.wav'),
    ]);

    // 6) Pre-edited timeline with locked track, clip & marker (must stay 100% untouched!)
    let doc = createEmptyProject('vc310a', 'VC-310-A 验收工程', 320, 240, 15);
    doc = addTrack(doc, { id: 'track-locked', name: '保护轨', kind: 'video' }).project;
    doc = addClip(doc, {
      id: 'locked_clip_1',
      trackId: 'track-locked',
      type: 'video',
      src: 'assets/low_light.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 2,
      duration: 2,
    }).project;
    doc = updateTrack(doc, 'track-locked', { locked: true }).project;
    doc = addMarker(doc, { time: 1.2, label: '人工关键节点', color: '#ffaa00' }).project;
    await store.saveProject('vc310a', doc, { source: 'human', action: 'init', summary: '建立精剪基线' });

    const filmPath = path.join(projDir, 'film.html');
    const beforeFilmHash = sha256(filmPath);
    const beforeRevision = (await store.loadProject('vc310a')).revision;
    const beforeAssetHashes = Object.fromEntries(
      fs.readdirSync(assetsDir).map((f) => [f, sha256(path.join(assetsDir, f))]),
    );

    const v = new Vault(store, 'vc310a');

    // A) Director INSPECT_ONLY mode: indexes, never pushes to story.create/roughcut
    const dirInspect = (await executeIntelligence(store, 'vc310a', 'director.start', {
      brief: { topic: '只看素材初检，不动时间轴', targetDurationSec: 30 },
      workflowMode: 'INSPECT_ONLY',
      autoIndex: true,
    })) as { sessionId: string; stage: string; next: { allowedActions: string[]; nextAction: string } };
    assert.ok(!dirInspect.next.allowedActions.includes('story.create'));
    assert.notEqual(dirInspect.next.nextAction, 'story.create');

    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'director.submit', {
          sessionId: dirInspect.sessionId,
          action: 'submit_story',
          payload: { chapters: [{ id: 'c1', name: 'c1', shotIds: ['s1'] }], explanation: 'forbidden' },
        }),
      /INSPECT_ONLY|禁止/,
    );

    for (const action of ['submit_revision','approve_apply','submit_selects','submit_review']) {
      await assert.rejects(executeIntelligence(store,'vc310a','director.submit',{sessionId:dirInspect.sessionId,action,payload:{}}), /INSPECT_ONLY/);
    }
    await assert.rejects(executeIntelligence(store,'vc310a','selects.human_update',{selectId:'bad',humanDecision:'keep'}), /未知智能操作/);
    await executeIntelligence(store,'vc310a','director.submit',{sessionId:dirInspect.sessionId,action:'complete_inspect',payload:{}});
    const done = await executeIntelligence(store,'vc310a','director.finish',{sessionId:dirInspect.sessionId}) as {stage:string};
    assert.equal(done.stage,'INSPECT_READY');
    await assert.rejects(executeIntelligence(store,'vc310a','selects.submit',{items:[{assetId:'test',startMs:0,endMs:1}]}),/expectedLibraryRevision/);
    // Import dialogue transcript onto long_dialogue asset (only Vault metadata, film.html untouched)
    const assetsRes = (await executeIntelligence(store, 'vc310a', 'library.assets', { limit: 50 })) as {
      rows: Array<{ assetId: string; sourcePath: string; aliases: string[]; kind: string; durationMs: number }>;
    };
    const byName = (name: string) => assetsRes.rows.find((r) => r.sourcePath.endsWith(name))!;
    const longAsset = byName('long_dialogue.mp4');
    const lowAsset = byName('low_light.mp4');
    const ambAsset = byName('ambience_rain.wav');
    const openA = byName('take_open_a.mp4');
    const openB = byName('take_open_b.mp4');
    const dupAsset = assetsRes.rows.find((r) => r.sourcePath.endsWith('dup_1.mp4') || r.sourcePath.endsWith('dup_2.mp4'))!;
    assert.equal(dupAsset.aliases.length, 1, 'exact duplicate files must collapse into aliases');

    await executeIntelligence(store, 'vc310a', 'transcript.import', {
      assetId: longAsset.assetId,
      raw: JSON.stringify([
        { startMs: 1000, endMs: 3200, text: '第一句连续对白不能截断', locked: true },
        { startMs: 5500, endMs: 8200, text: '第二句高光对白', locked: false },
      ]),
      source: 'file',
    });

    // B) INSPECT_ONLY before viewing evidence: unseen/unheard clearly flagged, semanticSummary === null
    const rawInspect = (await executeIntelligence(store, 'vc310a', 'inspect.report', {})) as {
      mode: string;
      timelineUntouched: boolean;
      assets: Array<{ assetId: string; sourcePath: string; technicalIssues: Array<{ severity: string; code: string }>; visualInspected: boolean | string; audioInspected: boolean | string }>;
      candidates: Array<{ shotId: string; assetId: string; partialMatchId?: string; duplicateGroupId?: string; semanticVerified: boolean; semanticSummary: unknown }>;
      coverage: { unseenShotIds: string[]; unheardAssetIds: string[] };
    };
    assert.equal(rawInspect.mode, 'INSPECT_ONLY');
    assert.equal(rawInspect.timelineUntouched, true);
    assert.ok(rawInspect.coverage.unseenShotIds.length >= 4);
    assert.ok(rawInspect.coverage.unheardAssetIds.includes(ambAsset.assetId));
    assert.ok(rawInspect.candidates.every((c) => c.semanticSummary === null && !c.semanticVerified));
    const lowAssetInfo = rawInspect.assets.find((a) => a.assetId === lowAsset.assetId)!;
    assert.ok(
      lowAssetInfo.technicalIssues.every((t) => t.severity === 'ADVISORY'),
      'low-light technical flags must be ADVISORY only',
    );
    const openCandidates = rawInspect.candidates.filter(
      (c) => c.assetId === openA.assetId || c.assetId === openB.assetId,
    );
    assert.ok(openCandidates.every((c) => !c.duplicateGroupId), 'similar opening with different action ending must NOT collapse as duplicate');

    // C) Negative 1: Text-only mode cannot mark verified aesthetic judgment
    const shotsList = (await executeIntelligence(store, 'vc310a', 'shots.list', { limit: 100 })) as {
      rows: Array<{ shotId: string; assetId: string; startMs: number; endMs: number }>;
    };
    const lowShot = shotsList.rows.find((s) => s.assetId === lowAsset.assetId)!;
    const longShot = shotsList.rows.find((s) => s.assetId === longAsset.assetId)!;

    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'selects.submit', {
          expectedLibraryRevision: libraryRevision(v),
          capabilities: { visual: false, audio: false },
          items: [
            {
              assetId: lowAsset.assetId,
              shotId: lowShot.shotId,
              startMs: 200,
              endMs: 2400,
              verified: true,
              aestheticNote: '假装看到的暗光构图',
            },
          ],
        }),
      /缺少已确认视觉证据|纯文本/,
    );

    // Text-only without verified:true succeeds ONLY as UNVERIFIED and strips fabricated aestheticNote
    const textOnlyRes = (await executeIntelligence(store, 'vc310a', 'selects.submit', {
      expectedLibraryRevision: libraryRevision(v),
      capabilities: { visual: false, audio: false },
      items: [
        {
          assetId: lowAsset.assetId,
          shotId: lowShot.shotId,
          startMs: 200,
          endMs: 2400,
          aestheticNote: '不应被采信的纯文本臆测',
        },
      ],
    })) as { items: Array<{ verificationState: string; aestheticVerified: boolean; aestheticNote?: string; unverifiedReasons: string[] }> };
    assert.equal(textOnlyRes.items[0].verificationState, 'UNVERIFIED');
    assert.equal(textOnlyRes.items[0].aestheticVerified, false);
    assert.equal(textOnlyRes.items[0].aestheticNote, undefined);
    assert.ok(textOnlyRes.items[0].unverifiedReasons.length > 0);

    // D) Negative 2: Fake / DELIVERED-only (unacknowledged) evidenceId rejected
    const deliveredOnly = (await executeIntelligence(store, 'vc310a', 'evidence.batch', {
      shotIds: [lowShot.shotId, longShot.shotId],
      tier: 1,
    })) as { deliveredIds: string[] };
    assert.equal(deliveredOnly.deliveredIds.length, 2);

    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'selects.submit', {
          expectedLibraryRevision: libraryRevision(v),
          items: [
            {
              assetId: lowAsset.assetId,
              shotId: lowShot.shotId,
              startMs: 200,
              endMs: 2400,
              evidenceIds: [deliveredOnly.deliveredIds[0]],
              verified: true,
            },
          ],
        }),
      /必须先通过 evidence\.ack 确认/,
    );
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'selects.submit', {
          expectedLibraryRevision: libraryRevision(v),
          items: [
            {
              assetId: lowAsset.assetId,
              startMs: 200,
              endMs: 2400,
              evidenceIds: ['fake_ev_999'],
              verified: true,
            },
          ],
        }),
      /不存在或未经确认/,
    );

    // E) Real evidence confirmation (visual contact_sheet + audio_snippet + evidence.ack + vision.submit)
    const lowAudioEv = (await executeIntelligence(store, 'vc310a', 'evidence.motion', {
      shotId: lowShot.shotId,
      mode: 'audio_snippet',
      startMs: 0,
      endMs: 3000,
    })) as { evidenceId: string };
    const longAudioEv = (await executeIntelligence(store, 'vc310a', 'evidence.motion', {
      shotId: longShot.shotId,
      mode: 'audio_snippet',
      startMs: 800,
      endMs: 4000,
    })) as { evidenceId: string };
    const ambShot = shotsList.rows.find((s) => s.assetId === ambAsset.assetId)!;
    const ambAudioEv = (await executeIntelligence(store, 'vc310a', 'evidence.motion', {
      shotId: ambShot.shotId,
      mode: 'audio_snippet',
      startMs: 0,
      endMs: 3000,
    })) as { evidenceId: string };

    await executeIntelligence(store, 'vc310a', 'evidence.ack', {
      acks: [
        { evidenceId: deliveredOnly.deliveredIds[0], verified: true, visibleRange: { startMs: 0, endMs: 3000 }, findings: '暗光主景可用' },
        { evidenceId: deliveredOnly.deliveredIds[1], verified: true, visibleRange: { startMs: 0, endMs: 10000 }, findings: '长镜含两段对白' },
        { evidenceId: lowAudioEv.evidenceId, verified: true, findings: '音轨清晰' },
        { evidenceId: longAudioEv.evidenceId, verified: true, findings: '对白连续完整' },
        { evidenceId: ambAudioEv.evidenceId, verified: true, findings: '纯自然环境雨声' },
      ],
    });

    const verifiedInspect = (await executeIntelligence(store, 'vc310a', 'inspect.report', {})) as {
      assets: Array<{ assetId: string; inspectionStatus: string }>;
    };
    // A 3x3 contact sheet only confirms sampled frames, not the whole action.
    assert.equal(verifiedInspect.assets.find((a) => a.assetId === lowAsset.assetId)?.inspectionStatus, 'PARTIALLY_VISUAL');
    assert.equal(verifiedInspect.assets.find((a) => a.assetId === ambAsset.assetId)?.inspectionStatus, 'CONFIRMED_AUDIO_ONLY');

    assert.equal(verifiedInspect.assets.find(a => a.assetId === longAsset.assetId)?.inspectionStatus, 'PARTIALLY_VISUAL');
    // F) Director SELECTS mode + multi-highlight on 1 long asset + handles + event groups + idempotency
    const dirSelects = (await executeIntelligence(store, 'vc310a', 'director.start', {
      brief: { topic: '挑选值得剪的高光片段', targetDurationSec: 20 },
      workflowMode: 'SELECTS',
      autoIndex: false,
    })) as { sessionId: string; next: { allowedActions: string[] } };
    assert.ok(!dirSelects.next.allowedActions.includes('story.create'));

    const libRevBeforeSubmit = libraryRevision(v);
    const submitRes = (await executeIntelligence(store, 'vc310a', 'director.submit', {
      sessionId: dirSelects.sessionId,
      action: 'submit_selects',
      payload: {
        expectedLibraryRevision: libRevBeforeSubmit,
        idempotencyKey: 'sel-batch-1',
        replace: true,
        items: [
          {
            selectId: 'sel_low_hero',
            assetId: lowAsset.assetId,
            shotId: lowShot.shotId,
            startMs: 300,
            endMs: 2500,
            padBeforeMs: 200,
            padAfterMs: 300,
            takeRole: 'best',
            eventGroup: '夜景主线',
            evidenceIds: [deliveredOnly.deliveredIds[0], lowAudioEv.evidenceId],
            aestheticNote: '暗光氛围完整，情绪价值高',
            verified: true,
          },
          {
            selectId: 'sel_long_h1',
            assetId: longAsset.assetId,
            shotId: longShot.shotId,
            startMs: 900,
            endMs: 3400,
            padBeforeMs: 300,
            padAfterMs: 400,
            takeRole: 'dialogue',
            eventGroup: '人物对白',
            protectDialogue: true,
            evidenceIds: [deliveredOnly.deliveredIds[1], longAudioEv.evidenceId],
            aestheticNote: '第一段核心对白完整',
            verified: true,
          },
          {
            selectId: 'sel_long_h2',
            assetId: longAsset.assetId,
            shotId: longShot.shotId,
            startMs: 5300,
            endMs: 8400,
            padBeforeMs: 200,
            padAfterMs: 500,
            takeRole: 'highlight',
            eventGroup: '人物对白',
            protectDialogue: true,
            evidenceIds: [deliveredOnly.deliveredIds[1], longAudioEv.evidenceId],
            aestheticNote: '同一长素材的第二处高光',
            verified: true,
          },
          {
            selectId: 'sel_amb_rain',
            assetId: ambAsset.assetId,
            startMs: 200,
            endMs: 2600,
            takeRole: 'ambience',
            eventGroup: '环境声垫音',
            protectAmbience: true,
            evidenceIds: [ambAudioEv.evidenceId],
            aestheticNote: '连续雨声可用于声桥',
            verified: true,
          },
        ],
      },
    })) as {
      stage: string;
      result: {
        selectsRevision: string;
        submittedCount: number;
        items: Array<{
          selectId: string;
          verificationState: string;
          audioVerified: boolean;
          availableHeadMs: number;
          availableTailMs: number;
          paddedStartMs: number;
          paddedEndMs: number;
          dialogueOverlapCount: number;
        }>;
      };
    };
    assert.equal(submitRes.stage, 'SELECTS_READY');
    assert.equal(submitRes.result.submittedCount, 4);
    const h1 = submitRes.result.items.find((i) => i.selectId === 'sel_long_h1')!;
    // Honest semantics: contact-sheet samples + complete audio = SAMPLED, not VERIFIED.
    assert.equal(h1.verificationState, 'SAMPLED');
    assert.equal(h1.audioVerified, true);
    assert.equal(submitRes.result.items.find(i => i.selectId === 'sel_long_h2')?.audioVerified, false);
    assert.equal(submitRes.result.items.find(i=>i.selectId==='sel_long_h2')?.verificationState, 'SAMPLED');
    assert.equal(h1.availableHeadMs, 900);
    assert.equal(h1.paddedStartMs, 600);
    assert.equal(h1.paddedEndMs, 3800);
    assert.ok(h1.dialogueOverlapCount >= 1);

    // Repeat identical request via idempotencyKey -> duplicate:true, no duplicates
    const dupSubmit = (await executeIntelligence(store, 'vc310a', 'selects.submit', {
      expectedLibraryRevision: libRevBeforeSubmit,
      idempotencyKey: 'sel-batch-1',
      replace: true,
      items: [
        {
          selectId: 'sel_low_hero',
          assetId: lowAsset.assetId,
          shotId: lowShot.shotId,
          startMs: 300,
          endMs: 2500,
          padBeforeMs: 200,
          padAfterMs: 300,
          takeRole: 'best',
          eventGroup: '夜景主线',
          evidenceIds: [deliveredOnly.deliveredIds[0], lowAudioEv.evidenceId],
          aestheticNote: '暗光氛围完整，情绪价值高',
          verified: true,
        },
        {
          selectId: 'sel_long_h1',
          assetId: longAsset.assetId,
          shotId: longShot.shotId,
          startMs: 900,
          endMs: 3400,
          padBeforeMs: 300,
          padAfterMs: 400,
          takeRole: 'dialogue',
          eventGroup: '人物对白',
          protectDialogue: true,
          evidenceIds: [deliveredOnly.deliveredIds[1], longAudioEv.evidenceId],
          aestheticNote: '第一段核心对白完整',
          verified: true,
        },
        {
          selectId: 'sel_long_h2',
          assetId: longAsset.assetId,
          shotId: longShot.shotId,
          startMs: 5300,
          endMs: 8400,
          padBeforeMs: 200,
          padAfterMs: 500,
          takeRole: 'highlight',
          eventGroup: '人物对白',
          protectDialogue: true,
          evidenceIds: [deliveredOnly.deliveredIds[1], longAudioEv.evidenceId],
          aestheticNote: '同一长素材的第二处高光',
          verified: true,
        },
        {
          selectId: 'sel_amb_rain',
          assetId: ambAsset.assetId,
          startMs: 200,
          endMs: 2600,
          takeRole: 'ambience',
          eventGroup: '环境声垫音',
          protectAmbience: true,
          evidenceIds: [ambAudioEv.evidenceId],
          aestheticNote: '连续雨声可用于声桥',
          verified: true,
        },
      ],
    })) as { duplicate: boolean };
    assert.equal(dupSubmit.duplicate, true);

    // G) Human re-selection & AI overwrite protection
    const humUpdate = (await updateSelectByHuman(v, {
      expectedSelectsRevision: submitRes.result.selectsRevision,
      selectId: 'sel_low_hero',
      humanDecision: 'keep',
      humanNote: '人工确认保留暗光主镜头',
    })) as { selectsRevision: string };
    await assert.rejects(updateSelectByHuman(v,{selectId:'sel_low_hero',expectedSelectsRevision:submitRes.result.selectsRevision,humanDecision:'exclude'}),/清单已变化/);
    await updateSelectByHuman(v, {
      expectedSelectsRevision: humUpdate.selectsRevision,
      selectId: 'sel_amb_rain',
      humanDecision: 'exclude',
      humanNote: '人工排除这段环境声',
    });

    // Batch conflict check with stale expectedLibraryRevision & stale expectedSelectsRevision
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'selects.submit', {
          expectedLibraryRevision: 'stale-' + libRevBeforeSubmit,
          items: [{ assetId: longAsset.assetId, startMs: 100, endMs: 1000 }],
        }),
      /素材库版本已变化/,
    );
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310a', 'selects.submit', {
          expectedLibraryRevision: libraryRevision(v),
          expectedSelectsRevision: submitRes.result.selectsRevision,
          items: [{ assetId: longAsset.assetId, startMs: 100, endMs: 1000 }],
        }),
      /精选清单版本冲突/,
    );

    assert.equal(libraryRevision(v), libRevBeforeSubmit, '局部人工改选不应改写镜头库');
    // AI replace:true must NOT overwrite human-locked keep/exclude choices
    const freshLibRev = libraryRevision(v);
    const aiRetry = (await executeIntelligence(store, 'vc310a', 'selects.submit', {
      expectedLibraryRevision: freshLibRev,
      replace: true,
      items: [
        {
          selectId: 'sel_low_hero',
          assetId: lowAsset.assetId,
          startMs: 300,
          endMs: 2500,
          takeRole: 'reject',
        },
        {
          selectId: 'sel_long_h1',
          assetId: longAsset.assetId,
          shotId: longShot.shotId,
          startMs: 900,
          endMs: 3400,
          padBeforeMs: 300,
          padAfterMs: 400,
          takeRole: 'dialogue',
          eventGroup: '人物对白',
          protectDialogue: true,
          evidenceIds: [deliveredOnly.deliveredIds[1], longAudioEv.evidenceId],
          verified: true,
        },
      ],
    })) as { preservedHumanItems: Array<{ selectId: string; humanDecision: string }> };
    assert.ok(aiRetry.preservedHumanItems.some((p) => p.selectId === 'sel_low_hero' && p.humanDecision === 'keep'));
    assert.ok(aiRetry.preservedHumanItems.some((p) => p.selectId === 'sel_amb_rain' && p.humanDecision === 'exclude'));

    const finDir = (await executeIntelligence(store, 'vc310a', 'director.finish', {
      sessionId: dirSelects.sessionId,
    })) as { stage: string };
    assert.equal(finDir.stage, 'SELECTS_READY');

    // H) Process restart recovery
    store.closeAllWatchers();
    const restarted = new ProjectStore(dir);
    try {
      const resumed = (await executeIntelligence(restarted, 'vc310a', 'director.resume', {
        sessionId: dirSelects.sessionId,
      })) as { stage: string };
      assert.equal(resumed.stage, 'SELECTS_READY');

      const afterRestartSelects = (await executeIntelligence(restarted, 'vc310a', 'selects.get', {})) as {
        summary: { total: number; valid: number; humanKept: number; humanExcluded: number };
        items: Array<{ selectId: string; humanDecision: string; takeRole: string; stale: boolean }>;
      };
      assert.equal(afterRestartSelects.summary.humanKept, 1);
      assert.equal(afterRestartSelects.summary.humanExcluded, 1);
      assert.equal(afterRestartSelects.items.find((i) => i.selectId === 'sel_low_hero')?.takeRole, 'best');

      // I) Verify film.html, project revision & ALL source assets are 100% untouched BEFORE single-file mutation test
      assert.equal(sha256(filmPath), beforeFilmHash, 'film.html must remain 100% untouched');
      assert.equal(project(new Vault(restarted, 'vc310a')).revision, beforeRevision);
      for (const [f, h] of Object.entries(beforeAssetHashes)) {
        assert.equal(sha256(path.join(assetsDir, f)), h, `media file ${f} must remain untouched`);
      }

      // J) Single-file change invalidates ONLY affected asset judgments, keeping unchanged assets valid
      await runMedia(ff, [
        '-y', '-f', 'lavfi', '-i', 'color=c=purple:s=320x240:r=15:d=3',
        '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=44100:duration=3',
        '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'low_light.mp4'),
      ]);
      const vRestart = new Vault(restarted, 'vc310a');
      const beforeReindex = await executeIntelligence(restarted, 'vc310a','selects.get',{}) as {items: Array<{selectId:string;stale:boolean}>};
      assert.equal(beforeReindex.items.find(i=>i.selectId==='sel_low_hero')?.stale,true);
      assert.equal(beforeReindex.items.find(i=>i.selectId==='sel_long_h1')?.stale,false);
      await assert.rejects(executeIntelligence(restarted,'vc310a','selects.submit',{
        expectedLibraryRevision:libraryRevision(vRestart),items:[{assetId:lowAsset.assetId,startMs:0,endMs:1000}]
      }),/重新索引/);
      await startIndex(vRestart, undefined, true);
      const afterSingleChange = (await executeIntelligence(restarted, 'vc310a', 'selects.get', {})) as {
        summary: { stale: number; valid: number };
        items: Array<{ selectId: string; stale: boolean; validity: string; verificationState: string }>;
      };
      const lowAfter = afterSingleChange.items.find((i) => i.selectId === 'sel_low_hero')!;
      const longAfter = afterSingleChange.items.find((i) => i.selectId === 'sel_long_h1')!;
      assert.equal(lowAfter.stale, true);
      assert.equal(lowAfter.validity, 'invalidated_source_changed');
      assert.equal(lowAfter.verificationState, 'UNVERIFIED');
      assert.equal(longAfter.stale, false);
      assert.equal(longAfter.validity, 'valid');
      assert.equal(longAfter.verificationState, 'SAMPLED');
      assert.equal(sha256(filmPath), beforeFilmHash, 're-index & selects.get still leave film.html untouched');

      // K) Live HTTP + WS check
      const srv = await startStudioServer({ projectsDir: dir, port: 0 });
      try {
        const res = await fetch(`${srv.url}/api/projects/vc310a/intelligence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv.url, 'x-vlogcut-confirm': 'studio' },
          body: JSON.stringify({ op: 'inspect.report', args: {} }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { mode: string; timelineUntouched: boolean };
        assert.equal(body.mode, 'INSPECT_ONLY');
        assert.equal(body.timelineUntouched, true);
      } finally {
        await srv.close();
      }
    } finally {
      restarted.closeAllWatchers();
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
