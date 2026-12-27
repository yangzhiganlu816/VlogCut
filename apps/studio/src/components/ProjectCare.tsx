import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { History, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';

type Version = { id: string; time: number; summary: string };
export function ProjectCare() {
  const { project, mediaFiles, runOp, filmHtml, setIsPlaying, showToast } = useEditorStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<{ revision: string; versions: Version[] }>();
  const [error, setError] = useState('');
  const id = project?.id;
  useEffect(() => {
    if (!open || !id) return;
    const ctl = new AbortController();
    setData(undefined);
    setError('');
    fetch(`/api/projects/${encodeURIComponent(id)}/history`, { signal: ctl.signal }).then(async r => {
      if (!r.ok) throw new Error('无法读取历史版本');
      const info = await r.json();
      if (!ctl.signal.aborted) setData(info);
    }).catch(e => { if (!ctl.signal.aborted) setError(String(e)); });
    return () => ctl.abort();
  }, [id, open, filmHtml]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy]);
  if (!project) return null;
  const online = new Set(mediaFiles.map(m => m.relativePath));
  const missing = [...new Set(project.tracks.flatMap(t => t.clips.flatMap(c => c.src && !online.has(c.src) ? [c.src] : [])))];
  const execute = async (payload: Record<string, unknown>) => {
    if (!data || busy) return;
    setBusy(true);
    try {
      if (await runOp({ ...payload, expectedRevision: data.revision })) setOpen(false);
    } catch { showToast('工程操作失败，请检查本地服务', 'red'); }
    finally { setBusy(false); }
  };
  return <>
    <button title="版本历史与素材重连" aria-label="版本历史与素材重连" className="relative p-1.5 rounded-lg hover:bg-white/10 text-[var(--text-secondary)]" onClick={() => { setIsPlaying(false); setOpen(true); }}>
      <History className="w-4 h-4" />{missing.length > 0 && <span className="absolute top-0 right-0 w-2 h-2 rounded-full bg-[var(--warn)]" />}
    </button>
    {open && createPortal(<div className="vc-modal-backdrop fixed inset-0 z-[100] bg-black/60 flex items-center justify-center backdrop-blur-sm" onMouseDown={() => !busy && setOpen(false)}>
      <section role="dialog" aria-label="版本历史与素材重连" className="vc-modal-surface bg-[var(--bg-elevated)] text-[var(--text-secondary)] text-xs w-[520px] max-h-[78vh] overflow-auto rounded-2xl p-5 border border-white/10 shadow-2xl" onMouseDown={e => e.stopPropagation()}>
        <div className="flex justify-between items-center"><strong className="text-sm">版本历史与素材重连</strong><button disabled={busy} aria-label="关闭历史" onClick={() => setOpen(false)}><X size={16}/></button></div>
        <p className="mt-2 text-[var(--text-secondary)]">{project.name} · 每次写入前保留时间轴，最近 50 份。恢复不替换素材文件。</p>
        {missing.length > 0 && <div className="mt-4 rounded-xl p-3 bg-[var(--text-primary)]/10">
          <div className="text-[var(--text-primary)]">{missing.length} 个离线素材 · 先导入替代文件，再选择重连</div>
          {missing.map(src => <div className="flex justify-between gap-3 mt-3 items-center" key={src}>
            <span className="truncate" title={src}>{src}</span>
            <select className="bg-[var(--bg-elevated)] rounded-md p-2 w-44" value="" disabled={busy || !data} onChange={e => {
              const replacement = e.target.value;
              if (replacement && confirm(`将全部 ${src} 引用改为 ${replacement}？`)) void execute({type:'relink_media',src,replacement});
            }}><option value="">选择已导入素材</option>{mediaFiles.map(m => <option key={m.relativePath} value={m.relativePath}>{m.name}</option>)}</select>
          </div>)}
        </div>}
        <div className="mt-4 text-[var(--text-secondary)]">{error || (!data ? '正在读取…' : data.versions.length ? '最近保存' : '尚无历史版本')}</div>
        {data?.versions.map(v => <div className="mt-2 py-2 flex items-center gap-3 border-b border-white/5" key={v.id}>
          <div className="min-w-0 flex-1"><div className="truncate" title={v.summary}>{v.summary}</div><div className="mt-1 text-[11px] text-[var(--text-secondary)] tabular-nums">{new Date(v.time).toLocaleString('zh-CN')}</div></div>
          <button disabled={busy} className="rounded-lg bg-[var(--bg-hover)] px-3 py-1.5 hover:bg-[var(--accent)] hover:text-[var(--on-action)]" onClick={() => confirm('恢复该版本？当前工程也会保留，可撤销。') && void execute({ type:'restore_version', versionId:v.id })}>恢复</button>
        </div>)}
      </section></div>,document.body)}
  </>;
}
