import { z } from 'zod';
import { id, ms, range, ratio } from './contracts.js';
import type { VisualInspectionMode } from './selects.js';

export const candidateRelationTypeSchema = z.enum([
  'EXACT_DUPLICATE',
  'NEAR_DUPLICATE',
  'PARTIAL_MATCH',
  'RETAKE',
  'MULTI_ANGLE',
  'COMPLEMENTARY',
  'ALTERNATIVE',
  'CONTINUATION',
  'DETAIL_INSERT',
  'UNKNOWN',
]);
export type CandidateRelationType = z.infer<typeof candidateRelationTypeSchema>;

export const relationOriginSchema = z.enum([
  'FILE_FACT',
  'TECHNICAL_CANDIDATE',
  'AGENT_INFERENCE',
  'HUMAN_CONFIRMED',
  'UNVERIFIED',
]);
export type RelationOrigin = z.infer<typeof relationOriginSchema>;

export const factLevelSchema = z.enum([
  'FACT',
  'TECHNICAL_OBSERVATION',
  'AGENT_INFERENCE',
  'HUMAN_CONFIRMED',
  'SAMPLED',
  'UNVERIFIED',
  'STALE',
]);
export type FactLevel = z.infer<typeof factLevelSchema>;

export const comparisonOutcomeSchema = z.enum([
  'SINGLE_PRIMARY',
  'MULTI_PRIMARY',
  'PRIMARY_WITH_ALTERNATIVES',
  'COMPLEMENTARY_SET',
  'DIFFERENT_NARRATIVE_ROLES',
  'INSUFFICIENT_EVIDENCE',
  'HUMAN_CONFLICT',
  'NONE_SUITABLE_KEEP_RAW',
]);
export type ComparisonOutcome = z.infer<typeof comparisonOutcomeSchema>;

export const narrativeRoleSchema = z.enum([
  'HOOK',
  'ESTABLISHING',
  'INTRODUCTION',
  'DEVELOPMENT',
  'ACTION',
  'REACTION',
  'DETAIL',
  'ATMOSPHERE',
  'TRANSITION',
  'CLIMAX',
  'REFLECTION',
  'ENDING',
  'UNKNOWN',
]);
export type NarrativeRole = z.infer<typeof narrativeRoleSchema>;

export const narrativeOrganizationModeSchema = z.enum([
  'chronological',
  'hook_then_chronological',
  'character_thread',
  'atmosphere_thread',
  'casual_fragments',
  'custom',
]);
export type NarrativeOrganizationMode = z.infer<typeof narrativeOrganizationModeSchema>;

export const decisionTypeSchema = z.enum([
  'preferred',
  'alternative',
  'complementary',
  'replacement',
  'fallback',
  'excluded',
  'needs_review',
]);
export type DecisionType = z.infer<typeof decisionTypeSchema>;

export const preferenceScopeSchema = z.enum([
  'item',
  'comparison_group',
  'event',
  'project',
  'genre',
  'long_term',
]);
export type PreferenceScope = z.infer<typeof preferenceScopeSchema>;

export const storyGapTypeSchema = z.enum([
  'MISSING_ESTABLISHING',
  'DETAIL_WITHOUT_SUBJECT',
  'INCOMPLETE_ACTION',
  'MISSING_TRANSITION',
  'DUPLICATE_SEQUENCE',
  'DIALOGUE_CONTEXT_MISSING',
  'VISUAL_WITHOUT_CONFIRMED_AUDIO',
  'UNREVIEWED_KEY_EVENT',
  'MISSING_ENDING',
  'CUSTOM',
]);
export type StoryGapType = z.infer<typeof storyGapTypeSchema>;

export const alignmentStatusSchema = z.enum(['aligned', 'approximate', 'unaligned_uncertain']);
export type AlignmentStatus = z.infer<typeof alignmentStatusSchema>;

export const takeAlignmentInputSchema = z
  .object({
    selectId: id,
    sharedRange: range.optional(),
    diffRanges: z.array(range).default([]),
    recommendedInspectTimesMs: z.array(ms).max(16).default([]),
    alignmentStatus: alignmentStatusSchema.default('approximate'),
    alignmentNote: z.string().trim().max(300).optional(),
  })
  .strict();

export const takeComparisonInputSchema = z
  .object({
    comparisonGroupId: id.optional(),
    eventId: id.optional(),
    title: z.string().trim().min(1).max(120),
    candidateSelectIds: z.array(id).min(2).max(12),
    outcome: comparisonOutcomeSchema,
    primarySelectIds: z.array(id).default([]),
    alternativeSelectIds: z.array(id).default([]),
    complementarySelectIds: z.array(id).default([]),
    alignments: z.array(takeAlignmentInputSchema).default([]),
    semanticDimensions: z
      .record(id, z.record(z.string().min(1), z.union([z.string().max(240), z.number(), z.boolean()])))
      .optional(),
    summary: z.string().trim().max(400).optional(),
  })
  .strict();

