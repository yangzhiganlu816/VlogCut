import { useState, useEffect, useCallback, useRef } from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { CloudAction, Pager, time, useWorkbench, intelligence } from './Intelligence';
import { createReviewSyncController } from './reviewSync';

export function TranscriptPane() {
  const { call, error, setError, project } = useWorkbench(),
    [assets, setAssets] = useState<any[]>([]),
    [assetId, pick] = useState(''),
    [data, set] = useState<any>(),
    [edit, preview] = useState<any>(),
    [terms, setTerms] = useState(''),
    [tasks, setTasks] = useState<any>(),
    [padded, pad] = useState(true),
    [query, search] = useState('');
  const cursor = useEditorStore((s) => s.playhead),
    revision = useEditorStore((s) => s.revision);
  const loadSeqRef = useRef(0);
  const assetsSeqRef = useRef(0);
  const load = useCallback(
    async (offset = 0) => {
      if (!assetId) return;
      const seq = ++loadSeqRef.current;
      const r = await call('transcript.search', { assetId, query, limit: 20, offset });
      if (seq === loadSeqRef.current && r !== null) set(r);
    },
    [assetId, call, query],
  );
  useEffect(() => {
    const seq = ++assetsSeqRef.current;
    void call('library.assets', { limit: 200 }).then((r) => {
      if (seq !== assetsSeqRef.current || !r) return;
      const files = r?.rows?.filter((a: any) => a.kind !== 'image') ?? [];
      setAssets(files);
      pick(files[0]?.assetId ?? '');
    });
  }, [call]);
  useEffect(() => {
    const t = setTimeout(() => {
      void load();
      preview(null);
      setTasks(null);
    }, 180);
    return () => clearTimeout(t);
  }, [load, revision]);
  const plan = async (action: string, ids: string[], clipId?: string) => {
    const args = {
      action,
      segmentIds: ids,
      assetId,
      clipId,
      expectedRevision: revision,
      paddingMs: action === 'cut' && padded ? 100 : 0,
    };
    const r = await call('transcript.edit', args);
    if (r) preview({ args, ...r });
  };
  const apply = async () => {
    const store = useEditorStore.getState();
    if (!(await store.flushEdits())) return;
    const r = await call('transcript.edit', { ...edit.args, previewId: edit.previewId });
    if (r) {
      preview(null);
      await store.selectProject(project);
      store.showToast('已应用，可使用撤销恢复全部时间轴修改');
    }
  };
  const correct = async (segmentId: string, patch: object) => {
    if (await call('transcript.correct', { assetId, segmentId, ...patch })) void load(data?.offset ?? 0);
  };
  return (
    <div className="vc-ai vc-library">
      <strong>文稿剪辑</strong>
      {!assets.length ? (
        <p className="vc-muted">请在「智能素材」建立索引后再打开文稿。</p>
      ) : (
        <>
          <select aria-label="转写素材" value={assetId} onChange={(e) => pick(e.target.value)}>
            {assets.map((a) => (
              <option key={a.assetId} value={a.assetId}>
                {a.sourcePath}
              </option>
            ))}
          </select>
          <label>
            导入 SRT / VTT / JSON
            <input
              type="file"
              accept=".srt,.vtt,.json"
              onChange={async (e) => {
                const input = e.currentTarget;
                const f = input.files?.[0];
                try {
                  if (
                    f &&
                    (!data?.total || confirm('用文件替换当前素材的文稿？锁定句段将保留。')) &&
                    (await call('transcript.import', { assetId, raw: await f.text(), source: 'file' }))
                  )
                    void load();
                } catch (err) {
                  setError(err instanceof Error ? err.message : '读取文稿文件失败');
                } finally {
                  input.value = '';
                }
              }}
            />
          </label>
          <details>
            <summary>云端转写 / 分段任务</summary>
            <input
              placeholder="专有名词，以逗号分隔"
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
            <button onClick={async () => setTasks(await call('transcript.request', { assetId, limit: 20 }))}>
              查看待转写范围
            </button>
            {tasks && (
              <Pager
                data={tasks}
                move={async (offset) =>
                  setTasks(await call('transcript.request', { assetId, limit: 20, offset }))
                }
              />
            )}
            {tasks?.rows?.map((t: any) => (
              <div key={t.taskId}>
                {time(t.startMs)} – {time(t.endMs)} · {t.status}
                <CloudAction
                  kind="audioTranscription"
                  taskId={t.taskId}
                  args={{ assetId, terms: terms.split(/[,，]/).map((s) => s.trim()).filter(Boolean) }}
                  onDone={() => void load()}
                />
              </div>
            ))}
          </details>
          <input value={query} onChange={(e) => search(e.target.value)} placeholder="搜索原始对白" />
          <label>
            <input type="checkbox" checked={padded} onChange={() => pad(!padded)} /> 剪除时两端各留 100 ms
          </label>
          {!!data?.total && (() => {
            const mappedIds = data.rows.filter((r: any) => r.mappings.length).map((r: any) => r.segmentId);
            return (
              <button
                disabled={!mappedIds.length}
                onClick={() => plan('subtitles', mappedIds)}
              >
                从本页已引用句段生成字幕
              </button>
            );
          })()}
          {edit && (
            <div className="vc-block">
              预演 · {edit.before}s → {edit.after}s <small>{edit.affectedTracks.join('、')}</small>
              <div className="vc-row">
                <button className="primary" onClick={apply}>
                  应用变更
                </button>
                <button onClick={() => preview(null)}>取消</button>
              </div>
            </div>
          )}
          <Pager data={data} move={load} />
          {data?.rows?.map((r: any) => (
            <div
              key={r.segmentId}
              className="vc-shot"
              style={{
                background: r.mappings.some((m: any) => cursor * 1000 >= m.atMs && cursor * 1000 < m.endMs)
                  ? 'var(--soft-accent)'
                  : '',
              }}
            >
              <small>
                {time(r.startMs)} · {r.words?.length ? '词级时码' : '句段级'} {r.speakerId} {r.mark}
              </small>
              <button
                className="vc-plain"
                onClick={() =>
                  r.mappings[0]
                    ? useEditorStore.getState().setPlayhead(r.mappings[0].atMs / 1000)
                    : setError('此句尚未引用到时间轴')
                }
              >
                {r.text}
              </button>
              {r.suggestions?.length > 0 && (
                <small style={{ color: 'var(--text-secondary)' }}>{r.suggestions.join(' · ')}，仅建议</small>
              )}
              <div className="vc-row">
                <button onClick={() => correct(r.segmentId, { locked: !r.locked })}>
                  {r.locked ? '解锁' : '锁定'}
                </button>
                <button
                  disabled={r.locked}
                  onClick={() => {
                    const text = prompt('校正文稿（原逐词时间将失效）', r.text);
                    if (text !== null && text.trim() && text !== r.text) void correct(r.segmentId, { text: text.trim() });
                  }}
                >
                  校正
                </button>
                <select
                  style={{ width: 85 }}
                  value={r.mark ?? ''}
                  onChange={(e) => correct(r.segmentId, { mark: e.target.value })}
                >
                  <option value="">标记</option>
                  {['口误', '重复', '停顿', '重录'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              {r.mappings.map((m: any) => (
                <div className="vc-row" key={m.clipId}>
                  <button title={m.clipId} onClick={() => useEditorStore.getState().setPlayhead(m.atMs / 1000)}>
                    {time(m.atMs)}
                  </button>
                  <button disabled={r.locked} onClick={() => plan('remove-caption', [r.segmentId], m.clipId)}>
                    删字幕
                  </button>
                  <button disabled={r.locked} onClick={() => plan('cut', [r.segmentId], m.clipId)}>
                    剪音画
                  </button>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
      {error && <div className="vc-error">{error}</div>}
    </div>
  );
}
export function StylePane({ profiles, refresh }: { profiles: any[]; refresh: () => void }) {
  const { call, error } = useWorkbench(),
    [name, setName] = useState(''),
    [profile, set] = useState<any>(),
    [ref, reference] = useState(''),
    [speed, rhythm] = useState(50);
  async function save(extract: boolean) {
    if (extract && !confirm('授权仅读取当前工程或所选参考片的剪辑统计？')) return;
    const r = await call(
      extract ? 'style.extract' : 'style.save',
      extract
        ? { name, reference: ref || undefined, authorized: true }
        : { name, settings: { ...profile?.settings, rhythm: speed / 100 }, styleId: profile?.id },
    );
    if (r) {
      set(r);
      refresh();
    }
  }
  const [learning, setLearning] = useState<any>();
  const [authIds, setAuthIds] = useState('');
  useEffect(() => {
    let alive = true;
    void call('style.dna', profile?.id ? { styleId: profile.id } : {}, false, { keepError: true, silentError: true }).then((d) => {
      if (alive && d?.learningConfig) setLearning(d.learningConfig);
    });
    return () => { alive = false; };
  }, [profile?.id, call]);
  return (
    <div className="vc-block">
      <strong>个人风格 DNA 2.0 · 需明确授权学习</strong>
      {learning && (
        <label>
          <input
            type="checkbox"
            checked={Boolean(learning.enabled)}
            onChange={async () => {
              const next = await call('style.learn_toggle', { enabled: !learning.enabled });
              if (next) setLearning(next);
            }}
          />{' '}
          允许记录个人风格偏好
        </label>
      )}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="风格名称" />
      <input
        value={ref}
        onChange={(e) => reference(e.target.value)}
        placeholder="参考片 assets/…（留空分析本工程）"
      />
      <input
        value={authIds}
        onChange={(e) => setAuthIds(e.target.value)}
        placeholder="跨工程授权 ID（逗号分隔，留空仅本工程）"
      />
      <label>
        节奏 {speed}% <input type="range" value={speed} onChange={(e) => rhythm(+e.target.value)} />
      </label>
      <div className="vc-row">
        <button disabled={!name.trim()} onClick={() => save(false)}>
          保存偏好
        </button>
        <button
          disabled={!name.trim()}
          onClick={async () => {
            const ids = authIds
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            if (!ids.length) return void save(true);
            if (!confirm(`授权分析工程 ${ids.join('、')} 的剪辑统计？`)) return;
            const r = await call('style.extract_authorized', {
              name,
              authorizedProjectIds: ids,
              authorized: true,
            });
            if (r?.profile) {
              set(r.profile);
              refresh();
            }
          }}
        >
          授权提取
        </button>
        <button
          onClick={() => {
            set(null);
            setName('');
            reference('');
            setAuthIds('');
            rhythm(50);
          }}
        >
          新建
        </button>
      </div>
      {profiles.map((p) => (
        <button
          key={p.id}
          onClick={async () => {
            const info = await call('style.get', { styleId: p.id });
            if (info) {
              set(info);
              setName(info.name);
              rhythm((info.settings.rhythm ?? 0.5) * 100);
            }
          }}
        >
          {p.name} · {p.source}
        </button>
      ))}
      {profile && (
        <>
          <div className="vc-row">
            <a
              href={
                'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(profile, null, 2))
              }
              download={profile.id + '.json'}
            >
              导出 JSON
            </a>
            <button
              onClick={async () => {
                if (confirm('删除档案及反馈记录？') && (await call('style.delete', { styleId: profile.id }))) {
                  set(null);
                  setName('');
                  reference('');
                  setAuthIds('');
                  refresh();
                }
              }}
            >
              删除记忆
            </button>
          </div>
          <pre>{JSON.stringify(profile, null, 2)}</pre>
        </>
      )}
      {error && <p className="vc-error">{error}</p>}
    </div>
  );
}
export function PartialEditPane({ close }: { close: () => void }) {
  const { project, call, error, setError, notice, setNotice } = useWorkbench();
  const timeRange = useEditorStore((s) => s.timeRange);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const revision = useEditorStore((s) => s.revision);
  const [mode, setMode] = useState<'LOCK_DURATION' | 'RIPPLE'>('LOCK_DURATION');
  const [volume, setVolume] = useState(1);
  const [lookPreset, setLookPreset] = useState('natural_clean');
  const [preview, setPreview] = useState<any>();
  const [busy, setBusy] = useState(false);

  const scopeKey = `${selectedClipIds.join(',')}|${timeRange ? `${Math.round(timeRange.start * 1000)}-${Math.round(timeRange.end * 1000)}` : ''}`;
  useEffect(() => {
    setPreview(null);
  }, [mode, volume, lookPreset, scopeKey]);

  const scope = {
    ...(selectedClipIds.length ? { clipIds: selectedClipIds } : {}),
    ...(timeRange
      ? { startMs: Math.round(timeRange.start * 1000), endMs: Math.round(timeRange.end * 1000) }
      : {}),
  };

  const runPreview = async (op: string, extra: object = {}) => {
    setBusy(true);
    try {
      const r = await call('edit.' + op, { mode, scope, ...extra });
      if (r) setPreview({ op, ...r });
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const store = useEditorStore.getState();
      if (!(await store.flushEdits())) return;
      const r = await call('edit.' + preview.op, {
        mode,
        scope,
        previewId: preview.previewId,
        expectedRevision: preview.expectedRevision ?? revision,
      });
      if (r?.applied) {
        setPreview(null);
        await store.selectProject(project);
        store.showToast(r.merged ? `已安全合并局部修改（保留 ${r.preservedHumanEdits} 处人工编辑）` : '局部修改已应用，可一次撤销');
        close();
      } else if (r?.conflict) {
        setError(r.message || '检测到时间轴冲突');
      }
    } finally {
      setBusy(false);
    }
  };

  const copyTask = () => {
    const payload = JSON.stringify({ projectId: project, mode, scope, expectedRevision: revision }, null, 2);
    void navigator.clipboard.writeText(`请针对以下局部范围进行修改，不要重写整条工程：\n${payload}`).then(
      () => { setError(''); setNotice('已复制局部重剪任务给 Agent'); },
      () => setError(payload),
    );
  };

  return (
    <div className="vc-block">
      <strong>局部重剪 · 非破坏性三方合并</strong>
      <small>
        选区：{selectedClipIds.length ? `${selectedClipIds.length} 个片段` : '未选片段'} ·{' '}
        {timeRange ? `${time(timeRange.start * 1000)} – ${time(timeRange.end * 1000)}` : '请在标尺 Shift+拖选或点选片段'}
      </small>
      <div className="vc-row">
        <button className={mode === 'LOCK_DURATION' ? 'on' : ''} onClick={() => setMode('LOCK_DURATION')}>
          保持总时长
        </button>
        <button className={mode === 'RIPPLE' ? 'on' : ''} onClick={() => setMode('RIPPLE')}>
          波纹联动
        </button>
        <button onClick={copyTask}>复制任务给 Agent</button>
      </div>
      <label>
        局部音量 {Math.round(volume * 100)}%
        <input type="range" min={0} max={2} step={0.05} value={volume} onChange={(e) => setVolume(+e.target.value)} />
      </label>
      <div className="vc-row">
        <button disabled={busy} onClick={() => void runPreview('audio_only', { volume })}>
          预演调音
        </button>
        <select value={lookPreset} onChange={(e) => setLookPreset(e.target.value)}>
          <option value="natural_clean">自然通透</option>
          <option value="campus_fresh">校园清新</option>
          <option value="film_warm">暖调胶片</option>
          <option value="japanese_airy">日系清透</option>
          <option value="night_cinematic">夜景电影</option>
        </select>
        <button disabled={busy} onClick={() => void runPreview('grade_only', { lookPreset })}>
          预演调色
        </button>
        <button disabled={busy || !timeRange} onClick={() => void runPreview('remove_range')}>
          预演删段
        </button>
      </div>
      {preview && (
        <div className="vc-block">
          <strong>
            Diff · 变更 {preview.diff?.length ?? 0} 处 · 时长差 {preview.deltaMs}ms
          </strong>
          {preview.diff?.slice(0, 6).map((d: any, i: number) => (
            <small key={i}>
              [{d.kind}] {d.summary} ({time(d.atMs)})
            </small>
          ))}
          <div className="vc-row">
            <button className="primary" disabled={busy} onClick={() => void commit()}>
              接受局部修改
            </button>
            <button onClick={() => setPreview(null)}>取消</button>
          </div>
        </div>
      )}
      {error && <div className="vc-error">{error}</div>}
      {notice && !error && <div className="vc-notice">{notice}</div>}
    </div>
  );
}

/** Strip server-only fields (e.g. source, round) before submitting to strict review.submit schema. */
function buildReviewIssueSubmission(
  iss: any,
  status: 'resolved' | 'ignored' | 'intentional',
) {
  return {
    ...(typeof iss?.issueId === 'string' && iss.issueId ? { issueId: iss.issueId } : {}),
    startMs: iss.startMs,
    endMs: iss.endMs,
    category: iss.category,
    severity: iss.severity,
    observation: iss.observation,
    evidenceIds: Array.isArray(iss?.evidenceIds) ? iss.evidenceIds : [],
    suggestedFix: typeof iss?.suggestedFix === 'string' ? iss.suggestedFix : '',
    confidence: typeof iss?.confidence === 'number' ? iss.confidence : 0.8,
    status,
  };
}

export function QAPane({ close, refreshTick = 0 }: { close: () => void; refreshTick?: number }) {
  const { project, call, error, setError } = useWorkbench(),
    [report, set] = useState<any>(),
    [reviewData, setReviewData] = useState<any>(),
    [out, output] = useState(''),
    [busy, wait] = useState(false);
  const reviewSyncVersion = useEditorStore((s) => s.reviewSyncVersion);
  const mountedRef = useRef(true);
  const prevHasLoadErrorRef = useRef(false);
  const prevRefreshTickRef = useRef(refreshTick);
  const setErrorRef = useRef(setError);
  setErrorRef.current = setError;

  const syncRef = useRef<ReturnType<typeof createReviewSyncController> | null>(null);
  if (!syncRef.current) {
    syncRef.current = createReviewSyncController(
      (projectId, args) => intelligence(projectId, 'review.compare', args),
      (next) => {
        if (!mountedRef.current) return;
        setReviewData(next.reviewData);
        if (next.hasLoadError) {
          prevHasLoadErrorRef.current = true;
          setErrorRef.current(next.error);
        } else if (prevHasLoadErrorRef.current) {
          prevHasLoadErrorRef.current = false;
          setErrorRef.current('');
        }
      },
    );
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      syncRef.current?.invalidate();
    };
  }, []);

  useEffect(() => {
    syncRef.current?.setProject(project);
  }, [project]);

  const loadReview = useCallback(
    async (opts: { planId?: string; clearError?: boolean } = {}) => {
      if (opts.clearError) setErrorRef.current('');
      await syncRef.current?.load(project, opts);
    },
    [project],
  );

  useEffect(() => {
    const explicitRefresh = refreshTick !== prevRefreshTickRef.current;
    prevRefreshTickRef.current = refreshTick;
    if (project) void loadReview({ clearError: explicitRefresh });
  }, [project, loadReview, refreshTick, reviewSyncVersion]);

  useEffect(() => {
    if (!project) return;
    const syncOnActive = () => {
      if (document.visibilityState === 'visible') {
        void loadReview();
      }
    };
    window.addEventListener('focus', syncOnActive);
    document.addEventListener('visibilitychange', syncOnActive);
    return () => {
      window.removeEventListener('focus', syncOnActive);
      document.removeEventListener('visibilitychange', syncOnActive);
    };
  }, [project, loadReview]);
  const inspect = async (offset = 0) => {
    wait(true);
    try {
      const r = await call('qa.inspect', { output: out || undefined, limit: 20, offset });
      if (r) set(r);
      await loadReview({ planId: reviewData?.planId });
    } finally {
      wait(false);
    }
  };
  const markIssue = async (iss: any, status: 'resolved' | 'ignored' | 'intentional') => {
    wait(true);
    try {
      const res = await call('review.submit', {
        planId: reviewData?.planId,
        issues: [buildReviewIssueSubmission(iss, status)],
      });
      if (res) await loadReview({ planId: reviewData?.planId });
    } finally {
      wait(false);
    }
  };
  const approveHuman = async () => {
    wait(true);
    setError('');
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project)}/review/human-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-vlogcut-confirm': 'studio' },
        body: JSON.stringify({ planId: reviewData?.planId, note: '创作者在 Studio 人工确认放行' }),
      });
      if (!res.ok) throw new Error((await res.json()).error || '人工放行失败');
      await loadReview({ planId: reviewData?.planId });
    } catch (e) {
      setError(e instanceof Error ? e.message : '人工放行失败');
    } finally {
      wait(false);
    }
  };
  return (
    <div className="vc-block">
      <strong>机械质检与 AI 审片问题</strong>
      <input
        placeholder="留空检查工程，或填写 exports/成片.mp4"
        value={out}
        onChange={(e) => output(e.target.value)}
      />
      <div className="vc-row">
        <button className="primary" disabled={busy} onClick={() => inspect()}>
          {busy ? '正在检查…' : '运行检查'}
        </button>
        <button disabled={busy} onClick={() => void approveHuman()}>
          人工确认放行
        </button>
      </div>
      {error && <div className="vc-error">{error}</div>}
      {reviewData?.verificationStatus && (
        <p>
          审片状态：{reviewData.verificationStatus}（{reviewData.passed ? '允许放行' : '未放行'}）
        </p>
      )}
      {reviewData?.openIssues?.length > 0 && (
        <div className="vc-block">
          <strong>AI 审片待处理 ({reviewData.openIssues.length})</strong>
          {reviewData.openIssues.map((iss: any) => (
            <div key={iss.issueId} className="vc-shot">
              <button
                className="vc-plain"
                onClick={() => {
                  useEditorStore.getState().setPlayhead(iss.startMs / 1000);
                  close();
                }}
              >
                {time(iss.startMs)}–{time(iss.endMs)} · {iss.category} ({iss.severity})
                <br />
                {iss.observation}
              </button>
              <div className="vc-row">
                <button disabled={busy} onClick={() => void markIssue(iss, 'resolved')}>已解决</button>
                <button disabled={busy} onClick={() => void markIssue(iss, 'intentional')}>保留意图</button>
                <button disabled={busy} onClick={() => void markIssue(iss, 'ignored')}>忽略</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {report?.meta && (
        <p>
          {report.meta.width} × {report.meta.height} · {report.meta.duration}s · {report.lufs ?? '未知'} LUFS ·{' '}
          {report.truePeakDb ?? '未知'} dBTP
        </p>
      )}
      <Pager data={report} move={inspect} />
      {(report?.rows ?? report?.issues ?? []).map((r: any, i: number) => (
        <button
          key={i}
          className="vc-plain"
          onClick={() => {
            useEditorStore.getState().setPlayhead(r.at);
            close();
          }}
        >
          {time(r.at * 1000)} · {r.severity}
          <br />
          {r.message}
        </button>
      ))}
      {report?.frames?.map((f: any) => (
        <img key={f.time} src={`/api/projects/${encodeURIComponent(project)}/files/${String(f.image).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')}`} alt={time(f.time * 1000)} />
      ))}
    </div>
  );
}
