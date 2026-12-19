import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeGapAfter, createEmptyProject, parseFilmHtml } from '@vlogcut/core';
import { getFfmpegPath, probeMediaMetadata, renderProjectToMp4, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { startIndex } from '../intelligence/library.js';
import { updateSelectByHuman } from '../intelligence/selects.js';
import { updateDecisionsByHuman } from '../intelligence/decisions.js';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function createSyntheticFixtureSuite(projDir: string) {
  const ff = getFfmpegPath();
  const assetsDir = path.join(projDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  // 1) 15s 竖屏多高光片段（含两个不相邻高光 [1..4s], [10..13s]，中间 [5..9s] 将被排除）
  await runMedia(ff, [
    '-y',
    '-f', 'lavfi', '-i', "testsrc2=s=270x480:r=15:d=15,drawbox=x=20:y=40:w='if(between(t,5,9),220,0)':h=80:color=red@0.9:t=fill",
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=15',
    '-c:v', 'libx264', '-c:a', 'aac',
    path.join(assetsDir, 'multi_vert_15s.mp4'),
  ]);

  // 2) 6s 横屏 16:9 素材（用于横竖混排验证 objectFit=contain）
  await runMedia(ff, [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=s=480x270:r=15:d=6',
    '-f', 'lavfi', '-i', 'sine=frequency=523:sample_rate=44100:duration=6',
    '-c:v', 'libx264', '-c:a', 'aac',
    path.join(assetsDir, 'land_broll_6s.mp4'),
  ]);

  // 3) 4s 备选 Take 竖屏静音片段（用于 Take 比较组主/备选 + 人工替换 Take）
  await runMedia(ff, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=teal:s=270x480:r=15:d=4',
    '-c:v', 'libx264', '-an',
    path.join(assetsDir, 'alt_take_4s.mp4'),
  ]);

  // 4) 独立环境声音频 4s
  await runMedia(ff, [
    '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=4',
    '-c:a', 'pcm_s16le',
    path.join(assetsDir, 'ambience_4s.wav'),
  ]);

  return {
    multiVert: path.join(assetsDir, 'multi_vert_15s.mp4'),
    landBroll: path.join(assetsDir, 'land_broll_6s.mp4'),
    altTake: path.join(assetsDir, 'alt_take_4s.mp4'),
    ambWav: path.join(assetsDir, 'ambience_4s.wav'),
  };
}

test('VC-310-C C1+C3 核心闭环：多高光同源、独立音频、横竖混排、必用/排除/受保护裁剪、预演视频、应用编辑与持久化导出', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310c-main-'));
  const store = new ProjectStore(dir);
  let reopenedStore: ProjectStore | undefined;

  try {
    store.createProject({ id: 'vc310c', name: 'VC-310-C 竖屏闭环工程', width: 1080, height: 1920, fps: 30 });
    const projDir = path.join(dir, 'vc310c');
    const files = await createSyntheticFixtureSuite(projDir);
    const filmPath = path.join(projDir, 'film.html');
    const rawHashes = {
      multiVert: sha256(files.multiVert),
      landBroll: sha256(files.landBroll),
      altTake: sha256(files.altTake),
      ambWav: sha256(files.ambWav),
    };

    const vault = new Vault(store, 'vc310c');
    await startIndex(vault, undefined, true);
    const inspect = (await executeIntelligence(store, 'vc310c', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const findAsset = (suffix: string) => inspect.assets.find((a) => a.sourcePath.endsWith(suffix))!;
    const aMulti = findAsset('multi_vert_15s.mp4');
    const aLand = findAsset('land_broll_6s.mp4');
    const aAlt = findAsset('alt_take_4s.mp4');
    const aAmb = findAsset('ambience_4s.wav');

    const findShotForRange = (assetId: string, startMs: number, endMs: number) =>
      inspect.candidates.find((c) => c.assetId === assetId && (c as { startMs?: number }).startMs! <= startMs && (c as { endMs?: number }).endMs! >= endMs) ??
      inspect.candidates.find((c) => c.assetId === assetId)!;

    const shotMulti1 = findShotForRange(aMulti.assetId, 1000, 4000);
    const shotMulti2 = findShotForRange(aMulti.assetId, 10000, 13500);
    const shotLand = inspect.candidates.find((c) => c.assetId === aLand.assetId)!;
    const shotAlt = inspect.candidates.find((c) => c.assetId === aAlt.assetId)!;
    const shotAmb = inspect.candidates.find((c) => c.assetId === aAmb.assetId);

    // 为镜头准备真实证据并 ack（满足 C1/3.1-B 真实证据核验要求）
    const evM1 = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotMulti1.shotId, mode: 'motion_clip', startMs: 1000, endMs: 4200 })) as { evidenceId: string };
    const evM2 = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotMulti2.shotId, mode: 'motion_clip', startMs: 10000, endMs: 13800 })) as { evidenceId: string };
    const evL = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotLand.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotAlt.shotId, mode: 'motion_clip', startMs: 0, endMs: 3800 })) as { evidenceId: string };
    const evAudioM1 = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotMulti1.shotId, mode: 'audio_snippet', startMs: 1000, endMs: 4200 })) as { evidenceId: string };
    const evAudioM2 = (await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotMulti2.shotId, mode: 'audio_snippet', startMs: 10000, endMs: 13800 })) as { evidenceId: string };
    const evAudioAmb = shotAmb
      ? ((await executeIntelligence(store, 'vc310c', 'evidence.motion', { shotId: shotAmb.shotId, mode: 'audio_snippet', startMs: 0, endMs: 3800 })) as { evidenceId: string })
      : undefined;
    const allEvIds = [
      evM1.evidenceId,
      evM2.evidenceId,
      evL.evidenceId,
      evA.evidenceId,
      evAudioM1.evidenceId,
      evAudioM2.evidenceId,
      ...(evAudioAmb ? [evAudioAmb.evidenceId] : []),
    ];
    await executeIntelligence(store, 'vc310c', 'evidence.ack', {
      acks: allEvIds.map((evidenceId) => ({ evidenceId, verified: true })),
    });

    // 提交同一资产多个不相邻高光 + 明确排除区间 + 横屏 B-roll + 备选 Take + 独立环境声
    const selRes = (await executeIntelligence(store, 'vc310c', 'selects.submit', {
      expectedLibraryRevision: inspect.libraryRevision,
      idempotencyKey: 'c-sel-1',
      items: [
        {
          selectId: 'sel_hi_1',
          assetId: aMulti.assetId,
          shotId: shotMulti1.shotId,
          startMs: 1000,
          endMs: 4000,
          eventGroup: '开场动作',
          takeRole: 'highlight',
          protectedRanges: [{ startMs: 1200, endMs: 3600 }],
          evidenceIds: [evM1.evidenceId, evAudioM1.evidenceId],
          semanticNote: '第一个动作高光',
        },
        {
          selectId: 'sel_mid_excl',
          assetId: aMulti.assetId,
          startMs: 5000,
          endMs: 9000,
          eventGroup: '排除废片',
          takeRole: 'reject',
          evidenceIds: [],
          semanticNote: '中间穿帮红框区间（需排除）',
        },
        {
          selectId: 'sel_hi_2',
          assetId: aMulti.assetId,
          shotId: shotMulti2.shotId,
          startMs: 10000,
          endMs: 13500,
          eventGroup: '结尾定格',
          takeRole: 'best',
          evidenceIds: [evM2.evidenceId, evAudioM2.evidenceId],
          semanticNote: '同一镜头后段第二个高光',
        },
        {
          selectId: 'sel_land_broll',
          assetId: aLand.assetId,
          shotId: shotLand.shotId,
          startMs: 500,
          endMs: 3500,
          eventGroup: '横屏空镜',
          takeRole: 'broll',
          evidenceIds: [evL.evidenceId],
        },
        {
          selectId: 'sel_alt_take',
          assetId: aAlt.assetId,
          shotId: shotAlt.shotId,
          startMs: 0,
          endMs: 3500,
          eventGroup: '结尾定格',
          takeRole: 'alternative',
          evidenceIds: [evA.evidenceId],
        },
        {
          selectId: 'sel_reserve_keep',
          assetId: aAlt.assetId,
          shotId: shotAlt.shotId,
          startMs: 500,
          endMs: 2500,
          eventGroup: '备忘留存',
          takeRole: 'alternative',
          evidenceIds: [evA.evidenceId],
        },
        {
          selectId: 'sel_amb',
          assetId: aAmb.assetId,
          ...(shotAmb ? { shotId: shotAmb.shotId } : {}),
          startMs: 0,
          endMs: 3500,
          eventGroup: '结尾定格',
          takeRole: 'ambience',
          evidenceIds: evAudioAmb ? [evAudioAmb.evidenceId] : [],
        },
      ],
    })) as { selectsRevision: string };

    // 人工排除中间穿帮段，普通保留 sel_reserve_keep（不得强制入片），并将 sel_land_broll 设为必用
    const exclUpd = await updateSelectByHuman(vault, {
      selectId: 'sel_mid_excl',
      expectedSelectsRevision: selRes.selectsRevision,
      humanDecision: 'exclude',
      humanNote: '中间红框区间明确不用',
    });
    const keepUpd = await updateSelectByHuman(vault, {
      selectId: 'sel_reserve_keep',
      expectedSelectsRevision: exclUpd.selectsRevision,
      humanDecision: 'keep',
      humanNote: '普通保留候选，不强制入片',
    });
    const mustUpd = await updateSelectByHuman(vault, {
      selectId: 'sel_land_broll',
      expectedSelectsRevision: keepUpd.selectsRevision,
      humanDecision: 'keep',
      mustInclude: true,
      humanNote: '横屏关键空镜必用',
    });

    // 提交比较组、决策、与逆于原始拍摄顺序的事件序（先放结尾定格，再放开场与空镜）
    await executeIntelligence(store, 'vc310c', 'decisions.submit', {
      expectedLibraryRevision: inspect.libraryRevision,
      expectedSelectsRevision: mustUpd.selectsRevision,
      comparisonGroups: [
        {
          comparisonGroupId: 'cmp_end',
          title: '结尾主/备选',
          candidateSelectIds: ['sel_hi_2', 'sel_alt_take'],
          outcome: 'PRIMARY_WITH_ALTERNATIVES',
          primarySelectIds: ['sel_hi_2'],
          alternativeSelectIds: ['sel_alt_take'],
        },
      ],
      decisions: [
        {
          decisionId: 'dec_hi1',
          selectId: 'sel_hi_1',
          decisionType: 'preferred',
          recommendedRole: 'HOOK',
          reasonSummary: '前置高光起手',
          evidenceIds: [evM1.evidenceId, evAudioM1.evidenceId],
        },
        {
          decisionId: 'dec_hi2',
          comparisonGroupId: 'cmp_end',
          selectId: 'sel_hi_2',
          decisionType: 'preferred',
          recommendedRole: 'ENDING',
          reasonSummary: '结尾动作清晰，备选为静音替补机位',
          evidenceIds: [evM2.evidenceId, evAudioM2.evidenceId],
          alternatives: [{ selectId: 'sel_alt_take', relation: 'alternative', reason: '静音备选机位' }],
        },
      ],
    });
    const decManifest = (await executeIntelligence(store, 'vc310c', 'decisions.get', {})) as {
      selectsRevision: string;
      decisionRevision: string;
    };

    const brief = { topic: '竖屏合成闭环', genre: 'daily-lifestyle', targetDurationSec: 10, aspectRatio: '9:16' as const };

    // 反例拒绝1：尝试直接引用被排除的 sel_mid_excl 必须拒绝
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310c', 'story.create', {
          brief,
          expectedSelectsRevision: decManifest.selectsRevision,
          expectedDecisionRevision: decManifest.decisionRevision,
          chapters: [{ id: 'c_bad', name: '误用排除', selectIds: ['sel_mid_excl', 'sel_land_broll'] }],
          explanation: 'illegal excluded test',
        }),
      /已被排除/,
    );

    // 反例拒绝2：遗漏明确必用的 sel_land_broll 必须拒绝
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310c', 'story.create', {
          brief,
          expectedSelectsRevision: decManifest.selectsRevision,
          expectedDecisionRevision: decManifest.decisionRevision,
          chapters: [{ id: 'c_omit', name: '遗漏必用', selectIds: ['sel_hi_1', 'sel_hi_2'] }],
          explanation: 'omitted mandatory test',
        }),
      /明确必用精选未编入/,
    );

    // 反例拒绝3：裁剪截断受保护区间 [1200, 3600] 必须拒绝
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310c', 'story.create', {
          brief,
          expectedSelectsRevision: decManifest.selectsRevision,
          expectedDecisionRevision: decManifest.decisionRevision,
          chapters: [
            {
              id: 'c_trunc',
              name: '截断动作',
              entries: [
                { selectId: 'sel_hi_1', startMs: 1500, endMs: 3200 },
                { selectId: 'sel_land_broll' },
              ],
            },
          ],
          explanation: 'truncated protected range',
        }),
      /截断受保护动作\/对白区间/,
    );

    // 反例拒绝4：重复使用同一高光 selectId 必须拒绝
    await assert.rejects(
      () =>
        executeIntelligence(store, 'vc310c', 'story.create', {
          brief,
          expectedSelectsRevision: decManifest.selectsRevision,
          expectedDecisionRevision: decManifest.decisionRevision,
          chapters: [
            { id: 'c_dup', name: '重复高光', selectIds: ['sel_hi_1', 'sel_hi_1', 'sel_land_broll'] },
          ],
          explanation: 'duplicate selectId',
        }),
      /不允许重复使用/,
    );

    // 正常提交流水线：推荐叙事顺序倒序（先结尾高光+独立环境声，再横屏B-roll，再开场高光），不强制含 sel_reserve_keep
    const created = (await executeIntelligence(store, 'vc310c', 'story.create', {
      brief,
      expectedSelectsRevision: decManifest.selectsRevision,
      expectedDecisionRevision: decManifest.decisionRevision,
      chapters: [
        {
          id: 'ch_open',
          name: '倒叙高潮',
          entries: [{ selectId: 'sel_hi_2', audioSelectId: 'sel_amb', role: 'HOOK' }],
        },
        {
          id: 'ch_broll',
          name: '横屏空镜',
          selectIds: ['sel_land_broll'],
        },
        {
          id: 'ch_return',
          name: '回溯开场',
          selectIds: ['sel_hi_1'],
        },
      ],
      explanation: '按精选区间直编译（非拍摄原始时间顺序），验证普通保留不强制入片',
    })) as {
      status: string;
      baseRevision: string;
      selectsRevision: string;
      decisionRevision: string;
      plans: Array<{ planId: string }>;
    };

    const planId = created.plans[0].planId;
    assert.equal(created.status, 'draft');

    await assert.rejects(() => executeIntelligence(store, 'vc310c', 'story.create', {
      brief: { ...brief, targetDurationSec: 2 }, expectedSelectsRevision: decManifest.selectsRevision,
      expectedDecisionRevision: decManifest.decisionRevision,
      chapters: [{ id: 'short', name: '必用超时', selectIds: ['sel_land_broll'] }], explanation: '必用时长冲突',
    }), /超过目标时长/);
    for (const selection of [['missing'], ['ch_open', 'missing']]) {
      await assert.rejects(() => executeIntelligence(store, 'vc310c', 'roughcut.preview', { planId, selection }), /未知初剪选区/);
    }
    const partial = await executeIntelligence(store, 'vc310c', 'roughcut.preview', {
      planId, selection: ['ch_open'],
    }) as {previewId: string; warnings: string[]};
    assert.ok(partial.warnings.some(w => w.includes('仅供局部试看')));
    await assert.rejects(() => executeIntelligence(store, 'vc310c', 'roughcut.apply', {
      planId, selection: ['ch_open'], expectedRevision: created.baseRevision, previewId: partial.previewId,
    }), /必用/);
    // 草稿尚未应用前，film.html 仍保持为空工程，零修改
    assert.equal(parseFilmHtml(fs.readFileSync(filmPath, 'utf8')).tracks.every((t) => t.clips.length === 0), true);

    // 生成真实 480p 可播放预览 MP4 与差异对比
    const previewRes = (await executeIntelligence(store, 'vc310c', 'roughcut.preview', {
      planId,
      renderWatch: true,
    })) as {
      previewId: string;
      baseRevision: string;
      watchFile?: string;
      diff?: { before: { clipCount: number }; after: { clipCount: number; durationMs: number } };
      rows: Array<{
        selectId?: string;
        clipId: string;
        startMs: number;
        endMs: number;
        atMs: number;
        objectFit?: string;
      }>;
    };
    assert.ok(previewRes.watchFile, 'roughcut.preview({ renderWatch: true }) 必须生成可播放预览文件');
    const previewAbs = path.join(projDir, previewRes.watchFile!);
    assert.ok(fs.existsSync(previewAbs));
    const watchProbe = await probeMediaMetadata(previewAbs);
    assert.equal(watchProbe.width, 270);
    assert.equal(watchProbe.height, 480);
    assert.ok(watchProbe.duration > 8, '预览视频时长应覆盖全部 3 个主选视觉区间 (~9.5s)');
    assert.equal(previewRes.diff?.before.clipCount, 0);
    assert.ok((previewRes.diff?.after.clipCount ?? 0) >= 4);

    // 同片多高光（sel_hi_2 与 sel_hi_1 来自同一 assetId）拥有独立 clipId 与精准入出点
    const rHi2 = previewRes.rows.find((r) => r.selectId === 'sel_hi_2')!;
    const rHi1 = previewRes.rows.find((r) => r.selectId === 'sel_hi_1')!;
    const rLand = previewRes.rows.find((r) => r.selectId === 'sel_land_broll')!;
    const rAmb = previewRes.rows.find((r) => r.selectId === 'sel_amb')!;
    assert.notEqual(rHi2.clipId, rHi1.clipId);
    assert.equal(rHi2.atMs, 0);
    assert.equal(rHi2.startMs, 10000);
    assert.equal(rHi2.endMs, 13500);
    assert.equal(rHi1.atMs, 6500);
    assert.equal(rHi1.startMs, 1000);
    assert.equal(rHi1.endMs, 4000);
    assert.equal(rLand.objectFit, 'contain', '横屏素材入竖屏工程应默认 contain 防止裁切');
    assert.ok(rAmb, '独立音频精选必须编入音轨');

    // 应用到正式可编辑时间轴（验证幂等重放）
    const applyRes = (await executeIntelligence(store, 'vc310c', 'roughcut.apply', {
      planId,
      expectedRevision: previewRes.baseRevision,
      previewId: previewRes.previewId,
    })) as { revision: string; duplicate: boolean };
    assert.equal(applyRes.duplicate, false);

    const dupApply = (await executeIntelligence(store, 'vc310c', 'roughcut.apply', {
      planId,
      expectedRevision: previewRes.baseRevision,
      previewId: previewRes.previewId,
    })) as { duplicate: boolean };
    assert.equal(dupApply.duplicate, true);

    // 校验可编辑时间轴含 provenance 与备选 Take，未包含被排除段与未强制保留段
    const appliedSnap = await store.loadProject('vc310c');
    const allClips = appliedSnap.project.tracks.flatMap((t) => t.clips);
    const clipHi2 = allClips.find((c) => c.provenance?.selectId === 'sel_hi_2')!;
    const clipHi1 = allClips.find((c) => c.provenance?.selectId === 'sel_hi_1')!;
    const clipAmb = allClips.find((c) => c.provenance?.selectId === 'sel_amb')!;
    assert.ok(clipHi2 && clipHi1 && clipAmb);
    assert.equal(allClips.some((c) => c.provenance?.selectId === 'sel_mid_excl'), false);
    assert.equal(allClips.some((c) => c.provenance?.selectId === 'sel_reserve_keep'), false);
    assert.equal(clipHi2.provenance?.alternatives?.[0]?.selectId, 'sel_alt_take');

    // C3 人工接管编辑（切点微调 + 替换备选 Take + 调节音量 + 撤销/重做验证 + 重开持久化 + MP4 导出）
    // 1) 切点调整（把 sel_hi_1 源出点从 4.0s 收紧到 3.0s）
    const trimSnap = (await store.executeOp('vc310c', {
      type: 'update_clip',
      source: 'human',
      clipId: clipHi1.id,
      patch: { outPoint: 3.0 },
      expectedRevision: appliedSnap.revision,
    })).snapshot;
    assert.equal(
      trimSnap.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipHi1.id)?.outPoint,
      3.0,
    );

    assert.equal(trimSnap.project.tracks.flatMap(t => t.clips).find(c => c.id === clipHi1.id)?.provenance?.outMs, 3000);
    const gapDoc = structuredClone(appliedSnap.project);
    const mainTrack = gapDoc.tracks.find(t => t.clips.some(c => c.id === clipHi2.id))!;
    for (const c of mainTrack.clips.slice(1)) c.at += 2;
    mainTrack.locked = true;
    assert.throws(() => closeGapAfter(gapDoc,clipHi2.id), /未锁定/);
    mainTrack.locked = false;
    assert.deepEqual(closeGapAfter(gapDoc,clipHi2.id).project.tracks,appliedSnap.project.tracks);
    // 2) 替换备选 Take（把 clipHi2 替换为 sel_alt_take）
    const altMeta = clipHi2.provenance!.alternatives![0];
    const swapSnap = (await store.executeOp('vc310c', {
      type: 'update_clip',
      source: 'human',
      clipId: clipHi2.id,
      patch: {
        src: altMeta.sourcePath,
        inPoint: altMeta.startMs / 1000,
        outPoint: altMeta.endMs / 1000,
        provenance: { ...clipHi2.provenance, selectId: altMeta.selectId },
      },
      expectedRevision: trimSnap.revision,
    })).snapshot;

    const swapped = swapSnap.project.tracks.flatMap(t => t.clips).find(c => c.id === clipHi2.id)!.provenance!;
    assert.equal(swapped.shotId, shotAlt.shotId);
    assert.equal(swapped.original?.shotId, clipHi2.provenance?.shotId);
    assert.notEqual(swapped.decisionId, clipHi2.provenance?.decisionId);
    // 3) 音量修改（将独立音频 clipAmb 音量改为 0.45）
    const volSnap = (await store.executeOp('vc310c', {
      type: 'update_clip',
      source: 'human',
      clipId: clipAmb.id,
      patch: { volume: 0.45 },
      expectedRevision: swapSnap.revision,
    })).snapshot;
    assert.ok(volSnap.revision);

    // 4) 撤销/重做往返验证
    const undoSnap = await store.undo('vc310c');
    assert.equal(undoSnap.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipAmb.id)?.volume, 1);
    const redoSnap = await store.redo('vc310c');
    assert.equal(redoSnap.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipAmb.id)?.volume, 0.45);

    // 5) 模拟关闭工程并用全新 ProjectStore 重新打开验证全部修改持久化
    store.closeAllWatchers();
    reopenedStore = new ProjectStore(dir);
    const reopened = await reopenedStore.loadProject('vc310c');
    const reopenedClips = reopened.project.tracks.flatMap((t) => t.clips);
    assert.equal(reopenedClips.find((c) => c.id === clipHi1.id)?.outPoint, 3.0);
    assert.equal(reopenedClips.find((c) => c.id === clipHi2.id)?.src, 'assets/alt_take_4s.mp4');
    assert.equal(reopenedClips.find((c) => c.id === clipHi2.id)?.provenance?.selectId, 'sel_alt_take');
    assert.equal(reopenedClips.find((c) => c.id === clipAmb.id)?.volume, 0.45);

    // 6) 导出修改后 MP4 并解码校验（原始媒体哈希不得改变）
    const exportRes = await renderProjectToMp4(projDir, reopened.project, {
      outputPath: 'exports/final_human_edited.mp4',
      width: 540,
      height: 960,
      fps: 30,
      crf: 22,
    });
    assert.ok(fs.existsSync(exportRes.outputPath));
    const finalMeta = await probeMediaMetadata(exportRes.outputPath);
    assert.equal(finalMeta.width, 540);
    assert.equal(finalMeta.height, 960);
    assert.ok(finalMeta.hasVideo && finalMeta.hasAudio);
    assert.ok(finalMeta.duration > 7 && finalMeta.duration < 10.5);

    assert.equal(sha256(files.multiVert), rawHashes.multiVert);
    assert.equal(sha256(files.landBroll), rawHashes.landBroll);
    assert.equal(sha256(files.altTake), rawHashes.altTake);
    assert.equal(sha256(files.ambWav), rawHashes.ambWav);
  } finally {
    reopenedStore?.closeAllWatchers();
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-C 安全边界：预演失效全矩阵、非空/横屏不静默改写、INSPECT_ONLY/SELECTS 禁写与取消拒绝', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310c-guards-'));
  const store = new ProjectStore(dir);

  try {
    // 子场景 A：已有非空 16:9 横屏工程不得被 9:16 计划静默改画幅或清空既有片段
    store.createProject({ id: 'landproj', name: '既有横屏非空工程', width: 1920, height: 1080, fps: 30 });
    const landFiles = await createSyntheticFixtureSuite(path.join(dir, 'landproj'));
    const initDoc = await store.loadProject('landproj');
    const seedClipSnap = (await store.executeOp('landproj', {
      type: 'add_clip',
      source: 'human',
      trackId: initDoc.project.tracks[0].id,
      clip: { type: 'video', name: '已有横屏片段', src: 'assets/land_broll_6s.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 },
      expectedRevision: initDoc.revision,
    })).snapshot;
    const vLand = new Vault(store, 'landproj');
    await startIndex(vLand, undefined, true);
    const inspL = (await executeIntelligence(store, 'landproj', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const assetV = inspL.assets.find((a) => a.sourcePath.endsWith('multi_vert_15s.mp4'))!;
    const shotV = inspL.candidates.find((c) => c.assetId === assetV.assetId)!;
    const evV = (await executeIntelligence(store, 'landproj', 'evidence.motion', { shotId: shotV.shotId, mode: 'motion_clip', startMs: 0, endMs: 5000 })) as { evidenceId: string };
    await executeIntelligence(store, 'landproj', 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true }] });
    await executeIntelligence(store, 'landproj', 'selects.submit', {
      expectedLibraryRevision: inspL.libraryRevision,
      items: [{ selectId: 'sel_v1', assetId: assetV.assetId, shotId: shotV.shotId, startMs: 0, endMs: 3000, eventGroup: '横屏工程内竖屏', evidenceIds: [evV.evidenceId] }],
    });
    const landDec = (await executeIntelligence(store, 'landproj', 'decisions.get', {})) as { selectsRevision: string };
    await assert.rejects(
      () =>
        executeIntelligence(store, 'landproj', 'story.create', {
          brief: { topic: '冲突测试', genre: 'daily-lifestyle', targetDurationSec: 5, aspectRatio: '9:16' },
          expectedSelectsRevision: landDec.selectsRevision,
          chapters: [{ id: 'ch_x', name: '冲突章', selectIds: ['sel_v1'] }],
          explanation: 'should reject reframing 16:9 project to 9:16',
        }),
      /拒绝静默修改画幅/,
    );
    const intactLand = await store.loadProject('landproj');
    assert.equal(intactLand.project.width, 1920);
    assert.equal(intactLand.project.height, 1080);
    assert.equal(intactLand.project.tracks[0].clips.length, 1);

    // 子场景 B：预演后各种变更使旧 previewId 立刻失效（Take改选 / 排除 / 证据撤回 / 源替换+恢复 / 时间轴改写 / 草稿取消 / SELECTS 禁写）
    store.createProject({ id: 'inv', name: '预演失效工程', width: 1080, height: 1920, fps: 30 });
    const invFiles = await createSyntheticFixtureSuite(path.join(dir, 'inv'));
    const vInv = new Vault(store, 'inv');
    await startIndex(vInv, undefined, true);
    const inspI = (await executeIntelligence(store, 'inv', 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const aM = inspI.assets.find((a) => a.sourcePath.endsWith('multi_vert_15s.mp4'))!;
    const aA = inspI.assets.find((a) => a.sourcePath.endsWith('alt_take_4s.mp4'))!;
    const sM = inspI.candidates.find((c) => c.assetId === aM.assetId)!;
    const sA = inspI.candidates.find((c) => c.assetId === aA.assetId)!;
    const e1 = (await executeIntelligence(store, 'inv', 'evidence.motion', { shotId: sM.shotId, mode: 'motion_clip', startMs: 0, endMs: 5000 })) as { evidenceId: string };
    const e1Aud = (await executeIntelligence(store, 'inv', 'evidence.motion', { shotId: sM.shotId, mode: 'audio_snippet', startMs: 0, endMs: 5000 })) as { evidenceId: string };
    const e2 = (await executeIntelligence(store, 'inv', 'evidence.motion', { shotId: sA.shotId, mode: 'motion_clip', startMs: 0, endMs: 3500 })) as { evidenceId: string };
    await executeIntelligence(store, 'inv', 'evidence.ack', {
      acks: [
        { evidenceId: e1.evidenceId, verified: true },
        { evidenceId: e1Aud.evidenceId, verified: true },
        { evidenceId: e2.evidenceId, verified: true },
      ],
    });
    await executeIntelligence(store, 'inv', 'selects.submit', {
      expectedLibraryRevision: inspI.libraryRevision,
      items: [
        { selectId: 's1', assetId: aM.assetId, shotId: sM.shotId, startMs: 1000, endMs: 4000, eventGroup: '组1', evidenceIds: [e1.evidenceId, e1Aud.evidenceId] },
        { selectId: 's2', assetId: aA.assetId, shotId: sA.shotId, startMs: 0, endMs: 3000, eventGroup: '组1', takeRole: 'alternative', evidenceIds: [e2.evidenceId] },
      ],
    });
    const dec0 = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as { selectsRevision: string; decisionRevision: string };
    await executeIntelligence(store, 'inv', 'decisions.submit', {
      expectedLibraryRevision: inspI.libraryRevision,
      expectedSelectsRevision: dec0.selectsRevision,
      expectedDecisionRevision: dec0.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cg1', title: '比选', candidateSelectIds: ['s1', 's2'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s1'], alternativeSelectIds: ['s2'] }],
      decisions: [{ decisionId: 'd1', comparisonGroupId: 'cg1', selectId: 's1', decisionType: 'preferred', recommendedRole: 'ACTION', reasonSummary: '主选', evidenceIds: [e1.evidenceId, e1Aud.evidenceId] }],
    });

    const mkDraft = async () => {
      const dm = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as { selectsRevision: string; decisionRevision: string };
      const c = (await executeIntelligence(store, 'inv', 'story.create', {
        brief: { topic: '失效测试', genre: 'daily-lifestyle', targetDurationSec: 5, aspectRatio: '9:16' },
        expectedSelectsRevision: dm.selectsRevision,
        expectedDecisionRevision: dm.decisionRevision,
        chapters: [{ id: 'c1', name: '第一段', selectIds: ['s1'] }],
        explanation: 'valid draft',
      })) as { baseRevision: string; plans: Array<{ planId: string }> };
      const pv = (await executeIntelligence(store, 'inv', 'roughcut.preview', { planId: c.plans[0].planId })) as { previewId: string };
      return { planId: c.plans[0].planId, baseRevision: c.baseRevision, previewId: pv.previewId, dm };
    };

    // (1) SELECTS / INSPECT_ONLY 模式禁止修改时间轴
    await executeIntelligence(store, 'inv', 'director.start', {
      brief: { topic: '精选只读锁', genre: 'daily-lifestyle', targetDurationSec: 5, aspectRatio: '9:16' },
      workflowMode: 'SELECTS',
      autoIndex: false,
    });
    const d1 = await mkDraft();
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d1.planId, expectedRevision: d1.baseRevision, previewId: d1.previewId }),
      /SELECTS.*禁止修改正式时间轴/,
    );
    await executeIntelligence(store, 'inv', 'director.cancel', { reason: 'done lock check' });

    // (2) 取消草稿后禁止应用与再预演
    await executeIntelligence(store, 'inv', 'roughcut.cancel', { planId: d1.planId });
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d1.planId, expectedRevision: d1.baseRevision, previewId: d1.previewId }),
      /已取消/,
    );

    // (3) 预演后人工在比较组切换主选 Take -> 旧 previewId 拒绝应用
    const d2 = await mkDraft();
    await updateDecisionsByHuman(vInv, {
      expectedDecisionRevision: d2.dm.decisionRevision,
      expectedSelectsRevision: d2.dm.selectsRevision,
      action: 'set_primary',
      comparisonGroupId: 'cg1',
      selectId: 's2',
      reason: '人工切换主选为 s2',
    });
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d2.planId, expectedRevision: d2.baseRevision, previewId: d2.previewId }),
      /精选清单|决策|主备选|预演已变化/,
    );

    // 解锁 s2 并重置为 AI 主选 s1 以便后续预演失效场景
    const dmUnlock = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as { selectsRevision: string; decisionRevision: string };
    await updateDecisionsByHuman(vInv, {
      expectedDecisionRevision: dmUnlock.decisionRevision,
      expectedSelectsRevision: dmUnlock.selectsRevision,
      action: 'set_primary',
      comparisonGroupId: 'cg1',
      selectId: 's2',
      unlock: true,
    });
    const dmResubmit = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as { selectsRevision: string; decisionRevision: string };
    await executeIntelligence(store, 'inv', 'decisions.submit', {
      expectedLibraryRevision: inspI.libraryRevision,
      expectedSelectsRevision: dmResubmit.selectsRevision,
      expectedDecisionRevision: dmResubmit.decisionRevision,
      replace: true,
      comparisonGroups: [{ comparisonGroupId: 'cg1', title: '比选', candidateSelectIds: ['s1', 's2'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s1'], alternativeSelectIds: ['s2'] }],
      decisions: [{ decisionId: 'd1', comparisonGroupId: 'cg1', selectId: 's1', decisionType: 'preferred', recommendedRole: 'ACTION', reasonSummary: '主选', evidenceIds: [e1.evidenceId, e1Aud.evidenceId] }],
    });

    // (4) 预演后证据撤销 -> 旧 previewId 拒绝应用
    const d3 = await mkDraft();
    await executeIntelligence(store, 'inv', 'evidence.ack', {
      acks: [{ evidenceId: e1.evidenceId, verified: false, findings: '撤销确认' }],
    });
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d3.planId, expectedRevision: d3.baseRevision, previewId: d3.previewId }),
      /证据确认\/撤销状态已变化/,
    );
    await executeIntelligence(store, 'inv', 'evidence.ack', {
      acks: [{ evidenceId: e1.evidenceId, verified: true }],
    });
    const dmAfterReack = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as {
      selectsRevision: string;
      decisionRevision: string;
    };
    await executeIntelligence(store, 'inv', 'decisions.submit', {
      expectedLibraryRevision: inspI.libraryRevision,
      expectedSelectsRevision: dmAfterReack.selectsRevision,
      expectedDecisionRevision: dmAfterReack.decisionRevision,
      replace: true,
      comparisonGroups: [{ comparisonGroupId: 'cg1', title: '比选', candidateSelectIds: ['s1', 's2'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s1'], alternativeSelectIds: ['s2'] }],
      decisions: [{ decisionId: 'd1', comparisonGroupId: 'cg1', selectId: 's1', decisionType: 'preferred', recommendedRole: 'ACTION', reasonSummary: '重新确认后显式重评估主选', evidenceIds: [e1.evidenceId, e1Aud.evidenceId] }],
    });

    // (5) 预演后人工修改时间轴导致 revision 变化 -> 旧 expectedRevision 拒绝覆盖
    const d4 = await mkDraft();
    const preInvSnap = await store.loadProject('inv');
    await store.executeOp('inv', {
      type: 'add_marker',
      source: 'human',
      marker: { time: 0.5, label: '人工标记' },
      expectedRevision: preInvSnap.revision,
    });
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d4.planId, expectedRevision: d4.baseRevision, previewId: d4.previewId }),
      /版本冲突/,
    );

    // (6) 预演后源素材被替换并即使恢复原字节 -> 触发 FIX3 源变更保护，旧计划拒绝应用
    const d5 = await mkDraft();
    const origBytes = fs.readFileSync(invFiles.multiVert);
    fs.copyFileSync(invFiles.altTake, invFiles.multiVert);
    // 即使随后把字节写回（mtime 已变或经过一次查询观察失效）
    await executeIntelligence(store, 'inv', 'selects.get', {});
    fs.writeFileSync(invFiles.multiVert, origBytes);
    await assert.rejects(
      () => executeIntelligence(store, 'inv', 'roughcut.apply', { planId: d5.planId, expectedRevision: d5.baseRevision, previewId: d5.previewId }),
      /失效|变更/,
    );
    const decAfterRestore = (await executeIntelligence(store, 'inv', 'decisions.get', {})) as {
      decisions: Array<{ decisionId: string; validity: string }>;
    };
    assert.equal(decAfterRestore.decisions.find((d) => d.decisionId === 'd1')?.validity, 'invalidated_source_changed');
    assert.ok(landFiles && seedClipSnap);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
