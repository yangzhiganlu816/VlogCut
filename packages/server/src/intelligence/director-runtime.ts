import {
  createDirectorSession,
  directorStartInput,
  directorSubmitInput,
  findIdempotentSubmission,
  makeLedgerEntry,
  mergeReviewIssues,
  transitionDirectorStage,
  type DecisionLedgerEntry,
  type DirectorSessionState,
} from '@vlogcut/core/director';
import { directive, type ReviewIssue } from '@vlogcut/core/intelligence';
import { Vault, digest, shortId } from './vault.js';
import { libraryRevision, startIndex } from './library.js';
import { project, generate, compile, apply, getPlan } from './plans.js';
import { submitVision } from './vision.js';
import { prepareReview, submitReviewFindings } from './review.js';
import { buildInspectReport, submitSelectsBatch } from './selects.js';
import { submitDecisionsBatch, submitEventsBatch } from './decisions.js';
import { inspectExport } from './qa.js';
import { refreshDirectorTasks } from './director-jobs.js';
import { buildDirectorNextPayload } from './director-context.js';
import { usage } from './provider.js';

function sessionKey(sessionId: string) {
  return 'director/' + sessionId;
}
function ledgerKey(sessionId: string) {
  return 'director-ledger/' + sessionId;
}

export function loadDirectorSession(v: Vault, sessionId?: string): DirectorSessionState {
  const id = sessionId ?? v.get<string | null>('director/active', null);
  if (!id) throw Error('尚未创建 Director 会话，请先调用 director.start');
  const s = v.get<DirectorSessionState | null>(sessionKey(id), null);
  if (!s) throw Error('Director 会话不存在：' + id);
  return s;
}

function saveDirectorSession(v: Vault, session: DirectorSessionState) {
  v.put(sessionKey(session.sessionId), session);
  v.put('director/active', session.sessionId);
  return session;
}

function appendLedger(v: Vault, sessionId: string, entry: DecisionLedgerEntry) {
  const list = v.get<DecisionLedgerEntry[]>(ledgerKey(sessionId), []);
  list.push(entry);
  v.put(ledgerKey(sessionId), list);
}

export async function startDirector(v: Vault, rawInput: unknown) {
  const input = directorStartInput.parse(rawInput);
  const { revision } = project(v);
  const libRev = libraryRevision(v);
  const sessionId = shortId('d', v.id, input.brief.topic, Date.now());
  let session = createDirectorSession({
    sessionId,
    projectId: v.id,
    workflowMode: input.workflowMode,
    actor: input.actor,
    brief: input.brief,
    projectRevision: revision,
    libraryRevision: libRev,
    maxReviewRounds: input.maxReviewRounds,
    maxBudgetUsd: input.maxBudgetUsd,
    maxTokens: input.maxTokens,
    constraints: input.constraints,
  });

  if (input.autoIndex) {
    await startIndex(v, undefined, true);
  }
  session = refreshDirectorTasks(v, session);
  saveDirectorSession(v, session);
  appendLedger(
    v,
    session.sessionId,
    makeLedgerEntry({
      entryId: shortId('led', session.sessionId, 'start'),
      actor: input.actor,
      stage: session.stage,
      action: 'director.start',
      projectRevision: revision,
      libraryRevision: libRev,
      summary: `启动导演工作流：${input.brief.topic}`,
      payloadHash: digest(input),
    }),
  );

  return {
    sessionId: session.sessionId,
    stage: session.stage,
    next: buildDirectorNextPayload(v, session),
  };
}

export function getDirectorStatus(v: Vault, sessionId?: string) {
  let session = loadDirectorSession(v, sessionId);
  session = refreshDirectorTasks(v, session);
  saveDirectorSession(v, session);
  return {
    sessionId: session.sessionId,
    projectId: session.projectId,
    stage: session.stage,
    actor: session.actor,
    activePlanId: session.activePlanId,
    previewId: session.previewId,
    watchFile: session.watchFile,
    exportFile: session.exportFile,
    reviewRound: session.reviewRound,
    maxReviewRounds: session.maxReviewRounds,
    openIssues: session.reviewIssues.filter((i) => i.status === 'open').length,
    tasks: session.tasks,
    confirmedFacts: session.confirmedFacts,
    constraints: session.constraints,
    next: buildDirectorNextPayload(v, session),
  };
}

export function getDirectorNext(v: Vault, sessionId?: string, actor?: string) {
  let session = loadDirectorSession(v, sessionId);
  if (actor && actor !== session.actor) {
    session.actor = actor;
    session.confirmedFacts.push(`执行代理已切换为 ${actor}，继承既有证据与决策记录`);
  }
  session = refreshDirectorTasks(v, session);
  saveDirectorSession(v, session);
  return buildDirectorNextPayload(v, session);
}

