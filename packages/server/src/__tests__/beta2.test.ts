import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { defaultClipForDoc, updateTrack } from '@vlogcut/core';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence, operations } from '../intelligence/operations.js';
import { clearKnowledgeCache, loadKnowledgeBase, recommendKnowledge } from '../intelligence/knowledge.js';
import { startIndex, readShots } from '../intelligence/library.js';

const VALID_SCENE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head>
<body>
<h1 id="title">初始标题</h1>
<svg id="diagram" width="200" height="80"><rect id="bar" x="0" y="20" width="50" height="20"/></svg>
<script>
window.film = {
  ready: document.fonts ? document.fonts.ready : Promise.resolve(),
  frame(t) {
    const bar = document.getElementById('bar');
    if (bar) bar.setAttribute('width', String(Math.round(50 + t * 30)));
  }
};
</script>
</body></html>`;

test('Beta 2 B2-01~B2-08 服务端全量校验：知识依据、方案反模板、OpenFilm场景覆盖、Storyboard、工艺与声音、审美门禁及偏好隔离', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-beta2-srv-'));
  const store = new ProjectStore(dir);
  const prevNoBrowser = process.env.VLOGCUT_NO_BROWSER;
  process.env.VLOGCUT_NO_BROWSER = '1';
  try {
    // 1. B2-01 知识库与证据边界
    clearKnowledgeCache();
    const docs = loadKnowledgeBase();
    assert.ok(docs.length >= 24, `expected >=24 knowledge docs, got ${docs.length}`);
    const techDoc = docs.find((d) => d.id === 'creators/tech-product-craft');
    assert.ok(techDoc, 'creators/tech-product-craft should exist');
    assert.ok(techDoc.evidenceLevel && techDoc.evidenceLevel.length > 0, 'creator doc must have evidenceLevel');
    assert.ok(techDoc.evidenceBoundary && techDoc.evidenceBoundary.length > 0, 'creator doc must have evidenceBoundary');
    assert.ok(techDoc.sources && techDoc.sources.length > 0, 'creator doc must have sources');
    const recs = recommendKnowledge({ intent: 'software product demo', genre: 'tech-review', hasDialogue: true });
    assert.ok(recs.some((r) => r.id === 'creators/tech-product-craft'));

    // 2. 确认 14 个新操作已注册且读写通道正确
    for (const [name, isRead] of [
      ['knowledge.concepts', true],
      ['storyboard.create', false],
      ['storyboard.get', true],
      ['storyboard.update', false],
      ['storyboard.preview', false],
      ['scene.validate', true],
      ['scene.create_editable', false],
      ['scene.update_overrides', false],
      ['scene.preview_frame', false],
      ['craft.analyze', true],
      ['audio.design', true],
      ['review.aesthetic', false],
      ['review.rubric', true],
      ['preferences.manage', false],
    ] as const) {
      assert.equal(operations.get(name)?.read, isRead, `op ${name} read flag mismatch`);
    }

    // 3. 隔离工程 + 合成素材
    store.createProject({ id: 'b2', name: 'Beta 2 隔离测试' });
    const vault = new Vault(store, 'b2');
    const assetsDir = path.join(vault.project, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const videoA = path.join(assetsDir, 'a.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', videoA,
    ]);
    await startIndex(vault, undefined, true);
    const shotId = readShots(vault)[0].shotId;
    const run = (op: string, args: unknown) => executeIntelligence(store, 'b2', op, args);

    const ev = (await run('evidence.motion', {
      shotId,
      mode: 'frame_sequence',
      startMs: 0,
      endMs: 1500,
      fps: 8,
    })) as { evidenceId: string };

    // 未确认证据时 knowledge.concepts 必须拒绝
    await assert.rejects(
      run('knowledge.concepts', {
        userGoal: '介绍这个软件发 B 站',
        platform: 'bilibili',
        concepts: [
          {
            conceptId: 'c1',
            title: '绿色科技演示',
            purposeFit: '清晰演示变化',
            narrativeStructure: '结果→操作',
            pacingDirection: 'brisk',
            visualStyle: '中性浅底',
            graphicsPolicy: 'selective_diagram',
            audioDirection: 'original_only',
            needsAnimation: true,
            evidenceIds: [ev.evidenceId],
            tradeoffs: '克制',
          },
          {
            conceptId: 'c2',
            title: '自然记录',
            purposeFit: '保留过程',
            narrativeStructure: '时间顺序',
            pacingDirection: 'natural',
            visualStyle: '实拍原色',
            graphicsPolicy: 'none',
            audioDirection: 'original_only',
            evidenceIds: [ev.evidenceId],
            tradeoffs: '慢热',
          },
        ],
        selectedConceptId: 'c1',
        selectionReason: '先给结果',
      }),
      /已确认/,
    );

    // 确认证据（夹具模拟）
    await run('evidence.ack', { acks: [{ evidenceId: ev.evidenceId, verified: true, findings: '测试夹具确认' }] });

    // B2-02: 反模板 + 缺少图解理由 + 无授权配乐
    const conceptRes = (await run('knowledge.concepts', {
      userGoal: '介绍这个软件发 B 站',
      platform: 'bilibili',
      hasAuthorizedMusic: false,
      concepts: [
        {
          conceptId: 'c1',
          title: '绿色科技卡片堆砌',
          purposeFit: '清晰演示',
          narrativeStructure: '结果→操作',
          pacingDirection: 'brisk',
          visualStyle: '黑绿霓虹渐变',
          graphicsPolicy: 'openfilm_mixed',
          audioDirection: 'authorized_music',
          needsAnimation: true,
          evidenceIds: [ev.evidenceId],
          tradeoffs: '包装偏重',
        },
        {
          conceptId: 'c2',
          title: '实拍优先',
          purposeFit: '真实可信',
          narrativeStructure: '观察→演示→验证',
          pacingDirection: 'natural',
          visualStyle: '实拍原色',
          graphicsPolicy: 'none',
          audioDirection: 'original_only',
          evidenceIds: [ev.evidenceId],
          tradeoffs: '抽象结构不直观',
        },
      ],
      selectedConceptId: 'c1',
      selectionReason: '对比测试',
    })) as { antiTemplateWarnings: Array<{ ruleId: string }>; constraintIssues: string[]; distinctnessCheck: { passed: boolean } };

    assert.equal(conceptRes.distinctnessCheck.passed, true);
    assert.ok(conceptRes.antiTemplateWarnings.some((w) => w.ruleId === 'green_tech'));
    assert.ok(conceptRes.antiTemplateWarnings.some((w) => w.ruleId === 'card_spam'));
    assert.ok(conceptRes.constraintIssues.some((s) => s.includes('authorized_music')));
    assert.ok(conceptRes.constraintIssues.some((s) => s.includes('justificationForGraphics')));

    // B2-03: OpenFilm 动态场景契约、原位挂载、非破坏 overrides、锁轨保护、单帧预览
    const badCheck = (await run('scene.validate', {
      htmlContent: '<html><script>requestAnimationFrame(()=>{}); Date.now(); Math.random();</script></html>',
    })) as { valid: boolean; warnings: string[] };
    assert.equal(badCheck.valid, false);
    assert.ok(badCheck.warnings.length >= 4);

    const createdScene = (await run('scene.create_editable', {
      scenePath: 'scenes/diagram.html',
      htmlContent: VALID_SCENE_HTML,
      atSec: 0,
      durationSec: 2,
      addToTimeline: true,
    })) as { scenePath: string; clipId: string; trackId: string; projectRevision: string };
    assert.equal(createdScene.scenePath, 'scenes/diagram.html');
    const sceneAbs = path.join(vault.project, 'scenes', 'diagram.html');
    const rawHtmlBefore = fs.readFileSync(sceneAbs, 'utf8');

    const ovRes = (await run('scene.update_overrides', {
      clipId: createdScene.clipId,
      expectedRevision: createdScene.projectRevision,
      overrides: [{ at: '#title', text: '人工修改标题', style: { color: '#f5f5f5' } }],
    })) as { overrides: Array<{ at?: string; text?: string }>; projectRevision: string };
    assert.equal(ovRes.overrides[0]?.text, '人工修改标题');
    // 原始 HTML 源码必须保持不变
    assert.equal(fs.readFileSync(sceneAbs, 'utf8'), rawHtmlBefore);

    // 锁定轨道禁止覆盖 overrides
    let doc = (await store.loadProject('b2')).project;
    doc = updateTrack(doc, createdScene.trackId, { locked: true }).project;
    const lockedSave = await store.saveProject('b2', doc, { source: 'human', action: 'lock', summary: 'lock' });
    await assert.rejects(
      run('scene.update_overrides', {
        clipId: createdScene.clipId,
        expectedRevision: lockedSave.revision,
        overrides: [{ at: '#title', text: '越权修改' }],
      }),
      /锁定/,
    );

    // 单帧预览（无浏览器回退仍产有效 PNG）
    const frameRes = (await run('scene.preview_frame', {
      scenePath: 'scenes/diagram.html',
      timeSec: 0.5,
      width: 320,
      height: 180,
      overrides: [{ at: '#title', text: '预览覆盖' }],
    })) as { previewPath: string };
    assert.ok(fs.existsSync(path.join(vault.project, frameRes.previewPath)));

    // B2-04: Storyboard 简单日常自动简化 + 局部修订版本保护 + 预览
    const sb = (await run('storyboard.create', {
      title: '校园日常测试',
      userGoal: '帮我剪一条自然的校园日常',
      complexity: 'simple',
      explanation: '按真实经过组织',
      scenes: [
        {
          sceneId: 's1',
          startMs: 0,
          endMs: 2000,
          sourceRefs: [{ scenePath: 'scenes/diagram.html', inMs: 0, outMs: 2000 }],
          visualContent: '示意条展开',
          narrativePurpose: '交代结果',
          rationale: '先看变化',
        },
        {
          sceneId: 's2',
          startMs: 2000,
          endMs: 4000,
          sourceRefs: [{ shotId }],
          visualContent: '实拍镜头',
          narrativePurpose: '过程证据',
          rationale: '保留原声',
        },
      ],
    })) as { storyboardId: string; revision: string; simplified: boolean; requiresUserGate: boolean };
    assert.equal(sb.simplified, true);
    assert.equal(sb.requiresUserGate, false);

    await assert.rejects(
      run('storyboard.update', { expectedRevision: 'stale-rev', patches: [{ sceneId: 's2', patch: { status: 'approved' } }] }),
      /版本过期/,
    );
    const sb2 = (await run('storyboard.update', {
      expectedRevision: sb.revision,
      patches: [{ sceneId: 's2', patch: { status: 'approved' } }],
    })) as { scenes: Array<{ sceneId: string; status: string }> };
    assert.equal(sb2.scenes.find((s) => s.sceneId === 's2')?.status, 'approved');

    const sbPrev = (await run('storyboard.preview', {})) as { previews: Array<{ kind: string; previewPath?: string }> };
    assert.equal(sbPrev.previews[0]?.kind, 'scene_frame');
    assert.ok(sbPrev.previews[0]?.previewPath && fs.existsSync(path.join(vault.project, sbPrev.previews[0].previewPath)));

    // B2-05 & B2-06: craft.analyze & audio.design
    const craft = (await run('craft.analyze', {})) as { shotCount: number };
    assert.equal(craft.shotCount, 1);

    // 把 b2 工程加上两段音量跳变音频检查 audio.design
    const b2Doc = (await store.loadProject('b2')).project;
    const audioTrack = b2Doc.tracks.find((t) => t.kind === 'audio')!;
    audioTrack.clips.push(
      defaultClipForDoc(b2Doc, { id: 'a1', type: 'audio', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 1, duration: 1, volume: 0.3 }),
      defaultClipForDoc(b2Doc, { id: 'a2', type: 'audio', src: 'assets/a.mp4', at: 1, inPoint: 1, outPoint: 2, duration: 1, volume: 1.0 }),
    );
    await store.saveProject('b2', b2Doc, { source: 'human', action: 'audio_test', summary: 'jump' });
    const audioDesign = (await run('audio.design', { hasAuthorizedMusic: false })) as { issues: Array<{ code: string }> };
    assert.ok(audioDesign.issues.some((i) => i.code === 'volume_jump'));

    // B2-07: 审美审片无证据拦截 + 减法返工 + 加权评分诚实标识
    const blocked = (await run('review.aesthetic', {
      checks: [{ dimension: 'hook_strength', verdict: 'pass', observation: '解码成功', evidenceIds: [] }],
      subtractionCheck: { packagingRemovedWouldLoseInfo: false, removableElements: ['多余卡片'], note: '可删' },
      technicalDecodeOnly: true,
      visualEvidenceInspected: false,
      audioEvidenceInspected: false,
    })) as { passed: boolean; requiresRework: boolean; honestyLabel: string; blockedReasons: string[] };
    assert.equal(blocked.passed, false);
    assert.equal(blocked.requiresRework, true);
    assert.equal(blocked.honestyLabel, 'unverified_blocked');
    assert.ok(blocked.blockedReasons.length >= 2);

    // 跨工程证据 ID 必须被审美审片拒绝
    vault.put('evidence/ledger', [
      {
        evidenceId: 'ev_foreign',
        projectId: 'other_project',
        state: 'CONFIRMED',
        kind: 'full_frame',
        shotId,
        sourceHash: 'abc',
        createdAt: Date.now(),
      },
    ]);
    await assert.rejects(
      run('review.aesthetic', {
        checks: [{ dimension: 'hook_strength', verdict: 'pass', observation: '跨工程伪造', evidenceIds: ['ev_foreign'] }],
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'test' },
        technicalDecodeOnly: false,
        visualEvidenceInspected: true,
        audioEvidenceInspected: false,
      }),
      /不属于当前工程|未确认|不存在/,
    );

    const rubric = (await run('review.rubric', {
      materialSelection: 8,
      narrativeStructure: 8,
      editingRhythm: 7,
      visualAesthetic: 8,
      shotContinuity: 7,
      soundDesign: 7,
      intentMatch: 9,
      technicalQuality: 10,
      evaluatorType: 'agent_self_review',
    })) as { scoreOutOf100: number; isBlindHumanVerified: boolean; warning?: string };
    assert.equal(rubric.isBlindHumanVerified, false);
    assert.ok(rubric.warning);
    assert.equal(rubric.scoreOutOf100, 78.5);

    // B2-08: 偏好隔离（可删建议、禁止删人工确认规则、支持学习开关）
    const sug = (await run('preferences.suggest', {
      scope: 'project',
      key: 'avoid_green_tech',
      statement: '不喜欢绿色科技风',
      reason: '测试建议',
    })) as { rule: { preferenceId: string } };
    const listed = (await run('preferences.manage', { action: 'list' })) as {
      tiers: { explicit_human: unknown[]; inferred_history: Array<{ preferenceId: string }>; single_task: unknown[] };
    };
    assert.ok(listed.tiers.inferred_history.some((r) => r.preferenceId === sug.rule.preferenceId));

    const del = (await run('preferences.manage', { action: 'delete_suggestion', preferenceId: sug.rule.preferenceId })) as { deleted: boolean };
    assert.equal(del.deleted, true);

    // 写入一条人工确认偏好后，preferences.manage 必须拒绝删除
    vault.put('preferences/v31b', {
      version: '1',
      revision: 'r_human',
      rules: [
        {
          preferenceId: 'pref_human_locked',
          scope: 'long_term',
          key: 'prefer_landscape',
          statement: '喜欢自然横屏',
          active: true,
          origin: 'human_confirmed',
          confirmedByHuman: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      corrections: [],
      updatedAt: Date.now(),
    });
    await assert.rejects(
      run('preferences.manage', { action: 'delete_suggestion', preferenceId: 'pref_human_locked' }),
      /人工确认/,
    );
    const toggleOff = (await run('preferences.manage', { action: 'set_learning', enabled: false })) as { enabled: boolean };
    assert.equal(toggleOff.enabled, false);
  } finally {
    if (prevNoBrowser === undefined) delete process.env.VLOGCUT_NO_BROWSER;
    else process.env.VLOGCUT_NO_BROWSER = prevNoBrowser;
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
