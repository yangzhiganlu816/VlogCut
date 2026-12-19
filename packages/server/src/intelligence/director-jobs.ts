import type { DirectorSessionState } from '@vlogcut/core/director';
import { buildTaskGraph, inferDirectorStage } from '@vlogcut/core/director';
import { Vault } from './vault.js';
import { libraryRevision, manifest, readShots } from './library.js';
import { pending } from './vision.js';
import { project, variants } from './plans.js';

export function refreshDirectorTasks(v: Vault, session: DirectorSessionState): DirectorSessionState {
  const m = manifest(v);
  const shots = readShots(v);
  const pendingList = pending(v);
  const planRow = session.activePlanId
    ? variants(v).find((p) => p.planId === session.activePlanId)
    : undefined;
  const openReviewIssues = session.reviewIssues.filter((i) => i.status === 'open').length;

  const selectsCount = (v.get<{ items?: unknown[] } | null>('selects/manifest', null)?.items ?? []).length;
  const hasInspectReport = session.workflowMode === 'INSPECT_ONLY' && v.get<string | null>('inspect/' + session.sessionId, null) === libraryRevision(v);

  const taskInput = {
    workflowMode: session.workflowMode ?? 'FULL',
    assetCount: m.assets.length,
    shots,
    pendingVisionCount: pendingList.length,
    hasInspectReport,
    selectsCount,
    hasPlan: Boolean(session.activePlanId),
    hasPreview: Boolean(session.previewId),
    hasWatch: Boolean(session.watchFile),
    reviewRound: session.reviewRound,
    maxReviewRounds: session.maxReviewRounds,
    openReviewIssues,
    isApplied: planRow?.state === 'applied',
    hasExport: Boolean(session.exportFile),
    isVerified: session.stage === 'VERIFIED',
  };

  const tasks = buildTaskGraph(taskInput);
  const terminal = ['CANCELLED', 'FAILED', 'VERIFIED', 'WAITING_USER', 'WAITING_BUDGET'].includes(session.stage);
  const nextStage = terminal ? session.stage : inferDirectorStage(taskInput);

  return {
    ...session,
    stage: nextStage,
    lastProjectRevision: project(v).revision,
    libraryRevision: libraryRevision(v),
    tasks,
    updatedAt: Date.now(),
  };
}
