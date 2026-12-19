import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { parse } from 'smol-toml';
import { getFfmpegPath, getFfprobePath } from '@vlogcut/media';
import type { getIntegrationInfo } from './server.js';

type Info = ReturnType<typeof getIntegrationInfo>;
export type AgentTarget = 'codex' | 'antigravity';
type Roots = { home: string; codexHome?: string };
const defaults = (): Roots => ({ home: os.homedir(), codexHome: process.env.CODEX_HOME });
const digest = (s: string | null) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
const read = (p: string) => fs.existsSync(p) ? new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(fs.readFileSync(p)) : null;
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
function locations(target: AgentTarget, roots: Roots) {
  const codex = target === 'codex';
  const dir = codex ? path.resolve(roots.codexHome || path.join(roots.home,'.codex')) : path.join(roots.home,'.gemini','config');
  const config = path.join(dir, codex ? 'config.toml' : 'mcp_config.json');
  const skill = path.join(dir,'skills','vlogcut');
  return { dir, config, skill, receipt: path.join(dir,'.vlogcut-install.json') };
}
function decode(target: AgentTarget, raw: string | null) {
  const text = (raw ?? '').replace(/^\uFEFF/,'');
  try {
    const doc: unknown = target === 'codex' ? parse(text) : JSON.parse(text.trim() || '{}');
    if (!isObject(doc)) throw Error();
    const key = target === 'codex' ? 'mcp_servers' : 'mcpServers';
    const servers = doc[key] ?? {};
    if (!isObject(servers) || doc[key] === null) throw Error();
    return {doc, servers, key};
  } catch { throw Error('现有配置无法安全解析，已停止。请先检查格式或改用手动配置。'); }
}
function skillFiles(info: Info, target: AgentTarget, dir: string) {
  const files = new Map<string,string>();
  files.set(path.join(dir,'SKILL.md'), fs.readFileSync(target === 'codex' ? info.codexSkillSrc : info.antigravitySkillSrc,'utf8'));
  for (const name of fs.readdirSync(info.sharedSkillsSrc).filter(n => n.endsWith('.md')).sort()) {
    files.set(path.join(dir,'shared',name), fs.readFileSync(path.join(info.sharedSkillsSrc,name),'utf8'));
  }
  return files;
}
export function agentStatus(info: Info, target: AgentTarget, roots = defaults()) {
  const p = locations(target,roots);
  const base = {target, config:p.config, skill:p.skill, detected:fs.existsSync(p.dir), managed:fs.existsSync(p.receipt)};
  try {
    const raw = read(p.config);
    const {servers} = decode(target,raw);
    const configured = Object.hasOwn(servers,'vlogcut');
    const entry = servers.vlogcut;
    const matches = isObject(entry) && entry.command === info.command && JSON.stringify(entry.args ?? []) === JSON.stringify(info.args)
      && isObject(entry.env) && entry.env.VLOGCUT_PROJECTS_DIR === info.projectsDir && entry.env.VLOGCUT_STUDIO_URL === info.studioUrl;
    return {...base, configured, matches, version:digest(raw), error:null};
  } catch { return {...base, configured:false, matches:false, version:null, error:'配置无法读取或格式错误，不会覆盖'}; }
}
function replace(file:string, value:string|null) {
  if (value === null) { fs.unlinkSync(file); return; }
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp,value,{flag:'wx',mode:0o600,flush:true}); fs.renameSync(tmp,file); }
  finally { if(fs.existsSync(tmp))fs.unlinkSync(tmp); }
}
export function configureAgent(info:Info,target:AgentTarget,action:'install'|'restore',version:string,roots=defaults()) {
  if(!['codex','antigravity'].includes(target)||!['install','restore'].includes(action))throw Error('请选择一个支持的客户端和操作');
  const p=locations(target,roots);
  if (fs.lstatSync(p.dir,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('目标目录为链接，请手动合并');
  const raw=read(p.config);
  if(digest(raw)!==version)throw Error('配置已变化，请刷新后重试');
  const {servers,doc,key}=decode(target,raw);
  const skills=skillFiles(info,target,p.skill);
  const before=new Map<string,string|null>();
  const writes=new Map<string,string|null>();
  const backup=p.config+'.vlogcut-backup';
  for(const f of [p.config,p.receipt,backup,...skills.keys()]) {
    for(let x=f;x!==p.dir;x=path.dirname(x)){
      if(path.dirname(x)===x||fs.lstatSync(x,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('目标含链接，请改为手动配置');
    }
    before.set(f,read(f));
  }
  if(before.get(p.config)!==raw)throw Error('配置已变化，请刷新后重试');
  if(action==='install') {
    if(!fs.existsSync(info.mcpEntry))throw Error('本地 MCP 程序缺失，请重新完整解压');
    if(Object.hasOwn(servers,'vlogcut')||before.get(p.receipt)!==null||before.get(backup)!==null)throw Error('已有同名配置或备份，拒绝覆盖。可先恢复或手动合并。');
    const next=target==='codex' ? `${raw ?? ''}\n${info.codexToml}\n` : JSON.stringify({...doc,[key]:{...servers,vlogcut:JSON.parse(info.antigravityMcpJson).mcpServers.vlogcut}},null,2)+'\n';
    if(!decode(target,next).servers.vlogcut)throw Error('写入前校验失败');
    if(raw!==null)writes.set(backup,raw);
    const created:Record<string,string>={};
    for(const [file,body] of skills){
      const old=before.get(file);
      if(old===body)continue;
      if(old!==null)throw Error('已存在不同版本的 Skill，拒绝覆盖；请手动合并');
      writes.set(file,body);created[path.relative(p.skill,file)]=digest(body);
    }
    writes.set(p.config,next);
    writes.set(p.receipt,JSON.stringify({target,original:digest(raw),installed:digest(next),created}));
  } else {
    const record=JSON.parse(before.get(p.receipt) ?? 'null');
    const original=before.get(backup) ?? null;
    if(!record||record.target!==target||record.installed!==digest(raw)||record.original!==digest(original)||!isObject(record.created))throw Error('配置或备份已变化，不能自动恢复，请手动合并');
    for(const [key,hash] of Object.entries(record.created)){
      const file=path.resolve(p.skill,key);
      if(!skills.has(file)||digest(before.get(file)??null)!==hash)throw Error('Skill 已被修改，不能自动移除');
      writes.set(file,null);
    }
    writes.set(p.config,original);writes.set(p.receipt,null);
    if(original!==null)writes.set(backup,null);
  }
  const done:string[]=[];
  try {
    for(const [file,body] of writes){
      if(read(file)!==before.get(file))throw Error('检测到并发修改，已停止');
      replace(file,body);done.push(file);
    }
  }catch(err){
    for(const file of done.reverse())if(read(file)===writes.get(file))replace(file,before.get(file)??null);
    throw err;
  }
  return agentStatus(info,target,roots);
}

// 只探测随本程序提供的 MCP，不启动目标宿主或运行用户配置中的命令。
export async function probeLocal(info:Info){
  async function version(cmd:string){return new Promise<boolean>(resolve=>{
    execFile(cmd,['-version'],{windowsHide:true,timeout:6000},(err,stdout)=>resolve(!err&&/^ff(mpeg|probe) version/i.test(stdout)));
  })}
  const request=[{id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'vlogcut-check',version:'1'}}},{method:'notifications/initialized'},{id:2,method:'tools/list',params:{}}].map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n';
  const tools=new Promise<number>(resolve=>{
    const child=execFile(info.command,info.args,{windowsHide:true,timeout:10000,env:{...process.env,VLOGCUT_HEADLESS:'1',VLOGCUT_PROJECTS_DIR:info.projectsDir}},(err,stdout)=>{
      try{const list=stdout.trim().split(/\r?\n/).map(l=>JSON.parse(l)).find(m=>m.id===2)?.result?.tools;
        resolve(!err&&Array.isArray(list)&&list.some(t=>t.name==='vlog_discover_tools')?list.length:0);
      }catch{resolve(0)}
    });
    child.stdin?.on('error',()=>resolve(0));child.stdin?.end(request);
  });
  const check = async (resolve:()=>string) => { try {return await version(resolve())} catch {return false} };
  const [ffmpeg,ffprobe,toolCount]=await Promise.all([check(getFfmpegPath),check(getFfprobePath),tools]);
  return {ffmpeg,ffprobe,toolCount};
}
