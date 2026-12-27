import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encode } from 'gpt-tokenizer';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore, startStudioServer } from '@vlogcut/server';

const VALID_SCENE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head>
<body>
<h1 id="title">软件变化演示</h1>
<svg id="flow" width="240" height="80"><rect id="bar" x="10" y="25" width="40" height="24"/></svg>
<script>
window.film = {
  ready: document.fonts ? document.fonts.ready : Promise.resolve(),
  frame(t) {
    const bar = document.getElementById('bar');
    if (bar) bar.setAttribute('width', String(Math.round(40 + t * 60)));
  }
};
</script>
</body></html>`;

async function callJson(client: Client, tool: 'vlog_discover_tools' | 'vlog_read' | 'vlog_write', args: Record<string, unknown>) {
  const res = await client.callTool({ name: tool, arguments: args });
  const text = ((res.content as Array<{ type: string; text?: string }>).find((c) => c.type === 'text')?.text) ?? '{}';
  return { isError: Boolean(res.isError), data: JSON.parse(text) as Record<string, unknown> };
}

test('Beta 2 MCP stdio 全闭环：12工具、Schema<=2200 tokens、14新操作可发现、6阶段创作闭环与审片返工', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-beta2-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;

  try {
    store.createProject({ id: 'b2mcp', name: 'Beta 2 MCP 全闭环' });
    const assetsDir = path.join(dir, 'b2mcp', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=520:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(assetsDir, 'clip_a.mp4'),
    ]);
    store.closeAllWatchers();

    srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');
    client = new Client({ name: 'beta2-mcp-test', version: '1' }, { capabilities: {} });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: {
          ...process.env,
          VLOGCUT_PROJECTS_DIR: dir,
          VLOGCUT_STUDIO_URL: srv.url,
          VLOGCUT_HEADLESS: '0',
          VLOGCUT_NO_BROWSER: '1',
        },
      }),
    );

    // 1. 严格 12 个顶层 MCP 工具 + Schema <= 2200 tokens
    const { tools } = await client.listTools();
    assert.equal(tools.length, 12, `expected 12 top-level MCP tools, got ${tools.length}`);
    const schemaTokens = encode(JSON.stringify(tools)).length;
    console.log(`[beta2-mcp] tools=${tools.length}, listTools schema tokens=${schemaTokens}`);
    assert.ok(schemaTokens <= 2200, `listTools schema tokens (${schemaTokens}) exceeded 2200`);

    // 2. 所有 14 个 Beta 2 新操作均可按需发现
    const beta2Ops = [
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
    for (let i = 0; i < beta2Ops.length; i += 5) {
      const chunk = beta2Ops.slice(i, i + 5);
      const disc = await callJson(client, 'vlog_discover_tools', { operationNames: chunk });
      assert.equal(disc.isError, false);
      assert.equal((disc.data as unknown as Array<{ op: string }>).length, chunk.length);
    }

    // 3. 阶段1：自然语言需求起步（无专业风格词）
    const startRes = await callJson(client, 'vlog_write', {
      op: 'director.start',
      args: {
        projectId: 'b2mcp',
        brief: { topic: '帮我剪一条介绍这个软件的视频，想发B站', targetDurationSec: 60 },
        autoIndex: true,
      },
    });
    assert.equal(startRes.isError, false);

    // 4. 阶段2：素材理解（获取并确认视觉与音频源证据）
    const rep = await callJson(client, 'vlog_read', { op: 'inspect.report', args: { projectId: 'b2mcp' } });
    const shotId = ((rep.data.candidates as Array<{ shotId: string }>)[0]).shotId;
    const visEv = await callJson(client, 'vlog_read', {
      op: 'evidence.motion',
      args: { projectId: 'b2mcp', shotId, mode: 'frame_sequence', startMs: 0, endMs: 1500, fps: 8 },
    });
    const visId = visEv.data.evidenceId as string;
    const ackRes = await callJson(client, 'vlog_write', {
      op: 'evidence.ack',
      args: { projectId: 'b2mcp', acks: [{ evidenceId: visId, verified: true, findings: 'MCP闭环夹具模拟确认画面' }] },
    });
    assert.equal(ackRes.isError, false);

    // 5. 阶段3：按需知识 + 审美决策（至少 2 个实质不同方案）
    const know = await callJson(client, 'vlog_read', {
      op: 'knowledge.recommend',
      args: { projectId: 'b2mcp', intent: 'software product demo', genre: 'tech-review' },
    });
    assert.equal(know.isError, false);
    const concepts = await callJson(client, 'vlog_read', {
      op: 'knowledge.concepts',
      args: {
        projectId: 'b2mcp',
        userGoal: '帮我剪一条介绍这个软件的视频，发 B 站',
        platform: 'bilibili',
        hasAuthorizedMusic: false,
        concepts: [
          {
            conceptId: 'result_first',
            title: '结果前置与原声演示',
            purposeFit: '快速让观众看到真实变化',
            narrativeStructure: '变化结果→关键操作→结构图解',
            pacingDirection: 'measured',
            visualStyle: '中性浅灰与原色实拍',
            graphicsPolicy: 'openfilm_mixed',
            audioDirection: 'original_only',
            needsAnimation: true,
            justificationForGraphics: '用轻量 SVG 解释数据流向，实拍无法直接看见',
            evidenceIds: [visId],
            tradeoffs: '依赖清晰操作录屏',
          },
          {
            conceptId: 'step_chronology',
            title: '按操作步骤平铺记录',
            purposeFit: '完整交代全部流程',
            narrativeStructure: '准备→步骤1→步骤2→总结',
            pacingDirection: 'calm',
            visualStyle: '全实拍无图形',
            graphicsPolicy: 'none',
            audioDirection: 'dialogue_first',
            evidenceIds: [visId],
            tradeoffs: '前 5 秒较慢热',
          },
        ],
        selectedConceptId: 'result_first',
        selectionReason: '更契合软件介绍快速交代真实价值的受众期待',
      },
    });
    assert.equal(concepts.isError, false);
    assert.equal((concepts.data.distinctnessCheck as { passed: boolean }).passed, true);

    // 6. 阶段4：分镜规划（Storyboard 创建与低成本预览）
    const sb = await callJson(client, 'vlog_write', {
      op: 'storyboard.create',
      args: {
        projectId: 'b2mcp',
        title: '软件介绍 B 站初稿',
        conceptId: 'result_first',
        userGoal: '帮我剪一条介绍这个软件的视频，发 B 站',
        complexity: 'standard',
        explanation: '采用结果前置方案，无授权配乐保留原声',
        scenes: [
          {
            sceneId: 's_open',
            startMs: 0,
            endMs: 2000,
            sourceRefs: [{ scenePath: 'scenes/flow.html', inMs: 0, outMs: 2000 }],
            visualContent: '简明数据流动态图',
            narrativePurpose: '解释核心机制',
            rationale: '实拍难以直观表达关系',
          },
          {
            sceneId: 's_demo',
            startMs: 2000,
            endMs: 4000,
            sourceRefs: [{ shotId }],
            visualContent: '真实画面证据',
            narrativePurpose: '展示效果',
            rationale: '提供真实依据',
          },
        ],
      },
    });
    assert.equal(sb.isError, false);

    // 7. 阶段5：剪辑——创建原生可编辑 OpenFilm 场景、非破坏 overrides 迭代、工艺与声音检查
    const sc = await callJson(client, 'vlog_write', {
      op: 'scene.create_editable',
      args: {
        projectId: 'b2mcp',
        scenePath: 'scenes/flow.html',
        htmlContent: VALID_SCENE_HTML,
        atSec: 0,
        durationSec: 2,
        addToTimeline: true,
      },
    });
    assert.equal(sc.isError, false);
    const sceneHtmlPath = path.join(dir, 'b2mcp', 'scenes', 'flow.html');
    const htmlBefore = fs.readFileSync(sceneHtmlPath, 'utf8');

    const prevFrame = await callJson(client, 'vlog_write', {
      op: 'scene.preview_frame',
      args: { projectId: 'b2mcp', scenePath: 'scenes/flow.html', timeSec: 1.0, width: 320, height: 180 },
    });
    assert.equal(prevFrame.isError, false);

    const craft = await callJson(client, 'vlog_read', { op: 'craft.analyze', args: { projectId: 'b2mcp' } });
    assert.equal(craft.isError, false);
    const audio = await callJson(client, 'vlog_read', { op: 'audio.design', args: { projectId: 'b2mcp', hasAuthorizedMusic: false } });
    assert.equal(audio.isError, false);

    // 8. 阶段6：审美审片（先拦截无证据 pass → 发现问题局部返工修改 overrides → 补齐 9 维复审 → 自评诚实标记）
    const blockedRev = await callJson(client, 'vlog_write', {
      op: 'review.aesthetic',
      args: {
        projectId: 'b2mcp',
        checks: [{ dimension: 'hook_strength', verdict: 'pass', observation: '只看了解码', evidenceIds: [] }],
        subtractionCheck: { packagingRemovedWouldLoseInfo: false, removableElements: ['多余角标'], note: '标题冗余' },
        technicalDecodeOnly: true,
        visualEvidenceInspected: false,
        audioEvidenceInspected: false,
      },
    });
    assert.equal(blockedRev.data.passed, false);
    assert.equal(blockedRev.data.requiresRework, true);

    // 局部返工：非破坏修改 overrides（原 HTML 源码不改）
    const ov = await callJson(client, 'vlog_write', {
      op: 'scene.update_overrides',
      args: {
        projectId: 'b2mcp',
        clipId: sc.data.clipId,
        expectedRevision: sc.data.projectRevision,
        overrides: [{ at: '#title', text: '精简后清晰标题' }],
      },
    });
    assert.equal(ov.isError, false);
    assert.equal(fs.readFileSync(sceneHtmlPath, 'utf8'), htmlBefore);

    // 局部返工后必须重新 review.prepare 并获取绑定当前 renderHash 的成片帧证据（旧源证据必须被拦截）
    const prep = await callJson(client, 'vlog_write', { op: 'review.prepare', args: { projectId: 'b2mcp', generateSheet: false } });
    assert.equal(prep.isError, false);
    const rf = await callJson(client, 'vlog_read', { op: 'review.inspect_frame', args: { projectId: 'b2mcp', timeSec: 1.0 } });
    assert.equal(rf.isError, false);
    const ackRf = await callJson(client, 'vlog_write', {
      op: 'evidence.ack',
      args: { projectId: 'b2mcp', acks: [{ evidenceId: rf.data.evidenceId, verified: true }] },
    });
    assert.equal(ackRf.isError, false);

    // 复审：9 维齐全、视觉有当前渲染绑定证据、音频未实听故标 unverified（不假冒 pass）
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
    ];
    // 拿普通源证据替代渲染证据必须被拦截
    const rejectedSrc = await callJson(client, 'vlog_write', {
      op: 'review.aesthetic',
      args: {
        projectId: 'b2mcp',
        checks: dims.map((d) => ({
          dimension: d,
          verdict: d === 'sound_naturalness' ? 'unverified' : 'pass',
          observation: d === 'sound_naturalness' ? '本轮未实听' : '尝试用源证据',
          evidenceIds: d === 'sound_naturalness' ? [] : [visId],
        })),
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: '验证拦截源证据' },
        technicalDecodeOnly: false,
        visualEvidenceInspected: true,
        audioEvidenceInspected: false,
      },
    });
    assert.equal(rejectedSrc.data.passed, false);
    assert.equal(rejectedSrc.data.honestyLabel, 'unverified_blocked');

    const recheck = await callJson(client, 'vlog_write', {
      op: 'review.aesthetic',
      args: {
        projectId: 'b2mcp',
        checks: dims.map((d) => ({
          dimension: d,
          verdict: d === 'sound_naturalness' ? 'unverified' : 'pass',
          observation: d === 'sound_naturalness' ? '本轮未实听' : '复核通过',
          evidenceIds: d === 'sound_naturalness' ? [] : [rf.data.evidenceId],
        })),
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: '已删多余角标' },
        technicalDecodeOnly: false,
        visualEvidenceInspected: true,
        audioEvidenceInspected: false,
      },
    });
    assert.equal(recheck.data.passed, false);
    assert.equal(recheck.data.honestyLabel, 'visual_only_audio_unverified');
    assert.equal(recheck.data.requiresRework, false);

    // 评分计算必须明确标记 agent_self_review 不是真人盲评
    const rubric = await callJson(client, 'vlog_read', {
      op: 'review.rubric',
      args: {
        projectId: 'b2mcp',
        materialSelection: 8,
        narrativeStructure: 8,
        editingRhythm: 7,
        visualAesthetic: 8,
        shotContinuity: 7,
        soundDesign: 6,
        intentMatch: 9,
        technicalQuality: 10,
        evaluatorType: 'agent_self_review',
      },
    });
    assert.equal(rubric.data.isBlindHumanVerified, false);

    // 9. 确认 preferences.manage 正常读取分级
    const prefList = await callJson(client, 'vlog_write', {
      op: 'preferences.manage',
      args: { projectId: 'b2mcp', action: 'list' },
    });
    assert.equal(prefList.isError, false);
    assert.ok(prefList.data.tiers);
  } finally {
    await client?.close().catch(() => {});
    await srv?.close().catch(() => {});
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