export const candidateRelationInputSchema = z
  .object({
    relationId: id.optional(),
    fromSelectId: id,
    toSelectId: id,
    fromRange: range.optional(),
    toRange: range.optional(),
    relationType: candidateRelationTypeSchema,
    directional: z.boolean().default(true),
    origin: relationOriginSchema.default('AGENT_INFERENCE'),
    basis: z.string().trim().min(1).max(400),
    tradeoff: z.string().trim().max(400).optional(),
    evidenceIds: z.array(id).default([]),
    needsHumanReview: z.boolean().default(false),
    needsExtraEvidence: z.boolean().default(false),
  })
  .strict()
  .refine((v) => v.fromSelectId !== v.toSelectId, '关系不能自引用同一 selectId');

export const decisionAlternativeInputSchema = z
  .object({
    selectId: id,
    relation: decisionTypeSchema.default('alternative'),
    reason: z.string().trim().min(1).max(300),
    tradeoff: z.string().trim().max(300).optional(),
  })
  .strict();

export const decisionItemInputSchema = z
  .object({
    decisionId: id.optional(),
    comparisonGroupId: id.optional(),
    eventId: id.optional(),
    selectId: id,
    relatedSelectIds: z.array(id).default([]),
    decisionType: decisionTypeSchema,
    recommendedRole: narrativeRoleSchema.default('UNKNOWN'),
    reasonCodes: z.array(z.string().trim().min(1).max(64)).max(12).default([]),
    reasonSummary: z.string().trim().min(1).max(500),
    evidenceIds: z.array(id).default([]),
    confidence: ratio.optional(),
    uncertainties: z.array(z.string().trim().min(1).max(240)).max(10).default([]),
    tradeoffs: z.array(z.string().trim().min(1).max(240)).max(10).default([]),
    alternatives: z.array(decisionAlternativeInputSchema).max(10).default([]),
    requireVerified: z.boolean().default(false),
    claimAudioVerified: z.boolean().optional(),
    claimFullAction: z.boolean().optional(),
  })
  .strict();

export const storyGapInputSchema = z
  .object({
    gapId: id.optional(),
    eventId: id.optional(),
    gapType: storyGapTypeSchema,
    description: z.string().trim().min(1).max(360),
    affectedSelectIds: z.array(id).default([]),
    suggestedNextOp: z.string().trim().max(120).optional(),
    resolved: z.boolean().default(false),
  })
  .strict();

export const continuityCheckInputSchema = z
  .object({
    fromSelectId: id,
    toSelectId: id,
    dimension: z.enum(['action', 'spatial', 'sound', 'emotion_narrative']),
    severity: z.enum(['WARNING', 'SUGGESTION', 'INTENTIONAL']),
    code: z.string().trim().min(1).max(64),
    message: z.string().trim().min(1).max(360),
    intentionalBreak: z
      .object({
        allowed: z.literal(true),
        reason: z.string().trim().min(1).max(240),
      })
      .strict()
      .optional(),
    evidenceIds: z.array(id).default([]),
  })
  .strict();

export const decisionsSubmitBaseSchema = z
  .object({
    expectedLibraryRevision: z.string().min(1).max(120),
    expectedSelectsRevision: z.string().min(1).max(120).optional(),
    expectedDecisionRevision: z.string().min(1).max(120).optional(),
    idempotencyKey: z.string().min(1).max(120).optional(),
    replace: z.boolean().default(false),
    comparisonGroups: z.array(takeComparisonInputSchema).max(50).default([]),
    relations: z.array(candidateRelationInputSchema).max(120).default([]),
    decisions: z.array(decisionItemInputSchema).max(100).default([]),
    storyGaps: z.array(storyGapInputSchema).max(60).default([]),
    continuityChecks: z.array(continuityCheckInputSchema).max(120).default([]),
  })
  .strict();

export const decisionsSubmitInputSchema = decisionsSubmitBaseSchema.refine(
  (v) =>
    v.comparisonGroups.length > 0 ||
    v.relations.length > 0 ||
    v.decisions.length > 0 ||
    v.storyGaps.length > 0 ||
    v.continuityChecks.length > 0,
  'decisions.submit 至少需包含一项比较组、关系、决策、缺口或连续性检查',
);

export type DecisionsSubmitInput = z.infer<typeof decisionsSubmitInputSchema>;

