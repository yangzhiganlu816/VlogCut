import { z } from 'zod';
import { id, ms } from '../intelligence/contracts.js';

export const storyboardSourceRefSchema = z.object({
  selectId: id.optional(),
  shotId: id.optional(),
  assetId: id.optional(),
  scenePath: z.string().trim().min(1).max(240).optional(),
  inMs: ms.optional(),
  outMs: ms.optional(),
}).strict().refine((r) => Boolean(r.selectId || r.shotId || r.assetId || r.scenePath), {
  message: '每个分镜素材引用至少包含 selectId、shotId、assetId 或 scenePath 之一',
}).refine((r) => r.inMs === undefined || r.outMs === undefined || r.outMs > r.inMs, {
  message: 'outMs 必须大于 inMs',
});

export const storyboardSceneSchema = z.object({
  sceneId: id,
  startMs: ms,
  endMs: ms,
  sourceRefs: z.array(storyboardSourceRefSchema).min(1).max(12),
  visualContent: z.string().trim().min(1).max(260),
  narrativePurpose: z.string().trim().min(1).max(180),
  cameraMotion: z.string().trim().min(1).max(120).default('静态/保持原镜'),
  soundDesign: z.string().trim().min(1).max(200).default('保留原声与自然环境声'),
  narrationSubtitle: z.string().trim().max(260).default(''),
  motionRequirement: z.string().trim().max(200).default('无额外动效'),
  rationale: z.string().trim().min(1).max(260),
  status: z.enum(['planned', 'previewed', 'approved', 'skipped']).default('planned'),
  previewPath: z.string().trim().max(300).optional(),
}).strict().refine((s) => s.endMs > s.startMs, {
  message: 'endMs 必须大于 startMs',
});

export type StoryboardScene = z.output<typeof storyboardSceneSchema>;

export const storyboardInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  conceptId: id.optional(),
  userGoal: z.string().trim().min(1).max(300),
  complexity: z.enum(['simple', 'standard', 'complex']).default('standard'),
  simplified: z.boolean().default(false),
  autoAdvanceSimple: z.boolean().default(true),
  explanation: z.string().trim().max(500).default(''),
  scenes: z.array(storyboardSceneSchema).min(1).max(80).refine(
    (scenes) => new Set(scenes.map((s) => s.sceneId)).size === scenes.length,
    { message: '分镜列表中的 sceneId 必须唯一' },
  ),
}).strict();

export type StoryboardInput = z.output<typeof storyboardInputSchema>;

export interface StoryboardDocument extends StoryboardInput {
  storyboardId: string;
  revision: string;
  libraryRevision?: string;
  projectRevision?: string;
  totalDurationMs: number;
  requiresUserGate: boolean;
  warnings: string[];
  createdAt: number;
  updatedAt: number;
}

export function validateStoryboardTimeline(scenes: StoryboardScene[]): {
  totalDurationMs: number;
  warnings: string[];
} {
  const warnings: string[] = [];
  const sorted = [...scenes].sort((a, b) => a.startMs - b.startMs);
  let maxEnd = 0;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.endMs > maxEnd) maxEnd = s.endMs;
    if (i > 0) {
      const prev = sorted[i - 1];
      if (s.startMs < prev.endMs) {
        warnings.push(`分镜 ${prev.sceneId} 与 ${s.sceneId} 存在 ${prev.endMs - s.startMs}ms 时间重叠，请确认是否为刻意叠化或调整起止时间。`);
      } else if (s.startMs > prev.endMs + 250) {
        warnings.push(`分镜 ${prev.sceneId}→${s.sceneId} 之间存在 ${s.startMs - prev.endMs}ms 空隙，确认是否为刻意黑场/停顿。`);
      }
    }
    const dur = s.endMs - s.startMs;
    if (dur < 500) {
      warnings.push(`分镜 ${s.sceneId} 时长仅 ${dur}ms，手机端可能难以看清。`);
    }
    if (!s.rationale.trim()) {
      warnings.push(`分镜 ${s.sceneId} 缺少选择依据（rationale）。`);
    }
  }
  return { totalDurationMs: maxEnd, warnings };
}

export function shouldSimplifyStoryboard(complexity: StoryboardInput['complexity'], sceneCount: number): boolean {
  return complexity === 'simple' || sceneCount <= 4;
}

export const storyboardPatchSchema = z.object({
  sceneId: id,
  patch: z.object({
    startMs: ms.optional(),
    endMs: ms.optional(),
    visualContent: z.string().trim().min(1).max(260).optional(),
    narrativePurpose: z.string().trim().min(1).max(180).optional(),
    cameraMotion: z.string().trim().min(1).max(120).optional(),
    soundDesign: z.string().trim().min(1).max(200).optional(),
    narrationSubtitle: z.string().trim().max(260).optional(),
    motionRequirement: z.string().trim().max(200).optional(),
    rationale: z.string().trim().min(1).max(260).optional(),
    status: z.enum(['planned', 'previewed', 'approved', 'skipped']).optional(),
  }).strict(),
}).strict();
