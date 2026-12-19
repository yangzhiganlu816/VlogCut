import { decodeCompactList } from '@vlogcut/core/token-optimizer';
import { countTokens } from 'gpt-tokenizer';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StudioBridge } from '../bridge.js';
import { registerVlogcutTools } from '../tools.js';
import { ProjectStore } from '@vlogcut/server';

test('MCP server lists tools and edits project film.html end-to-end', async () => {
  const tmpProjects = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-mcp-'));
  const previousHeadless = process.env.VLOGCUT_HEADLESS;
  const previousProjectsDir = process.env.VLOGCUT_PROJECTS_DIR;
  process.env.VLOGCUT_HEADLESS = '1';
  process.env.VLOGCUT_PROJECTS_DIR = tmpProjects;
  const bridge = new StudioBridge({ studioUrl: 'http://127.0.0.1:1', projectsDir: tmpProjects, actor: 'antigravity' });
  const server = new McpServer({ name: 'vlogcut', version: '0.1.0' });
  registerVlogcutTools(server, bridge);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'vlogcut-test', version: '0.1.0' }, { capabilities: {} });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const callTool = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = ((res.content as Array<{ text?: string }> | undefined)?.[0]?.text) ?? '{}';
    return { res, text };
  };
  try {
    const listResp = await client.listTools();
    const tools = (listResp.tools ?? []).map((t) => t.name);
    assert.equal(tools.length,12);
    for (const tool of ['get_timeline','batch_edit','render_video','read','write','perceive','discover_tools'])
      assert.ok(tools.includes('vlog_'+tool));
    const schemas = countTokens(JSON.stringify(listResp.tools));
    console.log('MCP schema tokens:',schemas);
    assert.ok(schemas<3000);
    const operations = decodeCompactList<{op:string}>(JSON.parse((await callTool('vlog_discover_tools',{})).text).payload,'operations');
    assert.equal(operations.length,45);
    for (const {op} of operations) {
      const info = JSON.parse((await callTool('vlog_discover_tools',{op})).text);
      assert.equal(info.args.type,'object');
      assert.equal(info.op,op);
    }
    for (const op of ['auto_jumpcut','create_scene_card','get_gpu_info','apply_vlog_profile','set_keyframe','manage_proxies','manage_luts'])
      assert.ok(operations.some(o=>o.op===op));
    const write = (op:string,args:Record<string,unknown>) => callTool('vlog_write',{op,args});
    assert.equal((await callTool('vlog_read',{op:'manage_shotbook',args:{action:'save',items:[]}})).res.isError,true);
    assert.equal((await callTool('vlog_read',{op:'add_clip'})).res.isError,true);
    assert.equal((await write('manage_luts',{action:'list'})).res.isError,true);

    const projResp = await callTool('vlog_list_projects', {});
    const projData = decodeCompactList<{id:string}>(JSON.parse(projResp.text).payload,'projects');
    assert.ok(projData.some((p) => p.id === 'demo-vlog'));

    const full = await callTool('vlog_get_timeline', {view:'full'});
    const concise = await callTool('vlog_get_timeline', {view:'compact'});
    const {revision} = JSON.parse(concise.text);
    assert.ok(revision && concise.text.length < full.text.length);
    const unchanged = await callTool('vlog_get_timeline', {view:'compact',knownRevision:revision});
    assert.equal(JSON.parse(unchanged.text).timelineUnchanged,true);
    console.log('MCP timeline chars full/compact/unchanged:', full.text.length, concise.text.length, unchanged.text.length);
    const edit = {expectedRevision:revision,ops:[{op:'add_adjustment',id:'qa-layer',at:0,duration:1}]};
    const preview = await callTool('vlog_batch_edit', {...edit,dryRun:true});
    assert.equal(JSON.parse(preview.text).changes.added,1);
    const applied = await callTool('vlog_batch_edit',edit);
    assert.ok(!applied.res.isError);
    assert.equal((await callTool('vlog_batch_edit',edit)).res.isError,true);
    const delta = JSON.parse((await callTool('vlog_get_timeline',{sinceRevision:revision})).text);
    assert.equal(delta.delta,true);
    assert.equal(delta.total,1);
    assert.equal(decodeCompactList<{id:string}>(delta.payload,'clips')[0].id,'qa-layer');
    const src = 'assets/vlog_clip_1.mp4';
    const analysis = await callTool('vlog_perceive',{mode:'analysis',src,transcript:'口播原文'});
    assert.equal(JSON.parse(analysis.text).transcript,'口播原文');
    const sheet = await callTool('vlog_capture_frame',{src,mode:'contact-sheet'});
    assert.equal(JSON.parse(sheet.text).timestamps.length,9);
    assert.equal((sheet.res.content as {mimeType:string}[])[1].mimeType,'image/jpeg');
    const usage = JSON.parse((await callTool('vlog_read',{op:'budget'})).text);
    assert.ok(usage.textTokens>0 && usage.visionTokens>0);
    const cardsResp = await callTool('vlog_read', {op:'list_shotcards'});
    const cardsData = JSON.parse(cardsResp.text) as { count: number };
    assert.ok(cardsData.count >= 24);

    const applyCardResp = await write('apply_shotcard', {
      projectId: 'demo-vlog',
      cardId: 'sc-seecut-circle',
      at: 2.0,
      withSfx: true,
    });
    assert.ok(!applyCardResp.res.isError, 'apply_shotcard should succeed');

    const collageResp = await write('generate_collage_broll', {
      projectId: 'demo-vlog',
      title: 'AI 更像一面镜子',
      elements: ['光影镜面', '排版纸条'],
      at: 5.0,
    });
    assert.ok(!collageResp.res.isError, 'generate_collage_broll should succeed');

    const sbResp = await write('manage_shotbook', {
      projectId: 'demo-vlog',
      action: 'save',
      items: [
        {
          id: 'sb-1',
          index: 1,
          start: 0,
          end: 3,
          scriptLine: '开场口播',
          layoutMode: 'fullscreen-host',
          visualIdea: '霓虹片头',
          gateStatus: 'applied',
        },
      ],
    });
    assert.ok(!sbResp.res.isError, 'manage_shotbook should succeed');

    const jcResp = await write('auto_jumpcut', {
      projectId: 'demo-vlog',
      clipId: 'clip-talk-1',
      noiseDb: -30,
      minSilence: 0.4,
    });
    assert.ok(!jcResp.res.isError, 'auto_jumpcut should succeed');

    const filmHtml = fs.readFileSync(path.join(tmpProjects, 'demo-vlog', 'film.html'), 'utf8');
    assert.match(filmHtml, /sc-seecut-circle/);
    assert.match(filmHtml, /sfx_pop\.mp3/);
    assert.match(filmHtml, /collage_/);
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
    bridge.localStore.closeAllWatchers();
    if (previousHeadless === undefined) delete process.env.VLOGCUT_HEADLESS;
    else process.env.VLOGCUT_HEADLESS = previousHeadless;
    if (previousProjectsDir === undefined) delete process.env.VLOGCUT_PROJECTS_DIR;
    else process.env.VLOGCUT_PROJECTS_DIR = previousProjectsDir;
    fs.rmSync(tmpProjects, { recursive: true, force: true });
  }
});

