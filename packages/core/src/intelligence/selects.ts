import { z } from 'zod';
import { id, ms, range } from './contracts.js';

export const selectTakeRoleSchema = z.enum([
  'best',
  'alternative',
  'highlight',
  'broll',
  'ambience',
  'dialogue',
  'reject',
]);
export type SelectTakeRole = z.infer<typeof selectTakeRoleSchema>;

export const humanSelectDecisionSchema = z.enum(['keep', 'exclude', 'unset']);
export type HumanSelectDecision = z.infer<typeof humanSelectDecisionSchema>;
/** How much of a SELECTS range was actually supported by confirmed visual evidence. */
export type VisualInspectionMode =
  | 'continuous'
  | 'frame_sequence'
  | 'sampled_contact_sheet'
  | 'point_frames'
  | 'none'
  | 'not_applicable';

export const selectItemInputSchema = z
  .object({
    selectId: id.optional(),
    assetId: id,
    sourceHash: z.string().min(8).max(128).optional(),
    shotId: id.optional(),
    startMs: ms,
    endMs: ms,
    padBeforeMs: ms.default(0),
    padAfterMs: ms.default(0),
    takeGroupId: id.optional(),
    takeRole: selectTakeRoleSchema.default('highlight'),
    takeRank: z.number().int().min(1).max(100).optional(),
    eventGroup: z.string().trim().min(1).max(80).optional(),
    eventOrder: z.number().int().nonnegative().optional(),
    protectDialogue: z.boolean().default(false),
    protectAmbience: z.boolean().default(false),
    protectedRanges: z.array(range).optional(),
    evidenceIds: z.array(id).default([]),
    semanticNote: z.string().trim().max(400).optional(),
    aestheticNote: z.string().trim().max(400).optional(),
    verified: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.endMs > v.startMs, '精选区间 endMs 必须大于 startMs');

export type SelectItemInput = z.infer<typeof selectItemInputSchema>;

export const selectsSubmitInputSchema = z
  .object({
    items: z.array(selectItemInputSchema).min(1).max(100),
    expectedLibraryRevision: z.string().min(1).max(120),
    expectedSelectsRevision: z.string().min(1).max(120).optional(),
    idempotencyKey: z.string().min(1).max(120).optional(),
    replace: z.boolean().default(false),
    capabilities: z
      .object({
        visual: z.boolean().optional(),
        audio: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type SelectsSubmitInput = z.infer<typeof selectsSubmitInputSchema>;

export const selectsHumanUpdateInputSchema = z
  .object({
    selectId: id,
    expectedSelectsRevision: z.string().min(1).max(120),
    humanDecision: humanSelectDecisionSchema.optional(),
    humanNote: z.string().trim().max(300).optional(),
    eventGroup: z.string().trim().min(1).max(80).optional(),
    startMs: ms.optional(),
    endMs: ms.optional(),
    padBeforeMs: ms.optional(),
    padAfterMs: ms.optional(),
    protectDialogue: z.boolean().optional(),
    protectAmbience: z.boolean().optional(),
    mustInclude: z.boolean().optional(),
    unlock: z.boolean().default(false),
  })
  .strict();

export type SelectsHumanUpdateInput = z.infer<typeof selectsHumanUpdateInputSchema>;

export interface SelectItem {
  selectId: string;
  assetId: string;
  sourceHash: string;
  sourcePath: string;
  shotId?: string;
  startMs: number;
  endMs: number;
  padBeforeMs: number;
  padAfterMs: number;
  paddedStartMs: number;
  paddedEndMs: number;
  availableHeadMs: number;
  availableTailMs: number;
  takeGroupId?: string;
  takeRole: SelectTakeRole;
  takeRank?: number;
  eventGroup: string;
  eventOrder: number;
  protectDialogue: boolean;
  protectAmbience: boolean;
  /** AI-supplied explicit protections; dialogue/ambience ranges are always rebuilt from the current range. */
  explicitProtectedRanges?: Array<{ startMs: number; endMs: number }>;
  /**
   * Legacy pre-separation records only stored combined protectedRanges; the
   * surviving overlapping subset is kept for compatibility and never treated
   * as explicit human protection.
   */
  legacyProtectedRanges?: Array<{ startMs: number; endMs: number }>;
  /**
   * Complete original legacy mixed protectedRanges candidates, preserved
   * losslessly so ranges outside the current padded window can be reviewed or
   * recovered later. Never treated as explicit human protection.
   */
  legacyProtectedCandidates?: Array<{ startMs: number; endMs: number }>;
  /** Human-readable note when legacy protectedRanges sources are ambiguous. */
  protectionAmbiguity?: string;
  protectedRanges: Array<{ startMs: number; endMs: number }>;
  dialogueOverlapCount: number;
  evidenceIds: string[];
  semanticNote?: string;
  aestheticNote?: string;
  visualVerified: boolean | 'not_applicable';
  audioVerified: boolean | 'not_applicable';
  aestheticVerified: boolean;
  /**
   * VERIFIED: the whole requested range is supported by confirmed evidence for
   * every required modality. SAMPLED: some real visual evidence was confirmed
   * inside the range, but it is only sampled/partial and must not be presented
   * as having watched the whole action. UNVERIFIED: no usable confirmation.
   */
  verificationState: 'VERIFIED' | 'SAMPLED' | 'UNVERIFIED';
  visualInspectionMode?: VisualInspectionMode;
  /** Fraction of [startMs,endMs] covered by confirmed continuous visual evidence. */
  visualCoverageRatio?: number;
  /** Confirmed discrete visual frames (contact-sheet samples / single frames) inside the range. */
  visualSampledFrames?: number;
  /** Fraction of [startMs,endMs] covered by confirmed audio_snippet evidence. */
  audioCoverageRatio?: number;
  samplingNotice?: string;
  /** Capabilities declared at submission time; reused when re-validating evidence on read. */
  evidencePolicy?: { visual: boolean; audio?: boolean };
  unverifiedReasons: string[];
  technicalAdvisories: string[];
  humanDecision: HumanSelectDecision;
  humanLocked: boolean;
  mustInclude?: boolean;
  humanNote?: string;
  humanUpdatedAt?: number;
  stale?: boolean;
  validity?: 'valid' | 'invalidated_source_changed';
  createdAt: number;
  updatedAt: number;
}

export interface SelectsManifest {
  version: 'selects-1';
  projectId: string;
  revision: string;
  libraryRevision: string;
  manifestRevision: string;
  evidenceRevision?: string;
  sourceRevision?: string;
  items: SelectItem[];
  /**
   * Internal binding between evidence-derived notes and the source file /
   * confirmation version at the time they were submitted. Kept out of public
   * selects responses; used to invalidate notes after unobserved source edits.
   */
  noteBindings?: Record<string, SelectNoteBinding>;
  updatedAt: number;
}

export interface SelectNoteBinding {
  noteHash: string;
  sourceHash: string;
  startMs: number;
  endMs: number;
  sourceSize: number;
  sourceMtimeMs: number;
  sourceCtimeMs: number;
}
