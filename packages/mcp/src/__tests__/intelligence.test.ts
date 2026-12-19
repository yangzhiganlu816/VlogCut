import test from 'node:test';
import {createEmptyProject,defaultClipForDoc,serializeFilmHtml} from '@vlogcut/core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StudioBridge } from '../bridge.js';
import { registerVlogcutTools } from '../tools.js';
import { decode } from '@toon-format/toon';
import { countTokens } from 'gpt-tokenizer';
import { execBinary, getFfmpegPath, probeMedia } from '@vlogcut/media';
import { operations, startStudioServer } from '@vlogcut/server';

test('真实 MCP / Studio：导入、索引、证据、草稿、一次提交、撤销与复用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-agent-')),
    projectId = 'independent';
  fs.mkdirSync(path.join(dir, projectId, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, projectId, 'film.html'), '<html></html>');
  const live = await startStudioServer({ projectsDir: dir, port: 0 });
  const bridge = new StudioBridge({ projectsDir: dir, studioUrl: live.url, actor: 'codex' });
  const server = new McpServer({ name: 'mcp', version: '1' }),
    client = new Client({ name: 'test', version: '1' }, { capabilities: {} });
  registerVlogcutTools(server, bridge);
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name: 'vlog_' + name, arguments: args });
    const blocks = r.content as { text: string; mimeType: string }[];
    if (r.isError) throw Error(blocks[0].text);
    const value = JSON.parse(blocks[0].text);
    if (value.format === 'toon') value.rows = (decode(value.payload) as { rows: object[] }).rows;
    if (blocks[1]) value.mime = blocks[1].mimeType;
    return value;
  };
  const call = (op: string, args: object = {}) =>
    tool(operations.get(op)?.read ? 'read' : 'write', { op, args: { projectId, ...args } });
  try {
    const schemas = await client.listTools();
    assert.equal(schemas.tools.length, 12);
    const direct=JSON.stringify(schemas.tools.find(t=>t.name==='vlog_write')!.inputSchema);
    for(const field of ['motion','speedStyle','transitionOut','audioLeadSec','lookPreset','titleStyle'])assert.ok(direct.includes(field));
    await assert.rejects(tool('write',{op:'story.create',args:{projectId,sourceKind:'synthetic'}}),/SYNTHETIC_BGM_FORBIDDEN/);
    assert.ok(countTokens(JSON.stringify(schemas.tools)) <= 2183);
    const golden = (await import('@vlogcut/server')).directorSchemas;
    assert.deepEqual(
      schemas.tools
        .map(({ name, inputSchema }) => ({ name, inputSchema }))
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
      golden,
    );
    for (const page of [0, 1]) {
      const r = await tool('discover_tools', page ? { page } : {});
      const tokens = countTokens(JSON.stringify(r));
      console.log('Discovery', page, tokens);
      assert.ok(tokens <= 800);
      assert.ok(!r.payload.includes('properties'));
    }
    assert.equal((await tool('discover_tools', { operationNames: ['shots.get', 'export.otio'] })).length, 2);
    for (const op of operations.keys()) {
      const d = await tool('discover_tools', { op });
      assert.ok(d.args.required.includes('projectId'));
      assert.equal(d.via, operations.get(op)?.read ? 'read' : 'write');
    }
    const file = path.join(dir, 'clip.mp4');
    const r = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=480x270:r=24:d=3',
      '-f',
      'lavfi',
      '-i',
      'sine=d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      file,
    ]);
    assert.equal(r.code, 0, r.stderr);
    await tool('import_media', { projectId, filePath: file });
    const first = await call('library.index', { wait: true });
    assert.equal(first.analyzed, 1, JSON.stringify(first));
    const session = await call('session.resume');
    assert.equal(session.assets, 1);
    assert.equal(session.pendingTasks, 1);
    const { shotId } = (await call('vision.pending')).rows[0];
    const ev = await call('vision.evidence', { shotId, tier: 1 });
    assert.equal(ev.mime, 'image/jpeg');
    assert.equal(ev.frames.length, 9);
    const result = {
      taskId: ev.taskId,
      shotId,
      description: '测试图形',
      subjects: ['图形'],
      actions: ['移动'],
      confidence: 0.4,
      evidenceFrameIds: [ev.frames[0].id],
    };
    await assert.rejects(call('vision.submit', { ...result, shotId: 'wrong' }));
    await assert.rejects(call('vision.submit', { ...result, bestRange: { startMs: 0, endMs: 6000 } }));
    await assert.rejects(call('vision.submit', { ...result, evidenceFrameIds: ['wrong'] }));
    assert.equal((await call('vision.submit', result)).nextTier, 2);
    const hd = await call('vision.evidence', { shotId, tier: 2, timeMs: 910 });
    assert.equal(hd.mime, 'image/png');
    assert.equal(hd.width, 480);
    const reviewed = { ...result, confidence: 0.91, evidenceFrameIds: [hd.frames[0].id] };
    assert.equal((await call('vision.submit', reviewed)).status, 'confirmed');
    assert.ok((await call('vision.submit', reviewed)).duplicate);
    const assets = path.join(dir, projectId, 'assets'),
      renamed = path.join(assets, 'new.mp4');
    fs.renameSync(path.join(assets, 'clip.mp4'), renamed);
    fs.copyFileSync(renamed, path.join(assets, 'same.mp4'));
    const second = await call('library.index', { wait: true });
    assert.equal(second.analyzed, 0);
    assert.equal(second.reused, 2);
    assert.equal((await call('session.resume')).duplicateFiles, 1);
    assert.equal((await call('vision.pending')).total, 0);
    const matched = await call('library.search', { query: '图形' });
    assert.equal(matched.rows[0].shotId, shotId);
    const base = await call('session.resume');
    const brief = { topic: '视觉闭环', targetDurationSec: 2 };
    assert.equal((await call('roughcut.plan', { brief })).status, 'waiting-agent');
    const drafted = await call('story.create', {
      brief,
      chapters: [{ id: 'one', name: '测试', shotIds: [shotId] }],
      globalStyle:{motion:'slow_push'},
      explanation: '来自实际证据',
    });
    const planId = drafted.plans[0].planId;
    const a = await call('roughcut.compile', { planId });
    const b = await call('roughcut.preview', { planId });
    assert.equal(a.previewId, b.previewId);
    assert.equal(a.durationMs, 2000);
    const watch=await tool('read',{op:'vlog_look',args:{projectId,planId,watch:true}});
    assert.equal((await probeMedia(path.join(dir,projectId,watch.file),watch.file)).height,480);
    assert.equal(live.store.getHistory(projectId).versions.length, 0);
    const apply = { planId, previewId: a.previewId, expectedRevision: base.projectRevision };
    await assert.rejects(call('roughcut.apply', { ...apply, expectedRevision: 'stale' }));
    const committed = await call('roughcut.apply', apply);
    assert.notEqual(committed.revision, base.projectRevision);
    assert.ok((await call('roughcut.apply', apply)).duplicate);
    assert.equal(live.store.getHistory(projectId).versions.length, 1);
    const snap = await live.store.loadProject(projectId);
    assert.equal(snap.project.tracks[0].clips[0].duration, 2);
    await call('qa.report', { message: '审查切点', at: 0.25, severity: 'WARNING' });
    const exported = await call('export.otio');
    const t = JSON.parse(fs.readFileSync(path.join(dir, projectId, exported.file), 'utf8'));
    assert.ok(t.tracks.markers.some((m: { comment: string }) => m.comment === '审查切点'));
    assert.ok(
      t.tracks.children
        .flatMap((x: { children: object[] }) => x.children)
        .some((c: { markers: { comment: string }[] }) =>
          c.markers.some((m) => m.comment && !m.comment.includes('重建')),
        ),
    );
    assert.equal((await live.store.undo(projectId)).revision, base.projectRevision);
    const flat=createEmptyProject('flat','PPT');
    flat.tracks.find(t=>t.kind==='video')!.clips=Array.from({length:8},(_,i)=>defaultClipForDoc(flat,{type:'video',at:i*3.75,duration:3.75,src:'assets/'+i+'.mp4'}));
    fs.mkdirSync(path.join(dir,'flat','assets'),{recursive:true});
    fs.writeFileSync(path.join(dir,'flat','film.html'),serializeFilmHtml(flat));
    const audit=await tool('read',{op:'vlog_look',args:{projectId:'flat'}});
    for(const code of ['FLAT_HARD_CUTS_ONLY','MONOTONOUS_PACING','ABRUPT_AUDIO_CUT'])assert.ok(JSON.stringify(audit).includes(code));
    console.log(
      '链路实测',
      JSON.stringify({
        firstMs: first.elapsedMs,
        reuseMs: second.elapsedMs,
        ops: operations.size,
        tools: schemas.tools.length,
        schema: countTokens(JSON.stringify(schemas.tools)),
      }),
    );
  } finally {
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
    await live.close();
    fs.rmSync(dir, { force: true, recursive: true });
  }
});
