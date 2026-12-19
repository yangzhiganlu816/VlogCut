import { z } from 'zod';
export { brief, id, ms, ratio } from '../intelligence/contracts.js';

export const reviewCategoryValues = [
  'STORY',
  'PACING',
  'SHOT_SELECTION',
  'CONTINUITY',
  'ACTION',
  'COMPOSITION',
  'COLOR',
  'AUDIO',
  'MUSIC',
  'SUBTITLE',
  'TRANSITION',
  'TECHNICAL',
  'STYLE',
  'USER_REQUIREMENT',
] as const;

export const reviewIssueInput = z
  .object({
    issueId: z.string().min(1).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    category: z.enum(reviewCategoryValues),
    severity: z.enum(['ERROR', 'WARNING', 'SUGGESTION', 'INTENTIONAL', 'UNVERIFIED']),
    observation: z.string().min(1),
    evidenceIds: z.array(z.string().min(1)).default([]),
    suggestedFix: z.string().default(''),
    confidence: z.number().min(0).max(1).default(0.8),
    status: z.enum(['open', 'resolved', 'ignored', 'intentional']).default('open'),
  })
  .strict();
