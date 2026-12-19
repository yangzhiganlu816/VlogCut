import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { decode } from '@toon-format/toon';
import { ensureDemoAssets } from '@vlogcut/media';
import { operations, startStudioServer } from '@vlogcut/server';
import { StudioBridge } from '../bridge.js';
import { registerVlogcutTools } from '../tools.js';

test('3.0 Full External-Agent MCP Loop: Director -> Evidence -> Graph -> Intent -> Review -> Revise -> Partial Edit -> Apply -> QA', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-v3-mcp-'));
  const projectId = 'v3loop';
  fs.mkdirSync(path.join(dir, projectId, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, projectId, 'film.html'), '<html></html>');
  await ensureDemoAssets(path.join(dir, projectId));

  const live = await startStudioServer({ projectsDir: dir, port: 0 });
  const bridge = new StudioBridge({ projectsDir: dir, studioUrl: live.url, actor: 'codex' });
  const server = new McpServer({ name: 'mcp', version: '3.0.0' });
  const client = new Client({ name: 'test', version: '1' }, { capabilities: {} });
  registerVlogcutTools(server, bridge);
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);

  const call = async (op: string, args: object = {}) => {
    const toolName = operations.get(op)?.read ? 'vlog_read' : 'vlog_write';
    const res = await client.callTool({ name: toolName, arguments: { op, args: { projectId, ...args } } });
    const blocks = res.content as Array<{ type: string; text?: string; mimeType?: string }>;
    if (res.isError) throw Error(blocks[0]?.text ?? 'error');
    const parsed = JSON.parse(blocks[0].text!);
    if (parsed.format === 'toon' && parsed.payload) {
      parsed.rows = (decode(parsed.payload) as { rows: object[] }).rows;
    }
    parsed._imageCount = blocks.filter((b) => b.type === 'image').length;
    return parsed;
  };

  try {
    // 1. Start Director
    const started = await call('director.start', {
      brief: { topic: '演示 3.0 外部导演闭环', genre: 'daily-lifestyle', targetDurationSec: 5 },
      autoIndex: true,
    });
    assert.ok(started.sessionId);
    assert.equal(started.next.nextAction, 'evidence.batch');

    // 2. Discover knowledge on demand
    const kn = await call('knowledge.recommend', { intent: 'establish_place' });
    assert.ok(Array.isArray(kn) && kn.length > 0);
    const guide = await call('knowledge.get', { id: kn[0].id });
    assert.ok(guide.body.length > 40);

    // 3. Batch evidence + ack + vision.submit + action_triplet
    const pending = await call('vision.pending');
    const shotIds = pending.rows.map((r: { shotId: string }) => r.shotId);
    assert.ok(shotIds.length >= 2);
    const evBatch = await call('evidence.batch', { shotIds, tier: 1 });
    assert.ok(evBatch._imageCount >= 2);
    assert.ok(evBatch.deliveredIds.length >= 2);
    const acked = await call('evidence.ack', {
      acks: evBatch.deliveredIds.map((evidenceId: string) => ({ evidenceId, verified: true, findings: '清晰可见' })),
    });
    assert.ok(acked.acknowledged >= 2);

    for (const item of evBatch.items) {
      await call('vision.submit', {
        taskId: item.taskId,
        shotId: item.shotId,
        description: '演示测试画面',
        subjects: ['图形'],
        actions: ['移动'],
        confidence: 0.9,
        evidenceFrameIds: [item.frames[0].id],
      });
    }
    await call('shots.action_triplet', {
      shotId: shotIds[0],
      action: '主动作',
      actionRange: [400, 1800],
      protectedRange: [400, 1800],
      evidenceIds: [evBatch.deliveredIds[0]],
    });

    // 4. Shot graph & moments
    const moments = await call('shots.moments', { shotId: shotIds[0] });
    assert.ok(moments.rankedMoments.length >= 1);
    const seqSuggest = await call('sequence.suggest', { afterShotId: shotIds[0], intent: 'detail' });
    assert.ok(seqSuggest.length >= 1);

    // 5. Submit Intent DSL plan via director.submit
    const subPlan = await call('director.submit', {
      sessionId: started.sessionId,
      idempotencyKey: 'plan-1',
      action: 'submit_plan',
      payload: {
        allowStaticCuts: true,
        chapters: [
          {
            id: 'c01',
            name: '开场',
            sequence: shotIds.slice(0, 2),
            intent: 'establish_place',
            overrides: {
              [shotIds[0]]: { intent: 'highlight_action', duration: 2.5, motion: 'static' },
              [shotIds[1]]: { intent: 'emotional_pause', duration: 2.5, naturalSound: 'preserve' },
            },
          },
        ],
        explanation: 'Intent DSL 3.0 规划',
      },
    });
    assert.ok(subPlan.result.planId);
    assert.ok(subPlan.result.watchFile);

    // Idempotent retry returns duplicate without re-compiling
    const dupPlan = await call('director.submit', {
      sessionId: started.sessionId,
      idempotencyKey: 'plan-1',
      action: 'submit_plan',
      payload: {},
    });
    assert.equal(dupPlan.duplicate, true);

    // 6. Real review contact sheet, cut inspection (returns 2 images!), submit & revise
    const sheet = await call('review.contact_sheet', { planId: subPlan.result.planId, grid: 3 });
    assert.equal(sheet._imageCount, 1);
    const cutImg = await call('review.inspect_cut', { atSec: 2.5, planId: subPlan.result.planId });
    assert.equal(cutImg._imageCount, 2);

    const revSubmit = await call('review.submit', {
      planId: subPlan.result.planId,
      issues: [
        {
          startMs: 2200,
          endMs: 2800,
          category: 'PACING',
          severity: 'WARNING',
          observation: '第二镜偏长可微调',
          evidenceIds: [evBatch.deliveredIds[0]],
          suggestedFix: '微调第二镜时长',
          confidence: 0.85,
          status: 'open',
        },
      ],
      passed: false,
    });
    assert.equal(revSubmit.passed, false);

    const revised = await call('review.revise', {
      planId: subPlan.result.planId,
      issueIds: [revSubmit.issues[0].issueId],
      shotOverrides: {
        [shotIds[1]]: { intent: 'closing_reflection', preferredDurationSec: 2.0 },
      },
    });
    assert.equal(revised.revised, true);
    const cmp = await call('review.compare', { planId: revised.newPlanId });
    assert.equal(cmp.openIssues.length, 0);

    // 7. Apply revised plan
    const preview = await call('roughcut.preview', { planId: revised.newPlanId });
    const resume = await call('director.resume', { sessionId: started.sessionId });
    const applied = await call('roughcut.apply', {
      planId: revised.newPlanId,
      expectedRevision: resume.projectRevision,
      previewId: preview.previewId,
    });
    assert.equal(applied.duplicate, false);

    // 8. Partial re-edit on timeline range (LOCK_DURATION audio_only)
    const rangeCtx = await call('timeline.range', { startMs: 0, endMs: 2500 });
    assert.ok(rangeCtx.tracks.length >= 1);
    const partialPreview = await call('edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { startMs: 0, endMs: 2500 },
      volume: 0.85,
    });
    assert.equal(partialPreview.applied, false);
    const partialApplied = await call('edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { startMs: 0, endMs: 2500 },
      volume: 0.85,
      previewId: partialPreview.previewId,
      expectedRevision: partialPreview.expectedRevision,
    });
    assert.equal(partialApplied.applied, true);

    // 9. Director finish
    const finished = await call('director.finish', { sessionId: started.sessionId });
    assert.ok(finished.ledgerCount >= 1);
  } finally {
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
    await live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
