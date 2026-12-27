import { StylePane, QAPane, PartialEditPane } from './IntelligenceTools';
import { SelectsDecisionsView } from './SelectsDecisionsView';
import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Clapperboard,
  Star,
  Shield,
  Search,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  Layers3,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { PrecisionSlider } from './PrecisionSlider';
import './intelligence.css';

export async function intelligence(project: string, op: string, args: object = {}, cloud = false) {
  const humanSelect = op === 'selects.human_update';
  const humanDecision = op === 'decisions.human_update';
  const path = humanSelect
    ? 'selects/human-update'
    : humanDecision
      ? 'decisions/human-update'
      : cloud
        ? 'cloud/' + op
        : 'intelligence';
  const res = await fetch(
    `/api/projects/${encodeURIComponent(project)}/${path}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vlogcut-Confirm': 'studio' },
      body: JSON.stringify(cloud || humanSelect || humanDecision ? args : { op, args }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '智能任务失败');
  return data;
}
export const time = (ms: number) =>
  `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor(ms % 1000)).padStart(3, '0')}`;
export function useWorkbench() {
  const project = useEditorStore((s) => s.activeProjectId) ?? '';
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const call = useCallback(
    async (op: string, args: object = {}, cloud = false, opts?: { silentError?: boolean; keepError?: boolean }) => {
      if (!opts?.keepError) {
        setError('');
        setNotice('');
      }
      try {
        return await intelligence(project, op, args, cloud);
      } catch (e) {
        if (!opts?.silentError) setError((e as Error).message);
        return null;
      }
    },
    [project],
  );
  return { project, call, error, setError, notice, setNotice };
}
export function Pager({ data, move }: { data: any; move: (offset: number) => void }) {
  if (!data?.total) return null;
  return (
    <div className="vc-row">
      <span>
        {data.offset + 1}–{data.offset + data.returned} / {data.total}
      </span>
      <button disabled={!data.offset} onClick={() => move(Math.max(0, data.offset - 20))}>
        <ChevronLeft size={13} />
      </button>
      <button disabled={data.nextOffset == null} onClick={() => move(data.nextOffset)}>
        <ChevronRight size={13} />
      </button>
    </div>
  );
}
export function CloudAction({
  taskId,
  kind,
  onDone,
  args = {},
}: {
  taskId: string;
  kind: string;
  onDone: () => void;
  args?: object;
}) {
  const { call, error } = useWorkbench(),
    [q, set] = useState<any>(),
    [running, busy] = useState(false);
  const data = { taskId, kind, ...args };
  return (
    <div className="vc-block">
      <button onClick={async () => set(await call('quote', data, true))}>查看云端发送范围</button>
      {q && (
        <>
          <div className="vc-muted">
            {q.target} · {q.model}
            <br />
            {q.exceedsBudget ? '预计超出预算 · ' : ''}
            {q.content} · 预计 ${q.estimatedUsd.toFixed(5)} / {q.minutes.toFixed(2)} 分钟
          </div>
          <button
            className="primary"
            disabled={running}
            onClick={async () => {
              busy(true);
              const r = await call(
                'send',
                { ...data, approval: q.approval, approveBudget: error.includes('预算不足') },
                true,
              );
              busy(false);
              if (r) {
                set(null);
                onDone();
              }
            }}
          >
            {error.includes('预算不足') ? '批准本次超额并发送' : '确认发送本次请求'}
          </button>
          {running && <button onClick={() => call('cancel', data, true)}>取消请求</button>}
        </>
      )}
      {error && <p className="vc-error">{error}</p>}
    </div>
  );
}
export function SmartLibrary() {
  const { call, project, error } = useWorkbench(),
    [query, setQuery] = useState(''),
    [view, tab] = useState('library.search'),
    [previewId, preview] = useState<string>(),
    [data, setData] = useState<any>(),
    [job, setJob] = useState<any>(),
    [detail, show] = useState<any>(),
    [ev, see] = useState<any>(),
    [provider, setProvider] = useState<any>(),
    [selectsSubTab, setSelectsSubTab] = useState<'list' | 'events' | 'compare' | 'prefs'>('list');
  const generation = useRef(0);
  const statusSeq = useRef(0);
  const selectsSyncVersion = useEditorStore((s) => s.selectsSyncVersion);
  useEffect(() => {
    show(null);
    see(null);
    setData(undefined);
    setJob(undefined);
  }, [project]);
  const load = useCallback(
    async (offset = 0) => {
      const n = ++generation.current;
      const args =
        view === 'library.assets'
          ? { offset, limit: 20 }
          : view === 'selects.get'
            ? (query.trim() ? { eventGroup: query.trim() } : {})
            : { query, offset, limit: 20 };
      const r = await call(view, args);
      if (n === generation.current && r !== null) setData(r);
    },
    [view, query, call],
  );
  useEffect(() => {
    const t = setTimeout(() => void load(), 220);
    return () => clearTimeout(t);
  }, [load, selectsSyncVersion]);
  useEffect(() => {
    const n = ++statusSeq.current;
    void call('provider.status', {}, false, { keepError: true, silentError: true }).then((r) => {
      if (n === statusSeq.current && r) setProvider(r);
    });
    void call('library.status', {}, false, { keepError: true, silentError: true }).then((r) => {
      if (n === statusSeq.current && r) setJob(r);
    });
  }, [call]);
  useEffect(() => {
    if (job?.state !== 'running') return;
    let alive = true;
    const t = setTimeout(async () => {
      const next = await call('library.status', {}, false, { keepError: true });
      if (!alive) return;
      if (next) setJob(next);
      if (next && next.state !== 'running') void load();
    }, 700);
    return () => { alive = false; clearTimeout(t); };
  }, [job, call, load]);
  const running = job?.state === 'running';
  const inspect = async (shotId: string) => {
    const r = await call('shots.get', { shotId });
    if (r) {
      show(r);
      see(null);
    }
  };
  return (
    <div className="vc-ai vc-library">
      <div className="vc-row">
        <strong>智能素材</strong>
        <button title="刷新" onClick={() => load()}>
          <RefreshCw size={13} />
        </button>
        <button
          className="primary"
          disabled={running}
          onClick={async () => setJob(await call('library.index'))}
        >
          增量索引
        </button>
      </div>
      {job && job.state !== 'idle' && (
        <div className="vc-block">
          <div>
            {job.stage} · {job.completed}/{job.total}
          </div>
          <progress max={job.total || 1} value={job.completed} />
          <div className="vc-row">
            <small>
              新分析 {job.analyzed} · 复用 {job.reused}
            </small>
            {running ? (
              <>
                {['pause', 'cancel'].map((x) => (
                  <button key={x} onClick={() => call('library.' + x)}>
                    {x === 'pause' ? '暂停' : '取消'}
                  </button>
                ))}
              </>
            ) : (
              job.state !== 'completed' && (
                <button onClick={async () => setJob(await call('library.resume'))}>继续 / 重试</button>
              )
            )}
          </div>
          {job.errors?.map((e: string) => (
            <div className="vc-error" key={e}>
              {e}
            </div>
          ))}
        </div>
      )}
      <div className="vc-row">
        {[
          ['library.search', '镜头'],
          ['library.assets', '文件'],
          ['shots.duplicates', '相似'],
          ['shots.rank', '优选'],
          ['selects.get', '精选'],
        ].map(([key, label]) => (
          <button
            key={key}
            className={view === key ? 'on' : ''}
            onClick={() => {
              if (view !== key) { setData(undefined); preview(undefined); generation.current++; }
              tab(key);
              show(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {view !== 'library.assets' && (
        <label className="vc-search">
          <Search size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={view === 'selects.get' ? '按事件分组筛选精选…' : '日期、场景、地点或对白'}
          />
        </label>
      )}
      {error && <div className="vc-error">{error}</div>}
      {view === 'selects.get' ? (
        <>
          <SelectsDecisionsView
            subTab={selectsSubTab}
            setSubTab={setSelectsSubTab}
            selectsData={data}
            reloadSelects={() => void load()}
          />
          {selectsSubTab === 'list' && (
            <>
              {data?.mode !== 'SELECTS' || data.projectId !== project ? (
                !error && <p className="vc-muted">正在读取精选…</p>
              ) : !data.items.length ? (
                <p className="vc-muted">暂无精选清单。可让外部 Agent 执行只读初检与精选整理（不改时间轴）。</p>
              ) : (
                <>
                  <small>
                    共 {data.summary?.total ?? data.items.length} 条 · 有效 {data.summary?.valid ?? 0} · 人工保留{' '}
                    {data.summary?.humanKept ?? 0} · 排除 {data.summary?.humanExcluded ?? 0}
                    {(data.summary?.stale ?? 0) > 0 ? ` · 源已变更 ${data.summary.stale}` : ''}
                  </small>
                  {(data.items ?? []).map((sel: any) => (
                    <div className="vc-shot" key={sel.selectId}>
                      <button
                        className="vc-plain"
                        disabled={sel.stale}
                        title="定位到这段原素材，不移动时间轴"
                        onClick={() => preview(previewId === sel.selectId ? undefined : sel.selectId)}
                      >
                        <b className="vc-b-name">
                          {sel.eventGroup} · {sel.sourcePath.split('/').pop()}
                        </b>
                        <br />
                        <small>
                          {time(sel.startMs)}–{time(sel.endMs)} · {sel.takeRole} · 余量 -{sel.availableHeadMs}ms/+
                          {sel.availableTailMs}ms
                        </small>
                      </button>
                      {previewId === sel.selectId && !sel.stale && (
                        /\.(mp3|wav|aac|flac|m4a|ogg)$/i.test(sel.sourcePath) ? (
                          <audio key={sel.selectId} controls style={{ width: '100%' }}
                            src={`/api/projects/${encodeURIComponent(project)}/files/${sel.sourcePath.split('/').map(encodeURIComponent).join('/')}#t=${sel.startMs/1000},${sel.endMs/1000}`}
                          />
                        ) : /\.(jpe?g|webp|png|heic|avif)$/i.test(sel.sourcePath) ? (
                          <img key={sel.selectId} style={{ width: '100%', maxHeight: 160, objectFit: 'contain' }}
                            src={`/api/projects/${encodeURIComponent(project)}/files/${sel.sourcePath.split('/').map(encodeURIComponent).join('/')}`}
                          />
                        ) : (
                          <video key={sel.selectId} controls preload="metadata" style={{ width: '100%', maxHeight: 180, objectFit: 'contain' }}
                            src={`/api/projects/${encodeURIComponent(project)}/files/${sel.sourcePath.split('/').map(encodeURIComponent).join('/')}#t=${sel.startMs/1000},${sel.endMs/1000}`}
                          />
                        )
                      )}
                      <div className="vc-row">
                        <small>
                          {sel.stale
                            ? '源已变更失效'
                            : sel.verificationState === 'VERIFIED'
                              ? '已验证'
                              : sel.verificationState === 'SAMPLED'
                                ? '仅抽样/部分看过 · 未完整验证'
                                : sel.visualVerified === true && sel.audioVerified === false
                                  ? '画面已核 · 声音待听'
                                  : sel.audioVerified === true && sel.visualVerified !== true
                                    ? '声音已听 · 画面未完整核验'
                                    : '未验证'}
                          {sel.protectDialogue ? ' · 护对白' : ''}
                          {sel.protectAmbience ? ' · 护环境声' : ''}
                          {sel.humanDecision !== 'unset' ? ` · 人工:${sel.humanDecision === 'keep' ? '保留' : '排除'}` : ''}
                        </small>
                      </div>
                      {(sel.aestheticNote || sel.semanticNote) && (
                        <div>{sel.aestheticNote ?? sel.semanticNote}</div>
                      )}
                      {sel.unverifiedReasons?.length > 0 && (
                        <small className="vc-muted">{sel.unverifiedReasons.join('；')}</small>
                      )}
                      <div className="vc-row">
                        <button
                          className={sel.humanDecision === 'keep' ? 'on' : ''}
                          onClick={async () => {
                            if (await call('selects.human_update', { selectId: sel.selectId, expectedSelectsRevision: data.selectsRevision, humanDecision: 'keep' })) {
                              void load();
                            }
                          }}
                        >
                          保留
                        </button>
                        <button
                          className={sel.humanDecision === 'exclude' ? 'on' : ''}
                          onClick={async () => {
                            if (await call('selects.human_update', { selectId: sel.selectId, expectedSelectsRevision: data.selectsRevision, humanDecision: 'exclude' })) {
                              void load();
                            }
                          }}
                        >
                          排除
                        </button>
                        <button
                          onClick={async () => {
                            if (
                              await call('selects.human_update', {
                                selectId: sel.selectId,
                                expectedSelectsRevision: data.selectsRevision,
                                humanDecision: 'unset',
                                unlock: true,
                              })
                            ) {
                              void load();
                            }
                          }}
                        >
                          重置
                        </button>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {!data?.total && (
            <p className="vc-muted">
              {query
                ? '没有匹配项。请核对关键词或让 Agent 补充语义。'
                : '导入媒体后运行增量索引。只分析当前工程，默认不上传。'}
            </p>
          )}
          <Pager data={data} move={load} />
        </>
      )}
      {view !== 'selects.get' && data?.rows?.map((s: any) => (
        <div className="vc-shot" key={s.shotId ?? s.assetId}>
          <button className="vc-plain" disabled={!s.shotId} onClick={() => inspect(s.shotId)}>
            <b>{s.sourcePath.split('/').pop()}</b>
            <br />
            <small>
              {s.date} ·{' '}
              {s.shotId
                ? `${time(s.startMs)} – ${time(s.endMs)}`
                : `${s.shotCount} 镜头 · ${s.aliases.length} 重复文件`}
            </small>
          </button>
          {s.shotId && (
            <>
              <div className="vc-row">
                <small>
                  {s.status === 'confirmed'
                    ? '已确认'
                    : s.status === 'review'
                      ? '需复查'
                      : s.status === 'audio'
                        ? '音频'
                        : '待分析'}{' '}
                  · {Math.round(s.technicalScore * 100)} 分{' '}
                  {s.bestTakeRank ? '#' + s.bestTakeRank : s.partialMatchId ? '局部相似' : ''}
                </small>
                {(['favorite', 'protected', 'excluded'] as const).map((k, i) => (
                  <button
                    title={['收藏', '保护', '不使用'][i]}
                    className={s[k] ? 'on' : ''}
                    key={k}
                    onClick={async () => {
                      if (await call('shots.protect', { shotId: s.shotId, [k]: !s[k] }))
                        void load(data.offset);
                    }}
                  >
                    {[<Star size={12} />, <Shield size={12} />, <X size={12} />][i]}
                  </button>
                ))}
              </div>
              <div>{s.description}</div>
            </>
          )}
        </div>
      ))}
      {detail &&
        createPortal(
          <div
            className="vc-back"
            onMouseDown={() => show(null)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') show(null);
            }}
          >
            <div
              className="vc-ai vc-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={`镜头依据 ${detail.shotId}`}
              tabIndex={-1}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="vc-row">
                <strong>镜头依据 · {detail.shotId}</strong>
                <button onClick={() => show(null)}>关闭</button>
              </div>
              <p>
                {detail.status === 'review' ? '需复核原帧 · ' : ''}
                {detail.sourcePath} · {time(detail.startMs)} – {time(detail.endMs)}
              </p>
              <div className="vc-row">
                {detail.kind !== 'audio' &&
                  [1, 2].map((t) => (
                    <button
                      key={t}
                      className="primary"
                      onClick={async () => {
                        const r = await call('vision.evidence', {
                          shotId: detail.shotId,
                          tier: t,
                          reason: '人工核实',
                        });
                        if (r) see(r);
                      }}
                    >
                      {t === 1 ? '查看高清拼图' : '原尺寸中间帧'}
                    </button>
                  ))}
              </div>
              {ev?.cached && !ev?.image && (
                <div className="vc-notice">该镜头已有已确认缓存依据，未重复生成新图片。</div>
              )}
              {ev?.image && (
                <>
                  <a href={`/api/projects/${encodeURIComponent(project)}/files/${String(ev.image).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noreferrer">
                    <img className="vc-evidence" alt={`镜头 ${detail.shotId} 画面依据`} src={`/api/projects/${encodeURIComponent(project)}/files/${String(ev.image).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')}`} />
                  </a>
                  <small>{ev.taskId} · 点击图片查看原尺寸</small>
                  {provider?.enabled && (
                    <CloudAction
                      taskId={ev.taskId}
                      kind="vision"
                      onDone={() => {
                        void inspect(detail.shotId);
                        void load();
                      }}
                    />
                  )}
                </>
              )}
              {ev?.frames && detail.status !== 'confirmed' && (
                <form
                  className="vc-block"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const input = new FormData(e.currentTarget);
                    const res = await call('vision.submit', {
                      taskId: ev.taskId,
                      shotId: detail.shotId,
                      description: input.get('description'),
                      subjects: [],
                      actions: [],
                      tags: String(input.get('tags'))
                        .split(/[,，]/)
                        .map((k) => k.trim())
                        .filter(Boolean),
                      confidence: Number(input.get('confidence')),
                      evidenceFrameIds: ev.frames.map((f: any) => f.id),
                    });
                    if (res) {
                      await inspect(detail.shotId);
                      await load(data?.offset ?? 0);
                    }
                  }}
                >
                  <strong>依据当前画面补充观察</strong>
                  <textarea required name="description" placeholder="只记录可见事实，不猜测身份或地点" />
                  <input name="tags" placeholder="标签，用逗号分隔" />
                  <label>
                    置信度 0–1
                    <input name="confidence" type="number" min={0} max={1} step={0.01} required />
                  </label>
                  <button type="submit" className="primary">
                    写入观察结果
                  </button>
                </form>
              )}
              {error && <div className="vc-error">{error}</div>}
              <p>{detail.description ?? '素材已准备，等待 Agent 分析'}</p>
              <p>{detail.reasons.join(' · ')}</p>
              <pre>{JSON.stringify(detail, null, 2)}</pre>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function RoughCut() {
  const [open, setOpen] = useState('');
  const [meter, setMeter] = useState<any>();
  const [director, setDirector] = useState<any>();
  const project = useEditorStore((s) => s.activeProjectId);
  useEffect(() => {
    let live = true;
    setMeter(null);
    setDirector(null);
    if (project) {
      void intelligence(project, 'usage.summary')
        .then((v) => {
          if (live) setMeter(v);
        })
        .catch(() => {});
      void intelligence(project, 'director.status')
        .then((v) => {
          if (live) setDirector(v);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [project, open]);
  return (
    <>
      <button className="usage-meter" title="AI 用量与云端设置" onClick={() => setOpen('AI 用量')}>
        {director?.next?.stageStatusLabel ? `${director.next.stageStatusLabel} · ` : ''}
        {(meter?.inTokens ?? 0) + (meter?.outTokens ?? 0)} Tokens ·{' '}
        {meter?.cachedTokens == null
          ? '—'
          : Math.round((100 * meter.cachedTokens) / Math.max(1, meter.inTokens)) + '%'}{' '}
        · ${(meter?.usd ?? 0).toFixed(3)}
      </button>
      <button className="vc-open" disabled={!project} onClick={() => setOpen('草稿')}>
        <Clapperboard size={14} /> AI 粗剪
      </button>
      {open &&
        project &&
        createPortal(<CutSheet initial={open} key={project} close={() => setOpen('')} />, document.body)}
    </>
  );
}
function CutSheet({ close, initial }: { close: () => void; initial: string }) {
  const store = useEditorStore();
  const [key, setKey] = useState(''),
    [sample, setSample] = useState<any>();
  const { call, project, error, setError } = useWorkbench(),
    [state, setState] = useState<any>(),
    [plans, setPlans] = useState<any[]>([]),
    [providers, setProviders] = useState<any>(),
    [genres, setGenres] = useState<any[]>([]),
    [profiles, setProfiles] = useState<any[]>([]),
    [assets, setAssets] = useState<any[]>([]);
  const [overlap, setOverlap] = useState(false),
    [compare, setCompare] = useState<any>();
  const [topic, setTopic] = useState(''),
    [genre, setGenre] = useState('daily-lifestyle'),
    [seconds, setSeconds] = useState(45),
    [mode, setMode] = useState('external'),
    [many, setMany] = useState(true),
    [opts, setOpts] = useState<Record<string, number>>({}),
    [flags, setFlags] = useState<Record<string, boolean>>({
      deduplicate: true,
      preserveDialogue: true,
      matchBroll: true,
    }),
    [panel, setPanel] = useState(initial),
    [style, setStyle] = useState(''),
    [music, setMusic] = useState('');
  const [result, setResult] = useState<any>(),
    [draft, setDraft] = useState<any>(),
    [selected, select] = useState<string[]>([]),
    [busy, working] = useState(false),
    [bill, setBill] = useState<any>();
  const ratio = useEditorStore((s) => s.project?.aspectRatio),
    [aspect, setAspect] = useState(ratio ?? '16:9');
  const [qaRefreshTick, setQaRefreshTick] = useState(0);
  const [notice, setNotice] = useState('');
  const mountedRef = useRef(true);
  const previewSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewSeqRef.current++;
    };
  }, [project]);
  const loadSheetSummary = useCallback(async (opts?: { background?: boolean }) => {
    const callOpts = opts?.background ? { keepError: true, silentError: true } : undefined;
    const [nextState, nextPlans, nextBill] = await Promise.all([
      call('session.resume', {}, false, callOpts),
      call('variants.list', {}, false, callOpts),
      call('usage.summary', {}, false, callOpts),
    ]);
    if (!mountedRef.current) return;
    if (nextState) setState(nextState);
    if (nextPlans) setPlans(nextPlans.rows ?? []);
    if (nextBill) setBill(nextBill);
  }, [call]);
  const refresh = useCallback(async (opts?: { keepError?: boolean }) => {
    setQaRefreshTick((n) => n + 1);
    await loadSheetSummary({ background: opts?.keepError });
  }, [loadSheetSummary]);
  useEffect(() => {
    void loadSheetSummary();
    void call('story.strategies', {}, false, { keepError: true, silentError: true }).then((r) => { if (mountedRef.current && r) setGenres(r); });
    void call('provider.status', {}, false, { keepError: true, silentError: true }).then((r) => { if (mountedRef.current && r) setProviders(r); });
    void call('library.assets', { limit: 200 }, false, { keepError: true, silentError: true }).then((r) => { if (mountedRef.current && r) setAssets(r.rows ?? []); });
    void call('style.list', {}, false, { keepError: true, silentError: true }).then((r) => { if (mountedRef.current && r) setProfiles(r.rows ?? []); });
  }, [call, loadSheetSummary]);
  useEffect(() => {
    if (!state?.request && state?.status?.state !== 'running') return;
    const t = setTimeout(() => void loadSheetSummary({ background: true }), 2000);
    return () => clearTimeout(t);
  }, [state, loadSheetSummary]);
  const start = async () => {
    working(true);
    setDraft(null);
    setNotice('');
    select([]);
    setPanel('草稿');
    try {
      if (!(await useEditorStore.getState().flushEdits())) return;
      const job = await call('library.index');
      if (!job || !mountedRef.current) return;
      setState((s: any) => ({ ...(s ?? {}), status: job }));
      let j = job;
      while (j?.state === 'running') {
        await new Promise((r) => setTimeout(r, 600));
        if (!mountedRef.current) return;
        j = await call('library.status', {}, false, { keepError: true });
        if (!j || !mountedRef.current) return;
        setState((s: any) => ({ ...(s ?? {}), status: j }));
      }
      if (!mountedRef.current) return;
      if (j.state !== 'completed') {
        setError('请在智能素材中处理失败或暂停的索引');
        return;
      }
      const r = await call('roughcut.plan', {
        brief: {
          selectionContext: {
            clipIds: store.selectedClipIds,
            time: store.playhead,
            range: store.timeRange,
            region: store.region,
          },
          topic,
          genre,
          targetDurationSec: seconds,
          aspectRatio: aspect,
          audioOverlapMs: overlap ? 100 : 0,
          styleProfileId: style || undefined,
          musicAssetId: music || undefined,
          ...opts,
          ...flags,
        },
        mode,
        multiple: many,
      });
      if (!mountedRef.current) return;
      if (r) {
        setResult(r);
        await refresh();
      }
    } finally {
      if (mountedRef.current) working(false);
    }
  };
  const preview = async (planId: string, selection: string[] = [], offset = 0, renderWatch = true) => {
    const seq = ++previewSeqRef.current;
    const r = await call('roughcut.preview', {
      planId,
      limit: 20,
      offset,
      renderWatch,
      selection: selection.length ? selection : undefined,
    });
    if (r && seq === previewSeqRef.current && mountedRef.current) setDraft({ ...r, planId, selection });
  };
  const accept = async () => {
    working(true);
    try {
      const store = useEditorStore.getState();
      if (!(await store.flushEdits())) return;
      const r = await call('roughcut.apply', {
        planId: draft.planId,
        expectedRevision: useEditorStore.getState().revision,
        previewId: draft.previewId,
        selection: draft.selection.length ? draft.selection : undefined,
      });
      if (r) {
        await store.selectProject(project);
        store.setPlayhead(draft.offsetMs / 1000);
        store.showToast('粗剪已应用，可一次撤销');
        close();
      }
    } finally {
      working(false);
    }
  };
  const instruction =
    result?.instruction ??
    `请通过 vlog_read session.resume 继续工程 ${project}，拉取 vision.pending，查看 vision.evidence，并通过 vlog_write vision.submit 提交结果，然后 story.create 规划草稿。不要自动应用。`;
  return (
    <div
      className="vc-back"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <section className="vc-ai vc-cut" role="dialog" aria-label="AI 智能粗剪">
        <div className="vc-head">
          <Layers3 size={17} color="var(--accent)" />
          <strong>AI 智能粗剪</strong>
          <small title="Shift 拖动标尺或画布">
            选区 · {store.selectedClipIds.length} 片段{' '}
            {store.timeRange && `${store.timeRange.start.toFixed(2)}–${store.timeRange.end.toFixed(2)}s`}{' '}
            {store.region && ' · 局部画面'}
          </small>
          <span>
            {state?.assets ?? 0} 份素材 · {state?.shots ?? 0} 个镜头
          </span>
          <button onClick={close}>
            <X size={16} />
          </button>
        </div>
        <div className="vc-columns">
          <div className="vc-form">
            <label>
              创作需求
              <textarea
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="描述你的故事、情绪和需要保留的瞬间…"
              />
            </label>
            <div className="vc-pair">
              <label>
                题材
                <select
                  value={genre}
                  onChange={(e) => {
                    setGenre(e.target.value);
                    setOpts({});
                  }}
                >
                  {genres?.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                目标秒数
                <input
                  type="number"
                  min={1}
                  value={seconds}
                  onChange={(e) => setSeconds(Number(e.target.value))}
                />
              </label>
            </div>
            <div className="vc-pair">
              <label>
                画幅
                <select value={aspect} onChange={(e) => setAspect(e.target.value as typeof aspect)}>
                  {['16:9', '9:16', '1:1', '4:3', 'custom'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                个人风格
                <select value={style} onChange={(e) => setStyle(e.target.value)}>
                  <option value="">按题材</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              配乐
              <select value={music} onChange={(e) => setMusic(e.target.value)}>
                <option value="">仅现场声 · 可导入真实音乐</option>
                {assets
                  .filter((a) => a.kind === 'audio'&&!/bgm_chill|music-signal-green|^sfx\//i.test(a.sourcePath))
                  .map((a) => (
                    <option key={a.assetId} value={a.assetId}>
                      {a.sourcePath}
                    </option>
                  ))}
              </select>
            </label>
            {Object.entries({
              rhythm: '剪辑节奏',
              storyStrength: '故事强度',
              naturalSoundRatio: '自然原声',
              musicIntensity: '音乐强度',
              subtitleDensity: '字幕密度',
              styleStrength: '个人风格',
            }).map(([key, label]) => (
              <PrecisionSlider
                key={key}
                label={label}
                min={0}
                max={100}
                step={1}
                layout="inline"
                value={
                  (opts[key] ?? (key === 'styleStrength' ? 1 : key === 'storyStrength' ? 0.6 : 0.5)) * 100
                }
                formatValue={(n) =>
                  opts[key] == null && !['storyStrength', 'styleStrength'].includes(key)
                    ? '自动'
                    : `${Math.round(n)}%`
                }
                onChange={(n) => setOpts({ ...opts, [key]: n / 100 })}
              />
            ))}
            <div className="vc-pair">
              {Object.entries({
                deduplicate: '排除近似镜头',
                preserveDialogue: '保留重要对白',
                matchBroll: '匹配 B-Roll',
              }).map(([k, t]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={flags[k]}
                    onChange={() => setFlags({ ...flags, [k]: !flags[k] })}
                  />{' '}
                  {t}
                </label>
              ))}
              <label>
                <input type="checkbox" checked={many} onChange={() => setMany(!many)} /> 多个本地方案
              </label>
            </div>
            <label>
              <input type="checkbox" checked={overlap} onChange={() => setOverlap(!overlap)} /> 原声 J / L
              衔接 · 最长 100 ms
            </label>
            <label>
              智能引擎
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="external">外部 Agent · 默认不上传</option>
                <option value="technical">本地技术初排 · 不做语义判断</option>
                <option disabled={!providers?.enabled} value="cloud">
                  云端 API · 逐次确认
                </option>
              </select>
            </label>
            <button className="primary" disabled={busy || !topic.trim() || seconds <= 0} onClick={start}>
              {busy ? '处理中…' : '生成粗剪方案'}
            </button>
            <small>先建立增量索引，不改原时间轴。已有内容时在末尾追加。</small>
          </div>
          <aside className="vc-review">
            <div className="vc-row">
              {['草稿', '局部重剪', '风格', '质检', 'AI 用量'].map((x) => (
                <button key={x} className={x === panel ? 'on' : ''} onClick={() => setPanel(x)}>
                  {x}
                </button>
              ))}
              <button title="刷新" onClick={() => void refresh()}>
                <RefreshCw size={13} />
              </button>
            </div>
            {error && <p className="vc-error">{error}</p>}
            {notice && !error && <p className="vc-notice">{notice}</p>}
            {panel === '草稿' && (
              <>
                {state?.status?.state === 'running' && (
                  <div className="vc-block">
                    {state.status.stage} · {state.status.completed}/{state.status.total}
                    <progress value={state.status.completed} max={state.status.total || 1} />
                    <button onClick={() => call('library.cancel')}>取消索引</button>
                  </div>
                )}
                {state?.request && (
                  <div className="vc-block">
                    <strong>素材已准备，等待 Agent 分析</strong>
                    <p>{state.request.brief.topic}</p>
                    <small>
                      待检查 {state.pendingTasks} · 已确认 {state.completedTasks}
                    </small>
                    <button
                      onClick={() => {
                        useEditorStore.getState().setActiveLeftTab('smart');
                        close();
                      }}
                    >
                      查看镜头任务
                    </button>
                    <button
                      onClick={() =>
                        navigator.clipboard
                          .writeText(instruction)
                          .then(() => { setError(''); setNotice('已复制任务指令'); })
                          .catch(() => setError(instruction))
                      }
                    >
                      复制任务指令
                    </button>
                    {state.request.mode === 'cloud' && (
                      <><strong>{state.request.stage}</strong><p>{state.request.treatment}</p>
                      {state.request.watch&&<video controls style={{width:'100%'}} src={`/api/projects/${encodeURIComponent(project)}/files/${String(state.request.watch).replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/')}`}/>}
                      <CloudAction key={state.request.stage} kind="text" taskId={state.request.taskId} onDone={refresh} /></>
                    )}
                  </div>
                )}
                {plans.some((p) => p.state === 'applied') && (
                  <div className="vc-block">
                    <strong>已应用的粗剪</strong>
                    {plans
                      .filter((p) => p.state === 'applied')
                      .map((p) => (
                        <small key={p.planId}>
                          {p.variant} · {time(p.durationMs)} · {p.explanation}
                        </small>
                      ))}
                  </div>
                )}
                {!plans.some((p) => p.state !== 'cancelled') && !state?.request && (
                  <div className="vc-empty">
                    <Clapperboard size={29} />
                    <strong>先看剪辑方案，再决定是否应用</strong>
                    <p>外部 Agent 通过 MCP 拉取任务。未连接时不会模拟分析，也不会发送云端请求。</p>
                  </div>
                )}
                {plans
                  .filter((p) => p.state === 'draft')
                  .map((p) => (
                    <button
                      className={'vc-plan ' + (draft?.planId === p.planId ? 'on' : '')}
                      key={p.planId}
                      onClick={() => {
                        select([]);
                        setCompare(null);
                        void preview(p.planId);
                      }}
                    >
                      <b>
                        {p.variant} · {p.chapters} 章
                      </b>
                      <span>{time(p.durationMs)}</span>
                      <small>{p.explanation}</small>
                    </button>
                  ))}
                {draft && (
                  <>
                    <div className="vc-block">
                      <strong>变更预演 · +{draft.added} 片段</strong>
                      <span>
                        {time(draft.durationMs)} · 未使用 {draft.unused} 个候选
                        {draft.selectsRevision ? ` · 精选版本 ${draft.selectsRevision}` : ''}
                      </span>
                      {draft.watchFile && (
                        <video
                          controls
                          playsInline
                          data-testid="roughcut-preview-video"
                          style={{ width: '100%', maxHeight: 260, borderRadius: 8, background: '#000' }}
                          src={`/api/projects/${encodeURIComponent(project)}/files/${String(draft.watchFile).replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/')}`}
                        />
                      )}
                      {draft.diff && (
                        <small>
                          应用前：{draft.diff.before?.clipCount ?? 0} 段 / {time(draft.diff.before?.durationMs ?? 0)} →
                          应用后：{draft.diff.after?.clipCount ?? 0} 段 / {time(draft.diff.after?.durationMs ?? 0)}
                        </small>
                      )}
                      {draft.warnings.map((w: string) => (
                        <small key={w}>{w}</small>
                      ))}
                      <div className="vc-row">
                        <button
                          className="primary"
                          disabled={busy || [...selected].sort().join('\0') !== [...(draft.selection ?? [])].sort().join('\0')}
                          onClick={accept}
                        >
                          接受预演
                        </button>
                        <button disabled={busy} onClick={() => preview(draft.planId, selected)}>预演所选</button>
                        <button
                          disabled={busy}
                          onClick={async () => {
                            if (await call('roughcut.cancel', { planId: draft.planId })) {
                              setDraft(null);
                              await refresh();
                            }
                          }}
                        >
                          拒绝
                        </button>
                      </div>
                    </div>
                    <div className="vc-row">
                      <button
                        onClick={() => {
                          select([]);
                          void preview(draft.planId);
                        }}
                      >
                        整条预演
                      </button>
                      {draft.chapters?.map((id: string) => (
                        <button
                          key={id}
                          onClick={() => {
                            select([id]);
                            void preview(draft.planId, [id]);
                          }}
                        >
                          只看 {id}
                        </button>
                      ))}
                    </div>
                    <div className="vc-row">
                      {plans
                        .filter((p) => p.state === 'draft' && p.planId !== draft.planId)
                        .map((p) => (
                          <button
                            key={p.planId}
                            onClick={async () =>
                              setCompare(
                                await call('variants.compare', {
                                  left: draft.planId,
                                  right: p.planId,
                                  limit: 20,
                                }),
                              )
                            }
                          >
                            对比 {p.variant}
                          </button>
                        ))}
                    </div>
                    {compare && (
                      <div className="vc-block">
                        <div className="vc-row">
                          <span>
                            差异 {compare.total} 处 · 前 {compare.returned} 处
                          </span>
                          <button onClick={() => setCompare(null)}>关闭对比</button>
                        </div>
                        {compare.rows.map((r: any, i: number) => (
                          <div key={i} className={'vc-diff ' + r.kind}>
                            {r.kind === 'changed' ? '调整' : r.kind === 'removed' ? '移除' : '新增'} ·{' '}
                            {r.shotId} · {time(r.atMs)}
                          </div>
                        ))}
                      </div>
                    )}
                    <Pager data={draft} move={(offset) => preview(draft.planId, draft.selection, offset)} />
                    {draft.rows.map((r: any) => (
                      <label key={r.clipId} className={'vc-diff ' + r.kind}>
                        {r.kind === 'added' && (
                          <input
                            type="checkbox"
                            checked={selected.includes(r.selectId ?? r.shotId)}
                            onChange={() => {
                              const targetId = r.selectId ?? r.shotId;
                              select(
                                selected.includes(targetId)
                                  ? selected.filter((k) => k !== targetId)
                                  : [...selected, targetId],
                              );
                            }}
                          />
                        )}{' '}
                        {r.chapterId} · {r.role} · {time(r.atMs)} + {(r.durationMs / 1000).toFixed(2)}s<br />
                        <small>
                          {r.selectId ? `${r.selectId} (${r.assetId ?? r.shotId})` : r.shotId} · 源[{time(r.startMs)}–{time(r.endMs)}] · {r.reason}
                        </small>
                      </label>
                    ))}
                  </>
                )}
              </>
            )}
            {panel === '局部重剪' && <PartialEditPane close={close} />}
            {panel === '风格' && (
              <StylePane
                profiles={profiles}
                refresh={() => void call('style.list').then((r) => setProfiles(r?.rows ?? []))}
              />
            )}
            {panel === '质检' && <QAPane close={close} refreshTick={qaRefreshTick} />}
            {panel === 'AI 用量' && bill && (
              <div className="vc-block">
                <button
                  disabled={!providers?.enabled}
                  onClick={async () => {
                    const p = await call('probe', {}, true);
                    if (p) { setError(''); setNotice('可用模型：' + p.available.join('、') + '（未验证模态）'); }
                  }}
                >
                  核对已配置模型
                </button>
                <details open>
                  <summary>云端 API 连通与缓存实测</summary>
                  <p>
                    {providers?.base || '请先配置 VLOGCUT_API_BASE'} · {providers?.model || '未设置模型'} ·
                    项目上限 ${providers?.projectUsd} / 任务 ${providers?.taskUsd}
                  </p>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="仅本次使用 API Key"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                  />
                  <button
                    disabled={busy || !key.trim() || !providers?.base || !providers.model}
                    onClick={async () => {
                      if (
                        !confirm(
                          `向 ${providers.base} / ${providers.model} 发送两轮合成样例，可能扣费，继续？`,
                        )
                      )
                        return;
                      working(true);
                      setSample(null);
                      try {
                        setSample(
                          await call(
                            'smoke',
                            { key, confirm: true, base: providers.base, model: providers.model },
                            true,
                          ),
                        );
                        await refresh({ keepError: true });
                      } finally {
                        working(false);
                        setKey('');
                      }
                    }}
                  >
                    手动实测两轮（可能扣费）
                  </button>
                  {sample && <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(sample, null, 2)}</pre>}
                </details>
                <strong>项目估算 · ${bill.usd.toFixed(5)}</strong>
                <p>外部 Agent 实际用量未知。以下只统计本工程云端请求。</p>
                <p>
                  输入 {bill.inTokens} · 输出 {bill.outTokens} · 视觉估算 {bill.imageTokens}
                </p>
                <p>
                  转写 {bill.minutes.toFixed(2)} 分钟 · 本地复用 {bill.cacheHits} · 云端缓存 Tokens{' '}
                  {bill.cachedTokens ?? '未知'} · 索引复用 {state?.status?.reused ?? 0}
                </p>
                <small>
                  {providers?.enabled ? providers.base : '未启用云端 API'} · 价格更新{' '}
                  {providers?.prices.updated} · {providers?.hard ? '硬上限' : '软提醒'}
                </small>
                {bill.byProvider?.map((r: any) => (
                  <small key={r.provider}>
                    {r.provider} · {r.calls} 次 · $ {r.usd.toFixed(5)} · 供应商返回费用 {r.actualCharges} 次
                  </small>
                ))}
                {bill.recent.map((r: any) => (
                  <div key={r.fingerprint}>
                    {r.model} · {r.taskId} · {r.usage} · ${r.usd.toFixed(5)}
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}
