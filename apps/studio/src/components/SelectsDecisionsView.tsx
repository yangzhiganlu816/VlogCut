import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { intelligence, time } from './Intelligence';

type SubTab = 'list' | 'events' | 'compare' | 'prefs';

const FACT_LABELS: Record<string, string> = {
  FACT: '客观事实',
  TECHNICAL_OBSERVATION: '技术观测',
  AGENT_INFERENCE: 'AI 依据判断',
  HUMAN_CONFIRMED: '人工确认',
  SAMPLED: '仅抽样 · 未完整观看',
  UNVERIFIED: '未验证',
  STALE: '源已变更失效',
};

const RELIABILITY_LABELS: Record<string, string> = {
  verified_exif: '可靠拍摄时间',
  file_mtime_unreliable: '文件修改时间（可能不准）',
  mixed_devices: '多设备混合时钟',
  unknown: '拍摄时间未知',
};

function fileUrl(project: string, sourcePath: string, startMs?: number, endMs?: number) {
  const base = `/api/projects/${encodeURIComponent(project)}/files/${sourcePath.split('/').map(encodeURIComponent).join('/')}`;
  if (startMs !== undefined && endMs !== undefined) return `${base}#t=${startMs / 1000},${endMs / 1000}`;
  return base;
}

function isAudioPath(p: string) {
  return /\.(mp3|wav|aac|flac|m4a|ogg)$/i.test(p);
}

function isImagePath(p: string) {
  return /\.(jpe?g|webp|png|heic|avif)$/i.test(p);
}

