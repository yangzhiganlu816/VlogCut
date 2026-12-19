import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore, startStudioServer } from '@vlogcut/server';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function parseJsonResult(res: { isError?: unknown; content: Array<{ type: string; text?: string }> }) {
  assert.notEqual(res.isError, true, `MCP error: ${res.content[0]?.text}`);
  return JSON.parse(res.content[0]?.text ?? '{}') as Record<string, unknown>;
}

test('C2A：按实际输入能力交付证据，分窗不冒充连续观看', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-c2a-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;
  try {
    store.createProject({ id: 'c310mcp', name: 'VC-310-C MCP 工程', width: 1080, height: 1920, fps: 30 });
    const projDir = path.join(dir, 'c310mcp');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const vidPath = path.join(assetsDir, 'shot_10s.mp4');
    const wavPath = path.join(assetsDir, 'amb_3s.wav');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'color=c=0x254458:s=270x480:r=15:d=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=10',
      '-vf', "drawbox=x=12:y=60:w=48:h=52:color=yellow:t=fill:enable='between(n,43,45)'",
      '-c:v', 'libx264', '-c:a', 'aac',
      vidPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:duration=3',
      '-c:a', 'pcm_s16le',
      wavPath,
    ]);
    const vidHash = sha256(vidPath);
    const wavHash = sha256(wavPath);

    store.closeAllWatchers();
    srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');

    client = new Client({ name: 'c2a-mcp-test', version: '1' }, { capabilities: {} });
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

    await client.callTool({
      name: 'vlog_write',
      arguments: { op: 'library.index', args: { projectId: 'c310mcp', wait: true } },
    });
    const inspect = parseJsonResult(
      await client.callTool({ name: 'vlog_read', arguments: { op: 'inspect.report', args: { projectId: 'c310mcp' } } }) as never,
    );

    const assets = inspect.assets as Array<{ assetId: string; sourcePath: string }>;
    const cands = inspect.candidates as Array<{ shotId: string; assetId: string }>;
    const vAsset = assets.find((a) => a.sourcePath.endsWith('shot_10s.mp4'))!;
    const aAsset = assets.find((a) => a.sourcePath.endsWith('amb_3s.wav'))!;
    const vShot = cands.find((c) => c.assetId === vAsset.assetId)!;
    const aShot = cands.find((c) => c.assetId === aAsset.assetId);


    const film = path.join(projDir, 'film.html');
    const before = sha256(film);
    const call = async (op: string, args: Record<string, unknown>, write = false) => {
      const r = await client!.callTool({ name: write ? 'vlog_write' : 'vlog_read', arguments: { op, args: { projectId: 'c310mcp', ...args } } });
      const blocks = r.content as Array<{type: string; text?: string; data?: string}>;
      const data = parseJsonResult({isError:r.isError, content:blocks});
      return { data, image: blocks.find(b => b.type === 'image')?.data };
    };
    const observe = (capabilities: Record<string, boolean>, args: Record<string, unknown> = {}) =>
      call('evidence.observe', { shotId: vShot.shotId, capabilities, ...args });
    await call('director.start', {workflowMode:'INSPECT_ONLY',autoIndex:false,brief:{topic:'观察测试',targetDurationSec:10}},true);
    const routed = await call('director.next',{capabilities:{image:true}});
    assert.equal(routed.data.nextAction,'evidence.observe');
    assert.equal((await call('director.next',{})).data.nextAction,'evidence.batch');
    const text = await observe({});
    assert.equal(text.data.mode, 'text_only');
    assert.equal(text.image, undefined);
    assert.deepEqual(text.data.transcript, []);
    await call('transcript.import', { assetId: vAsset.assetId, source:'manual', raw:[{startMs:100,endMs:700,text:'测试文字，不是听觉证据'}] },true);
    const indirect = await observe({video:true});
    assert.equal(indirect.data.transcriptKind,'INDIRECT');
    assert.equal((indirect.data.transcript as unknown[]).length,1);
    assert.deepEqual((await observe({}, {startMs:700})).data.transcript,[]);
    const sheet = await observe({video:true,image:true});
    assert.equal(sheet.data.mode,'contact_sheet');
    assert.ok(sheet.image && sheet.image.length > 100);
    const scan = await observe({image:true},{focus:'scan'});
    assert.equal(scan.data.coverage,'TECHNICAL_ONLY');
    assert.equal(scan.data.evidenceId,undefined);
    const hints = scan.data.hints as Array<{approxMs:number;followUp:{op:string;args:Record<string,unknown>}}>;
    assert.ok(hints.length && hints.length <= 3 && Math.abs(hints[0].approxMs-2900)<300);
    const follow = await call(hints[0].followUp.op,hints[0].followUp.args);
    assert.ok(follow.image && (follow.data.sampledTimesMs as number[]).some(t=>t>=2867 && t<3067));
    const seq = await observe({image:true}, {focus:'action',startMs:2000,endMs:4000});
    assert.equal(seq.data.nextStartMs,3125);
    assert.ok(seq.image && seq.image.length>100);
    const pts = seq.data.sampledTimesMs as number[];
    assert.ok(pts.length && pts.every(t=>t>=2000 && t<3125));
    const current = (await call('inspect.report',{})).data;
    const note = {shotId:vShot.shotId,evidenceId:seq.data.evidenceId,expectedLibraryRevision:current.libraryRevision,
      modality:'visual',startMs:pts[0],observed:'模拟观察',inference:['仅测试'],suggestions:['保留'],unknowns:['声音未知']};
    const submit = (patch={})=>call('observations.submit',{...note,...patch},true);
    const ack = (verified:boolean)=>call('evidence.ack',{acks:[{evidenceId:note.evidenceId,verified}]},true);
    await assert.rejects(()=>submit(),/已确认/);
    await ack(true);
    await assert.rejects(()=>submit({modality:'audio'}),/同模态/);
    await assert.rejects(()=>submit({endMs:pts.at(-1)}),/采样帧/);
    await assert.rejects(()=>submit({expectedLibraryRevision:'old'}),/冲突/);
    assert.equal((await submit()).data.duplicate,false);
    assert.equal((await submit()).data.duplicate,true);
    const list=async()=>JSON.stringify((await call('observations.list',{shotId:vShot.shotId})).data);
    assert.match(await list(),/模拟观察/);
    await ack(false);
    assert.doesNotMatch(await list(),/模拟观察/);
    await ack(true);
    assert.match(await list(),/STALE/);
    assert.doesNotMatch(await list(),/模拟观察/);
    const last=await observe({image:true},{focus:'action',startMs:seq.data.nextStartMs,endMs:4000});
    assert.equal(last.data.nextStartMs,null);
    assert.equal(last.data.coverage,'SAMPLED');
    const roi=await observe({image:true},{focus:'detail',timeMs:550,roi:{x:0.1,y:0.1,w:0.5,h:0.5}});
    assert.equal(roi.data.coverage,'POINT');assert.ok(roi.image);
    const native=await observe({video:true,localFiles:true,image:true});
    assert.equal(native.data.mode,'motion_clip');assert.equal(native.data.nextStartMs,5000);
    assert.ok(fs.existsSync(path.join(projDir,String(native.data.videoPath))));
    const firstPage = await observe({video:true,localFiles:true},{endMs:5200});
    assert.equal(firstPage.data.nextStartMs,4700);
    const nextCall=firstPage.data.nextCall as {op:string;args:Record<string,unknown>};
    const tail=await call(nextCall.op,nextCall.args);
    assert.equal(tail.data.nextStartMs,null);
    assert.equal(tail.data.endMs,5200);
    assert.equal(native.data.audio,'NOT_CONFIRMED');
    const sound=await observe({audio:true,localFiles:true},{focus:'sound',endMs:2000});
    assert.ok(fs.existsSync(path.join(projDir,String(sound.data.audioPath))));
    assert.equal(sound.data.mode,'audio_snippet');
    if(aShot) assert.equal((await observe({image:true},{shotId:aShot.shotId})).data.visual,'NOT_APPLICABLE');
    for(const x of [text,sheet,seq,last,roi,native,sound])assert.equal(x.data.autoConfirmed,false);
    await assert.rejects(()=>observe({image:true},{startMs:2000,endMs:1000}),/范围/);
    await assert.rejects(()=>observe({image:true},{focus:'detail',roi:{x:0.8,y:0,w:0.6,h:1}}),/ROI/);
    assert.equal(sha256(film),before);assert.equal(sha256(vidPath),vidHash);assert.equal(sha256(wavPath),wavHash);
    fs.appendFileSync(vidPath,'test-change');
    await assert.rejects(()=>observe({}),/替换|过期/);
  } finally {
    await client?.close().catch(() => {});
    await srv?.close().catch(() => {});
    store.closeAllWatchers();
    if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('vlogcut-c2a-mcp-')) fs.rmSync(dir,{recursive:true,force:true});
  }
});
