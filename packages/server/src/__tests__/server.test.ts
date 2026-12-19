import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startStudioServer } from '../server.js';

test('Studio 健康检查、波形参数边界与中文素材缓存隔离', async () => {
  const projectsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-api-'));
  const dir = path.join(projectsDir, 'qa');
  const assets = path.join(dir, 'assets');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(dir, 'film.html'), '<html></html>');
  const studio = await startStudioServer({ projectsDir, port: 0 });
  try {
    assert.equal((await (await fetch(studio.url + '/api/health')).json()).service, 'vlogcut-studio');
    const url = studio.url + '/api/projects/qa/media/waveform?src=assets/';
    for (const bars of ['0', '2.5', 'Infinity', '4097']) {
      assert.equal((await fetch(url + '甲.wav&bars=' + bars)).status, 400);
    }
    for (const name of ['甲.wav', '乙.wav']) {
      fs.writeFileSync(path.join(assets, name), Buffer.alloc(4));
      const response = await fetch(url + name + '&bars=30');
      assert.equal(response.status, 200);
      assert.equal((await response.json()).peaks.length, 30);
    }
    assert.equal(fs.readdirSync(path.join(dir, '.vlogcut/cache/waveforms')).length, 2);
  } finally {
    await studio.close();
    fs.rmSync(projectsDir, { recursive: true, force: true });
  }
});

import { ProjectStore } from '../project-store.js';

test('2.2 多写入者版本冲突、历史恢复、撤销、断电截断与离线素材重连', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'vlogcut-history-'));
  const a = new ProjectStore(root);
  const b = new ProjectStore(root);
  const id = 'qa';
  try {
    a.createProject({id,name:'恢复测试'});
    const first = await a.loadProject(id);
    const payload = { type:'batch_edit', expectedRevision:first.revision, ops:[{op:'add_adjustment',id:'layer',duration:4}] };
    const concurrent = await Promise.allSettled([a.executeOp(id,payload),b.executeOp(id,payload)]);
    assert.equal(concurrent.filter(r => r.status === 'fulfilled').length,1);
    const versions = a.getHistory(id).versions;
    assert.equal(versions.length,1);
    await assert.rejects(a.executeOp(id,{type:'restore_version',versionId:versions[0].id,source:'codex'}));
    const restored = await a.executeOp(id,{type:'restore_version',versionId:versions[0].id});
    assert.equal(restored.snapshot.filmHtml, first.filmHtml);
    const undone = await a.undo(id);
    assert.match(undone.filmHtml,/data-type="adjustment"/);
    a.closeAllWatchers(); b.closeAllWatchers();
    fs.writeFileSync(path.join(root,id,'film.html'),'<html><body>');
    const restarted = new ProjectStore(root);
    try {
      assert.equal((await restarted.loadProject(id)).filmHtml,undone.filmHtml);
      fs.writeFileSync(path.join(root,id,'scenes','new.html'),'<html></html>');
      await restarted.executeOp(id,{type:'add_clip',clipType:'scene',src:'scenes/old.html',duration:2});
      const linked = await restarted.executeOp(id,{type:'relink_media',src:'scenes/old.html',replacement:'scenes/new.html'});
      assert.match(linked.snapshot.filmHtml,/scenes\/new.html/);
      assert.match((await restarted.undo(id)).filmHtml,/scenes\/old.html/);
    } finally { restarted.closeAllWatchers(); }
  } finally { a.closeAllWatchers(); b.closeAllWatchers(); fs.rmSync(root,{recursive:true,force:true}); }
});

test('Studio 增量接口可从冷历史恢复基线，保留 50 份快照及完整长字幕',async()=>{
  const projectsDir=fs.mkdtempSync(path.join(os.tmpdir(),'vlogcut-digest-'));
  const store=new ProjectStore(projectsDir);
  store.createProject({id:'cold',name:'历史基线'});
  let base='';
  try {
    for (let i=0;i<51;i++) {
      const {snapshot}=await store.executeOp('cold',{type:'add_marker',time:i,label:String(i)});
      base=snapshot.revision;
    }
    await store.executeOp('cold',{type:'batch_edit',ops:[{op:'add_subtitles',items:[{start:0,end:2,text:'完整中文口播'.repeat(100)+'正文结束'}]}]});
    assert.equal(store.getHistory('cold').versions.length,50);
    store.closeAllWatchers();
    const studio=await startStudioServer({projectsDir,port:0});
    try {
      const post=async (endpoint:string,body:object)=>fetch(`${studio.url}/api/projects/cold/${endpoint}`,{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const delta=await (await post('timeline-digest',{sinceRevision:base})).json();
      assert.equal(delta.delta,true);
      assert.equal(delta.total,1);
      assert.match(delta.payload,/正文结束/);
      const unchanged=await (await post('timeline-digest',{knownRevision:delta.revision})).json();
      assert.equal(unchanged.timelineUnchanged,true);
      assert.ok(!('payload' in unchanged));
      assert.equal((await post('perception',{mode:'metadata',src:'../outside'})).status,400);
    } finally { await studio.close(); }
  } finally {store.closeAllWatchers();fs.rmSync(projectsDir,{recursive:true,force:true});}
});
