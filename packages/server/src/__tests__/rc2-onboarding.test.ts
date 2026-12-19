import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {agentStatus,configureAgent,probeLocal} from '../agent-setup.js';
import {getIntegrationInfo,startStudioServer} from '../server.js';

function fixture() {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vc-onboard-'));
  const roots={home,codexHome:path.join(home,'独立 Codex')};
  const info=getIntegrationInfo(4988,path.join(home,'测试 projects'));
  return {roots,info};
}
for(const target of ['codex','antigravity'] as const){
  test(`RC2 ${target}：配置、Skill、恢复只影响目标客户端`,()=>{
    const {roots,info}=fixture();const initial=agentStatus(info,target,roots);
    const other=agentStatus(info,target==='codex'?'antigravity':'codex',roots);
    const original=target==='codex'?'# 保留注释\r\n[mcp_servers.other]\r\ncommand = "test"\r\n':'{"other":42,"mcpServers":{"other":{"command":"test"}}}';
    fs.mkdirSync(path.dirname(initial.config),{recursive:true});fs.writeFileSync(initial.config,original);
    const state=agentStatus(info,target,roots);
    assert.throws(()=>configureAgent(info,target,'install',initial.version!,roots),/变化/);
    const after=configureAgent(info,target,'install',state.version!,roots);
    assert.ok(after.configured&&after.matches&&after.managed);
    assert.ok(fs.existsSync(path.join(after.skill,'SKILL.md')));assert.ok(!fs.existsSync(other.config));
    const installed=fs.readFileSync(state.config,'utf8');assert.match(installed,/other/);
    assert.throws(()=>configureAgent(info,target,'install',after.version!,roots),/拒绝覆盖/);
    fs.appendFileSync(state.config,' ');
    assert.throws(()=>configureAgent(info,target,'restore',agentStatus(info,target,roots).version!,roots),/不能自动恢复/);
    fs.writeFileSync(state.config,installed);
    const restored=configureAgent(info,target,'restore',after.version!,roots);
    assert.ok(!restored.managed&&!restored.configured);assert.equal(fs.readFileSync(state.config,'utf8'),original);
    assert.ok(!fs.existsSync(path.join(after.skill,'SKILL.md')));
    fs.writeFileSync(initial.config,'{broken');assert.ok(agentStatus(info,target,roots).error);
    assert.equal(fs.readFileSync(initial.config,'utf8'),'{broken');
  });
}
test('RC2：只移除本次新增文件，不覆盖用户的 Skill',()=>{
  const {roots,info}=fixture();const state=agentStatus(info,'codex',roots);
  const installed=configureAgent(info,'codex','install',state.version!,roots);
  fs.appendFileSync(path.join(installed.skill,'SKILL.md'),'保留');
  assert.throws(()=>configureAgent(info,'codex','restore',installed.version!,roots),/不能自动移除/);
  assert.ok(fs.existsSync(installed.config));
});
test('RC2：动态端口、独立工程目录、明确确认和本地 MCP 握手',async()=>{
  const {roots}=fixture();const dir=path.join(roots.home,'projects');const srv=await startStudioServer({port:0,projectsDir:dir});
  try{
    const info=await fetch(srv.url+'/api/integration-info').then(r=>r.json());
    assert.equal(info.studioUrl,srv.url);assert.equal(info.projectsDir,dir);
    const api=srv.url+'/api/system/setup-agents';
    assert.equal((await fetch(api,{method:'POST'})).status,403);
    const headers={'Content-Type':'application/json','Origin':srv.url,'X-Vlogcut-Confirm':'studio'};
    assert.equal((await fetch(api,{method:'POST',headers,body:'{}'})).status,400);
    const r=await probeLocal(info);assert.deepEqual(r,{ffmpeg:true,ffprobe:true,toolCount:12});
  }finally{await srv.close()}
});
