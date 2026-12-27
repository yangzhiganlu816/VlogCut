import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createEmptyProject, defaultClipForDoc, updateTrack } from '@vlogcut/core';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore, startStudioServer } from '@vlogcut/server';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('VC-310-B B11 MCP stdio (Live Studio): 12工具、按需发现、完整决策流、人工修正与非破坏性', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;
  try {
    store.createProject({ id: 'mcp310b', name: 'MCP 310-B 工程' });
    const assetsDir = path.join(dir, 'mcp310b', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'clip_a.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'clip_b.mp4'),
    ]);

    let doc = createEmptyProject('mcp310b', 'MCP 310-B 工程', 320, 240, 15);
    doc.tracks[0].clips.push(
      defaultClipForDoc(doc, {
        id: 'c_locked',
        type: 'video',
        src: 'assets/clip_a.mp4',
        at: 0,
        inPoint: 0,
        outPoint: 2,
        duration: 2,
      }),
    );
    doc = updateTrack(doc, doc.tracks[0].id, { locked: true }).project;
    await store.saveProject('mcp310b', doc, { source: 'human', action: 'init', summary: 'init' });
    const filmPath = path.join(dir, 'mcp310b', 'film.html');
    const beforeFilmHash = sha256(filmPath);

    store.closeAllWatchers();
    srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');

    client = new Client({ name: 'vc310b-mcp-test', version: '1' }, { capabilities: {} });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: {
          ...process.env,
          VLOGCUT_PROJECTS_DIR: dir,
          VLOGCUT_STUDIO_URL: srv.url,
          VLOGCUT_HEADLESS: '0',
        },
      }),
    );

    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 12);

    // 禁止 MCP 伪造人工决定
    const forged = await client.callTool({
      name: 'vlog_write',
      arguments: { op: 'decisions.human_update', args: { projectId: 'mcp310b', action: 'set_decision' } },
    });
    assert.equal(forged.isError, true);

    const disc = await client.callTool({
      name: 'vlog_discover_tools',
      arguments: { operationNames: ['decisions.get', 'decisions.submit', 'events.list', 'events.submit', 'preferences.get'] },
    });
    const schemas = JSON.parse((disc.content as Array<{ text: string }>)[0].text) as Array<{ op: string }>;
    assert.deepEqual(schemas.map((s) => s.op), [
      'decisions.get',
      'decisions.submit',
      'events.list',
      'events.submit',
      'preferences.get',
    ]);

    await client.callTool({
      name: 'vlog_write',
      arguments: {
        op: 'director.start',
        args: {
          projectId: 'mcp310b',
          workflowMode: 'SELECTS',
          brief: { topic: '校园日常整理不动时间轴', targetDurationSec: 20 },
          autoIndex: true,
        },
      },
    });

    const repRes = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'inspect.report', args: { projectId: 'mcp310b' } },
    });
    const rep = JSON.parse((repRes.content as Array<{ text: string }>)[0].text) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; sourcePath: string }>;
    };

    const aAsset = rep.assets.find((a) => a.sourcePath.endsWith('clip_a.mp4'))!;
    const bAsset = rep.assets.find((a) => a.sourcePath.endsWith('clip_b.mp4'))!;
    const aShot = rep.candidates.find((c) => c.sourcePath.endsWith('clip_a.mp4'))!;
    const bShot = rep.candidates.find((c) => c.sourcePath.endsWith('clip_b.mp4'))!;

    const selRes = await client.callTool({
      name: 'vlog_write',
      arguments: {
        op: 'selects.submit',
        args: {
          projectId: 'mcp310b',
          expectedLibraryRevision: rep.libraryRevision,
          items: [
            { selectId: 'sel_a', assetId: aAsset.assetId, shotId: aShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'best' },
            { selectId: 'sel_b', assetId: bAsset.assetId, shotId: bShot.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'alternative' },
          ],
        },
      },
    });
    const selJson = JSON.parse((selRes.content as Array<{ text: string }>)[0].text) as { selectsRevision: string };

    // Take 对比 + 证据获取 + 确认
    const cmpRes = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'shots.compare', args: { projectId: 'mcp310b', selectIds: ['sel_a', 'sel_b'] } },
    });
    const cmpJson = JSON.parse((cmpRes.content as Array<{ text: string }>)[0].text) as { mode: string; candidates: unknown[] };
    assert.equal(cmpJson.mode, 'SELECT_TAKE_COMPARE');
    assert.equal(cmpJson.candidates.length, 2);

    const motA = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'evidence.motion', args: { projectId: 'mcp310b', shotId: aShot.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 } },
    });
    const evA = JSON.parse((motA.content as Array<{ text: string }>)[0].text) as { evidenceId: string };
    await client.callTool({
      name: 'vlog_write',
      arguments: { op: 'evidence.ack', args: { projectId: 'mcp310b', acks: [{ evidenceId: evA.evidenceId, verified: true }] } },
    });

    const guidance = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'knowledge.direction', args: {
        projectId: 'mcp310b',
        beats: [{ aim: 'experience', observation: '合成画面对照测试', evidenceIds: [evA.evidenceId], feasible: ['action', 'observe'] }],
      } },
    });
    assert.ok(!guidance.isError, JSON.stringify(guidance.content));
    const direction = JSON.parse((guidance.content as Array<{ text: string }>)[0].text);
    assert.equal(direction.advisoryOnly, true);
    assert.equal(direction.plan[0].pick, 'observe');
    assert.equal(direction.plan[0].alternative, 'action');

    // 提交结构化决策 + 事件组织（evidence.ack 已推进有效 selectsRevision，先刷新最新 selectsRevision）
    const afterAckSel = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'selects.get', args: { projectId: 'mcp310b' } },
    });
    const afterAckSelJson = JSON.parse((afterAckSel.content as Array<{ text: string }>)[0].text) as { selectsRevision: string };
    assert.notEqual(afterAckSelJson.selectsRevision, selJson.selectsRevision);
    const decSub = await client.callTool({
      name: 'vlog_write',
      arguments: {
        op: 'decisions.submit',
        args: {
          projectId: 'mcp310b',
          expectedLibraryRevision: rep.libraryRevision,
          expectedSelectsRevision: afterAckSelJson.selectsRevision,
          comparisonGroups: [
            {
              comparisonGroupId: 'cmp_1',
              title: '事件1 对比',
              candidateSelectIds: ['sel_a', 'sel_b'],
              outcome: 'PRIMARY_WITH_ALTERNATIVES',
              primarySelectIds: ['sel_a'],
              alternativeSelectIds: ['sel_b'],
            },
          ],
          decisions: [
            {
              decisionId: 'dec_a',
              comparisonGroupId: 'cmp_1',
              selectId: 'sel_a',
              decisionType: 'preferred',
              recommendedRole: 'ACTION',
              reasonSummary: '已确认完整片段',
              evidenceIds: [evA.evidenceId],
              requireVerified: true,
            },
          ],
        },
      },
    });
    const decSubJson = JSON.parse((decSub.content as Array<{ text: string }>)[0].text) as { decisionRevision: string };

    // Studio 人工改选主选
    const humanResp = await fetch(`${srv.url}/api/projects/mcp310b/decisions/human-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: srv.url,
        'X-Vlogcut-Confirm': 'studio',
      },
      body: JSON.stringify({
        expectedDecisionRevision: decSubJson.decisionRevision,
        action: 'set_primary',
        comparisonGroupId: 'cmp_1',
        selectId: 'sel_b',
        reason: '人工切换主选为 B',
      }),
    });
    assert.equal(humanResp.status, 200);

    // 恢复会话 + 读取最终决策
    const resumed = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'director.resume', args: { projectId: 'mcp310b' } },
    });
    assert.equal(resumed.isError, undefined);

    const finalDec = await client.callTool({
      name: 'vlog_read',
      arguments: { op: 'decisions.get', args: { projectId: 'mcp310b' } },
    });
    const finalJson = JSON.parse((finalDec.content as Array<{ text: string }>)[0].text) as {
      timelineUntouched: boolean;
      comparisonGroups: Array<{ humanPrimarySelectIds?: string[] }>;
    };
    assert.equal(finalJson.timelineUntouched, true);
    assert.deepEqual(finalJson.comparisonGroups[0].humanPrimarySelectIds, ['sel_b']);

    await client.callTool({
      name: 'vlog_write',
      arguments: { op: 'director.finish', args: { projectId: 'mcp310b' } },
    });

    assert.equal(sha256(filmPath), beforeFilmHash, 'MCP 工作流不得改变 film.html');
  } finally {
    await client?.close().catch(() => undefined);
    if (srv) await srv.close().catch(() => undefined);
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX MCP stdio: 撤证/缩窄不误报unchanged且不复活、锁定事件保护与换组ID统一（含进程重启）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;

  const connectMcp = async (studioUrl: string) => {
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');
    const c = new Client({ name: 'vc310b-fix-mcp', version: '1' }, { capabilities: {} });
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: { ...process.env, VLOGCUT_PROJECTS_DIR: dir, VLOGCUT_STUDIO_URL: studioUrl, VLOGCUT_HEADLESS: '0' },
      }),
    );
    return c;
  };
  const callOp = async (c: Client, op: string, args: Record<string, unknown>, write = false) => {
    const r = await c.callTool({ name: write ? 'vlog_write' : 'vlog_read', arguments: { op, args: { projectId: 'fixmcp', ...args } } });
    assert.notEqual(r.isError, true, `${op} failed: ${JSON.stringify(r)}`);
    return JSON.parse((r.content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
  };

  try {
    store.createProject({ id: 'fixmcp', name: 'MCP FIX 回归工程' });
    const assetsDir = path.join(dir, 'fixmcp', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', path.join(assetsDir, 'clip_av.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'clip_sil.mp4'),
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', path.join(assetsDir, 'clip_amb.wav'),
    ]);
    const filmPath = path.join(dir, 'fixmcp', 'film.html');
    const beforeFilmHash = sha256(filmPath);
    store.closeAllWatchers();
    srv = await startStudioServer({ projectsDir: dir, port: 0 });

    client = await connectMcp(srv.url);
    await callOp(client, 'director.start', { workflowMode: 'SELECTS', brief: { topic: '回归', targetDurationSec: 20 }, autoIndex: true }, true);
    const rep = (await callOp(client, 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const avA = rep.assets.find((a) => a.sourcePath.endsWith('clip_av.mp4'))!;
    const silA = rep.assets.find((a) => a.sourcePath.endsWith('clip_sil.mp4'))!;
    const ambA = rep.assets.find((a) => a.sourcePath.endsWith('clip_amb.wav'))!;
    const avS = rep.candidates.find((c) => c.assetId === avA.assetId)!;
    const silS = rep.candidates.find((c) => c.assetId === silA.assetId)!;

    const selRes = (await callOp(client, 'selects.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      items: [
        { selectId: 's_av', assetId: avA.assetId, shotId: avS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'best' },
        { selectId: 's_sil', assetId: silA.assetId, shotId: silS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'alternative' },
        { selectId: 's_amb', assetId: ambA.assetId, startMs: 0, endMs: 3000, eventGroup: '事件1', takeRole: 'ambience' },
      ],
    }, true)) as { selectsRevision: string };

    const evV = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }] }, true);
    const afterAckSelFix = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    assert.notEqual(afterAckSelFix.selectsRevision, selRes.selectsRevision);
    const evtRes = (await callOp(client, 'events.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: afterAckSelFix.selectsRevision,
      events: [{ eventId: 'evt_1', name: '事件1', narrativeOrder: 0, narrativeRole: 'HOOK', selectIds: ['s_av', 's_sil'], audioSelectIds: ['s_amb'], comparisonGroupIds: ['cmp_1'] }],
    }, true)) as { selectsRevision: string; decisionRevision: string };
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: evtRes.selectsRevision,
      expectedDecisionRevision: evtRes.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比', candidateSelectIds: ['s_av', 's_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'] }],
      decisions: [{ decisionId: 'dec_av', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 's_av', decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '已确认完整视听', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true }],
    }, true);

    const start = (await callOp(client, 'decisions.get', {})) as { decisionRevision: string };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 500 } }] }, true);
    const cached = (await callOp(client, 'decisions.get', { knownRevision: start.decisionRevision })) as { unchanged?: boolean };
    assert.notEqual(cached.unchanged, true);
    const narrowed = (await callOp(client, 'decisions.get', {})) as {
      comparisonGroups: Array<{ comparisonGroupId: string; primarySelectIds: string[] }>;
      decisions: Array<{ selectId: string; comparisonGroupId?: string; decisionType: string; reasonSummary: string; validity: string }>;
    };
    assert.equal(narrowed.comparisonGroups[0].primarySelectIds.includes('s_av'), false);
    assert.notEqual(narrowed.decisions[0].decisionType, 'preferred');
    assert.notEqual(narrowed.decisions[0].reasonSummary, '已确认完整视听');

    // Re-ack without new decision -> restart MCP stdio -> must NOT resurrect
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 4000 } }] }, true);
    await client.close();
    client = await connectMcp(srv.url);
    const afterRestart = (await callOp(client, 'decisions.get', {})) as typeof narrowed & {
      decisionRevision: string;
      selectsRevision: string;
    };
    assert.equal(afterRestart.comparisonGroups[0].primarySelectIds.includes('s_av'), false);
    assert.notEqual(afterRestart.decisions[0].reasonSummary, '已确认完整视听');

    // Studio human lock event + primary, then test MCP selects.submit (regroup/replace) & decisions.submit (new_group)
    const humanEvtResp = await fetch(`${srv.url}/api/projects/fixmcp/decisions/human-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url, 'X-Vlogcut-Confirm': 'studio' },
      body: JSON.stringify({ expectedDecisionRevision: afterRestart.decisionRevision, action: 'update_event', eventId: 'evt_1', eventName: '事件1_人工锁定' }),
    });
    assert.equal(humanEvtResp.status, 200);
    const humanEvtJson = (await humanEvtResp.json()) as { decisionRevision: string };
    const humanPriResp = await fetch(`${srv.url}/api/projects/fixmcp/decisions/human-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url, 'X-Vlogcut-Confirm': 'studio' },
      body: JSON.stringify({ expectedDecisionRevision: humanEvtJson.decisionRevision, action: 'set_primary', comparisonGroupId: 'cmp_1', selectId: 's_sil', reason: '人工主选' }),
    });
    assert.equal(humanPriResp.status, 200);

    const curSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    await callOp(client, 'selects.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: curSel.selectsRevision,
      replace: true,
      items: [{ selectId: 's_av', assetId: avA.assetId, shotId: avS.shotId, startMs: 0, endMs: 4000, eventGroup: 'AI另组' }],
    }, true);
    const afterSel = (await callOp(client, 'selects.get', {})) as {
      selectsRevision: string;
      items: Array<{ selectId: string; eventGroup: string }>;
    };
    assert.equal(afterSel.items.find((i) => i.selectId === 's_av')?.eventGroup, '事件1_人工锁定');
    assert.ok(afterSel.items.some((i) => i.selectId === 's_sil'));
    assert.ok(afterSel.items.some((i) => i.selectId === 's_amb'));

    const beforeNewGrp = (await callOp(client, 'decisions.get', {})) as { decisionRevision: string };
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: afterSel.selectsRevision,
      expectedDecisionRevision: beforeNewGrp.decisionRevision,
      replace: true,
      comparisonGroups: [{ comparisonGroupId: 'new_group', eventId: 'evt_1', title: 'AI重组', candidateSelectIds: ['s_av', 's_sil'], primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES' }],
      decisions: [{ decisionId: 'dec_av', selectId: 's_av', decisionType: 'preferred', comparisonGroupId: 'new_group', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '模拟换组重提', evidenceIds: [evV.evidenceId, evA.evidenceId] }],
    }, true);

    await client.close();
    client = await connectMcp(srv.url);
    const finalDec = (await callOp(client, 'decisions.get', {})) as typeof narrowed;
    assert.equal(
      finalDec.comparisonGroups.some((g) =>
        g.primarySelectIds.some((id) =>
          finalDec.decisions.some((d) => d.selectId === id && d.comparisonGroupId === g.comparisonGroupId && d.decisionType === 'alternative'),
        ),
      ),
      false,
    );
    assert.equal(sha256(filmPath), beforeFilmHash);
  } finally {
    await client?.close().catch(() => undefined);
    if (srv) await srv.close().catch(() => undefined);
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX2 MCP stdio: 源替换与恢复不复活、撤证版本统一与旧写拒绝、混合锁与音频改名同步及重启', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix2-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;

  const connectMcp = async (studioUrl: string) => {
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');
    const c = new Client({ name: 'vc310b-fix2-mcp', version: '1' }, { capabilities: {} });
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: { ...process.env, VLOGCUT_PROJECTS_DIR: dir, VLOGCUT_STUDIO_URL: studioUrl, VLOGCUT_HEADLESS: '0' },
      }),
    );
    return c;
  };
  const callOp = async (c: Client, op: string, args: Record<string, unknown>, write = false) => {
    const r = await c.callTool({ name: write ? 'vlog_write' : 'vlog_read', arguments: { op, args: { projectId: 'fix2mcp', ...args } } });
    assert.notEqual(r.isError, true, `${op} failed: ${JSON.stringify(r)}`);
    return JSON.parse((r.content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
  };
  const callErr = async (c: Client, op: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: 'vlog_write', arguments: { op, args: { projectId: 'fix2mcp', ...args } } });
    assert.equal(r.isError, true, `${op} expected error`);
  };

  try {
    store.createProject({ id: 'fix2mcp', name: 'MCP FIX2 回归工程' });
    const assetsDir = path.join(dir, 'fix2mcp', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const avPath = path.join(assetsDir, 'clip_av.mp4');
    const silPath = path.join(assetsDir, 'clip_sil.mp4');
    const ambPath = path.join(assetsDir, 'clip_amb.wav');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', avPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', silPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=44100:a=0.1',
      '-c:a', 'pcm_s16le', ambPath,
    ]);
    const filmPath = path.join(dir, 'fix2mcp', 'film.html');
    const beforeFilmHash = sha256(filmPath);
    store.closeAllWatchers();
    srv = await startStudioServer({ projectsDir: dir, port: 0 });
    client = await connectMcp(srv.url);

    await callOp(client, 'director.start', { workflowMode: 'SELECTS', brief: { topic: '回归2', targetDurationSec: 20 }, autoIndex: true }, true);
    const rep = (await callOp(client, 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const avA = rep.assets.find((a) => a.sourcePath.endsWith('clip_av.mp4'))!;
    const silA = rep.assets.find((a) => a.sourcePath.endsWith('clip_sil.mp4'))!;
    const ambA = rep.assets.find((a) => a.sourcePath.endsWith('clip_amb.wav'))!;
    const avS = rep.candidates.find((c) => c.assetId === avA.assetId)!;
    const silS = rep.candidates.find((c) => c.assetId === silA.assetId)!;

    await callOp(client, 'selects.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      items: [
        { selectId: 's_av', assetId: avA.assetId, shotId: avS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'best' },
        { selectId: 's_sil', assetId: silA.assetId, shotId: silS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'alternative' },
        { selectId: 's_amb', assetId: ambA.assetId, startMs: 0, endMs: 3000, eventGroup: '事件1', takeRole: 'ambience' },
        { selectId: 's_free', assetId: ambA.assetId, startMs: 1000, endMs: 3000, eventGroup: '自由组', takeRole: 'ambience' },
      ],
    }, true);
    const evV = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }] }, true);
    const curSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    const evtRes = (await callOp(client, 'events.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: curSel.selectsRevision,
      events: [{ eventId: 'evt_1', name: '事件1', narrativeOrder: 0, narrativeRole: 'HOOK', selectIds: ['s_av', 's_sil'], audioSelectIds: ['s_amb'], comparisonGroupIds: ['cmp_1'] }],
    }, true)) as { selectsRevision: string; decisionRevision: string };
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: evtRes.selectsRevision,
      expectedDecisionRevision: evtRes.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比', candidateSelectIds: ['s_av', 's_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'] }],
      decisions: [{ decisionId: 'dec_av', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 's_av', decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '原始MCP完整推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true }],
    }, true);

    // 源置换 -> 增量不得 unchanged -> 恢复原文件且重启 MCP 进程仍不复活
    const start = (await callOp(client, 'decisions.get', {})) as {
      decisionRevision: string;
      selectsRevision: string;
      decisions: Array<{ validity: string; reasonSummary: string }>;
      comparisonGroups: Array<{ primarySelectIds: string[] }>;
    };
    const origBytes = fs.readFileSync(avPath);
    try {
      fs.copyFileSync(silPath, avPath);
      const delta = (await callOp(client, 'decisions.get', { knownRevision: start.decisionRevision })) as { unchanged?: boolean; decisionRevision: string };
      assert.notEqual(delta.unchanged, true);
      assert.notEqual(delta.decisionRevision, start.decisionRevision);
      const changed = (await callOp(client, 'decisions.get', {})) as typeof start;
      assert.equal(changed.decisions[0].validity, 'invalidated_source_changed');
      assert.deepEqual(changed.comparisonGroups[0].primarySelectIds, []);
    } finally {
      fs.writeFileSync(avPath, origBytes);
    }
    await client.close();
    client = await connectMcp(srv.url);
    const restored = (await callOp(client, 'decisions.get', {})) as typeof start;
    assert.notEqual(restored.decisions[0].reasonSummary, '原始MCP完整推荐');
    assert.equal(restored.comparisonGroups[0].primarySelectIds.includes('s_av'), false);

    // 合法重新评估 + 撤证前旧 selectsRevision 拒写 + Studio 改名同步音频分组
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: restored.selectsRevision,
      expectedDecisionRevision: restored.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比', candidateSelectIds: ['s_av', 's_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'] }],
      decisions: [{ decisionId: 'dec_av', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 's_av', decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '重新评估推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true }],
    }, true);

    const beforeRevokeSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string; items: Array<{ selectId: string; eventGroup: string }> };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: false, uncertain: true }] }, true);
    const decRevoked = (await callOp(client, 'decisions.get', {})) as { selectsRevision: string };
    const selRevoked = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    assert.equal(decRevoked.selectsRevision, selRevoked.selectsRevision);
    await callErr(client, 'selects.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: beforeRevokeSel.selectsRevision,
      items: [{ selectId: 's_av', assetId: avA.assetId, shotId: avS.shotId, startMs: 0, endMs: 4000, eventGroup: '旧写' }],
    });
    const afterRejectSel = (await callOp(client, 'selects.get', {})) as typeof beforeRevokeSel;
    assert.equal(afterRejectSel.items.find((i) => i.selectId === 's_av')?.eventGroup, '事件1');

    const beforeRenameDec = (await callOp(client, 'decisions.get', {})) as { decisionRevision: string };
    const renameResp = await fetch(`${srv.url}/api/projects/fix2mcp/decisions/human-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url, 'X-Vlogcut-Confirm': 'studio' },
      body: JSON.stringify({ expectedDecisionRevision: beforeRenameDec.decisionRevision, action: 'update_event', eventId: 'evt_1', eventName: '事件1_人工修订' }),
    });
    assert.equal(renameResp.status, 200);
    await client.close();
    client = await connectMcp(srv.url);
    const afterRenameSel = (await callOp(client, 'selects.get', {})) as typeof beforeRevokeSel;
    assert.equal(afterRenameSel.items.find((i) => i.selectId === 's_amb')?.eventGroup, '事件1_人工修订');
    assert.equal(sha256(filmPath), beforeFilmHash);
  } finally {
    await client?.close().catch(() => undefined);
    if (srv) await srv.close().catch(() => undefined);
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VC-310-B FIX3 MCP stdio: 撤证旧selectsRevision拒写 events/decisions 且重启无残留、仅selects.get观察源失效恢复不复活', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310b-fix3-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();
  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;

  const connectMcp = async (studioUrl: string) => {
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');
    const c = new Client({ name: 'vc310b-fix3-mcp', version: '1' }, { capabilities: {} });
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: { ...process.env, VLOGCUT_PROJECTS_DIR: dir, VLOGCUT_STUDIO_URL: studioUrl, VLOGCUT_HEADLESS: '0' },
      }),
    );
    return c;
  };
  const callOp = async (c: Client, op: string, args: Record<string, unknown>, write = false) => {
    const r = await c.callTool({ name: write ? 'vlog_write' : 'vlog_read', arguments: { op, args: { projectId: 'fix3mcp', ...args } } });
    assert.notEqual(r.isError, true, `${op} failed: ${JSON.stringify(r)}`);
    return JSON.parse((r.content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
  };
  const callErr = async (c: Client, op: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: 'vlog_write', arguments: { op, args: { projectId: 'fix3mcp', ...args } } });
    assert.equal(r.isError, true, `${op} expected error`);
    return (r.content as Array<{ text: string }>)[0].text;
  };

  try {
    store.createProject({ id: 'fix3mcp', name: 'MCP FIX3 回归工程' });
    const assetsDir = path.join(dir, 'fix3mcp', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const avPath = path.join(assetsDir, 'clip_av.mp4');
    const silPath = path.join(assetsDir, 'clip_sil.mp4');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:v', 'libx264', '-c:a', 'aac', avPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-an', silPath,
    ]);
    const filmPath = path.join(dir, 'fix3mcp', 'film.html');
    const beforeFilmHash = sha256(filmPath);

    srv = await startStudioServer({ port: 0, projectsDir: dir });
    client = await connectMcp(srv.url);

    await callOp(client, 'director.start', { workflowMode: 'SELECTS', brief: { topic: 'FIX3交叉回归', targetDurationSec: 20 }, autoIndex: true }, true);
    const rep = (await callOp(client, 'inspect.report', {})) as {
      libraryRevision: string;
      assets: Array<{ assetId: string; sourcePath: string }>;
      candidates: Array<{ shotId: string; assetId: string }>;
    };
    const avA = rep.assets.find((a) => a.sourcePath.endsWith('clip_av.mp4'))!;
    const silA = rep.assets.find((a) => a.sourcePath.endsWith('clip_sil.mp4'))!;
    const avS = rep.candidates.find((c) => c.assetId === avA.assetId)!;
    const silS = rep.candidates.find((c) => c.assetId === silA.assetId)!;

    await callOp(client, 'selects.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      items: [
        { selectId: 's_av', assetId: avA.assetId, shotId: avS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'best' },
        { selectId: 's_sil', assetId: silA.assetId, shotId: silS.shotId, startMs: 0, endMs: 4000, eventGroup: '事件1', takeRole: 'alternative' },
      ],
    }, true);
    const evV = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'motion_clip', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    const evA = (await callOp(client, 'evidence.motion', { shotId: avS.shotId, mode: 'audio_snippet', startMs: 0, endMs: 4000 })) as { evidenceId: string };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true }, { evidenceId: evA.evidenceId, verified: true }] }, true);
    const curSel0 = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    const evtRes = (await callOp(client, 'events.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: curSel0.selectsRevision,
      events: [{ eventId: 'evt_1', name: '事件1', narrativeOrder: 0, narrativeRole: 'HOOK', selectIds: ['s_av', 's_sil'], comparisonGroupIds: ['cmp_1'] }],
    }, true)) as { selectsRevision: string; decisionRevision: string };
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: evtRes.selectsRevision,
      expectedDecisionRevision: evtRes.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比', candidateSelectIds: ['s_av', 's_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'] }],
      decisions: [{ decisionId: 'dec_av', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 's_av', decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '原始MCP完整推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true }],
    }, true);

    // P1-1: 撤证后带当前 decisionRevision + 旧 selectsRevision 拒写 events.submit / decisions.submit 且重启无残留
    const origSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: false, uncertain: true }] }, true);
    const revoked = (await callOp(client, 'decisions.get', {})) as {
      decisionRevision: string;
      selectsRevision: string;
      events: Array<{ eventId: string; name: string }>;
      decisions: Array<{ reasonSummary: string; validity: string }>;
      comparisonGroups: Array<{ primarySelectIds: string[] }>;
    };
    const curSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    assert.notEqual(curSel.selectsRevision, origSel.selectsRevision);
    assert.equal(revoked.selectsRevision, curSel.selectsRevision);

    await callErr(client, 'events.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: origSel.selectsRevision,
      expectedDecisionRevision: revoked.decisionRevision,
      events: [{ eventId: 'evt_1', name: '旧精选覆盖事件', selectIds: ['s_av', 's_sil'], narrativeOrder: 1 }],
    });
    await callErr(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: origSel.selectsRevision,
      expectedDecisionRevision: revoked.decisionRevision,
      decisions: [{ decisionId: 'dec_av', selectId: 's_av', decisionType: 'needs_review', reasonSummary: '旧精选覆盖理由', reasonCodes: ['COMPLETE_ACTION_END'] }],
    });

    await client.close();
    client = await connectMcp(srv.url);
    const afterRestartErr = (await callOp(client, 'decisions.get', {})) as typeof revoked;
    assert.equal(afterRestartErr.events.find((e) => e.eventId === 'evt_1')?.name, '事件1');
    assert.equal(afterRestartErr.decisions[0].reasonSummary, revoked.decisions[0].reasonSummary);

    // 恢复证据并重新提交有效决策 -> 仅 selects.get 观察源置换 -> 恢复原文件并重启仍不复活
    await callOp(client, 'evidence.ack', { acks: [{ evidenceId: evV.evidenceId, verified: true }] }, true);
    const curBeforeSub = (await callOp(client, 'decisions.get', {})) as { decisionRevision: string; selectsRevision: string };
    await callOp(client, 'decisions.submit', {
      expectedLibraryRevision: rep.libraryRevision,
      expectedSelectsRevision: curBeforeSub.selectsRevision,
      expectedDecisionRevision: curBeforeSub.decisionRevision,
      comparisonGroups: [{ comparisonGroupId: 'cmp_1', eventId: 'evt_1', title: '对比', candidateSelectIds: ['s_av', 's_sil'], outcome: 'PRIMARY_WITH_ALTERNATIVES', primarySelectIds: ['s_av'], alternativeSelectIds: ['s_sil'] }],
      decisions: [{ decisionId: 'dec_av', comparisonGroupId: 'cmp_1', eventId: 'evt_1', selectId: 's_av', decisionType: 'preferred', recommendedRole: 'HOOK', reasonCodes: ['COMPLETE_ACTION_END'], reasonSummary: '重新确认后有效推荐', evidenceIds: [evV.evidenceId, evA.evidenceId], requireVerified: true }],
    }, true);

    const beforeSwapSel = (await callOp(client, 'selects.get', {})) as { selectsRevision: string };
    const origBytes = fs.readFileSync(avPath);
    try {
      fs.copyFileSync(silPath, avPath);
      const obsSel = (await callOp(client, 'selects.get', { knownRevision: beforeSwapSel.selectsRevision })) as {
        unchanged?: boolean;
        items: Array<{ selectId: string; stale: boolean }>;
      };
      assert.notEqual(obsSel.unchanged, true);
      assert.equal(obsSel.items.find((i) => i.selectId === 's_av')?.stale, true);
    } finally {
      fs.writeFileSync(avPath, origBytes);
    }

    await client.close();
    client = await connectMcp(srv.url);
    const afterSwapRestart = (await callOp(client, 'decisions.get', {})) as typeof revoked;
    assert.equal(afterSwapRestart.decisions[0].validity, 'invalidated_source_changed');
    assert.notEqual(afterSwapRestart.decisions[0].reasonSummary, '重新确认后有效推荐');
    assert.equal(afterSwapRestart.comparisonGroups[0].primarySelectIds.includes('s_av'), false);
    assert.equal(sha256(filmPath), beforeFilmHash);
  } finally {
    await client?.close().catch(() => undefined);
    if (srv) await srv.close().catch(() => undefined);
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