export async function submitDirectorStep(v: Vault, rawInput: unknown) {
  const input = directorSubmitInput.parse(rawInput);
  let session = loadDirectorSession(v, input.sessionId);

  if (session.workflowMode === 'INSPECT_ONLY' || session.workflowMode === 'SELECTS') {
    const allowed = ['confirm_inventory', 'submit_vision', 'complete_inspect'];
    if (session.workflowMode === 'SELECTS') allowed.push('submit_selects', 'submit_decisions', 'submit_events');
    if (!allowed.includes(input.action)) throw Error(`当前导演模式为 ${session.workflowMode}，禁止执行 ${input.action}`);
  }
  if (session.stage === 'CANCELLED') throw Error('Director 会话已取消');
  if (session.maxBudgetUsd !== undefined && usage(v).usd > session.maxBudgetUsd) {
    session = transitionDirectorStage(session, 'WAITING_BUDGET');
    saveDirectorSession(v, session);
    return { blocked: true, reason: '超出预设预算上限', next: buildDirectorNextPayload(v, session) };
  }

  const ledger = v.get<DecisionLedgerEntry[]>(ledgerKey(session.sessionId), []);
  const dup = findIdempotentSubmission(ledger, input.idempotencyKey);
  if (dup && session.appliedSubmissions[dup.entryId]) {
    if (input.action === 'submit_selects' && dup.payloadHash !== digest(input)) throw Error('精选幂等键对应的载荷不同');
    return {
      duplicate: true,
      sessionId: session.sessionId,
      stage: session.stage,
      result: session.appliedSubmissions[dup.entryId].result,
      next: buildDirectorNextPayload(v, session),
    };
  }

  const currentRev = project(v).revision;
  if (input.expectedRevision && input.expectedRevision !== currentRev) {
    throw Error(`时间轴版本已变更（期望 ${input.expectedRevision}，当前 ${currentRev}），拒绝覆盖人工修改`);
  }

  let result: unknown;
  const p = input.payload;

  if (input.action === 'confirm_inventory') {
    result = await startIndex(v, undefined, true);
    session.confirmedFacts.push('素材库已完成扫描与技术特征提取');
  } else if (input.action === 'submit_vision') {
    result = await submitVision(v, p);
    session.confirmedFacts.push(`完成镜头 ${String(p.shotId ?? '')} 语义核查`);
  } else if (input.action === 'complete_inspect') {
    const report = buildInspectReport(v, p as { assetId?: string; includeUnseen?: boolean });
    v.put('inspect/' + session.sessionId, report.libraryRevision);
    const total = 'coverage' in report ? report.coverage.totalAssets : 0;
    session.confirmedFacts.push(`完成只读初检：${total} 份素材（未改写时间轴）`);
    result = report;
  } else if (input.action === 'submit_selects') {
    const selRes = await submitSelectsBatch(v, p);
    session.confirmedFacts.push(`已提交非破坏精选 ${selRes.submittedCount} 条（未改写时间轴）`);
    result = selRes;
  } else if (input.action === 'submit_decisions') {
    const decRes = await submitDecisionsBatch(v, p);
    session.confirmedFacts.push(`已提交镜头决策 ${decRes.summary.totalDecisions} 条（未改写时间轴）`);
    result = decRes;
  } else if (input.action === 'submit_events') {
    const evtRes = await submitEventsBatch(v, p);
    session.confirmedFacts.push(`已更新事件组织 ${evtRes.events.length} 组（未改写时间轴）`);
    result = evtRes;
  } else if (input.action === 'submit_story' || input.action === 'submit_shots' || input.action === 'submit_plan') {
    const parsed = directive.parse(p);
    const drafted = (await generate(v, session.brief, 'external', false, parsed)) as {
      plans: Array<{ planId: string }>;
    };
    const planId = drafted.plans[0].planId;
    const compiled = await compile(v, getPlan(v, planId));
    session.activePlanId = planId;
    session.previewId = compiled.previewId;
    const prep = await prepareReview(v, { planId, maxRounds: session.maxReviewRounds });
    session.watchFile = prep.watchFile;
    result = { planId, previewId: compiled.previewId, watchFile: prep.watchFile, timings: prep.timings };
    session.confirmedFacts.push(`已编制并编译剪辑方案 ${planId}，480p 试看就绪`);
  } else if (input.action === 'approve_preview') {
    if (!session.activePlanId) throw Error('尚无待预演草稿');
    const prep = await prepareReview(v, { planId: session.activePlanId, maxRounds: session.maxReviewRounds });
    session.watchFile = prep.watchFile;
    result = prep;
  } else if (input.action === 'submit_review') {
    const issues = (Array.isArray(p.issues) ? p.issues : []) as ReviewIssue[];
    const rev = submitReviewFindings(v, {
      planId: session.activePlanId,
      issues,
      passed: typeof p.passed === 'boolean' ? p.passed : undefined,
      maxRounds: session.maxReviewRounds,
      evidenceIds: Array.isArray(p.evidenceIds) ? p.evidenceIds.map(String) : undefined,
      reviewedRanges: Array.isArray(p.reviewedRanges)
        ? (p.reviewedRanges as Array<{ startMs: number; endMs: number }>)
        : undefined,
      capabilities:
        p.capabilities && typeof p.capabilities === 'object'
          ? (p.capabilities as { visual?: boolean; audio?: boolean })
          : undefined,
    });
    session.reviewRound = rev.round;
    session.reviewIssues = mergeReviewIssues(session.reviewIssues, rev.issues, rev.round);
    if (rev.passed) {
      session.confirmedFacts.push(`第 ${rev.round} 轮审片通过`);
    } else {
      const openObs = rev.issues.filter((i) => i.status === 'open').map((i) => i.observation);
      session.unresolvedQuestions = openObs.length ? openObs : rev.humanAttentionItems;
    }
    result = rev;
  } else if (input.action === 'submit_revision') {
    const parsed = directive.parse(p);
    const drafted = (await generate(v, session.brief, 'external', false, parsed)) as {
      plans: Array<{ planId: string }>;
    };
    const planId = drafted.plans[0].planId;
    const compiled = await compile(v, getPlan(v, planId));
    session.activePlanId = planId;
    session.previewId = compiled.previewId;
    const prep = await prepareReview(v, { planId, maxRounds: session.maxReviewRounds });
    session.watchFile = prep.watchFile;
    if (Array.isArray(p.resolvedIssueIds)) {
      const done = new Set(p.resolvedIssueIds.map(String));
      session.reviewIssues = session.reviewIssues.map((i) =>
        done.has(i.issueId) ? { ...i, status: 'resolved' } : i,
      );
    }
    result = { planId, previewId: compiled.previewId, watchFile: prep.watchFile };
  } else if (input.action === 'approve_apply') {
    const planId = String(p.planId ?? session.activePlanId ?? '');
    const expectedRevision = String(p.expectedRevision ?? currentRev);
    const previewId = String(p.previewId ?? session.previewId ?? '');
    if (!planId || !previewId) throw Error('缺少 planId 或 previewId');
    result = await apply(v, planId, expectedRevision, previewId);
    session.confirmedFacts.push(`方案 ${planId} 已应用到正式时间轴`);
  } else if (input.action === 'mark_exported') {
    const file = String(p.output ?? '');
    if (!file) throw Error('缺少导出文件路径 output');
    session.exportFile = file;
    result = { exportFile: file };
  } else if (input.action === 'mark_verified') {
    const file = String(p.output ?? session.exportFile ?? '');
    if (!file) throw Error('缺少待验证的导出文件 output');
    const qa = await inspectExport(v, file);
    session.exportFile = file;
    session = transitionDirectorStage(session, 'VERIFIED');
    session.confirmedFacts.push(`成片 ${file} 已完成真实解码与关键帧质检`);
    result = qa;
  }

  session = refreshDirectorTasks(v, session);
  const entryId = shortId('led', session.sessionId, input.action, Date.now());
  if (input.idempotencyKey) {
    session.appliedSubmissions[entryId] = {
      taskId: input.taskId ?? 'auto',
      stage: session.stage,
      result,
      at: Date.now(),
    };
  }
  session.ledgerCount = ledger.length + 1;
  saveDirectorSession(v, session);
  appendLedger(
    v,
    session.sessionId,
    makeLedgerEntry({
      entryId,
      actor: session.actor,
      stage: session.stage,
      taskId: input.taskId,
      action: input.action,
      idempotencyKey: input.idempotencyKey,
      projectRevision: project(v).revision,
      libraryRevision: libraryRevision(v),
      summary: `执行 ${input.action}`,
      payloadHash: digest(input),
    }),
  );

  return {
    duplicate: false,
    sessionId: session.sessionId,
    stage: session.stage,
    result,
    next: buildDirectorNextPayload(v, session),
  };
}

