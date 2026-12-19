import type { CreativeBrief, ReviewIssue } from '../intelligence/contracts.js';
import type { DirectorSessionState, DirectorStage, DirectorWorkflowMode } from './director-contracts.js';
import { normalizeCreativeBrief } from './creative-brief.js';

export function createDirectorSession(input: {
  sessionId: string;
  projectId: string;
  workflowMode?: DirectorWorkflowMode;
  actor: string;
  brief: CreativeBrief;
  projectRevision: string;
  libraryRevision: string;
  maxReviewRounds?: number;
  maxBudgetUsd?: number;
  maxTokens?: number;
  constraints?: string[];
  now?: number;
}): DirectorSessionState {
  const now = input.now ?? Date.now();
  const normalized = normalizeCreativeBrief(input.brief, input.constraints);
  return {
    sessionId: input.sessionId,
    projectId: input.projectId,
    workflowMode: input.workflowMode ?? 'FULL',
    stage: 'CREATED',
    actor: input.actor,
    brief: normalized.brief,
    baseProjectRevision: input.projectRevision,
    lastProjectRevision: input.projectRevision,
    libraryRevision: input.libraryRevision,
    maxReviewRounds: input.maxReviewRounds ?? 3,
    reviewRound: 0,
    maxBudgetUsd: input.maxBudgetUsd,
    maxTokens: input.maxTokens,
    tasks: [],
    confirmedFacts: [`创作主题：${normalized.brief.topic} · 题材：${normalized.genreName} · 目标 ${normalized.brief.targetDurationSec}s`],
    unresolvedQuestions: [],
    constraints: normalized.constraints,
    reviewIssues: [],
    appliedSubmissions: {},
    ledgerCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function transitionDirectorStage(
  session: DirectorSessionState,
  nextStage: DirectorStage,
  now = Date.now(),
): DirectorSessionState {
  if (session.stage === nextStage) return session;
  return {
    ...session,
    previousStage: session.stage,
    stage: nextStage,
    updatedAt: now,
  };
}

export function mergeReviewIssues(
  existing: ReviewIssue[],
  incoming: ReviewIssue[],
  round: number,
): ReviewIssue[] {
  const byId = new Map(existing.map((i) => [i.issueId, { ...i }]));
  for (const issue of incoming) {
    const prev = byId.get(issue.issueId);
    if (prev && prev.status === 'resolved' && issue.status === 'open') {
      continue;
    }
    byId.set(issue.issueId, { ...issue, round });
  }
  return [...byId.values()];
}
