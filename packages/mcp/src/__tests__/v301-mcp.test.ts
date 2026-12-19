import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createEmptyProject, defaultClipForDoc, serializeFilmHtml } from '@vlogcut/core';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { startStudioServer } from '@vlogcut/server';
import { StudioBridge } from '../bridge.js';
import { registerVlogcutTools } from '../tools.js';

test('3.0.1 MCP E2E: scope overreach rejected, [10,3000) exact readback, & transaction spoof rejected', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-v301-mcp-'));
  const projectId = 'r2qa';
  fs.mkdirSync(path.join(dir, projectId, 'assets'), { recursive: true });

  const doc = createEmptyProject(projectId, 'R2 QA');
  const vTrack = doc.tracks.find((t) => t.kind === 'video')!;
  vTrack.clips.push(
    defaultClipForDoc(doc, { id: 'a', src: 'assets/0.mp4', type: 'video', at: 0, inPoint: 0, outPoint: 5, duration: 5 }),
    defaultClipForDoc(doc, {
      id: 'b',
      src: 'assets/1.mp4',
      type: 'video',
      at: 5,
      inPoint: 0,
      outPoint: 5,
      duration: 5,
      origin: 'HUMAN_PROTECTED',
    }),
  );
  fs.writeFileSync(path.join(dir, projectId, 'film.html'), serializeFilmHtml(doc), 'utf8');

  const live = await startStudioServer({ projectsDir: dir, port: 0 });
  const bridge = new StudioBridge({ projectsDir: dir, studioUrl: live.url, actor: 'codex' });
  const server = new McpServer({ name: 'mcp', version: '3.0.1' });
  const client = new Client({ name: 'test-r2', version: '1' }, { capabilities: {} });
  registerVlogcutTools(server, bridge);
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);

  const writeOp = async (op: string, args: object) => {
    const res = await client.callTool({ name: 'vlog_write', arguments: { op, args: { projectId, ...args } } });
    const text = (res.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
    return { isError: Boolean(res.isError), text, data: res.isError ? null : JSON.parse(text) };
  };

  try {
    // 1. Overreaching replace_range [0, 10000) with clipIds:['a'] must reject without modifying b
    const over = await writeOp('edit.replace_range', {
      mode: 'LOCK_DURATION',
      scope: { trackId: vTrack.id, clipIds: ['a'], startMs: 0, endMs: 10000 },
      replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 10000, durationMs: 10000 }],
    });
    assert.equal(over.isError, true, 'Overreaching replace_range over B must return MCP error');

    // 2. Sub-25ms boundary [10, 3000) preview -> short confirm -> disk readback verifies 10ms sliver & protected B!
    const preSliver = await writeOp('edit.replace_range', {
      mode: 'LOCK_DURATION',
      scope: { trackId: vTrack.id, clipIds: ['a'], startMs: 10, endMs: 3000 },
      replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 2990, durationMs: 2990 }],
    });
    assert.equal(preSliver.isError, false);
    const applySliver = await writeOp('edit.replace_range', {
      previewId: preSliver.data.previewId,
      expectedRevision: preSliver.data.expectedRevision,
    });
    assert.equal(applySliver.isError, false);
    assert.equal(applySliver.data.applied, true);

    const tlRes = await client.callTool({
      name: 'vlog_get_timeline',
      arguments: { projectId, view: 'full' },
    });
    const tlJson = JSON.parse((tlRes.content as Array<{ text: string }>)[0].text);
    const vOut = tlJson.tracks.find((t: { kind: string }) => t.kind === 'video').clips;
    assert.equal(vOut.length, 4, 'Full timeline readback must have [0,10ms), rep [10,3000ms), right [3000,5000ms), B');
    assert.equal(Math.round(vOut[0].duration * 1000), 10);
    assert.equal(Math.round(vOut[1].at * 1000), 10);
    assert.equal(Math.round(vOut[1].duration * 1000), 2990);
    assert.equal(vOut[3].origin, 'HUMAN_PROTECTED');

    // 3. Transaction spoof via MCP: audio_only previewId passed to edit.grade_only must reject!
    const preAud = await writeOp('edit.audio_only', {
      scope: { clipId: vOut[2].id },
      volume: 0.35,
    });
    assert.equal(preAud.isError, false);
    const spoof = await writeOp('edit.grade_only', {
      scope: { clipId: 'b' },
      lookPreset: 'film_warm',
      previewId: preAud.data.previewId,
      expectedRevision: preAud.data.expectedRevision,
    });
    assert.equal(spoof.isError, true, 'Cross-op spoof must be rejected at MCP boundary');

    // 4. Real child-process MCP stdio verification against packages/mcp/dist/index.js
    const mcpEntry = path.resolve(import.meta.dirname, '..', 'index.js');
    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: [mcpEntry],
      env: {
        ...process.env,
        VLOGCUT_PROJECTS_DIR: dir,
        VLOGCUT_STUDIO_URL: live.url,
        VLOGCUT_ACTOR: 'codex-stdio-qa',
      },
      stderr: 'pipe',
    });
    const stdioClient = new Client({ name: 'test-stdio-r2', version: '3.0.1' }, { capabilities: {} });
    await stdioClient.connect(stdioTransport);
    try {
      const listed = await stdioClient.listTools();
      assert.equal(listed.tools.length, 12, 'Stdio MCP must expose exact 12 default tools');

      const stdioOver = await stdioClient.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'edit.replace_range',
          args: {
            projectId,
            mode: 'LOCK_DURATION',
            scope: { trackId: vTrack.id, clipIds: ['rep'], startMs: 0, endMs: 10000 },
            replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 10000, durationMs: 10000 }],
          },
        },
      });
      assert.equal(Boolean(stdioOver.isError), true, 'Stdio MCP overreach must return error');

      const stdioPre = await stdioClient.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'edit.audio_only',
          args: { projectId, scope: { clipId: vOut[0].id }, volume: 0.45 },
        },
      });
      assert.equal(Boolean(stdioPre.isError), false);
      const stdioPreData = JSON.parse((stdioPre.content as Array<{ text: string }>)[0].text);
      const stdioCommit = await stdioClient.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'edit.audio_only',
          args: {
            projectId,
            previewId: stdioPreData.previewId,
            expectedRevision: stdioPreData.expectedRevision,
          },
        },
      });
      assert.equal(Boolean(stdioCommit.isError), false);
      const stdioTl = await stdioClient.callTool({
        name: 'vlog_get_timeline',
        arguments: { projectId, view: 'full' },
      });
      const stdioDoc = JSON.parse((stdioTl.content as Array<{ text: string }>)[0].text);
      assert.equal(stdioDoc.tracks.find((t: { kind: string }) => t.kind === 'video').clips[0].volume, 0.45);
    } finally {
      await stdioClient.close();
    }
  } finally {
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
    await live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3.0.1 BUG-07 MCP stdio (headless & live Studio): rejects fake/stale review, enforces open ERROR & passes real evidence loop', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-v301-bug07-'));
  const projectId = 'revqa';
  const assetsDir = path.join(dir, projectId, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const ff = getFfmpegPath();
  await runMedia(ff, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=320x240:r=15:d=2',
    '-f',
    'lavfi',
    '-i',
    'sine=f=440:d=2',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    path.join(assetsDir, 'clip.mp4'),
  ]);

  const doc = createEmptyProject(projectId, 'BUG-07 QA', 320, 240, 15);
  doc.tracks.find((t) => t.kind === 'video')!.clips.push(
    defaultClipForDoc(doc, { id: 'rv1', src: 'assets/clip.mp4', type: 'video', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
  );
  fs.writeFileSync(path.join(dir, projectId, 'film.html'), serializeFilmHtml(doc), 'utf8');

  const mcpEntry = path.resolve(import.meta.dirname, '..', 'index.js');
  const live = await startStudioServer({ projectsDir: dir, port: 0 });

  const runFlow = async (mode: 'headless' | 'live', studioUrl: string) => {
    const tr = new StdioClientTransport({
      command: process.execPath,
      args: [mcpEntry],
      env: {
        ...process.env,
        VLOGCUT_PROJECTS_DIR: dir,
        VLOGCUT_STUDIO_URL: studioUrl,
        ...(mode === 'headless' ? { VLOGCUT_HEADLESS: '1' } : {}),
      },
      stderr: 'pipe',
    });
    const mcp = new Client({ name: `bug07-${mode}`, version: '3.0.1' }, { capabilities: {} });
    await mcp.connect(tr);
    const callJson = async (tool: 'vlog_read' | 'vlog_write', op: string, args: object = {}) => {
      const res = await mcp.callTool({ name: tool, arguments: { op, args: { projectId, ...args } } });
      const text = (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === 'text')?.text ?? '';
      assert.equal(Boolean(res.isError), false, `${mode} ${op} unexpected error: ${text}`);
      return JSON.parse(text);
    };

    try {
      // R4-1: External MCP review.finish({ humanApproved: true }) without Studio approval must NOT pass
      await callJson('vlog_write', 'review.prepare', { generateSheet: false, maxRounds: 6 });
      const mcpFakeHum = await callJson('vlog_write', 'review.finish', { humanApproved: true });
      assert.notEqual(mcpFakeHum.verificationStatus, 'HUMAN_APPROVED', `${mode}: MCP humanApproved boolean must not fake HUMAN_APPROVED`);
      assert.equal(mcpFakeHum.passed, false);

      // 1. Repro Case 1: generateSheet:false + capabilities:{visual:true,audio:true} + NONEXISTENT_123456789 must NOT pass
      await callJson('vlog_write', 'review.prepare', { generateSheet: false, maxRounds: 6 });
      const fakeSub = await callJson('vlog_write', 'review.submit', {
        issues: [],
        passed: true,
        capabilities: { visual: true, audio: true },
        evidenceIds: ['NONEXISTENT_123456789'],
      });
      assert.notEqual(fakeSub.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(fakeSub.passed, false);
      const fakeFin = await callJson('vlog_write', 'review.finish', { passed: true });
      assert.notEqual(fakeFin.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(fakeFin.passed, false);

      // 2. Repro Case 3: open ERROR + passed:true -> FAILED, passed:false, finished:false
      const errSub = await callJson('vlog_write', 'review.submit', {
        issues: [{ category: 'CONTINUITY', severity: 'ERROR', startMs: 0, endMs: 1000, observation: 'QA', status: 'open' }],
        passed: true,
      });
      assert.equal(errSub.verificationStatus, 'FAILED');
      assert.equal(errSub.passed, false);
      assert.equal(errSub.finished, false);

      // Resolve the open ERROR before positive control
      await callJson('vlog_write', 'review.submit', {
        issues: [{ issueId: errSub.issues[0].issueId, category: 'CONTINUITY', severity: 'ERROR', startMs: 0, endMs: 1000, observation: 'QA', status: 'resolved' }],
      });

      // R4-3: 90% [0, 1800) must NOT pass as AUDIO_REVIEWED / true
      const sheet = await callJson('vlog_read', 'review.contact_sheet', { grid: 3 });
      assert.ok(sheet.evidenceId, `${mode}: contact_sheet must emit evidenceId`);
      const aud = await callJson('vlog_read', 'review.inspect_audio', {});
      assert.ok(aud.evidenceId, `${mode}: inspect_audio must emit evidenceId`);
      await callJson('vlog_write', 'evidence.ack', {
        acks: [
          { evidenceId: sheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 1800 }, findings: '90%抽检' },
          { evidenceId: aud.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 1800 }, findings: '90%抽检' },
        ],
      });
      const sub90 = await callJson('vlog_write', 'review.submit', {
        issues: [],
        passed: true,
        evidenceIds: [sheet.evidenceId, aud.evidenceId],
        reviewedRanges: [{ startMs: 0, endMs: 1800 }],
      });
      assert.notEqual(sub90.verificationStatus, 'AUDIO_REVIEWED', `${mode}: 90% [0,1800) must not claim AUDIO_REVIEWED`);
      assert.equal(sub90.passed, false);

      // 3. Genuine positive path: full [0, 2000) contact_sheet + inspect_audio + evidence.ack -> AUDIO_REVIEWED / passed:true
      await callJson('vlog_write', 'evidence.ack', {
        acks: [
          { evidenceId: sheet.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: '画面正常' },
          { evidenceId: aud.evidenceId, verified: true, visibleRange: { startMs: 0, endMs: 2000 }, findings: '声音正常' },
        ],
      });
      const okSub = await callJson('vlog_write', 'review.submit', {
        issues: [],
        passed: true,
        evidenceIds: [sheet.evidenceId, aud.evidenceId],
        reviewedRanges: [{ startMs: 0, endMs: 2000 }],
      });
      assert.equal(okSub.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(okSub.passed, true);

      // R4-2: Explicit veto review.submit({ passed:false }) followed by review.finish({}) must NOT turn AUDIO_REVIEWED / true
      const vetoSub = await callJson('vlog_write', 'review.submit', {
        issues: [],
        passed: false,
        evidenceIds: [sheet.evidenceId, aud.evidenceId],
        reviewedRanges: [{ startMs: 0, endMs: 2000 }],
      });
      assert.equal(vetoSub.verificationStatus, 'FAILED');
      assert.equal(vetoSub.passed, false);
      const vetoFin = await callJson('vlog_write', 'review.finish', {});
      assert.equal(vetoFin.verificationStatus, 'FAILED', `${mode}: default finish({}) must preserve explicit veto`);
      assert.equal(vetoFin.passed, false);

      // Explicit recovery before positive finish & Case 2 stale test
      const recSub = await callJson('vlog_write', 'review.submit', {
        issues: [],
        passed: true,
        evidenceIds: [sheet.evidenceId, aud.evidenceId],
        reviewedRanges: [{ startMs: 0, endMs: 2000 }],
      });
      assert.equal(recSub.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(recSub.passed, true);
      const okFin = await callJson('vlog_write', 'review.finish', {});
      assert.equal(okFin.verificationStatus, 'AUDIO_REVIEWED');
      assert.equal(okFin.passed, true);

      // 4. Repro Case 2: edit.audio_only changes revision -> finish without prepare must invalidate
      const pre = await callJson('vlog_write', 'edit.audio_only', { scope: { clipId: 'rv1' }, volume: mode === 'headless' ? 0.25 : 0.35 });
      await callJson('vlog_write', 'edit.audio_only', { previewId: pre.previewId, expectedRevision: pre.expectedRevision });
      const staleFin = await callJson('vlog_write', 'review.finish', { passed: true });
      assert.equal(staleFin.verificationStatus, 'UNVERIFIED');
      assert.equal(staleFin.passed, false);

      // R4.1: In live Studio mode, human approve -> open ERROR -> compare -> finish({}) -> compare must ALL be FAILED / false
      if (mode === 'live') {
        await callJson('vlog_write', 'review.prepare', { generateSheet: false, maxRounds: 6 });
        const humHttp = await fetch(`${live.url}/api/projects/${projectId}/review/human-approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: live.url, 'x-vlogcut-confirm': 'studio' },
          body: JSON.stringify({ note: 'R4.1 Live Studio 人工放行' }),
        });
        assert.equal(humHttp.status, 200);
        const humFin = await callJson('vlog_write', 'review.finish', { humanApproved: true });
        assert.equal(humFin.verificationStatus, 'HUMAN_APPROVED');
        assert.equal(humFin.passed, true);

        const openErr = { issueId: 'mcp_r41_err', category: 'CONTINUITY', severity: 'ERROR', startMs: 0, endMs: 1000, observation: 'QA R4.1', status: 'open' };
        const subErr = await callJson('vlog_write', 'review.submit', { issues: [openErr] });
        assert.equal(subErr.verificationStatus, 'FAILED');
        assert.equal(subErr.passed, false);

        const cmp1 = await callJson('vlog_read', 'review.compare', {});
        assert.equal(cmp1.openIssues.length, 1);
        assert.equal(cmp1.verificationStatus, 'FAILED');
        assert.equal(cmp1.passed, false);

        const finAfterErr = await callJson('vlog_write', 'review.finish', {});
        assert.equal(finAfterErr.verificationStatus, 'FAILED');
        assert.equal(finAfterErr.passed, false);

        const cmp2 = await callJson('vlog_read', 'review.compare', {});
        assert.equal(cmp2.openIssues.length, 1);
        assert.equal(cmp2.verificationStatus, 'FAILED');
        assert.equal(cmp2.passed, false);

        // Resolving open ERROR restores HUMAN_APPROVED across submit, compare, finish({})
        const resErr = await callJson('vlog_write', 'review.submit', { issues: [{ ...openErr, status: 'resolved' }] });
        assert.equal(resErr.verificationStatus, 'HUMAN_APPROVED');
        assert.equal(resErr.passed, true);
        const cmpResolved = await callJson('vlog_read', 'review.compare', {});
        assert.equal(cmpResolved.openIssues.length, 0);
        assert.equal(cmpResolved.verificationStatus, 'HUMAN_APPROVED');
        assert.equal(cmpResolved.passed, true);
        const finResolved = await callJson('vlog_write', 'review.finish', {});
        assert.equal(finResolved.verificationStatus, 'HUMAN_APPROVED');
        assert.equal(finResolved.passed, true);
      }
    } finally {
      await mcp.close();
    }
  };

  try {
    await runFlow('headless', 'http://127.0.0.1:1');
    await runFlow('live', live.url);
  } finally {
    await live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