export function resumeDirector(v: Vault, sessionId?: string, actor?: string) {
  return getDirectorNext(v, sessionId, actor);
}

export function cancelDirector(v: Vault, sessionId?: string, reason?: string) {
  let session = loadDirectorSession(v, sessionId);
  session = transitionDirectorStage(session, 'CANCELLED');
  if (reason) session.error = reason;
  saveDirectorSession(v, session);
  return { sessionId: session.sessionId, stage: session.stage, reason };
}

export function finishDirector(v: Vault, sessionId?: string) {
  let session = loadDirectorSession(v, sessionId);
  if (session.workflowMode === 'INSPECT_ONLY') {
    const hasInspect = v.get<string | null>('inspect/' + session.sessionId, null) === libraryRevision(v);
    session = transitionDirectorStage(session, hasInspect ? 'INSPECT_READY' : 'PARTIAL');
  } else if (session.workflowMode === 'SELECTS') {
    const hasSelects = (v.get<{ items?: unknown[] } | null>('selects/manifest', null)?.items ?? []).length > 0;
    session = transitionDirectorStage(session, hasSelects ? 'SELECTS_READY' : 'PARTIAL');
  } else if (session.stage !== 'VERIFIED') {
    session = transitionDirectorStage(session, session.exportFile ? 'VERIFIED' : 'PARTIAL');
  }
  saveDirectorSession(v, session);
  return {
    sessionId: session.sessionId,
    stage: session.stage,
    activePlanId: session.activePlanId,
    exportFile: session.exportFile,
    confirmedFacts: session.confirmedFacts,
    ledgerCount: session.ledgerCount,
  };
}
