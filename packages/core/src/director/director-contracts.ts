import { z } from 'zod';
import { brief, id, ratio, reviewCategoryValues, reviewIssueInput } from './director-schema-helpers.js';
import type { CreativeBrief, ReviewIssue } from '../intelligence/contracts.js';

export type DirectorWorkflowMode = 'FULL' | 'INSPECT_ONLY' | 'SELECTS';

export type DirectorStage =
  | 'CREATED'
  | 'INVENTORY'
  | 'TECHNICAL_ANALYSIS'
  | 'EVIDENCE_READY'
  | 'SEMANTIC_REVIEW'
  | 'INSPECT_READY'
  | 'SELECTS_READY'
  | 'STORY_DESIGN'
  | 'SHOT_SELECTION'
  | 'EDIT_PLANNING'
  | 'COMPILED'
  | 'PREVIEW_READY'
  | 'REVIEWING'
  | 'REVISING'
  | 'APPROVED'
  | 'APPLIED'
  | 'EXPORTING'
  | 'VERIFIED'
  | 'WAITING_AGENT'
  | 'WAITING_USER'
  | 'WAITING_BUDGET'
  | 'PARTIAL'
  | 'FAILED'
  | 'CANCELLED';

export const DIRECTOR_PRIMARY_FLOW: DirectorStage[] = [
  'CREATED',
  'INVENTORY',
  'TECHNICAL_ANALYSIS',
  'EVIDENCE_READY',
  'SEMANTIC_REVIEW',
  'STORY_DESIGN',
  'SHOT_SELECTION',
  'EDIT_PLANNING',
  'COMPILED',
  'PREVIEW_READY',
  'REVIEWING',
  'REVISING',
  'APPROVED',
  'APPLIED',
  'EXPORTING',
  'VERIFIED',
];

export type DirectorTaskKind =
  | 'index_library'
  | 'inspect_evidence'
  | 'confirm_semantics'
  | 'build_inspect_report'
  | 'curate_selects'
  | 'design_story'
  | 'select_shots'
  | 'plan_edit'
  | 'compile_plan'
  | 'render_preview'
  | 'review_cut'
  | 'revise_edit'
  | 'apply_plan'
  | 'export_final'
  | 'verify_export';

export interface DirectorTask {
  taskId: string;
  stage: DirectorStage;
  kind: DirectorTaskKind;
  goal: string;
  status: 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';
  candidates?: string[];
  evidence?: string[];
  constraints?: string[];
  dependsOn?: string[];
  resultHash?: string;
  attempts: number;
  updatedAt: number;
}

export interface DecisionLedgerEntry {
  entryId: string;
  timestamp: number;
  actor: string;
  stage: DirectorStage;
  taskId?: string;
  action: string;
  idempotencyKey?: string;
  projectRevision: string;
  libraryRevision: string;
  summary: string;
  refs?: string[];
  payloadHash: string;
}

export interface DirectorSessionState {
  sessionId: string;
  projectId: string;
  workflowMode?: DirectorWorkflowMode;
  stage: DirectorStage;
  previousStage?: DirectorStage;
  actor: string;
  brief: CreativeBrief;
  baseProjectRevision: string;
  lastProjectRevision: string;
  libraryRevision: string;
  activePlanId?: string;
  previewId?: string;
  watchFile?: string;
  exportFile?: string;
  maxReviewRounds: number;
  reviewRound: number;
  maxBudgetUsd?: number;
  maxTokens?: number;
  tasks: DirectorTask[];
  confirmedFacts: string[];
  unresolvedQuestions: string[];
  constraints: string[];
  reviewIssues: ReviewIssue[];
  appliedSubmissions: Record<string, { taskId: string; stage: DirectorStage; result: unknown; at: number }>;
  ledgerCount: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface NextActionPayload {
  sessionId: string;
  stage: DirectorStage;
  taskId: string;
  goal: string;
  confirmedFacts: string[];
  unresolvedQuestions: string[];
  candidates?: string[];
  evidence?: string[];
  constraints: string[];
  allowedActions: string[];
  paramHints?: Record<string, string>;
  projectRevision: string;
  estimatedCost?: { usd: number; remainingBudgetUsd?: number; note: string };
  nextAction: string;
  stageStatusLabel?: string;
}

export const directorStartInput = z
  .object({
    brief,
    workflowMode: z.enum(['FULL', 'INSPECT_ONLY', 'SELECTS']).default('FULL'),
    actor: z.string().min(1).max(64).default('external-agent'),
    maxReviewRounds: z.number().int().min(1).max(6).default(3),
    maxBudgetUsd: z.number().nonnegative().optional(),
    maxTokens: z.number().int().positive().optional(),
    constraints: z.array(z.string().min(1)).default([]),
    autoIndex: z.boolean().default(true),
  })
  .strict();

export const directorSubmitInput = z
  .object({
    sessionId: id,
    taskId: id.optional(),
    idempotencyKey: z.string().min(1).max(120).optional(),
    stage: z.string().min(1).optional(),
    action: z.enum([
      'confirm_inventory',
      'submit_vision',
      'complete_inspect',
      'submit_selects',
      'submit_decisions',
      'submit_events',
      'submit_story',
      'submit_shots',
      'submit_plan',
      'approve_preview',
      'submit_review',
      'submit_revision',
      'approve_apply',
      'mark_exported',
      'mark_verified',
    ]),
    payload: z.record(z.unknown()).default({}),
    expectedRevision: id.optional(),
  })
  .strict();

export { reviewCategoryValues, reviewIssueInput };
