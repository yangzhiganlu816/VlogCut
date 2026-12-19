import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addClip, addMarker, addTrack, createEmptyProject, updateTrack } from '@vlogcut/core';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { updateSelectByHuman } from '../intelligence/selects.js';
import { updateDecisionsByHuman } from '../intelligence/decisions.js';
import { libraryRevision, startIndex } from '../intelligence/library.js';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('VC-310-B B01-B09 & B12: Take 比较、重复/相似区分、多高光、跨素材事件、声音对白、撤销降级、人工保护与原子幂等', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-srv-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'vc310b', name: 'VC-310-B 综合测试工程' });
    const projDir = path.join(dir, 'vc310b');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    // B01: 相同开头 (0..2s)、不同结尾 (2..4s)
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i',
      "testsrc2=s=320x240:r=15:d=4,drawbox=x=0:y=0:w='if(gte(t,2),180,0)':h=240:color=black@0.9:t=fill",
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'take_a.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i',
      "testsrc2=s=320x240:r=15:d=4,drawbox=x=140:y=0:w='if(gte(t,2),180,0)':h=240:color=white@0.9:t=fill",
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'take_b.mp4'),
    ]);

    // B02: 完全重复文件 + 重新编码近似文件
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=15:d=3',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'dup_orig.mp4'),
    ]);
    fs.copyFileSync(path.join(assetsDir, 'dup_orig.mp4'), path.join(assetsDir, 'dup_copy.mp4'));
    await runMedia(ff, [
      '-y', '-i', path.join(assetsDir, 'dup_orig.mp4'),
      '-c:v', 'libx264', '-crf', '28', '-an', path.join(assetsDir, 'dup_reencode.mp4'),
    ]);

    // B03: 30s 素材含多高光
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=10:d=30',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'long_30s.mp4'),
    ]);

    // B04 & B06: 暗光带延迟音轨（-itsoffset 0.50 真实流起始偏移） + 纯环境声音频
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=#080c12:s=320x240:r=15:d=3',
      '-f', 'lavfi', '-itsoffset', '0.50', '-i', 'sine=frequency=440:sample_rate=44100:duration=2.5',
      '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'low_light_delayed.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', path.join(assetsDir, 'ambience.wav'),
    ]);

    // B12: 锁定轨 + Marker + 片段基线（全程不得被 3.1-B 修改）
    let doc = createEmptyProject('vc310b', 'VC-310-B 综合测试工程', 320, 240, 15);
    doc = addTrack(doc, { id: 'locked-v', name: '人工精剪保护轨', kind: 'video' }).project;
    doc = addClip(doc, {
      id: 'locked_c1',
      trackId: 'locked-v',
      type: 'video',
      src: 'assets/take_a.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 2,
      duration: 2,
    }).project;
    doc = updateTrack(doc, 'locked-v', { locked: true }).project;
    doc = addMarker(doc, { time: 1.5, label: '人工锁定点', color: '#ffcc00' }).project;
    await store.saveProject('vc310b', doc, { source: 'human', action: 'init', summary: '建立精剪保护基线' });

    const filmPath = path.join(projDir, 'film.html');
    const beforeFilmHash = sha256(filmPath);
    const beforeRev = (await store.loadProject('vc310b')).revision;
    const beforeAssetHashes = Object.fromEntries(
      fs.readdirSync(assetsDir).map((f) => [f, sha256(path.join(assetsDir, f))]),
    );

    const v = new Vault(store, 'vc310b');
    await startIndex(v, undefined, true);
    const inspect = (await executeIntelligence(store, 'vc310b', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string; aliases: string[] }>;
      candidates: Array<{ shotId: string; assetId: string; sourcePath: string; startMs: number; endMs: number }>;
    };
    const libRev = inspect.libraryRevision;
    const findAsset = (name: string) => inspect.assets.find((a) => a.sourcePath.endsWith(name))!;
    const findShot = (name: string) => inspect.candidates.find((c) => c.sourcePath.endsWith(name))!;

    const takeA = findAsset('take_a.mp4');
    const takeB = findAsset('take_b.mp4');
    const long30 = findAsset('long_30s.mp4');
    const lowDelayed = findAsset('low_light_delayed.mp4');
    const amb = findAsset('ambience.wav');
    const shotA = findShot('take_a.mp4');
    const shotB = findShot('take_b.mp4');
    const shotLow = findShot('low_light_delayed.mp4');
    const shotLong = findShot('long_30s.mp4');

    // B02: 核验完全重复别名与重新编码近似区分
    const dupOrig = inspect.assets.find(
      (a) => a.sourcePath.endsWith('dup_orig.mp4') || a.aliases.some((x) => x.endsWith('dup_orig.mp4')),
    )!;
    assert.ok(dupOrig && (dupOrig.aliases.length >= 1), '完全重复文件应归入 aliases');
    const dupRe = findAsset('dup_reencode.mp4');
    assert.notEqual(dupOrig.assetId, dupRe.assetId, '重编码文件应为独立 assetId 而非覆盖原文件');

    // 提交精选（包含 B01、B02、B03 三高光、B04/B06 暗光、纯环境声）
    const shotDupOrig = inspect.candidates.find((c) => c.assetId === dupOrig.assetId)!;
    const shotDupRe = findShot('dup_reencode.mp4');
    const selSubmit = (await executeIntelligence(store, 'vc310b', 'selects.submit', {
      expectedLibraryRevision: libRev,
      idempotencyKey: 'sel-b-1',
      items: [
        { selectId: 'sel_take_a', assetId: takeA.assetId, shotId: shotA.shotId, startMs: 0, endMs: 4000, eventGroup: '操场动作', takeRole: 'alternative' },
        { selectId: 'sel_take_b', assetId: takeB.assetId, shotId: shotB.shotId, startMs: 0, endMs: 4000, eventGroup: '操场动作', takeRole: 'best' },
        { selectId: 'sel_dup_orig', assetId: dupOrig.assetId, shotId: shotDupOrig.shotId, startMs: 0, endMs: 3000, eventGroup: '重复对比', takeRole: 'highlight' },
        { selectId: 'sel_dup_re', assetId: dupRe.assetId, shotId: shotDupRe.shotId, startMs: 0, endMs: 3000, eventGroup: '重复对比', takeRole: 'alternative' },
        { selectId: 'sel_long_1', assetId: long30.assetId, shotId: shotLong.shotId, startMs: 1000, endMs: 4000, eventGroup: '教室早课', takeRole: 'highlight' },
        { selectId: 'sel_long_2', assetId: long30.assetId, shotId: shotLong.shotId, startMs: 10000, endMs: 13000, eventGroup: '教室早课', takeRole: 'alternative' },
        { selectId: 'sel_long_3', assetId: long30.assetId, shotId: shotLong.shotId, startMs: 20000, endMs: 23000, eventGroup: '课间走廊', takeRole: 'highlight' },
        { selectId: 'sel_low', assetId: lowDelayed.assetId, shotId: shotLow.shotId, startMs: 0, endMs: 3000, eventGroup: '夜归', takeRole: 'highlight' },
        { selectId: 'sel_amb', assetId: amb.assetId, startMs: 0, endMs: 3000, eventGroup: '夜归', takeRole: 'ambience' },
      ],
    })) as { selectsRevision: string };

    // B01: shots.compare(selectIds) 保留差异区间且未验证结尾前拒绝 requireVerified 决策
    const cmpRes = (await executeIntelligence(store, 'vc310b', 'shots.compare', {
      selectIds: ['sel_take_a', 'sel_take_b'],
    })) as {
      mode: string;
      comparisonGroupId: string;
      candidates: Array<{ selectId: string; nextEvidenceOps: unknown[]; unobservedVisualRanges: unknown[] }>;
      pairRelations: Array<{ relationType: string }>;
    };
    assert.equal(cmpRes.mode, 'SELECT_TAKE_COMPARE');
    assert.equal(cmpRes.candidates.length, 2);
    assert.ok(!cmpRes.pairRelations.some((r) => r.relationType === 'EXACT_DUPLICATE'));
    assert.ok(cmpRes.candidates.every((c) => c.unobservedVisualRanges.length > 0 && c.nextEvidenceOps.length > 0));

    // 未查看证据前提交 requireVerified: true 必须失败
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310b', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          decisions: [
            {
              selectId: 'sel_take_b',
              decisionType: 'preferred',
              reasonSummary: '未看结尾强行宣布完整动作',
              requireVerified: true,
            },
          ],
        }),
      /SAMPLED|UNVERIFIED|证据/,
    );

    // B06: 未听音频前声明 claimAudioVerified: true 必须失败
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310b', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          decisions: [
            {
              selectId: 'sel_low',
              decisionType: 'preferred',
              reasonSummary: '未听声称音频干净',
              claimAudioVerified: true,
            },
          ],
        }),
      /audio_snippet/,
    );

    // 真实获取并确认 take_a、take_b 连续视觉证据（take_a 仅看前 1.5s 抽样，take_b 看完整 0..4000ms）
    const evA = (await executeIntelligence(store, 'vc310b', 'evidence.motion', {
      shotId: shotA.shotId,
      mode: 'frame_sequence',
      startMs: 0,
      endMs: 1500,
      fps: 8,
    })) as { evidenceId: string };
    await executeIntelligence(store, 'vc310b', 'evidence.ack', {
      acks: [{ evidenceId: evA.evidenceId, verified: true, findings: '仅确认前段抽样' }],
    });

    const evB = (await executeIntelligence(store, 'vc310b', 'evidence.motion', {
      shotId: shotB.shotId,
      mode: 'motion_clip',
      startMs: 0,
      endMs: 4000,
    })) as { evidenceId: string };
    await executeIntelligence(store, 'vc310b', 'evidence.ack', {
      acks: [{ evidenceId: evB.evidenceId, verified: true, findings: '完整观看 0-4000ms 动作结尾' }],
    });

    // B06: 真实获取并确认 low_light_delayed 视觉 + 延迟音频
    const evLowV = (await executeIntelligence(store, 'vc310b', 'evidence.motion', {
      shotId: shotLow.shotId,
      mode: 'motion_clip',
      startMs: 0,
      endMs: 3000,
    })) as { evidenceId: string };
    const evLowA = (await executeIntelligence(store, 'vc310b', 'evidence.motion', {
      shotId: shotLow.shotId,
      mode: 'audio_snippet',
      startMs: 0,
      endMs: 3000,
    })) as { evidenceId: string; startMs: number; endMs: number };
    assert.ok(evLowA.startMs >= 450, `延迟音轨真实起点必须>=450ms，实际为 ${evLowA.startMs}`);
    await executeIntelligence(store, 'vc310b', 'evidence.ack', {
      acks: [
        { evidenceId: evLowV.evidenceId, verified: true },
        { evidenceId: evLowA.evidenceId, verified: true },
      ],
    });

    // B09: 禁止 MCP 伪造 HUMAN_CONFIRMED 关系
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310b', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          relations: [
            {
              fromSelectId: 'sel_take_b',
              toSelectId: 'sel_take_a',
              relationType: 'RETAKE',
              origin: 'HUMAN_CONFIRMED',
              basis: '伪造人工确认',
            },
          ],
        }),
      /HUMAN_CONFIRMED|伪造/,
    );

    // B09: 半个批次失败必须原子拒绝（前一条有效，后一条引用无效证据 -> 零写入）
    const beforeFailRev = ((await executeIntelligence(store, 'vc310b', 'decisions.get', {})) as { decisionRevision: string }).decisionRevision;
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310b', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          decisions: [
            { selectId: 'sel_dup_orig', decisionType: 'preferred', reasonSummary: '合法单项', evidenceIds: [] },
            { selectId: 'sel_dup_re', decisionType: 'excluded', reasonSummary: '非法证据', evidenceIds: ['nonexistent_ev_id'] },
          ],
        }),
      /不存在或未经确认/,
    );
    const afterFailDec = (await executeIntelligence(store, 'vc310b', 'decisions.get', {})) as {
      decisionRevision: string;
      decisions: Array<{ selectId: string }>;
    };
    assert.equal(afterFailDec.decisionRevision, beforeFailRev);
    assert.ok(!afterFailDec.decisions.some((d) => d.selectId === 'sel_dup_orig'), '失败批次不得部分落盘');

    // 正常批量提交比较组、关系、决策、故事缺口与连续性检查（带幂等键；evidence.ack 已推进有效 selectsRevision）
    const afterAckSel = (await executeIntelligence(store, 'vc310b', 'selects.get', {})) as {
      selectsRevision: string;
    };
    const decSubmit1 = (await executeIntelligence(store, 'vc310b', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: afterAckSel.selectsRevision,
      idempotencyKey: 'dec-batch-1',
      comparisonGroups: [
        {
          comparisonGroupId: 'cmp_playground',
          title: '操场动作 Take 比较',
          candidateSelectIds: ['sel_take_a', 'sel_take_b'],
          outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_take_b'],
          alternativeSelectIds: ['sel_take_a'],
        },
      ],
      relations: [
        {
          relationId: 'rel_b_alt_a',
          fromSelectId: 'sel_take_b',
          toSelectId: 'sel_take_a',
          relationType: 'RETAKE',
          origin: 'AGENT_INFERENCE',
          basis: '前段接近，Take B 结尾动作完整',
          tradeoff: 'Take A 结尾未完整验证',
          evidenceIds: [evB.evidenceId, evA.evidenceId],
        },
      ],
      decisions: [
        {
          decisionId: 'dec_take_b',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_b',
          relatedSelectIds: ['sel_take_a'],
          decisionType: 'preferred',
          recommendedRole: 'ACTION',
          reasonCodes: ['COMPLETE_ACTION_END'],
          reasonSummary: '已通过连续 motion_clip 确认动作结尾完整',
          evidenceIds: [evB.evidenceId],
          confidence: 0.9,
          alternatives: [{ selectId: 'sel_take_a', relation: 'alternative', reason: '抽样前段，结尾待核' }],
          requireVerified: true,
        },
        {
          decisionId: 'dec_take_a',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_a',
          decisionType: 'needs_review',
          recommendedRole: 'ACTION',
          reasonCodes: ['SAMPLED_ONLY'],
          reasonSummary: '仅查看前段抽样，结尾待复核',
          evidenceIds: [evA.evidenceId],
        },
      ],
    })) as {
      duplicate: boolean;
      decisionRevision: string;
      decisions: Array<{ selectId: string; factLevel: string; validity: string }>;
    };
    assert.equal(decSubmit1.duplicate, false);
    assert.equal(decSubmit1.decisions.find((d) => d.selectId === 'sel_take_b')?.factLevel, 'AGENT_INFERENCE');
    assert.equal(decSubmit1.decisions.find((d) => d.selectId === 'sel_take_a')?.factLevel, 'SAMPLED');

    // B09: 幂等重放 + 同 key 改载荷拒绝
    const replaySame = (await executeIntelligence(store, 'vc310b', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: afterAckSel.selectsRevision,
      idempotencyKey: 'dec-batch-1',
      comparisonGroups: [
        {
          comparisonGroupId: 'cmp_playground',
          title: '操场动作 Take 比较',
          candidateSelectIds: ['sel_take_a', 'sel_take_b'],
          outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_take_b'],
          alternativeSelectIds: ['sel_take_a'],
        },
      ],
      relations: [
        {
          relationId: 'rel_b_alt_a',
          fromSelectId: 'sel_take_b',
          toSelectId: 'sel_take_a',
          relationType: 'RETAKE',
          origin: 'AGENT_INFERENCE',
          basis: '前段接近，Take B 结尾动作完整',
          tradeoff: 'Take A 结尾未完整验证',
          evidenceIds: [evB.evidenceId, evA.evidenceId],
        },
      ],
      decisions: [
        {
          decisionId: 'dec_take_b',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_b',
          relatedSelectIds: ['sel_take_a'],
          decisionType: 'preferred',
          recommendedRole: 'ACTION',
          reasonCodes: ['COMPLETE_ACTION_END'],
          reasonSummary: '已通过连续 motion_clip 确认动作结尾完整',
          evidenceIds: [evB.evidenceId],
          confidence: 0.9,
          alternatives: [{ selectId: 'sel_take_a', relation: 'alternative', reason: '抽样前段，结尾待核' }],
          requireVerified: true,
        },
        {
          decisionId: 'dec_take_a',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_a',
          decisionType: 'needs_review',
          recommendedRole: 'ACTION',
          reasonCodes: ['SAMPLED_ONLY'],
          reasonSummary: '仅查看前段抽样，结尾待复核',
          evidenceIds: [evA.evidenceId],
        },
      ],
    })) as { duplicate: boolean; staleSnapshot: boolean };
    assert.equal(replaySame.duplicate, true);
    assert.equal(replaySame.staleSnapshot, false);

    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310b', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          idempotencyKey: 'dec-batch-1',
          decisions: [{ selectId: 'sel_take_b', decisionType: 'excluded', reasonSummary: '篡改载荷' }],
        }),
      /载荷不同/,
    );

    // B05: 跨素材事件组织（独立时序 vs 叙事顺序 + 事件改名保稳定 ID）
    const evtRes = (await executeIntelligence(store, 'vc310b', 'events.submit', {
      expectedLibraryRevision: libRev,
      replace: true,
      organizationMode: 'hook_then_chronological',
      events: [
        {
          eventId: 'evt_playground',
          name: '操场瞬间',
          narrativeOrder: 0,
          narrativeRole: 'HOOK',
          selectIds: ['sel_take_a', 'sel_take_b'],
          comparisonGroupIds: ['cmp_playground'],
        },
        {
          eventId: 'evt_class',
          name: '教室早课',
          narrativeOrder: 1,
          narrativeRole: 'DEVELOPMENT',
          timeReliabilityOverride: 'mixed_devices',
          deviceNotes: ['手机与相机存在 5 分钟时差'],
          selectIds: ['sel_long_1', 'sel_long_2'],
        },
        {
          eventId: 'evt_night',
          name: '夜归氛围',
          narrativeOrder: 2,
          narrativeRole: 'ENDING',
          selectIds: ['sel_low', 'sel_amb'],
          audioSelectIds: ['sel_amb'],
        },
      ],
    })) as { decisionRevision: string; events: Array<{ eventId: string; name: string }> };
    assert.equal(evtRes.events.length, 3);

    // B03 & B08: Studio 人工保留/排除互不污染 + 人工重命名事件 + 人工指定主选 + 人工偏好不因单次保留自动创建
    const curSel = (await executeIntelligence(store, 'vc310b', 'selects.get', {})) as { selectsRevision: string };
    const h1 = await updateSelectByHuman(v, {
      selectId: 'sel_long_1',
      expectedSelectsRevision: curSel.selectsRevision,
      humanDecision: 'keep',
    });
    await updateSelectByHuman(v, {
      selectId: 'sel_long_2',
      expectedSelectsRevision: h1.selectsRevision,
      humanDecision: 'exclude',
    });

    const prefsBefore = (await executeIntelligence(store, 'vc310b', 'preferences.get', {})) as { rules: unknown[] };
    assert.equal(prefsBefore.rules.length, 0, '单次保留/排除不应自动生成永久偏好规则');

    const curDec = (await executeIntelligence(store, 'vc310b', 'decisions.get', {})) as { decisionRevision: string };
    const hDec1 = await updateDecisionsByHuman(v, {
      expectedDecisionRevision: curDec.decisionRevision,
      action: 'set_primary',
      comparisonGroupId: 'cmp_playground',
      selectId: 'sel_take_a',
      reason: '创作者更喜欢 Take A 的视角',
    });
    const hDec2 = await updateDecisionsByHuman(v, {
      expectedDecisionRevision: hDec1.decisionRevision,
      action: 'update_event',
      eventId: 'evt_playground',
      eventName: '操场夕阳重命名',
    });
    await updateDecisionsByHuman(v, {
      expectedDecisionRevision: hDec2.decisionRevision,
      action: 'update_preference',
      preferenceScope: 'project',
      preferenceKey: 'keep_night_lowlight',
      preferenceStatement: '不要自动排除夜景和暗光镜头',
    });

    // AI replace: true 不得覆盖人工主选或人工锁定事件
    const aiReplace = (await executeIntelligence(store, 'vc310b', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      replace: true,
      comparisonGroups: [
        {
          comparisonGroupId: 'cmp_playground',
          title: '试图覆盖人工主选',
          candidateSelectIds: ['sel_take_a', 'sel_take_b'],
          outcome: 'SINGLE_PRIMARY',
          primarySelectIds: ['sel_take_b'],
        },
        {
          comparisonGroupId: 'cmp_night_unlocked',
          title: '夜景未锁比较组',
          candidateSelectIds: ['sel_low', 'sel_amb'],
          outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_low'],
          alternativeSelectIds: ['sel_amb'],
        },
      ],
      decisions: [
        {
          decisionId: 'dec_take_b',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_b',
          decisionType: 'preferred',
          recommendedRole: 'ACTION',
          reasonSummary: '已通过连续 motion_clip 确认动作结尾完整',
          evidenceIds: [evB.evidenceId],
        },
        {
          decisionId: 'dec_low',
          comparisonGroupId: 'cmp_night_unlocked',
          selectId: 'sel_low',
          decisionType: 'preferred',
          recommendedRole: 'ENDING',
          reasonSummary: '夜景暗光镜头虽有噪点但已获人工/视听确认',
          evidenceIds: [evLowV.evidenceId, evLowA.evidenceId],
        },
      ],
    })) as {
      preservedHumanItems: Array<{ id: string }>;
      comparisonGroups: Array<{ comparisonGroupId: string; primarySelectIds: string[]; alternativeSelectIds: string[]; humanPrimarySelectIds?: string[] }>;
      decisions: Array<{ selectId: string; decisionType: string; humanLocked: boolean }>;
    };
    assert.ok(aiReplace.preservedHumanItems.some((x) => x.id === 'cmp_playground'));
    const cmpAfterAi = aiReplace.comparisonGroups.find((g) => g.comparisonGroupId === 'cmp_playground')!;
    assert.deepEqual(cmpAfterAi.humanPrimarySelectIds, ['sel_take_a']);
    assert.deepEqual(cmpAfterAi.primarySelectIds, ['sel_take_a']);
    assert.deepEqual(cmpAfterAi.alternativeSelectIds, ['sel_take_b']);
    assert.equal(aiReplace.decisions.find((d) => d.selectId === 'sel_take_a')?.decisionType, 'preferred');
    assert.equal(aiReplace.decisions.find((d) => d.selectId === 'sel_take_a')?.humanLocked, true);
    assert.equal(aiReplace.decisions.find((d) => d.selectId === 'sel_take_b')?.decisionType, 'alternative');

    // 反例3回归：人工锁定事件内的精选归属不得被 AI 新建事件（replace:true）抢占或改写 selects.eventGroup
    const stealAttempt = (await executeIntelligence(store, 'vc310b', 'events.submit', {
      expectedLibraryRevision: libRev,
      replace: true,
      events: [{ eventId: 'evt_ai_steal', name: 'AI抢占分组', selectIds: ['sel_take_a', 'sel_take_b'], narrativeOrder: 0 }],
    })) as { preservedHumanEvents: string[]; events: Array<{ eventId: string; name: string }> };
    assert.ok(stealAttempt.preservedHumanEvents.includes('evt_playground'));
    assert.ok(!stealAttempt.events.some((e) => e.eventId === 'evt_ai_steal'), '全为人工锁定事件精选的新分组不得创建');
    const selCheckAfterSteal = (await executeIntelligence(store, 'vc310b', 'selects.get', {})) as {
      items: Array<{ selectId: string; eventGroup: string }>;
    };
    assert.equal(selCheckAfterSteal.items.find((i) => i.selectId === 'sel_take_a')?.eventGroup, '操场夕阳重命名');
    assert.equal(selCheckAfterSteal.items.find((i) => i.selectId === 'sel_take_b')?.eventGroup, '操场夕阳重命名');

    // B06: sequence.validate(selectIds) 检出未听音频并支持 intentionalBreaks
    const seqInvalid = (await executeIntelligence(store, 'vc310b', 'sequence.validate', {
      selectIds: ['sel_amb', 'sel_take_b'],
    })) as { valid: boolean; findings: Array<{ code: string }> };
    assert.equal(seqInvalid.valid, false);
    assert.ok(seqInvalid.findings.some((f) => f.code === 'UNHEARD_AUDIO'));

    const seqIntention = (await executeIntelligence(store, 'vc310b', 'sequence.validate', {
      selectIds: ['sel_take_b', 'sel_take_b'],
      intentionalBreaks: [{ fromId: 'sel_take_b', toId: 'sel_take_b', reason: '刻意重复强调动作' }],
    })) as { findings: Array<{ code: string; severity: string }> };
    assert.ok(seqIntention.findings.some((f) => f.code === 'DUPLICATE_ADJACENT' && f.severity === 'INTENTIONAL'));

    // B07 & 反例2回归: 撤销证据 -> decisions.get 实时降级且撤回 AI 推荐结论与主选，idempotent replay 标记 staleSnapshot
    await executeIntelligence(store, 'vc310b', 'evidence.ack', {
      acks: [
        { evidenceId: evB.evidenceId, verified: false, uncertain: true, findings: '撤销确认' },
        { evidenceId: evLowV.evidenceId, verified: false, uncertain: true, findings: '撤销夜景视觉确认' },
      ],
    });
    const afterRevoke = (await executeIntelligence(store, 'vc310b', 'decisions.get', {})) as {
      comparisonGroups: Array<{ comparisonGroupId: string; primarySelectIds: string[]; outcome: string }>;
      decisions: Array<{ selectId: string; validity: string; factLevel: string; decisionType: string; reasonSummary: string }>;
    };
    const decBAfter = afterRevoke.decisions.find((d) => d.selectId === 'sel_take_b')!;
    assert.equal(decBAfter.validity, 'invalidated_evidence_revoked');
    assert.equal(decBAfter.factLevel, 'UNVERIFIED');
    assert.equal(decBAfter.decisionType, 'needs_review');
    assert.ok(!decBAfter.reasonSummary.includes('已通过连续 motion_clip 确认'), '撤证后不得保留原通过推荐摘要');
    const decLowAfter = afterRevoke.decisions.find((d) => d.selectId === 'sel_low')!;
    assert.equal(decLowAfter.decisionType, 'needs_review');
    assert.ok(!decLowAfter.reasonSummary.includes('已获人工/视听确认'));
    const cmpNightAfter = afterRevoke.comparisonGroups.find((g) => g.comparisonGroupId === 'cmp_night_unlocked')!;
    assert.deepEqual(cmpNightAfter.primarySelectIds, []);
    assert.equal(cmpNightAfter.outcome, 'INSUFFICIENT_EVIDENCE');

    const replayStale = (await executeIntelligence(store, 'vc310b', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: afterAckSel.selectsRevision,
      idempotencyKey: 'dec-batch-1',
      comparisonGroups: [
        {
          comparisonGroupId: 'cmp_playground',
          title: '操场动作 Take 比较',
          candidateSelectIds: ['sel_take_a', 'sel_take_b'],
          outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_take_b'],
          alternativeSelectIds: ['sel_take_a'],
        },
      ],
      relations: [
        {
          relationId: 'rel_b_alt_a',
          fromSelectId: 'sel_take_b',
          toSelectId: 'sel_take_a',
          relationType: 'RETAKE',
          origin: 'AGENT_INFERENCE',
          basis: '前段接近，Take B 结尾动作完整',
          tradeoff: 'Take A 结尾未完整验证',
          evidenceIds: [evB.evidenceId, evA.evidenceId],
        },
      ],
      decisions: [
        {
          decisionId: 'dec_take_b',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_b',
          relatedSelectIds: ['sel_take_a'],
          decisionType: 'preferred',
          recommendedRole: 'ACTION',
          reasonCodes: ['COMPLETE_ACTION_END'],
          reasonSummary: '已通过连续 motion_clip 确认动作结尾完整',
          evidenceIds: [evB.evidenceId],
          confidence: 0.9,
          alternatives: [{ selectId: 'sel_take_a', relation: 'alternative', reason: '抽样前段，结尾待核' }],
          requireVerified: true,
        },
        {
          decisionId: 'dec_take_a',
          comparisonGroupId: 'cmp_playground',
          selectId: 'sel_take_a',
          decisionType: 'needs_review',
          recommendedRole: 'ACTION',
          reasonCodes: ['SAMPLED_ONLY'],
          reasonSummary: '仅查看前段抽样，结尾待复核',
          evidenceIds: [evA.evidenceId],
        },
      ],
    })) as { staleSnapshot: boolean };
    assert.equal(replayStale.staleSnapshot, true);

    // B07: 替换源文件字节 -> decisions.get 标 invalidated_source_changed / STALE
    fs.appendFileSync(path.join(assetsDir, 'take_b.mp4'), Buffer.from('00'));
    const afterSourceChange = (await executeIntelligence(store, 'vc310b', 'decisions.get', {})) as {
      decisions: Array<{ selectId: string; validity: string; factLevel: string }>;
    };
    const decBSource = afterSourceChange.decisions.find((d) => d.selectId === 'sel_take_b')!;
    assert.equal(decBSource.validity, 'invalidated_source_changed');
    assert.equal(decBSource.factLevel, 'STALE');

    // 重启恢复验证（新 ProjectStore / Vault 读取）
    store.closeAllWatchers();
    const store2 = new ProjectStore(dir);
    const decReloaded = (await executeIntelligence(store2, 'vc310b', 'decisions.get', {})) as {
      events: Array<{ eventId: string; name: string }>;
    };
    assert.equal(decReloaded.events.find((e) => e.eventId === 'evt_playground')?.name, '操场夕阳重命名');
    const prefsReloaded = (await executeIntelligence(store2, 'vc310b', 'preferences.get', {})) as {
      rules: Array<{ key: string; confirmedByHuman: boolean }>;
    };
    assert.ok(prefsReloaded.rules.some((r) => r.key === 'keep_night_lowlight' && r.confirmedByHuman));
    store2.closeAllWatchers();

    // B12: 非破坏性验证
    assert.equal(sha256(filmPath), beforeFilmHash, 'film.html SHA-256 不得变化');
    assert.equal((await store.loadProject('vc310b')).revision, beforeRev, '时间轴 revision 不得变化');
    for (const [f, h] of Object.entries(beforeAssetHashes)) {
      if (f === 'take_b.mp4') continue;
      assert.equal(sha256(path.join(assetsDir, f)), h, `原始素材 ${f} 不得被修改`);
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B B10: 兼容已有 3.1-A 清单与旧混合保护候选，不自动升级已验证状态', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-compat-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  try {
    store.createProject({ id: 'compat310', name: '3.1-A 兼容工程' });
    const assetsDir = path.join(dir, 'compat310', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'clip.mp4'),
    ]);
    const v = new Vault(store, 'compat310');
    await startIndex(v, undefined, true);
    const rep = (await executeIntelligence(store, 'compat310', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourceHash: string; sourcePath: string }>;
    };
    const asset = rep.assets[0];
    // 直接写入纯 3.1-A selects/manifest（无 decisions/manifest）
    v.put('selects/manifest', {
      version: 'selects-1',
      projectId: 'compat310',
      revision: 'selrev_legacy_test',
      libraryRevision: rep.libraryRevision,
      manifestRevision: 'm1',
      items: [
        {
          selectId: 'sel_legacy_1',
          assetId: asset.assetId,
          sourceHash: asset.sourceHash,
          sourcePath: asset.sourcePath,
          startMs: 500,
          endMs: 2500,
          padBeforeMs: 0,
          padAfterMs: 0,
          paddedStartMs: 500,
          paddedEndMs: 2500,
          availableHeadMs: 500,
          availableTailMs: 1500,
          takeRole: 'highlight',
          eventGroup: '旧事件组',
          eventOrder: 0,
          protectDialogue: false,
          protectAmbience: false,
          protectedRanges: [{ startMs: 600, endMs: 1200 }],
          dialogueOverlapCount: 0,
          evidenceIds: [],
          visualVerified: false,
          audioVerified: 'not_applicable',
          aestheticVerified: false,
          verificationState: 'UNVERIFIED',
          unverifiedReasons: ['旧清单未确认'],
          technicalAdvisories: [],
          humanDecision: 'keep',
          humanLocked: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      updatedAt: Date.now(),
    });

    const dec = (await executeIntelligence(store, 'compat310', 'decisions.get', {})) as {
      events: Array<{ eventId: string; name: string; selectCount: number; humanLocked: boolean }>;
    };
    assert.equal(dec.events.length, 1);
    assert.equal(dec.events[0].name, '旧事件组');
    assert.equal(dec.events[0].selectCount, 1);
    assert.equal(dec.events[0].humanLocked, true);

    const evts = (await executeIntelligence(store, 'compat310', 'events.list', {})) as {
      events: Array<{ name: string; selectIds: string[]; humanLocked: boolean }>;
    };
    assert.deepEqual(evts.events[0].selectIds, ['sel_legacy_1']);

    const selAfter = (await executeIntelligence(store, 'compat310', 'selects.get', {})) as {
      items: Array<{ verificationState: string; humanDecision: string }>;
    };
    assert.equal(selAfter.items[0].verificationState, 'UNVERIFIED');
    assert.equal(selAfter.items[0].humanDecision, 'keep');
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX: 撤证/缩窄实时撤回推荐与增量缓存、仅re-ack不复活、selects保护锁定事件与主选、换组ID统一主备', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix-srv-'));
  let store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'fixb', name: 'VC-310-B FIX 回归工程' });
    const projDir = path.join(dir, 'fixb');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'main_av.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'alt_silent.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', path.join(assetsDir, 'amb.wav'),
    ]);

    let doc = createEmptyProject('fixb', 'VC-310-B FIX 回归工程', 320, 240, 15);
    doc = addTrack(doc, { id: 'locked-track', name: '保护轨', kind: 'video' }).project;
    doc = addClip(doc, {
      id: 'c1',
      trackId: 'locked-track',
      type: 'video',
      src: 'assets/main_av.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 2,
      duration: 2,
    }).project;
    doc = updateTrack(doc, 'locked-track', { locked: true }).project;
    await store.saveProject('fixb', doc, { source: 'human', action: 'init', summary: 'init' });

    const filmPath = path.join(projDir, 'film.html');
    const beforeFilmHash = sha256(filmPath);
    const beforeAssetHashes = Object.fromEntries(
      fs.readdirSync(assetsDir).map((f) => [f, sha256(path.join(assetsDir, f))]),
    );

    const v = new Vault(store, 'fixb');
    await startIndex(v, undefined, true);
    const inspect = (await executeIntelligence(store, 'fixb', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const libRev = inspect.libraryRevision;
    const mainAsset = inspect.assets.find((a) => a.sourcePath.endsWith('main_av.mp4'))!;
    const altAsset = inspect.assets.find((a) => a.sourcePath.endsWith('alt_silent.mp4'))!;
    const ambAsset = inspect.assets.find((a) => a.sourcePath.endsWith('amb.wav'))!;
    const mainShot = inspect.candidates.find((c) => c.assetId === mainAsset.assetId)!;
    const altShot = inspect.candidates.find((c) => c.assetId === altAsset.assetId)!;

    const selSub = (await executeIntelligence(store, 'fixb', 'selects.submit', {
      expectedLibraryRevision: libRev,
      items: [
        { selectId: 'sel_main', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: '操场', takeRole: 'best' },
        { selectId: 'sel_alt', assetId: altAsset.assetId, shotId: altShot.shotId, startMs: 0, endMs: 4000, eventGroup: '操场', takeRole: 'alternative' },
        { selectId: 'sel_aud', assetId: ambAsset.assetId, startMs: 0, endMs: 3000, eventGroup: '操场', takeRole: 'ambience' },
      ],
    })) as { selectsRevision: string };

    const evV = (await executeIntelligence(store, 'fixb', 'evidence.motion', {
      shotId: mainShot.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000,
    })) as { evidenceId: string };
    const evA = (await executeIntelligence(store, 'fixb', 'evidence.motion', {
      shotId: mainShot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000,
    })) as { evidenceId: string };
    await executeIntelligence(store, 'fixb', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }],
    });

    const curSelBeforeEvt = (await executeIntelligence(store, 'fixb', 'selects.get', {})) as {
      selectsRevision: string;
    };
    const evtSub = (await executeIntelligence(store, 'fixb', 'events.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: curSelBeforeEvt.selectsRevision,
      events: [{
        eventId: 'evt_1', name: '操场', narrativeOrder: 0, narrativeRole: 'HOOK',
        selectIds: ['sel_main', 'sel_alt'], audioSelectIds: ['sel_aud'], comparisonGroupIds: ['cmp_1'],
      }],
    })) as { selectsRevision: string; decisionRevision: string };

    const submitMainDecision = () =>
      executeIntelligence(store, 'fixb', 'decisions.submit', {
        expectedLibraryRevision: libRev,
        comparisonGroups: [{
          comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比',
          candidateSelectIds: ['sel_main', 'sel_alt'], outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_main'], alternativeSelectIds: ['sel_alt'],
        }],
        decisions: [{
          decisionId: 'dec_main', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 'sel_main',
          decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END', 'NATURAL_SOUND'],
          reasonSummary: '已完整核对视听片段，动作与声音完整', evidenceIds: [evV.evidenceId, evA.evidenceId],
          requireVerified: true,
        }],
      });

    // 1. P1-3 & P1-4: 缩窄 (4s -> 0.5s)、撤销视觉、撤销音频均不能误报 unchanged，且仅 re-ack 不复活（含重启）
    const modes: Array<{ name: string; ack: Record<string, unknown>; restore: Record<string, unknown> }> = [
      {
        name: 'narrow',
        ack: { evidenceId: evV.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 500 } },
        restore: { evidenceId: evV.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 4000 } },
      },
      {
        name: 'revoke_video',
        ack: { evidenceId: evV.evidenceId, verified: false, uncertain: true },
        restore: { evidenceId: evV.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 4000 } },
      },
      {
        name: 'revoke_audio',
        ack: { evidenceId: evA.evidenceId, verified: false, uncertain: true },
        restore: { evidenceId: evA.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 4000 } },
      },
    ];

    for (const m of modes) {
      await submitMainDecision();
      const startDec = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as {
        decisionRevision: string;
        comparisonGroups: Array<{ primarySelectIds: string[] }>;
        decisions: Array<{ selectId: string; validity: string; decisionType: string; reasonSummary: string }>;
      };
      assert.equal(startDec.decisions[0].validity, 'valid', m.name);
      assert.deepEqual(startDec.comparisonGroups[0].primarySelectIds, ['sel_main'], m.name);

      await executeIntelligence(store, 'fixb', 'evidence.ack', { acks: [m.ack] });
      const cached = (await executeIntelligence(store, 'fixb', 'decisions.get', {
        knownRevision: startDec.decisionRevision,
      })) as { unchanged?: boolean };
      assert.notEqual(cached.unchanged, true, `${m.name}: knownRevision 不得误报 unchanged`);

      const full = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as typeof startDec;
      assert.notEqual(full.decisions[0].validity, 'valid', m.name);
      assert.notEqual(full.decisions[0].decisionType, 'preferred', m.name);
      assert.notEqual(full.decisions[0].reasonSummary, startDec.decisions[0].reasonSummary, m.name);
      assert.equal(full.comparisonGroups[0].primarySelectIds.includes('sel_main'), false, m.name);

      await executeIntelligence(store, 'fixb', 'evidence.ack', { acks: [m.restore] });
      const reconfirmed = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as typeof startDec;
      assert.equal(reconfirmed.comparisonGroups[0].primarySelectIds.includes('sel_main'), false, `${m.name}: re-ack 不复活主选`);
      assert.notEqual(reconfirmed.decisions[0].reasonSummary, startDec.decisions[0].reasonSummary, `${m.name}: re-ack 不复活理由`);

      store.closeAllWatchers();
      store = new ProjectStore(dir);
      const restarted = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as typeof startDec;
      assert.equal(restarted.comparisonGroups[0].primarySelectIds.includes('sel_main'), false, `${m.name}: 重启后不复活`);
      assert.notEqual(restarted.decisions[0].reasonSummary, startDec.decisions[0].reasonSummary, `${m.name}: 重启后不复活理由`);
    }

    // 2. 重提新决策后恢复有效，再测人工锁定后 selects.submit (regroup/replace) 与 decisions.submit (newgroup)
    await submitMainDecision();
    const vAfter = new Vault(store, 'fixb');
    const curDec = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as { decisionRevision: string };
    const h1 = await updateDecisionsByHuman(vAfter, {
      expectedDecisionRevision: curDec.decisionRevision,
      action: 'update_event',
      eventId: 'evt_1',
      eventName: '操场_人工锁定',
    });
    await updateDecisionsByHuman(vAfter, {
      expectedDecisionRevision: h1.decisionRevision,
      action: 'set_primary',
      comparisonGroupId: 'cmp_1',
      selectId: 'sel_alt',
      reason: '人工指定备选机位为主选',
    });

    const curSel = (await executeIntelligence(store, 'fixb', 'selects.get', {})) as { selectsRevision: string };
    // P1-1 regroup: AI 试图把 sel_main 改组到 AI另组 -> 必须保持锁定事件名
    await executeIntelligence(store, 'fixb', 'selects.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: curSel.selectsRevision,
      replace: false,
      items: [{ selectId: 'sel_main', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: 'AI另组' }],
    });
    const afterRegroup = (await executeIntelligence(store, 'fixb', 'selects.get', {})) as {
      selectsRevision: string;
      items: Array<{ selectId: string; eventGroup: string }>;
    };
    assert.equal(afterRegroup.items.find((i) => i.selectId === 'sel_main')?.eventGroup, '操场_人工锁定');

    // P1-1 replace: AI replace:true 仅提交 sel_main -> 锁定事件成员 sel_alt、音频 sel_aud 与人工主选不得丢失
    await executeIntelligence(store, 'fixb', 'selects.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: afterRegroup.selectsRevision,
      replace: true,
      items: [{ selectId: 'sel_main', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: '操场_人工锁定' }],
    });
    const afterReplaceSel = (await executeIntelligence(store, 'fixb', 'selects.get', {})) as {
      items: Array<{ selectId: string }>;
    };
    assert.ok(afterReplaceSel.items.some((i) => i.selectId === 'sel_main'));
    assert.ok(afterReplaceSel.items.some((i) => i.selectId === 'sel_alt'));
    assert.ok(afterReplaceSel.items.some((i) => i.selectId === 'sel_aud'));

    // P1-2 newgroup: AI 更换 comparisonGroupId 提交 replace:true -> 组内主备与单条决策必须一致，不得备选同时为主选
    const beforeNewGrp = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as {
      decisionRevision: string;
      selectsRevision: string;
    };
    await executeIntelligence(store, 'fixb', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: beforeNewGrp.selectsRevision,
      expectedDecisionRevision: beforeNewGrp.decisionRevision,
      replace: true,
      comparisonGroups: [{
        comparisonGroupId: 'new_group', eventId: 'evt_1', title: 'AI重组',
        candidateSelectIds: ['sel_main', 'sel_alt'], primarySelectIds: ['sel_main'], alternativeSelectIds: ['sel_alt'],
        outcome: 'PRIMARY_WITH_ALTERNATIVES',
      }],
      decisions: [{
        decisionId: 'dec_main', selectId: 'sel_main', decisionType: 'preferred', comparisonGroupId: 'new_group',
        reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '模拟换组重提', evidenceIds: [evV.evidenceId, evA.evidenceId],
      }],
    });
    store.closeAllWatchers();
    store = new ProjectStore(dir);
    const afterNewGrp = (await executeIntelligence(store, 'fixb', 'decisions.get', {})) as {
      comparisonGroups: Array<{ comparisonGroupId: string; primarySelectIds: string[] }>;
      decisions: Array<{ selectId: string; comparisonGroupId?: string; decisionType: string }>;
    };
    const conflict = afterNewGrp.comparisonGroups.some((g) =>
      g.primarySelectIds.some((id) =>
        afterNewGrp.decisions.some(
          (d) => d.selectId === id && d.comparisonGroupId === g.comparisonGroupId && d.decisionType === 'alternative',
        ),
      ),
    );
    assert.equal(conflict, false, '同组决策备选不得同时列为该组主选');

    // 非破坏性校验
    assert.equal(sha256(filmPath), beforeFilmHash);
    for (const [f, h] of Object.entries(beforeAssetHashes)) {
      assert.equal(sha256(path.join(assetsDir, f)), h);
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX2: 源替换/尾字节变化缓存失效与不复活、撤证前旧selectsRevision拒写、事件改名同步音频分组', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix2-srv-'));
  let store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'fix2', name: 'VC-310-B FIX2 回归工程' });
    const projDir = path.join(dir, 'fix2');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const mainPath = path.join(assetsDir, 'main_av.mp4');
    const altPath = path.join(assetsDir, 'alt_silent.mp4');
    const ambPath = path.join(assetsDir, 'amb.wav');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', mainPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', altPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', ambPath,
    ]);

    const filmPath = path.join(projDir, 'film.html');
    const beforeFilmHash = sha256(filmPath);
    const v = new Vault(store, 'fix2');
    await startIndex(v, undefined, true);
    const inspect = (await executeIntelligence(store, 'fix2', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const libRev = inspect.libraryRevision;
    const mainAsset = inspect.assets.find((a) => a.sourcePath.endsWith('main_av.mp4'))!;
    const altAsset = inspect.assets.find((a) => a.sourcePath.endsWith('alt_silent.mp4'))!;
    const ambAsset = inspect.assets.find((a) => a.sourcePath.endsWith('amb.wav'))!;
    const mainShot = inspect.candidates.find((c) => c.assetId === mainAsset.assetId)!;
    const altShot = inspect.candidates.find((c) => c.assetId === altAsset.assetId)!;

    await executeIntelligence(store, 'fix2', 'selects.submit', {
      expectedLibraryRevision: libRev,
      items: [
        { selectId: 'sel_m', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件A', takeRole: 'best' },
        { selectId: 'sel_a', assetId: altAsset.assetId, shotId: altShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件A', takeRole: 'alternative' },
        { selectId: 'sel_aud', assetId: ambAsset.assetId, startMs: 0, endMs: 3000, eventGroup: '事件A', takeRole: 'ambience' },
        { selectId: 'sel_free', assetId: ambAsset.assetId, startMs: 1000, endMs: 3000, eventGroup: '自由组', takeRole: 'ambience' },
      ],
    });
    const evV = (await executeIntelligence(store, 'fix2', 'evidence.motion', { shotId: mainShot.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await executeIntelligence(store, 'fix2', 'evidence.motion', { shotId: mainShot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    await executeIntelligence(store, 'fix2', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }],
    });

    const curSel0 = (await executeIntelligence(store, 'fix2', 'selects.get', {})) as { selectsRevision: string };
    const evtRes = (await executeIntelligence(store, 'fix2', 'events.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: curSel0.selectsRevision,
      events: [{
        eventId: 'evt_1', name: '事件A', narrativeOrder: 0, narrativeRole: 'HOOK',
        selectIds: ['sel_m', 'sel_a'], audioSelectIds: ['sel_aud'], comparisonGroupIds: ['cmp_1'],
      }],
    })) as { selectsRevision: string; decisionRevision: string };

    const submitPreferred = async (expectedDecisionRevision?: string) => {
      const dNow = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as {
        decisionRevision: string;
        selectsRevision: string;
      };
      return executeIntelligence(store, 'fix2', 'decisions.submit', {
        expectedLibraryRevision: libRev,
        expectedSelectsRevision: dNow.selectsRevision,
        expectedDecisionRevision: expectedDecisionRevision ?? dNow.decisionRevision,
        comparisonGroups: [{
          comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比',
          candidateSelectIds: ['sel_m', 'sel_a'], outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_m'], alternativeSelectIds: ['sel_a'],
        }],
        decisions: [{
          decisionId: 'dec_m', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 'sel_m',
          decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'],
          reasonSummary: '原始已确认完整推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true,
        }],
      });
    };

    // 1. P1①: 尾字节修改 & 异源置换 -> knownRevision 不误报 unchanged，恢复原文件不复活，重新评估可成功
    for (const mutate of ['append', 'swap'] as const) {
      await submitPreferred();
      const b = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as {
        decisionRevision: string;
        selectsRevision: string;
        decisions: Array<{ validity: string; reasonSummary: string }>;
        comparisonGroups: Array<{ primarySelectIds: string[] }>;
      };
      assert.equal(b.decisions[0].validity, 'valid');
      const origBytes = fs.readFileSync(mainPath);
      try {
        if (mutate === 'append') fs.appendFileSync(mainPath, Buffer.from('QA_SOURCE_CHANGE'));
        else fs.copyFileSync(altPath, mainPath);

        const delta = (await executeIntelligence(store, 'fix2', 'decisions.get', {
          knownRevision: b.decisionRevision,
        })) as { unchanged?: boolean; decisionRevision: string };
        assert.notEqual(delta.unchanged, true, `${mutate}: 源变化时 knownRevision 不得返回 unchanged`);
        assert.notEqual(delta.decisionRevision, b.decisionRevision);

        const changed = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as typeof b;
        assert.equal(changed.decisions[0].validity, 'invalidated_source_changed');
        assert.deepEqual(changed.comparisonGroups[0].primarySelectIds, []);
      } finally {
        fs.writeFileSync(mainPath, origBytes);
      }

      const restored = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as typeof b;
      assert.notEqual(restored.decisions[0].reasonSummary, '原始已确认完整推荐', `${mutate}: 仅恢复原文件不得复活原理由`);
      assert.equal(restored.comparisonGroups[0].primarySelectIds.includes('sel_m'), false);

      store.closeAllWatchers();
      store = new ProjectStore(dir);
      const restarted = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as typeof b;
      assert.notEqual(restarted.decisions[0].reasonSummary, '原始已确认完整推荐', `${mutate}: 重启后不得复活`);
      assert.equal(restarted.comparisonGroups[0].primarySelectIds.includes('sel_m'), false);

      // 合法重新评估路径（带最新 revision）可重新提交
      await submitPreferred(restarted.decisionRevision);
      const reEvaluated = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as typeof b;
      assert.equal(reEvaluated.decisions[0].validity, 'valid');
      assert.deepEqual(reEvaluated.comparisonGroups[0].primarySelectIds, ['sel_m']);
    }

    // 2. P1②: 撤证后 decisions.get 与 selects.get 的 selectsRevision 必须一致；撤证前旧 expectedSelectsRevision 拒写无副作用
    const origSel = (await executeIntelligence(store, 'fix2', 'selects.get', {})) as {
      selectsRevision: string;
      items: Array<{ selectId: string; eventGroup: string }>;
    };
    await executeIntelligence(store, 'fix2', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: false, uncertain: true }],
    });
    const decAfterRevoke = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as {
      selectsRevision: string;
      decisionRevision: string;
    };
    const selAfterRevoke = (await executeIntelligence(store, 'fix2', 'selects.get', {})) as {
      selectsRevision: string;
    };
    assert.notEqual(selAfterRevoke.selectsRevision, origSel.selectsRevision);
    assert.equal(decAfterRevoke.selectsRevision, selAfterRevoke.selectsRevision);

    await assert.rejects(
      () =>
        executeIntelligence(store, 'fix2', 'selects.submit', {
          expectedLibraryRevision: libRev,
          expectedSelectsRevision: origSel.selectsRevision,
          items: [{ selectId: 'sel_m', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: '旧版本写入' }],
        }),
      /版本冲突/,
    );
    const readbackSel = (await executeIntelligence(store, 'fix2', 'selects.get', {})) as typeof origSel;
    assert.equal(readbackSel.items.find((i) => i.selectId === 'sel_m')?.eventGroup, '事件A');

    // 重新确认后拒旧提交、允许最新提交
    await executeIntelligence(store, 'fix2', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: true }],
    });
    await assert.rejects(() => submitPreferred(evtRes.decisionRevision), /版本冲突/);
    await submitPreferred();

    // 3. P2: 人工事件改名同步 audioSelectIds 的 eventGroup，混合请求不抢占锁定音频且允许移动自由条目
    const beforeHuman = (await executeIntelligence(store, 'fix2', 'decisions.get', {})) as {
      decisionRevision: string;
      selectsRevision: string;
    };
    const v2 = new Vault(store, 'fix2');
    const renamed = await updateDecisionsByHuman(v2, {
      expectedDecisionRevision: beforeHuman.decisionRevision,
      action: 'update_event',
      eventId: 'evt_1',
      eventName: '事件A_人工修订',
    });
    const selAfterRename = (await executeIntelligence(store, 'fix2', 'selects.get', {})) as typeof origSel;
    assert.equal(selAfterRename.items.find((i) => i.selectId === 'sel_aud')?.eventGroup, '事件A_人工修订');

    await executeIntelligence(store, 'fix2', 'events.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: renamed.selectsRevision,
      expectedDecisionRevision: renamed.decisionRevision,
      replace: true,
      events: [{
        eventId: 'mixed', name: '混合',
        selectIds: ['sel_m', 'sel_free'], audioSelectIds: ['sel_aud'], narrativeOrder: 2,
      }],
    });
    const lockedEvt = (await executeIntelligence(store, 'fix2', 'events.get', { eventId: 'evt_1' })) as {
      event: { humanLocked: boolean; audioSelectIds: string[]; name: string };
    };
    const mixedEvt = (await executeIntelligence(store, 'fix2', 'events.get', { eventId: 'mixed' })) as {
      event: { selectIds: string[]; audioSelectIds: string[] };
    };
    assert.equal(lockedEvt.event.humanLocked, true);
    assert.equal(lockedEvt.event.audioSelectIds.includes('sel_aud'), true);
    assert.equal(mixedEvt.event.audioSelectIds.includes('sel_aud'), false);
    assert.equal(mixedEvt.event.selectIds.includes('sel_free'), true);

    assert.equal(sha256(filmPath), beforeFilmHash);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX3: 精选/事件/决策写入统一校验有效版本、跨入口观察源失效持久撤回不复活且保留人工锁与重评估', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix3-srv-'));
  let store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'fix3', name: 'VC-310-B FIX3 回归工程' });
    const projDir = path.join(dir, 'fix3');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const mainPath = path.join(assetsDir, 'main_av.mp4');
    const altPath = path.join(assetsDir, 'alt_silent.mp4');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', mainPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', altPath,
    ]);

    const filmPath = path.join(projDir, 'film.html');
    const beforeFilmHash = sha256(filmPath);
    const v = new Vault(store, 'fix3');
    await startIndex(v, undefined, true);
    const inspect = (await executeIntelligence(store, 'fix3', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const libRev = inspect.libraryRevision;
    const mainAsset = inspect.assets.find((a) => a.sourcePath.endsWith('main_av.mp4'))!;
    const altAsset = inspect.assets.find((a) => a.sourcePath.endsWith('alt_silent.mp4'))!;
    const mainShot = inspect.candidates.find((c) => c.assetId === mainAsset.assetId)!;
    const altShot = inspect.candidates.find((c) => c.assetId === altAsset.assetId)!;

    await executeIntelligence(store, 'fix3', 'selects.submit', {
      expectedLibraryRevision: libRev,
      items: [
        { selectId: 'sel_m', assetId: mainAsset.assetId, shotId: mainShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件3', takeRole: 'best' },
        { selectId: 'sel_a', assetId: altAsset.assetId, shotId: altShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件3', takeRole: 'alternative' },
      ],
    });
    const evV = (await executeIntelligence(store, 'fix3', 'evidence.motion', { shotId: mainShot.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await executeIntelligence(store, 'fix3', 'evidence.motion', { shotId: mainShot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    await executeIntelligence(store, 'fix3', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }],
    });

    const curSel0 = (await executeIntelligence(store, 'fix3', 'selects.get', {})) as { selectsRevision: string };
    const evtRes = (await executeIntelligence(store, 'fix3', 'events.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: curSel0.selectsRevision,
      events: [{
        eventId: 'evt_3', name: '事件3', narrativeOrder: 0, narrativeRole: 'HOOK',
        selectIds: ['sel_m', 'sel_a'], comparisonGroupIds: ['cmp_3'],
      }],
    })) as { selectsRevision: string; decisionRevision: string };

    const submitBaseline = async () => {
      const d = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as {
        decisionRevision: string;
        selectsRevision: string;
      };
      await executeIntelligence(store, 'fix3', 'decisions.submit', {
        expectedLibraryRevision: libRev,
        expectedSelectsRevision: d.selectsRevision,
        expectedDecisionRevision: d.decisionRevision,
        comparisonGroups: [{
          comparisonGroupId: 'cmp_3', eventId: 'evt_3', title: '对比',
          candidateSelectIds: ['sel_m', 'sel_a'], outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_m'], alternativeSelectIds: ['sel_a'],
        }],
        decisions: [{
          decisionId: 'dec_m', comparisonGroupId: 'cmp_3', eventId: 'evt_3', selectId: 'sel_m',
          decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'],
          reasonSummary: '初始已确认完整推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true,
        }],
      });
    };
    await submitBaseline();

    // 1. P1-1: 撤证后即使传入当前 decisionRevision + 撤证前旧 selectsRevision，events.submit/decisions.submit/human_update 与 selects.submit 均一致拒写
    const origSel = (await executeIntelligence(store, 'fix3', 'selects.get', {})) as { selectsRevision: string };
    await executeIntelligence(store, 'fix3', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: false, uncertain: true }],
    });
    const nowDec = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as {
      decisionRevision: string;
      selectsRevision: string;
      events: Array<{ eventId: string; name: string }>;
      decisions: Array<{ decisionId: string; reasonSummary: string }>;
    };
    const nowSel = (await executeIntelligence(store, 'fix3', 'selects.get', {})) as { selectsRevision: string };
    assert.notEqual(nowSel.selectsRevision, origSel.selectsRevision);
    assert.equal(nowDec.selectsRevision, nowSel.selectsRevision);

    await assert.rejects(
      () =>
        executeIntelligence(store, 'fix3', 'events.submit', {
          expectedLibraryRevision: libRev,
          expectedSelectsRevision: origSel.selectsRevision,
          expectedDecisionRevision: nowDec.decisionRevision,
          events: [{ eventId: 'evt_3', name: '旧精选版本覆盖事件', selectIds: ['sel_m', 'sel_a'], narrativeOrder: 1 }],
        }),
      /精选清单版本冲突/,
    );
    await assert.rejects(
      () =>
        executeIntelligence(store, 'fix3', 'decisions.submit', {
          expectedLibraryRevision: libRev,
          expectedSelectsRevision: origSel.selectsRevision,
          expectedDecisionRevision: nowDec.decisionRevision,
          decisions: [{ decisionId: 'dec_m', selectId: 'sel_m', decisionType: 'needs_review', reasonSummary: '旧精选版本覆盖理由', reasonCodes: ['COMPLETE_ACTION_END'] }],
        }),
      /精选清单版本冲突/,
    );
    await assert.rejects(
      () =>
        updateDecisionsByHuman(new Vault(store, 'fix3'), {
          expectedDecisionRevision: nowDec.decisionRevision,
          expectedSelectsRevision: origSel.selectsRevision,
          action: 'update_event',
          eventId: 'evt_3',
          eventName: '人工旧精选版本覆盖',
        }),
      /精选清单版本冲突/,
    );

    const afterReject = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as typeof nowDec;
    assert.equal(afterReject.events.find((e) => e.eventId === 'evt_3')?.name, '事件3');
    assert.equal(afterReject.decisions[0].reasonSummary, nowDec.decisions[0].reasonSummary);

    // 使用当前最新 selectsRevision + decisionRevision 正常写入
    const evtCur = (await executeIntelligence(store, 'fix3', 'events.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: nowSel.selectsRevision,
      expectedDecisionRevision: nowDec.decisionRevision,
      events: [{ eventId: 'evt_3', name: '当前版本事件写入', selectIds: ['sel_m', 'sel_a'], narrativeOrder: 0 }],
    })) as { decisionRevision: string; selectsRevision: string };
    await executeIntelligence(store, 'fix3', 'decisions.submit', {
      expectedLibraryRevision: libRev,
      expectedSelectsRevision: evtCur.selectsRevision,
      expectedDecisionRevision: evtCur.decisionRevision,
      decisions: [{ decisionId: 'dec_m', selectId: 'sel_m', decisionType: 'needs_review', reasonSummary: '当前版本决策写入', reasonCodes: ['COMPLETE_ACTION_END'] }],
    });
    const afterCurrent = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as typeof nowDec;
    assert.equal(afterCurrent.events.find((e) => e.eventId === 'evt_3')?.name, '当前版本事件写入');
    assert.equal(afterCurrent.decisions[0].reasonSummary, '当前版本决策写入');

    // 2. P1-2: 仅通过 selects.get / events.list / events.get / shots.compare 单独观察源失效，恢复原文件且重启仍不复活，允许重新评估
    await executeIntelligence(store, 'fix3', 'evidence.ack', {
      acks: [{ evidenceId: evV.evidenceId, verified: true }],
    });
    for (const observerOp of ['selects.get', 'events.list', 'events.get', 'shots.compare'] as const) {
      await submitBaseline();
      const validDec = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as {
        decisionRevision: string;
        selectsRevision: string;
        decisions: Array<{ validity: string; reasonSummary: string }>;
        comparisonGroups: Array<{ primarySelectIds: string[] }>;
      };
      assert.equal(validDec.decisions[0].validity, 'valid', observerOp);

      const origBytes = fs.readFileSync(mainPath);
      try {
        fs.copyFileSync(altPath, mainPath);
        if (observerOp === 'selects.get') {
          const observed = (await executeIntelligence(store, 'fix3', 'selects.get', { knownRevision: validDec.selectsRevision })) as {
            unchanged?: boolean;
            items: Array<{ selectId: string; stale: boolean }>;
          };
          assert.notEqual(observed.unchanged, true);
          assert.equal(observed.items.find((i) => i.selectId === 'sel_m')?.stale, true);
        } else if (observerOp === 'events.list') {
          await executeIntelligence(store, 'fix3', 'events.list', { knownRevision: validDec.decisionRevision });
        } else if (observerOp === 'events.get') {
          await executeIntelligence(store, 'fix3', 'events.get', { eventId: 'evt_3' });
        } else {
          const cmp = (await executeIntelligence(store, 'fix3', 'shots.compare', { selectIds: ['sel_m', 'sel_a'] })) as {
            candidates: Array<{ selectId: string; stale: boolean; existingDecision?: { validity: string } }>;
          };
          assert.equal(cmp.candidates.find((c) => c.selectId === 'sel_m')?.stale, true);
          assert.equal(cmp.candidates.find((c) => c.selectId === 'sel_m')?.existingDecision?.validity, 'invalidated_source_changed');
        }
      } finally {
        fs.writeFileSync(mainPath, origBytes);
      }

      const restored = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as typeof validDec;
      assert.equal(restored.decisions[0].validity, 'invalidated_source_changed', observerOp);
      assert.notEqual(restored.decisions[0].reasonSummary, '初始已确认完整推荐', observerOp);
      assert.equal(restored.comparisonGroups[0].primarySelectIds.includes('sel_m'), false, observerOp);

      store.closeAllWatchers();
      store = new ProjectStore(dir);
      const restarted = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as typeof validDec;
      assert.equal(restarted.decisions[0].validity, 'invalidated_source_changed', `${observerOp} after restart`);
      assert.notEqual(restarted.decisions[0].reasonSummary, '初始已确认完整推荐', `${observerOp} after restart`);
      assert.equal(restarted.comparisonGroups[0].primarySelectIds.includes('sel_m'), false, `${observerOp} after restart`);
    }

    // 显式重新评估可恢复有效结论
    await submitBaseline();
    const finalValid = (await executeIntelligence(store, 'fix3', 'decisions.get', {})) as {
      decisions: Array<{ validity: string }>;
      comparisonGroups: Array<{ primarySelectIds: string[] }>;
    };
    assert.equal(finalValid.decisions[0].validity, 'valid');
    assert.deepEqual(finalValid.comparisonGroups[0].primarySelectIds, ['sel_m']);

    assert.equal(sha256(filmPath), beforeFilmHash);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
