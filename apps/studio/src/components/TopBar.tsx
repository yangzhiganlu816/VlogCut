const RoughCut=React.lazy(()=>import('./Intelligence').then(m=>({default:m.RoughCut})));
import { ProjectCare } from './ProjectCare';
import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Bot,
  Code2,
  Download,
  Keyboard,
  Moon,
  Plus,
  Redo2,
  Save,
  Sun,
  Undo2,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';

const RATIOS = [
  { label: '16:9 横屏', w: 1920, h: 1080 },
  { label: '9:16 竖屏', w: 1080, h: 1920 },
  { label: '1:1 方形', w: 1080, h: 1080 },
  { label: '4:3 传统', w: 1440, h: 1080 },
];

export const TopBar: React.FC = () => {
  const {
    projects,
    project,
    canUndo,
    canRedo,
    wsConnected,
    gpuInfo,
    selectProject,
    createProject,
    saveProjectLocal,
    runOp,
    setModal,
  } = useEditorStore();

  const [narrow,setNarrow]=useState(()=>window.innerWidth<1040);
  React.useEffect(()=>{
    const mq=window.matchMedia('(max-width:1039px)');
    const sync=()=>setNarrow(mq.matches);
    mq.addEventListener('change',sync);
    return ()=>mq.removeEventListener('change',sync);
  },[]);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem('vlogcut_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const themeVtRef = useRef<{ skipTransition?: () => void } | null>(null);
  const themeAnimRef = useRef<Animation | null>(null);
  const themeFadeTimerRef = useRef<number | null>(null);
  const themeSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      themeSeqRef.current += 1;
      try { themeAnimRef.current?.cancel(); } catch { /* ignore */ }
      try { themeVtRef.current?.skipTransition?.(); } catch { /* ignore */ }
      if (themeFadeTimerRef.current !== null) {
        window.clearTimeout(themeFadeTimerRef.current);
        document.documentElement.classList.remove('vc-theme-fading');
      }
    };
  }, []);

  const handleToggleTheme = (e: React.MouseEvent<HTMLButtonElement>) => {
    const next: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark';
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.detail > 0 && e.clientX ? e.clientX : rect.left + rect.width / 2;
    const y = e.detail > 0 && e.clientY ? e.clientY : rect.top + rect.height / 2;
    const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    const applyDom = () => {
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('vlogcut_theme', next); } catch { /* ignore */ }
      setTheme(next);
    };

    const seq = ++themeSeqRef.current;
    try { themeAnimRef.current?.cancel(); } catch { /* ignore */ }
    themeAnimRef.current = null;
    try { themeVtRef.current?.skipTransition?.(); } catch { /* ignore */ }
    themeVtRef.current = null;

    const docWithVt = document as Document & {
      startViewTransition?: (cb: () => void) => {
        ready: Promise<void>;
        finished: Promise<void>;
        skipTransition?: () => void;
      };
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (docWithVt.startViewTransition && !reduced) {
      let transition: ReturnType<NonNullable<typeof docWithVt.startViewTransition>>;
      try {
        transition = docWithVt.startViewTransition(() => {
          flushSync(applyDom);
        });
      } catch {
        applyDom();
        return;
      }
      themeVtRef.current = transition;
      void transition.ready
        .then(() => {
          if (themeSeqRef.current !== seq) return;
          const anim = document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 750,
              easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
              fill: 'forwards',
              pseudoElement: '::view-transition-new(root)',
            }
          );
          themeAnimRef.current = anim;
        })
        .catch(() => undefined);
      void transition.finished
        .catch(() => undefined)
        .finally(() => {
          if (themeSeqRef.current === seq) {
            themeAnimRef.current = null;
            if (themeVtRef.current === transition) themeVtRef.current = null;
          }
        });
    } else if (!reduced) {
      if (themeFadeTimerRef.current !== null) window.clearTimeout(themeFadeTimerRef.current);
      document.documentElement.classList.add('vc-theme-fading');
      applyDom();
      themeFadeTimerRef.current = window.setTimeout(() => {
        document.documentElement.classList.remove('vc-theme-fading');
        themeFadeTimerRef.current = null;
      }, 600);
    } else {
      applyDom();
    }
  };

  const handleRatioChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (!project) return;
    const [w, h] = e.target.value.split('x').map(Number);
    if (!w || !h) return;
    void runOp({ type: 'reframe_project', width: w, height: h });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const ok = await createProject(newName.trim());
    if (ok) {
      setNewName('');
      setCreating(false);
    }
  };

  return (
    <header className="h-12 bg-[var(--bg-panel)] border-b border-white/[0.08] px-3.5 flex items-center justify-between gap-2 select-none shrink-0 z-20">
      {/* Left: Brand, Project Switcher, History */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 pr-3 border-r border-white/[0.08]">
          <svg
            viewBox="0 0 512 512"
            aria-hidden="true"
            className="w-6 h-6 shrink-0"
          >
            <defs>
              <linearGradient id="vc-top-bg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1e1e1e" />
                <stop offset="100%" stopColor="#0b0b0b" />
              </linearGradient>
              <linearGradient id="vc-top-rim" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgba(255,255,255,0.24)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0.05)" />
              </linearGradient>
              <linearGradient id="vc-top-w" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#dcdcdc" />
              </linearGradient>
              <linearGradient id="vc-top-b" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#dadada" />
                <stop offset="100%" stopColor="#898989" />
              </linearGradient>
            </defs>
            <rect x="24" y="24" width="464" height="464" rx="108" fill="url(#vc-top-bg)" />
            <rect x="25" y="25" width="462" height="462" rx="107" fill="none" stroke="url(#vc-top-rim)" strokeWidth="6" />
            <line x1="154" y1="168" x2="246" y2="356" stroke="url(#vc-top-w)" strokeWidth="58" strokeLinecap="round" />
            <line x1="358" y1="168" x2="296" y2="294" stroke="url(#vc-top-b)" strokeWidth="58" strokeLinecap="round" />
          </svg>
          <span className="text-[12px] font-semibold tracking-tight text-[var(--text-primary)]">
            VlogCut <small className="studio-version" title="3.1.0-beta.2">Beta 2</small>
          </span>
        </div>

        <select
          aria-label="切换工程" value={project?.id ?? ''}
          onChange={(e) => void selectProject(e.target.value)}
          className="bg-[var(--bg-elevated)] border border-white/[0.09] text-[12px] text-[var(--text-primary)] rounded-lg px-2.5 py-1 max-w-[115px] md:max-w-[155px] xl:max-w-[210px] min-w-0 focus:outline-none focus:border-[var(--accent)] transition-colors duration-150"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {project && !projects.some((p) => p.id === project.id) && (
            <option value={project.id}>{project.name}</option>
          )}
        </select>

        {creating ? (
          <form onSubmit={handleCreate} className="flex items-center gap-1.5">
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setCreating(false);
                }
              }}
              placeholder="项目名称..."
              className="bg-[var(--bg-canvas)] border border-[var(--accent)] rounded-lg px-2.5 py-1 text-[12px] text-[var(--text-primary)] w-36 focus:outline-none"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-[12px] rounded-lg bg-[var(--accent)] text-white font-medium hover:bg-[var(--accent)] transition-colors duration-150 cursor-pointer"
            >
              创建
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              取消
            </button>
          </form>
        ) : (
          <button
            onClick={() => setCreating(true)}
            title="新建项目"
            aria-label="新建项目"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        )}

        <div className="flex items-center gap-0.5 pl-2 border-l border-white/[0.08]">
          <button
            disabled={!canUndo}
            onClick={() => void runOp({ type: 'undo' })}
            title="撤销 (Ctrl+Z)"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            disabled={!canRedo}
            onClick={() => void runOp({ type: 'redo' })}
            title="重做 (Ctrl+Shift+Z)"
            className="p-1.5 rounded-lg hover:bg-white/[0.07] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            disabled={!project}
            onClick={() => {
              if (!project) return;
              void (async () => {
                const store = useEditorStore.getState();
                const ok = await store.flushEdits();
                if (!ok) return;
                const latest = useEditorStore.getState().project ?? project;
                const saved = await saveProjectLocal(latest, '手动保存工程');
                if (saved) useEditorStore.getState().showToast('工程已保存');
              })();
            }}
            title="保存工程 (Ctrl+S)"
            aria-label="保存工程"
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white/[0.07] disabled:opacity-30 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">保存</span>
          </button>
          <ProjectCare />
        </div>
      </div>

      {/* Center: Canvas Ratio */}
      <div className="flex items-center gap-2 shrink-0">
        <span className="hidden lg:inline text-[11px] text-[var(--text-muted)]">画幅</span>
        <select
          value={project ? `${project.width}x${project.height}` : '1920x1080'}
          aria-label="画幅" onChange={handleRatioChange}
          className="bg-[var(--bg-elevated)] border border-white/[0.09] text-[12px] text-[var(--text-primary)] rounded-lg px-2.5 py-1 focus:outline-none focus:border-[var(--accent)] transition-colors duration-150"
        >
          {RATIOS.map((r) => (
            <option key={r.label} value={`${r.w}x${r.h}`}>
              {narrow?r.label:`${r.label} (${r.w}×${r.h})`}
            </option>
          ))}
          {project && !RATIOS.some((r) => r.w === project.width && r.h === project.height) && (
            <option value={`${project.width}x${project.height}`}>
              自定义 ({project.width}×{project.height})
            </option>
          )}
        </select>
      </div>

      {/* Right: GPU Indicator, Source, AI Connect, Primary Export CTA */}
      <div className="flex items-center gap-2 shrink-0">
        {gpuInfo && (
          <div
            title={`默认编码器: ${gpuInfo.recommendedEncoder} | 显存: ${gpuInfo.vramMb ?? '-'} MB`}
            className="hidden xl:flex items-center gap-1.5 px-2 text-[11px] text-[var(--text-secondary)]"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                gpuInfo.recommendedEncoder === 'h264_nvenc' ? 'ready-dot' : 'warn-dot'
              }`}
            />
            <span>
              {gpuInfo.detectedGpu
                ? gpuInfo.detectedGpu.replace('NVIDIA GeForce ', '')
                : 'CPU'}
            </span>
          </div>
        )}

        <button
          onClick={handleToggleTheme}
          title={theme === 'dark' ? '切换浅色日光外观' : '切换深色专业外观'}
          aria-label="切换深色或浅色外观"
          className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <button
          onClick={() => setModal('shortcuts', true)}
          title="剪映交互与快捷键指南 (?)"
          aria-label="快捷键指南"
          className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setModal('filmHtml', true)}
          title="查看或编辑 film.html 工程源码"
          aria-label="编辑 film.html 工程源码"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[12px] text-[var(--text-primary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
        >
          <Code2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span className="hidden lg:inline">film.html</span>
        </button>

        <React.Suspense fallback={null}><RoughCut/></React.Suspense>
        <button
          onClick={() => setModal('ai', true)}
          aria-label="AI 接入"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-white/[0.08] text-[12px] text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              wsConnected ? 'ready-dot' : 'warn-dot'
            }`}
          />
          <Bot className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span>AI 接入</span>
        </button>

        <button
          onClick={() => setModal('export', true)}
          aria-label="导出成片"
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent)] text-white text-[12px] font-medium transition-colors duration-150 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>导出</span>
        </button>
      </div>
    </header>
  );
};