export const eventInputSchema = z
  .object({
    eventId: id.optional(),
    name: z.string().trim().min(1).max(80),
    summary: z.string().trim().max(400).optional(),
    narrativeOrder: z.number().int().nonnegative().optional(),
    narrativeRole: narrativeRoleSchema.default('UNKNOWN'),
    organizationMode: narrativeOrganizationModeSchema.default('chronological'),
    selectIds: z.array(id).default([]),
    comparisonGroupIds: z.array(id).default([]),
    audioSelectIds: z.array(id).default([]),
    timeReliabilityOverride: z
      .enum(['verified_exif', 'file_mtime_unreliable', 'mixed_devices', 'unknown'])
      .optional(),
    deviceNotes: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  })
  .strict();

export const eventsSubmitInputSchema = z
  .object({
    expectedLibraryRevision: z.string().min(1).max(120),
    expectedSelectsRevision: z.string().min(1).max(120).optional(),
    expectedDecisionRevision: z.string().min(1).max(120).optional(),
    idempotencyKey: z.string().min(1).max(120).optional(),
    replace: z.boolean().default(false),
    organizationMode: narrativeOrganizationModeSchema.optional(),
    events: z.array(eventInputSchema).min(1).max(80),
  })
  .strict();

export type EventsSubmitInput = z.infer<typeof eventsSubmitInputSchema>;

export const decisionsHumanUpdateInputSchema = z
  .object({
    expectedDecisionRevision: z.string().min(1).max(120),
    expectedSelectsRevision: z.string().min(1).max(120).optional(),
    action: z.enum([
      'set_decision',
      'set_primary',
      'set_relation',
      'update_event',
      'reorder_events',
      'update_preference',
      'reset_preference',
    ]),
    selectId: id.optional(),
    decisionId: id.optional(),
    comparisonGroupId: id.optional(),
    relationId: id.optional(),
    targetSelectId: id.optional(),
    decisionType: decisionTypeSchema.optional(),
    relationType: candidateRelationTypeSchema.optional(),
    eventId: id.optional(),
    eventName: z.string().trim().min(1).max(80).optional(),
    eventOrder: z.array(id).optional(),
    narrativeRole: narrativeRoleSchema.optional(),
    reason: z.string().trim().max(300).optional(),
    unlock: z.boolean().default(false),
    preferenceId: id.optional(),
    preferenceScope: preferenceScopeSchema.optional(),
    preferenceTargetId: id.optional(),
    preferenceGenre: id.optional(),
    preferenceKey: z.string().trim().min(1).max(80).optional(),
    preferenceStatement: z.string().trim().min(1).max(240).optional(),
    preferenceActive: z.boolean().optional(),
    allowPreferenceSuggestion: z.boolean().optional(),
  })
  .strict();

export type DecisionsHumanUpdateInput = z.infer<typeof decisionsHumanUpdateInputSchema>;

export const preferenceSuggestInputSchema = z
  .object({
    scope: preferenceScopeSchema.default('project'),
    targetId: id.optional(),
    genre: id.optional(),
    key: z.string().trim().min(1).max(80),
    statement: z.string().trim().min(1).max(240),
    reason: z.string().trim().max(240).optional(),
  })
  .strict();

export type PreferenceSuggestInput = z.infer<typeof preferenceSuggestInputSchema>;

export interface EvidenceRefSummary {
  evidenceId: string;
  kind: string;
  state: string;
  modality: string;
  sourceRange?: { startMs: number; endMs: number };
}

export interface MissingEvidenceHint {
  modality: 'visual' | 'audio';
  range: { startMs: number; endMs: number };
  recommendedOp: string;
  reason: string;
}

