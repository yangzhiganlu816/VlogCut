import React, { useEffect, useState } from 'react';
import { Check, ClipboardCopy, RefreshCw, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import type { IntegrationInfo } from '../types';

type Target = 'codex' | 'antigravity' | 'dsh' | 'claude';
type Agent = {target:Target;config:string;skill:string;version:string|null;error:string|null;managed:boolean;configured:boolean;matches:boolean;detected:boolean};
type Diagnostics = {agents:Record<Target,Agent>;projectsDir:string;mcpExists:boolean;sharedSkillsAvailable:boolean};
type Probe = {ffmpeg:boolean;ffprobe:boolean;toolCount:number};
const labels = {codex:'Codex', antigravity:'Antigravity', dsh:'DeepSeek Harness', claude:'Claude Code'};
const post = async (body: object) => {
  const res = await fetch('/api/system/setup-agents', {method:'POST',headers:{'Content-Type':'application/json','X-Vlogcut-Confirm':'studio'},body:JSON.stringify(body)});
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '请检查本地服务');
  return data;
};

export const AiConnectModal: React.FC = () => {
  const {showAiModal, setModal, showToast} = useEditorStore();
  const [info,setInfo] = useState<IntegrationInfo>();
  const [diag,setDiag] = useState<Diagnostics>();
  const [probe,setProbe] = useState<Probe>();
  const [target,select] = useState<Target>('codex');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [refresh,reload] = useState(0);
  const [copied,setCopied] = useState(false);
  useEffect(()=>{
    if (!showAiModal) return;
    let live=true;
    setInfo(undefined);setDiag(undefined);setProbe(undefined);setMessage('');setCopied(false);
    const load=async()=>{
      try {
        const [i,d]=await Promise.all(['/api/integration-info','/api/system/agent-diagnostics'].map(async url=>{
          const res=await fetch(url);if(!res.ok)throw Error('读取环境失败');return res.json();
        }));
        if(!live)return;
        setInfo(i);setDiag(d);
        const check=await post({action:'probe'});
        if(live)setProbe(check);
      }catch(e){if(live)setMessage(e instanceof Error?e.message:'检测失败');}
    };
    void load();return ()=>{live=false};
  },[showAiModal,refresh]);
  if(!showAiModal)return null;
  const agent=diag?.agents[target];
  const config=target==='codex'?info?.codexToml:target==='dsh'?info?.dshMcpYaml:target==='claude'?info?.claudeMcpJson:info?.antigravityMcpJson;
  const close=()=>{if(!busy)setModal('ai',false)};
  const change=async(action:'install'|'restore')=>{
    if(!agent?.version || busy)return;
    const question=action==='install'?'为此客户端添加 MCP 与剪辑 Skill？请先关闭该客户端。':'恢复接入前的配置，移除本次新增且未更改的 Skill 文件？';
    if(!window.confirm(`${labels[target]} · ${question}\n${agent.config}\n${agent.skill}`))return;
    setBusy(true);setMessage('');
    try{
      const next=await post({action,target,version:agent.version});
      setDiag(d=>d&&({...d,agents:{...d.agents,[target]:next}}));
      setMessage(action==='install'?'配置已写入。请重启所选客户端，再请它列出 VlogCut 工程。':'已恢复接入前的配置，请重启客户端。');
    }catch(e){setMessage(e instanceof Error?e.message:'操作失败');}finally{setBusy(false)}
  };
  const ready=probe?.ffmpeg && probe.ffprobe && probe.toolCount>0;
  const btn='px-3 py-2 rounded-lg border border-white/15 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed';
  return <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onKeyDown={e=>{if(e.key==='Escape')close()}}>
    <section role="dialog" aria-modal="true" aria-label="AI 接入" className="w-full max-w-xl max-h-[88vh] overflow-auto bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[13px] rounded-2xl shadow-2xl p-5 space-y-4">
      <header className="flex items-center justify-between"><h2 className="text-base font-semibold">连接你的 AI 助手</h2><button aria-label="关闭" disabled={busy} onClick={close}><X size={18}/></button></header>
      <div className="flex items-center justify-between gap-3"><div aria-live="polite">{probe ? `FFmpeg ${probe.ffmpeg?'✓':'不可用'} · FFprobe ${probe.ffprobe?'✓':'不可用'} · MCP ${probe.toolCount?probe.toolCount+' 个工具':'未响应'}` : message?'检测未完成':'正在检测本地剪辑组件…'}</div><button className={btn} disabled={busy} onClick={()=>reload(v=>v+1)}><RefreshCw size={13} className="inline"/> 重试</button></div>
      {diag&&info&&agent&&<>
        <p className="text-[var(--text-secondary)] break-all">{info.studioUrl} · {diag.projectsDir}<br/>这是本地自检，不代表外部客户端已连接。</p>
        <div className="grid grid-cols-2 gap-2">{(['codex','antigravity','dsh','claude'] as const).map(t=><button key={t} aria-pressed={t===target} disabled={busy} onClick={()=>{select(t);setMessage('');setCopied(false)}} className={`${btn} flex-1 text-left ${t===target?'border-[var(--accent)] bg-white/10':''}`}>{labels[t]}<span className="block text-xs mt-1 text-[var(--text-secondary)]">{diag.agents[t].managed?'可恢复':diag.agents[t].configured?'已有配置':diag.agents[t].detected?'发现配置目录':'未发现配置目录'}</span></button>)}</div>
        <div className="rounded-xl bg-[var(--bg-panel)] p-3 break-all space-y-2"><p>配置文件 · {agent.config}</p><p>剪辑 Skill · {agent.skill}</p>
        <p className="text-[var(--text-secondary)]">{agent.error || (agent.configured ? agent.matches?'已指向当前工作台。重启客户端后请用 vlog_list_projects 验证。':'已有其他 VlogCut 配置，不会直接覆盖。':agent.detected?target==='claude'?'仅添加 Claude Code 用户级条目，不复制整个账户文件。':target==='dsh'?'仅适用于桌面配置。请退出 DeepSeek Harness 后再写入。':'只修改所选客户端，已有配置会在原目录备份。':'请先安装并打开对应客户端。目录检测不能证明程序已安装。')}</p></div>
        <details key={target}><summary className="cursor-pointer">查看或复制手动配置</summary><pre className="my-2 text-xs whitespace-pre-wrap break-all">{config}</pre><button className={btn} onClick={async()=>{try{await navigator.clipboard.writeText(config??'');setCopied(true)}catch{showToast('请手动选择复制','red')}}}>{copied?<Check size={14} className="inline"/>:<ClipboardCopy size={14} className="inline"/>} 复制配置</button></details>
      </>}
      {message&&<p role="status" className="break-words">{message}</p>}
      <footer className="flex justify-end gap-2"><button className={btn} disabled={busy} onClick={close}>直接剪辑</button>{agent?.managed?<button className={btn} disabled={busy||!agent.version} onClick={()=>void change('restore')}>恢复原配置</button>:<button className={`${btn} bg-[var(--accent)] text-white`} disabled={busy||!ready||!agent?.version||!agent.detected||agent.configured||!diag?.sharedSkillsAvailable} onClick={()=>void change('install')}>接入 {labels[target]}</button>}</footer>
    </section>
  </div>;
};