test('ProjectStore blocks path traversal and serializes concurrent executeOp writes safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-lock-'));
  try {
    const store = new ProjectStore(tmpDir);
    store.createProject({ id: 'demo', name: 'Lock Demo' });
    store.createProject({ id: 'demo-secret', name: 'Sibling Secret' });

    assert.throws(() => store.resolveSafeProjectFile('demo', '../demo-secret/film.html'), /Forbidden/);
    assert.throws(() => store.resolveSafeProjectFile('demo', '..\\outside.mp4'), /Forbidden/);
    assert.ok(store.resolveSafeProjectFile('demo', 'assets/clip.mp4').endsWith(path.join('demo', 'assets', 'clip.mp4')));

    // Fire 6 concurrent executeOp mutations simultaneously; write lock must preserve all 6
    await Promise.all(
      [1, 2, 3, 4, 5, 6].map((idx) =>
        store.executeOp('demo', {
          type: 'add_marker',
          time: idx * 0.5,
          label: `并发标记-${idx}`,
          source: 'antigravity',
        })
      )
    );

    const snap = await store.loadProject('demo');
    assert.equal(snap.project.markers?.length, 6);
    store.closeAllWatchers();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LUT store rejects invalid/builtin overwrite and exposes modifiedAtMs for cache busting', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-lut-store-'));
  try {
    const store = new ProjectStore(tmpDir);
    store.createProject({ id: 'demo', name: 'LUT Demo' });
    await store.executeOp('demo', {
      type: 'add_clip',
      clipType: 'video',
      src: 'assets/a.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1,
      source: 'human',
    });

    const lutsBefore = store.listLutFiles('demo');
    assert.ok(lutsBefore.length >= 3);
    assert.ok(lutsBefore.every((l) => typeof l.modifiedAtMs === 'number' && l.modifiedAtMs > 0));

    const cube = [
      'TITLE "Test Cube"',
      'LUT_3D_SIZE 2',
      '0 0 0',
      '1 0 0',
      '0 1 0',
      '1 1 0',
      '0 0 1',
      '1 0 1',
      '0 1 1',
      '1 1 1',
    ].join('\n');
    const saved = await store.saveLutContent('demo', cube, 'my_look.cube');
    assert.equal(saved.relativePath, 'luts/my_look.cube');
    assert.ok(saved.modifiedAtMs && saved.modifiedAtMs > 0);
    await assert.rejects(() => store.saveLutContent('demo', 'not a cube', 'bad.cube'), /Invalid/);
    await assert.rejects(
      () => store.saveLutContent('demo', cube, 'fuji_classic_nc.cube'),
      /Built-in LUT cannot be overwritten/
    );

    const lutsWithCustom = store.listLutFiles('demo');
    assert.ok(lutsWithCustom.some((l) => l.relativePath === 'luts/my_look.cube'));
    assert.ok(!lutsWithCustom.some((l) => l.relativePath === 'luts/bad.cube'));
    await assert.rejects(
      () =>
        store.executeOp('demo', {
          type: 'apply_lut',
          clipId: 'clip-1',
          lutPath: '../outside.cube',
          source: 'human',
        }),
      /Forbidden/
    );
    store.closeAllWatchers();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MCP 手动硬上限在写入前拦截，仍可查看预算', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-budget-'));
  const before = [process.env.VLOGCUT_HARD_LIMIT, process.env.VLOGCUT_MAX_TOKENS];
  const server = new McpServer({ name: 'budget-test', version: '1' });
  const bridge = new StudioBridge({ studioUrl: 'http://127.0.0.1:1', projectsDir: dir });
  const client = new Client({ name: 'budget-test', version: '1' }, { capabilities: {} });
  try {
    process.env.VLOGCUT_HARD_LIMIT = '1';
    process.env.VLOGCUT_MAX_TOKENS = '1';
    registerVlogcutTools(server,bridge);
    const [a,b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    const result = await client.callTool({name:'vlog_create_project', arguments:{id:'blocked',name:'不可写入'}});
    assert.equal(result.isError,true);
    assert.match((result.content as {text:string}[])[0].text,/放行/);
    assert.equal(fs.existsSync(path.join(dir,'blocked')),false);
    const meter = await client.callTool({name:'vlog_read',arguments:{op:'budget'}});
    assert.equal(JSON.parse((meter.content as {text:string}[])[0].text).hardLimit,true);
  } finally {
    ['VLOGCUT_HARD_LIMIT','VLOGCUT_MAX_TOKENS'].forEach((key,i)=>{
      if (before[i]===undefined) delete process.env[key]; else process.env[key]=before[i];
    });
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