export interface NarrativeEvent {
  eventId: string;
  name: string;
  summary?: string;
  chronologicalOrder: number;
  captureTimeInfo: {
    earliestCaptureTime?: string;
    latestCaptureTime?: string;
    timeReliability: 'verified_exif' | 'file_mtime_unreliable' | 'mixed_devices' | 'unknown';
    deviceNotes?: string[];
  };
  humanOrder?: number;
  narrativeOrder: number;
  narrativeRole: NarrativeRole;
  organizationMode: NarrativeOrganizationMode;
  selectIds: string[];
  comparisonGroupIds: string[];
  audioSelectIds: string[];
  humanLocked: boolean;
  humanNote?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TakeAlignment {
  selectId: string;
  sharedRange?: { startMs: number; endMs: number };
  diffRanges: Array<{ startMs: number; endMs: number }>;
  recommendedInspectTimesMs: number[];
  alignmentStatus: AlignmentStatus;
  alignmentNote?: string;
}

export interface TakeComparisonGroup {
  comparisonGroupId: string;
  eventId?: string;
  title: string;
  candidateSelectIds: string[];
  outcome: ComparisonOutcome;
  primarySelectIds: string[];
  alternativeSelectIds: string[];
  complementarySelectIds: string[];
  alignments: TakeAlignment[];
  semanticDimensions?: Record<string, Record<string, string | number | boolean>>;
  summary?: string;
  humanLocked: boolean;
  humanPrimarySelectIds?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CandidateRelation {
  relationId: string;
  fromSelectId: string;
  toSelectId: string;
  fromRange?: { startMs: number; endMs: number };
  toRange?: { startMs: number; endMs: number };
  relationType: CandidateRelationType;
  directional: boolean;
  origin: RelationOrigin;
  basis: string;
  tradeoff?: string;
  durationDeltaMs?: number;
  protectionConstraints: string[];
  hasEnoughHandles?: boolean;
  evidenceIds: string[];
  sourceVersion: string;
  needsHumanReview: boolean;
  needsExtraEvidence: boolean;
  validity: 'valid' | 'invalidated_source_changed' | 'invalidated_evidence_revoked' | 'invalidated_target_missing';
  humanStatus?: DecisionType;
  humanLocked: boolean;
  updatedAt: number;
}

export interface StructuredShotDecision {
  decisionId: string;
  projectId: string;
  comparisonGroupId?: string;
  eventId?: string;
  selectId: string;
  relatedSelectIds: string[];
  decisionType: DecisionType;
  recommendedRole: NarrativeRole;
  reasonCodes: string[];
  reasonSummary: string;
  evidenceRefs: EvidenceRefSummary[];
  sourceHash: string;
  sourceRanges: Array<{ startMs: number; endMs: number }>;
  visualInspectionMode: VisualInspectionMode;
  audioCoverage: number | 'not_applicable';
  factLevel: FactLevel;
  confidence?: number;
  uncertainties: string[];
  tradeoffs: string[];
  missingEvidence: MissingEvidenceHint[];
  alternatives: Array<{
    selectId: string;
    relation: DecisionType;
    reason: string;
    tradeoff?: string;
    durationDeltaMs?: number;
  }>;
  decisionSource: 'external_agent' | 'human';
  humanOverride?: {
    decision: DecisionType;
    reason?: string;
    updatedAt: number;
    actor: 'human';
  };
  humanLocked: boolean;
  createdAt: number;
  updatedAt: number;
  revision: string;
  validity:
    | 'valid'
    | 'degraded_sampled'
    | 'invalidated_evidence_revoked'
    | 'invalidated_source_changed'
    | 'stale_selects';
}

export interface StoryGapRecord {
  gapId: string;
  eventId?: string;
  gapType: StoryGapType;
  origin: 'TECHNICAL_OBSERVATION' | 'AGENT_INFERENCE';
  description: string;
  affectedSelectIds: string[];
  suggestedNextOp?: string;
  resolved: boolean;
  updatedAt: number;
}

export interface NarrativeContinuityNote {
  fromSelectId: string;
  toSelectId: string;
  dimension: 'action' | 'spatial' | 'sound' | 'emotion_narrative';
  origin: 'TECHNICAL_OBSERVATION' | 'AGENT_INFERENCE' | 'HUMAN_CONFIRMED';
  severity: 'WARNING' | 'SUGGESTION' | 'INTENTIONAL';
  code: string;
  message: string;
  intentionalBreak?: {
    allowed: boolean;
    reason: string;
    source: 'agent' | 'human';
  };
  evidenceIds: string[];
}

export interface DecisionsManifest {
  version: 'decisions-1';
  projectId: string;
  revision: string;
  libraryRevision: string;
  selectsRevision: string;
  evidenceRevision?: string;
  sourceRevision?: string;
  organizationMode: NarrativeOrganizationMode;
  events: NarrativeEvent[];
  comparisonGroups: TakeComparisonGroup[];
  relations: CandidateRelation[];
  decisions: StructuredShotDecision[];
  storyGaps: StoryGapRecord[];
  continuityChecks: NarrativeContinuityNote[];
  updatedAt: number;
}

export interface ScopedPreferenceRule {
  preferenceId: string;
  scope: PreferenceScope;
  targetId?: string;
  genre?: string;
  key: string;
  statement: string;
  active: boolean;
  origin: 'human_confirmed' | 'agent_suggested';
  confirmedByHuman: boolean;
  reason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HumanCorrectionRecord {
  correctionId: string;
  targetType: 'select' | 'decision' | 'comparison_group' | 'event' | 'relation' | 'preference';
  targetId: string;
  beforeDecision: string;
  afterDecision: string;
  scope: PreferenceScope;
  timestamp: number;
  reason?: string;
  manifestRevision: string;
  source: 'human';
  allowPreferenceSuggestion: boolean;
}

export interface PreferencesManifest {
  version: 'preferences-1';
  projectId: string;
  revision: string;
  rules: ScopedPreferenceRule[];
  corrections: HumanCorrectionRecord[];
  updatedAt: number;
}
