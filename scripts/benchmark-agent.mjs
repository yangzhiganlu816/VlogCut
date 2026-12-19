import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { countTokens } from 'gpt-tokenizer';
import { decode } from '@toon-format/toon';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ensureDemoAssets, probeMedia } from '../packages/media/dist/index.js';
import { operations, startStudioServer } from '../packages/server/dist/index.js';
import { StudioBridge } from '../packages/mcp/dist/bridge.js';
import { registerVlogcutTools } from '../packages/mcp/dist/tools.js';

async function runGroupBAndC(assetsDir) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-bench-abc-'));
  const live = await startStudioServer({ projectsDir: dir, port: 0 });
  const bridge = new StudioBridge({ projectsDir: dir, studioUrl: live.url, actor: 'codex' });
  const server = new McpServer({ name: 'bench', version: '3.0.0' });
  const client = new Client({ name: 'bench', version: '1' }, { capabilities: {} });
  registerVlogcutTools(server, bridge);
  const [l, r] = InMemoryTransport.createLinkedPair();
  await server.connect(l);
  await client.connect(r);

  const makeCaller = (projectId) => {
    let calls = 0;
    let ioTokens = 0;
    const call = async (op, args = {}) => {
      calls++;
      const toolName = operations.get(op)?.read ? 'vlog_read' : 'vlog_write';
      const reqPayload = { op, args: { projectId, ...args } };
      ioTokens += countTokens(JSON.stringify(reqPayload));
      const res = await client.callTool({ name: toolName, arguments: reqPayload });
      const text = res.content[0]?.text ?? '';
      ioTokens += countTokens(text);
      if (res.isError) throw new Error(text);
      const parsed = JSON.parse(text);
      if (parsed.format === 'toon' && parsed.payload) {
        parsed.rows = decode(parsed.payload).rows;
      }
      return parsed;
    };
    return { call, stats: () => ({ calls, ioTokens }) };
  };

  try {
    // Prepare isolated projects B (2.7 style) and C (3.0 director workflow)
    for (const pid of ['group_b', 'group_c']) {
      fs.mkdirSync(path.join(dir, pid, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(dir, pid, 'film.html'), '<html></html>');
      if (assetsDir && fs.existsSync(assetsDir)) {
        for (const f of fs.readdirSync(assetsDir).filter((n) => /\.(mp4|mov)$/i.test(n)).slice(0, 4)) {
          fs.copyFileSync(path.join(assetsDir, f), path.join(dir, pid, 'assets', f));
        }
      } else {
        await ensureDemoAssets(path.join(dir, pid));
      }
    }

    // Group B: 2.7 flow (manual index -> pending -> evidence per shot -> submit -> story.create -> preview -> watch -> apply)
    const b = makeCaller('group_b');
    const bStart = Date.now();
    await b.call('library.index', { wait: true });
    const bShots = (await b.call('vision.pending')).rows;
    for (const row of bShots) {
      const ev = await b.call('vision.evidence', { shotId: row.shotId, tier: 1 });
      await b.call('vision.submit', {
        taskId: ev.taskId,
        shotId: row.shotId,
        description: 'benchmark shot',
        subjects: ['subject'],
        actions: ['move'],
        confidence: 0.85,
        evidenceFrameIds: [ev.frames[0].id],
      });
    }
    const bPlan = await b.call('story.create', {
      brief: { topic: 'Benchmark', targetDurationSec: 8 },
      chapters: [{ id: 'c1', name: 'Main', shotIds: bShots.map((s) => s.shotId) }],
      explanation: '2.7 flow',
    });
    const bPid = bPlan.plans[0].planId;
    const bPrev = await b.call('roughcut.preview', { planId: bPid });
    const bSess = await b.call('session.resume');
    await b.call('roughcut.apply', { planId: bPid, expectedRevision: bSess.projectRevision, previewId: bPrev.previewId });
    // Partial edit request in 2.7: must create a full new story.update plan
    await b.call('story.update', { planId: bPid, chapterId: 'c1', shotIds: bShots.map((s) => s.shotId), reason: 're-edit' });
    const bElapsed = Date.now() - bStart;

    // Group C: 3.0 Director + Batch Evidence + Intent DSL + Partial Re-edit
    const c = makeCaller('group_c');
    const cStart = Date.now();
    const d = await c.call('director.start', {
      brief: { topic: 'Benchmark', targetDurationSec: 8 },
      autoIndex: true,
    });
    const cShots = (await c.call('shots.list')).rows;
    const evBatch = await c.call('evidence.batch', { shotIds: cShots.map((s) => s.shotId), tier: 1 });
    for (const item of evBatch.items) {
      await c.call('vision.submit', {
        taskId: item.taskId,
        shotId: item.shotId,
        description: 'benchmark shot',
        subjects: ['subject'],
        actions: ['move'],
        confidence: 0.88,
        evidenceFrameIds: [item.frames[0].id],
      });
    }
    const cSub = await c.call('director.submit', {
      sessionId: d.sessionId,
      action: 'submit_plan',
      payload: {
        allowStaticCuts: true,
        chapters: [{ id: 'c1', name: 'Main', sequence: cShots.map((s) => s.shotId), intent: 'establish_place' }],
        explanation: '3.0 intent flow',
      },
    });
    const cPrev = await c.call('roughcut.preview', { planId: cSub.result.planId });
    await c.call('director.submit', {
      sessionId: d.sessionId,
      action: 'approve_apply',
      payload: { planId: cSub.result.planId, previewId: cPrev.previewId },
    });
    // True partial re-edit in 3.0 (LOCK_DURATION, zero full-plan rebuild)
    const pPre = await c.call('edit.audio_only', { mode: 'LOCK_DURATION', scope: { startMs: 0, endMs: 3000 }, volume: 0.9 });
    await c.call('edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { startMs: 0, endMs: 3000 },
      volume: 0.9,
      previewId: pPre.previewId,
      expectedRevision: pPre.expectedRevision,
    });
    const cElapsed = Date.now() - cStart;

    return {
      groupA_directFfmpeg: {
        status: 'BASELINE_SPEC_ONLY',
        note: 'Direct FFmpeg requires manual ffprobe + filter_complex construction per edit and lacks shot graph, partial 3-way merge, or locked-track safety.',
        aestheticEvaluation: 'UNVERIFIED',
      },
      groupB_vlogcut27: {
        ...b.stats(),
        elapsedMs: bElapsed,
        partialReeditMode: 'full-plan-rewrite (appends on non-empty)',
        aestheticEvaluation: 'UNVERIFIED',
      },
      groupC_vlogcut30: {
        ...c.stats(),
        elapsedMs: cElapsed,
        partialReeditMode: 'LOCK_DURATION in-place + 3-way merge',
        aestheticEvaluation: 'UNVERIFIED',
      },
    };
  } finally {
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
    await live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const assetsDir = process.argv[2] && fs.existsSync(process.argv[2]) ? process.argv[2] : undefined;
  const ctxJson = JSON.parse(execFileSync(process.execPath, ['scripts/benchmark-context.mjs'], { encoding: 'utf8' }));
  const abc = await runGroupBAndC(assetsDir);

  let renderBench = null;
  if (assetsDir) {
    renderBench = JSON.parse(
      execFileSync(process.execPath, ['scripts/benchmark-render.mjs', assetsDir], { encoding: 'utf8' }),
    );
  }

  const out = {
    generatedAt: new Date().toISOString(),
    contextAndTokens: ctxJson,
    workflowComparison: abc,
    renderPreviewBenchmark: renderBench,
    humanBlindEvalStatus: 'UNVERIFIED (requires independent human review)',
  };

  fs.mkdirSync('benchmarks/reports', { recursive: true });
  fs.writeFileSync('benchmarks/reports/latest-benchmark.json', JSON.stringify(out, null, 2), 'utf8');
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