export function SelectsDecisionsView({
  subTab,
  setSubTab,
  selectsData,
  reloadSelects,
}: {
  subTab: SubTab;
  setSubTab: (t: SubTab) => void;
  selectsData: any;
  reloadSelects: () => void;
}) {
  const project = useEditorStore((s) => s.activeProjectId) ?? '';
  const decisionsSyncVersion = useEditorStore((s) => s.decisionsSyncVersion);
  const [decData, setDecData] = useState<any>(null);
  const [eventsData, setEventsData] = useState<any>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [eventDetail, setEventDetail] = useState<any>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareResult, setCompareResult] = useState<any>(null);
  const [prefsData, setPrefsData] = useState<any>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [prefKey, setPrefKey] = useState<string>('');
  const [prefStmt, setPrefStmt] = useState<string>('');
  const [previewId, setPreviewId] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const genRef = useRef(0);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    genRef.current++;
    setDecData(null);
    setEventsData(null);
    setSelectedEventId('');
    setEventDetail(null);
    setCompareIds([]);
    setCompareResult(null);
    setPrefsData(null);
    setPreviewId('');
    setError('');
  }, [project]);

  const selectedEventIdRef = useRef(selectedEventId);
  selectedEventIdRef.current = selectedEventId;

  const loadAll = useCallback(async (preferredEventId?: string) => {
    if (!project || subTab === 'list') return;
    const reqId = ++genRef.current;
    const targetProject = project;
    setError('');
    try {
      const [dec, evs, prefs] = await Promise.all([
        intelligence(targetProject, 'decisions.get', {}),
        intelligence(targetProject, 'events.list', {}),
        intelligence(targetProject, 'preferences.get', {}),
      ]);
      if (reqId !== genRef.current || projectRef.current !== targetProject) return;
      if (dec?.projectId !== targetProject) return;
      setDecData(dec);
      setEventsData(evs);
      setPrefsData(prefs);
      const curSelected = preferredEventId ?? selectedEventIdRef.current;
      const nextEventId = curSelected && evs?.events?.some((e: any) => e.eventId === curSelected)
        ? curSelected
        : evs?.events?.[0]?.eventId ?? '';
      if (nextEventId) {
        setSelectedEventId(nextEventId);
        const detail = await intelligence(targetProject, 'events.get', { eventId: nextEventId });
        if (reqId === genRef.current && projectRef.current === targetProject) {
          setEventDetail(detail);
          setRenameDraft(detail?.event?.name ?? '');
        }
      } else {
        setEventDetail(null);
      }
    } catch (e) {
      if (reqId === genRef.current && projectRef.current === targetProject) {
        setError((e as Error).message);
      }
    }
  }, [project, subTab]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, decisionsSyncVersion]);

  useEffect(() => {
    if (subTab === 'list') return;
    const onSync = () => {
      if (document.visibilityState === 'visible') void loadAll();
    };
    window.addEventListener('focus', onSync);
    document.addEventListener('visibilitychange', onSync);
    return () => {
      window.removeEventListener('focus', onSync);
      document.removeEventListener('visibilitychange', onSync);
    };
  }, [subTab, loadAll]);

  const runHumanDecision = async (args: Record<string, unknown>): Promise<boolean> => {
    if (!decData?.decisionRevision || busy) return false;
    const targetProject = project;
    const reqId = ++genRef.current;
    setBusy(true);
    setError('');
    try {
      await intelligence(targetProject, 'decisions.human_update', {
        expectedDecisionRevision: decData.decisionRevision,
        expectedSelectsRevision: decData.selectsRevision ?? selectsData?.selectsRevision,
        ...args,
      });
      if (projectRef.current !== targetProject) return false;
      await loadAll();
      reloadSelects();
      if (compareIds.length >= 2) {
        const cmp = await intelligence(targetProject, 'shots.compare', { selectIds: compareIds });
        if (projectRef.current === targetProject) setCompareResult(cmp);
      }
      return true;
    } catch (e) {
      if (reqId === genRef.current && projectRef.current === targetProject) setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openCompare = async (ids: string[], comparisonGroupId?: string) => {
    if (ids.length < 2) {
      setError('请至少选择 2 个候选进行对比');
      return;
    }
    const targetProject = project;
    const reqId = ++genRef.current;
    setBusy(true);
    setError('');
    try {
      const res = await intelligence(targetProject, 'shots.compare', {
        selectIds: ids,
        ...(comparisonGroupId ? { comparisonGroupId } : {}),
      });
      if (reqId !== genRef.current || projectRef.current !== targetProject) return;
      setCompareIds(ids);
      setCompareResult(res);
      setSubTab('compare');
    } catch (e) {
      if (reqId === genRef.current && projectRef.current === targetProject) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const renderMediaPreview = (sel: any) => {
    if (previewId !== sel.selectId || sel.stale) return null;
    const src = fileUrl(project, sel.sourcePath, sel.startMs, sel.endMs);
    if (isAudioPath(sel.sourcePath)) {
      return <audio key={sel.selectId} controls src={src} style={{ width: '100%' }} />;
    }
    if (isImagePath(sel.sourcePath)) {
      return (
        <img
          key={sel.selectId}
          alt={sel.sourcePath.split('/').pop() || '精选预览'}
          src={fileUrl(project, sel.sourcePath)}
          style={{ width: '100%', maxHeight: 160, objectFit: 'contain' }}
        />
      );
    }
    return (
      <video
        key={sel.selectId}
        controls
        preload="metadata"
        style={{ width: '100%', maxHeight: 180, objectFit: 'contain' }}
        src={src}
      />
    );
  };

  return (
    <div className="vc-b-wrap">
      <div className="vc-row vc-b-subtabs">
        {(
          [
            ['list', '精选清单'],
            ['events', '事件叙事'],
            ['compare', 'Take对比'],
            ['prefs', '偏好与修正'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={subTab === k ? 'on' : ''} onClick={() => setSubTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {error && <div className="vc-error">{error}</div>}

      {subTab === 'events' && (
        <div className="vc-b-section">
          {!eventsData || eventsData.projectId !== project ? (
            <p className="vc-muted">正在加载事件组织…</p>
          ) : !eventsData.events?.length ? (
            <p className="vc-muted">暂无事件组织记录。请先由外部 Agent 提交精选与事件分组。</p>
          ) : (
            <>
              <small>
                共 {eventsData.events.length} 个事件 · 模式：{eventsData.organizationMode}
              </small>
              <div className="vc-b-event-list">
                {eventsData.events.map((ev: any, idx: number) => (
                  <div
                    key={ev.eventId}
                    className={`vc-shot ${selectedEventId === ev.eventId ? 'vc-b-active' : ''}`}
                  >
                    <div className="vc-row">
                      <button
                        className="vc-plain"
                        style={{ flex: 1 }}
                        onClick={async () => {
                          const targetProject = project;
                          const reqId = ++genRef.current;
                          setSelectedEventId(ev.eventId);
                          setError('');
                          try {
                            const detail = await intelligence(targetProject, 'events.get', { eventId: ev.eventId });
                            if (reqId !== genRef.current || projectRef.current !== targetProject) return;
                            setEventDetail(detail);
                            setRenameDraft(detail?.event?.name ?? '');
                          } catch (e) {
                            if (reqId === genRef.current && projectRef.current === targetProject) setError((e as Error).message);
                          }
                        }}
                      >
                        <b>
                          #{idx + 1} {ev.name}
                        </b>{' '}
                        <small>
                          ({ev.narrativeRole} · {ev.selectIds?.length ?? 0} 条)
                        </small>
                        <br />
                        <small>
                          自然时序 #{ev.chronologicalOrder + 1} ·{' '}
                          {RELIABILITY_LABELS[ev.captureTimeInfo?.timeReliability ?? 'unknown']}
                          {ev.humanLocked ? ' · 人工已锁定' : ''}
                          {ev.gapCount > 0 ? ` · 缺口 ${ev.gapCount}` : ''}
                        </small>
                      </button>
                      <button
                        disabled={busy || idx === 0}
                        title="上移叙事顺序"
                        onClick={() => {
                          const order = eventsData.events.map((x: any) => x.eventId);
                          [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
                          void runHumanDecision({ action: 'reorder_events', eventOrder: order });
                        }}
                      >
                        ↑
                      </button>
                      <button
                        disabled={busy || idx === eventsData.events.length - 1}
                        title="下移叙事顺序"
                        onClick={() => {
                          const order = eventsData.events.map((x: any) => x.eventId);
                          [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
                          void runHumanDecision({ action: 'reorder_events', eventOrder: order });
                        }}
                      >
                        ↓
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {eventDetail?.event && eventDetail.projectId === project && (
                <div className="vc-block">
                  <strong>事件详情：{eventDetail.event.name}</strong>
                  <div className="vc-row">
                    <input
                      aria-label="事件名称"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      placeholder="修改事件名称"
                    />
                    <button
                      disabled={busy || !renameDraft.trim()}
                      onClick={() =>
                        void runHumanDecision({
                          action: 'update_event',
                          eventId: eventDetail.event.eventId,
                          eventName: renameDraft.trim(),
                        })
                      }
                    >
                      改名并锁定
                    </button>
                  </div>

                  {eventDetail.storyGaps?.length > 0 && (
                    <div className="vc-b-gaps">
                      <small>内容与证据缺口：</small>
                      {eventDetail.storyGaps.map((g: any) => (
                        <div key={g.gapId} className="vc-muted">
                          • [{g.gapType}] {g.description}
                        </div>
                      ))}
                    </div>
                  )}

                  {eventDetail.selects?.length >= 2 && (
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={() =>
                        void openCompare(eventDetail.selects.slice(0, 6).map((s: any) => s.selectId))
                      }
                    >
                      对比本事件候选 ({Math.min(6, eventDetail.selects.length)})
                    </button>
                  )}

                  {eventDetail.selects?.map((sel: any) => {
                    const dec = eventDetail.decisions?.find((d: any) => d.selectId === sel.selectId);
                    return (
                      <div key={sel.selectId} className="vc-shot">
                        <button
                          className="vc-plain"
                          disabled={sel.stale}
                          onClick={() => setPreviewId(previewId === sel.selectId ? '' : sel.selectId)}
                        >
                          <b className="vc-b-name">{sel.sourcePath.split('/').pop()}</b>
                          <br />
                          <small>
                            {time(sel.startMs)}–{time(sel.endMs)} · {dec?.decisionType ?? sel.takeRole} ·{' '}
                            {FACT_LABELS[dec?.factLevel ?? sel.verificationState] ?? sel.verificationState}
                          </small>
                        </button>
                        {renderMediaPreview(sel)}
                        {dec?.reasonSummary && <div>{dec.reasonSummary}</div>}
                        {dec?.uncertainties?.length > 0 && (
                          <small className="vc-muted">{dec.uncertainties.join('；')}</small>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {subTab === 'compare' && (
        <div className="vc-b-section">
          {decData?.comparisonGroups?.length > 0 && (
            <div className="vc-row">
              {decData.comparisonGroups.map((g: any) => (
                <button
                  key={g.comparisonGroupId}
                  className={
                    compareResult?.comparisonGroupId === g.comparisonGroupId ? 'on' : ''
                  }
                  disabled={busy}
                  onClick={() => void openCompare(g.candidateSelectIds, g.comparisonGroupId)}
                >
                  {g.title} ({g.candidateSelectIds.length})
                </button>
              ))}
            </div>
          )}

          {selectsData?.items?.length >= 2 && (
            <div className="vc-block">
              <small>勾选候选进行并排比较（已选 {compareIds.length}{selectsData.items.length > 12 ? `，当前显示前 12 / 共 ${selectsData.items.length} 条` : ''}）：</small>
              <div className="vc-row">
                {selectsData.items.slice(0, 12).map((s: any) => {
                  const checked = compareIds.includes(s.selectId);
                  return (
                    <label key={s.selectId} className="vc-b-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCompareIds((prev) =>
                            prev.includes(s.selectId)
                              ? prev.filter((x) => x !== s.selectId)
                              : [...prev, s.selectId].slice(0, 12),
                          )
                        }
                      />
                      <span>
                        {s.sourcePath.split('/').pop()} [{time(s.startMs)}]
                      </span>
                    </label>
                  );
                })}
              </div>
              <button
                className="primary"
                disabled={busy || compareIds.length < 2}
                onClick={() => void openCompare(compareIds)}
              >
                开始对比 ({compareIds.length})
              </button>
            </div>
          )}

          {compareResult?.candidates?.length > 0 && compareResult.projectId === project && (
            <div className="vc-b-compare-grid">
              {compareResult.pairRelations?.map((r: any, i: number) => (
                <div key={i} className="vc-muted">
                  关系 [{r.relationType} · {r.origin}]：{r.basis}
                </div>
              ))}
              {compareResult.candidates.map((c: any) => (
                <div key={c.selectId} className="vc-shot">
                  <button
                    className="vc-plain"
                    disabled={c.stale}
                    onClick={() => setPreviewId(previewId === c.selectId ? '' : c.selectId)}
                  >
                    <b className="vc-b-name">{c.sourcePath.split('/').pop()}</b>
                    <br />
                    <small>
                      {time(c.startMs)}–{time(c.endMs)} · 余量 -{c.availableHeadMs}ms/+{c.availableTailMs}ms
                    </small>
                  </button>
                  {renderMediaPreview(c)}
                  <div>
                    <small>
                      证据：{c.verificationState} ({c.visualInspectionMode ?? 'none'}) · 音频：
                      {c.audioVerified === 'not_applicable'
                        ? '无音轨'
                        : c.audioVerified
                          ? '已核实'
                          : '待听'}
                      {c.humanLocked ? ' · 人工已锁' : ''}
                    </small>
                  </div>
                  {c.alignment?.alignmentNote && (
                    <small className="vc-muted">对齐：{c.alignment.alignmentNote}</small>
                  )}
                  {c.existingDecision && (
                    <div>
                      <b>[{c.existingDecision.decisionType}]</b> {c.existingDecision.reasonSummary}
                      <br />
                      <small>{FACT_LABELS[c.existingDecision.factLevel] ?? c.existingDecision.factLevel}</small>
                    </div>
                  )}
                  {c.unobservedVisualRanges?.length > 0 && (
                    <small className="vc-muted">
                      未观察区间：{c.unobservedVisualRanges.map((r: any) => `${r.startMs}-${r.endMs}ms`).join(', ')}
                    </small>
                  )}
                  <div className="vc-row">
                    <button
                      disabled={busy}
                      className={c.existingDecision?.decisionType === 'preferred' ? 'on' : ''}
                      onClick={() => {
                        if (compareResult.storedComparisonGroup) {
                          void runHumanDecision({
                            action: 'set_primary',
                            comparisonGroupId: compareResult.comparisonGroupId,
                            selectId: c.selectId,
                          });
                        } else {
                          void runHumanDecision({
                            action: 'set_decision',
                            selectId: c.selectId,
                            decisionType: 'preferred',
                            reason: '人工指定主选',
                          });
                        }
                      }}
                    >
                      设为主选
                    </button>
                    <button
                      disabled={busy}
                      className={c.existingDecision?.decisionType === 'alternative' ? 'on' : ''}
                      onClick={() =>
                        void runHumanDecision({
                          action: 'set_decision',
                          selectId: c.selectId,
                          decisionType: 'alternative',
                          reason: '人工设为备选',
                        })
                      }
                    >
                      备选
                    </button>
                    <button
                      disabled={busy}
                      className={c.existingDecision?.decisionType === 'complementary' ? 'on' : ''}
                      onClick={() =>
                        void runHumanDecision({
                          action: 'set_decision',
                          selectId: c.selectId,
                          decisionType: 'complementary',
                          reason: '人工设为互补保留',
                        })
                      }
                    >
                      互补
                    </button>
                    <button
                      disabled={busy}
                      className={c.existingDecision?.decisionType === 'excluded' ? 'on' : ''}
                      onClick={() =>
                        void runHumanDecision({
                          action: 'set_decision',
                          selectId: c.selectId,
                          decisionType: 'excluded',
                          reason: '人工排除',
                        })
                      }
                    >
                      排除
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void runHumanDecision({
                          action: 'set_decision',
                          selectId: c.selectId,
                          decisionType: 'needs_review',
                          unlock: true,
                        })
                      }
                    >
                      重置
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'prefs' && (
        <div className="vc-b-section">
          <div className="vc-block">
            <strong>添加本工程人工偏好规则</strong>
            <input
              value={prefKey}
              onChange={(e) => setPrefKey(e.target.value)}
              placeholder="偏好键，例如：keep_natural_sound"
            />
            <input
              value={prefStmt}
              onChange={(e) => setPrefStmt(e.target.value)}
              placeholder="偏好说明，例如：保留更多现场声，不要过度 B-Roll"
            />
            <button
              className="primary"
              disabled={busy || !prefKey.trim() || !prefStmt.trim()}
              onClick={async () => {
                const ok = await runHumanDecision({
                  action: 'update_preference',
                  preferenceScope: 'project',
                  preferenceKey: prefKey.trim(),
                  preferenceStatement: prefStmt.trim(),
                });
                if (ok) {
                  setPrefKey('');
                  setPrefStmt('');
                }
              }}
            >
              确认保存偏好
            </button>
          </div>

          {prefsData?.rules?.map((r: any) => (
            <div key={r.preferenceId} className="vc-shot">
              <div>
                <b>[{r.scope}]</b> {r.key} · {r.confirmedByHuman ? '人工确认' : 'AI 建议待确认'}
              </div>
              <div>{r.statement}</div>
              <div className="vc-row">
                {!r.confirmedByHuman && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void runHumanDecision({
                        action: 'update_preference',
                        preferenceId: r.preferenceId,
                        preferenceScope: r.scope,
                        preferenceKey: r.key,
                        preferenceStatement: r.statement,
                        preferenceActive: true,
                      })
                    }
                  >
                    确认启用
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() =>
                    void runHumanDecision({
                      action: 'reset_preference',
                      preferenceId: r.preferenceId,
                    })
                  }
                >
                  移除
                </button>
              </div>
            </div>
          ))}

          {prefsData?.recentCorrections?.length > 0 && (
            <div className="vc-block">
              <small>最近人工纠正记录 ({prefsData.recentCorrections.length})：</small>
              {prefsData.recentCorrections.slice(-5).map((c: any) => (
                <div key={c.correctionId} className="vc-muted">
                  • {c.targetType} ({c.beforeDecision} → {c.afterDecision})
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
