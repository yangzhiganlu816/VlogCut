import { z } from 'zod';
import { id } from '../intelligence/contracts.js';

// 反模板护栏：禁止默认套用固定绿科技风/渐变/卡片/PPT/机械贴纸/逐句配图
export const CLICHE_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp; warning: string }> = [
  { id: 'green_tech', pattern: /绿色科技|黑绿霓虹|matrix\s*green|#00ff[0-9a-f]{2}|neon\s*green/i, warning: '避免默认绿色科技风，应根据真实素材色调与受众选择克制配色。' },
  { id: 'gradient_bg', pattern: /紫蓝渐变|霓虹渐变|炫彩渐变|forced\s*gradient/i, warning: '避免无信息价值的渐变背景，优先用实拍底图或中性留白。' },
  { id: 'card_spam', pattern: /卡片堆砌|满屏卡片|固定侧栏|card\s*spam/i, warning: '避免固定侧栏与卡片堆砌，手机端优先保留主体画面与呼吸空间。' },
  { id: 'ppt_anim', pattern: /ppt\s*式|翻页动画|逐字弹跳|模板转场/i, warning: '避免 PPT 式翻页与机械弹跳动画，动效须服务于信息关系或动作衔接。' },
  { id: 'sticker_spam', pattern: /机械贴纸|逐句贴纸|逐句配图|满屏花字/i, warning: '避免机械贴纸与逐句配图，只在实拍无法解释处做克制补充。' },
  { id: 'fake_tts', pattern: /默认机械\s*tts|robo\s*tts/i, warning: '不得将机械 TTS 旁白视为默认高质量交付；无旁白时优先保留真实原声。' },
];

export const conceptOptionSchema = z.object({
  conceptId: id,
  title: z.string().trim().min(1).max(80),
  purposeFit: z.string().trim().min(1).max(200),
  narrativeStructure: z.string().trim().min(1).max(200),
  pacingDirection: z.enum(['calm', 'natural', 'measured', 'brisk', 'dynamic']),
  visualStyle: z.string().trim().min(1).max(200),
  graphicsPolicy: z.enum(['none', 'minimal_labels', 'selective_diagram', 'openfilm_mixed']),
  audioDirection: z.enum(['original_only', 'dialogue_first', 'ambience_bridge', 'voiceover_led', 'authorized_music']),
  needsAnimation: z.boolean().default(false),
  needsScreenRecording: z.boolean().default(false),
  needsSubtitles: z.boolean().default(true),
  needsVoiceover: z.boolean().default(false),
  avoidList: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  evidenceIds: z.array(id).min(1).max(16),
  tradeoffs: z.string().trim().min(1).max(240),
  justificationForGraphics: z.string().trim().max(200).optional(),
}).strict();

export type ConceptOption = z.output<typeof conceptOptionSchema>;

const conceptCompareBaseSchema = z.object({
  userGoal: z.string().trim().min(1).max(300),
  audience: z.string().trim().min(1).max(120).optional(),
  platform: z.enum(['bilibili', 'douyin', 'youtube', 'xiaohongshu', 'general']).default('general'),
  concepts: z.array(conceptOptionSchema).min(2).max(5),
  selectedConceptId: id,
  selectionReason: z.string().trim().min(1).max(260),
  styleId: id.optional(),
  rejectedTechniques: z.array(z.string().trim().min(1)).max(24).default([]),
  hasAuthorizedMusic: z.boolean().default(false),
  activePreferences: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
}).strict();

export const conceptCompareInputSchema = Object.assign(
  conceptCompareBaseSchema.superRefine((v, ctx) => {
    const seen = new Set<string>();
    for (const c of v.concepts) {
      if (seen.has(c.conceptId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['concepts'],
          message: `存在重复的 conceptId: ${c.conceptId}`,
        });
      }
      seen.add(c.conceptId);
    }
    if (!seen.has(v.selectedConceptId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['selectedConceptId'],
        message: `selectedConceptId 不在候选方案列表中: ${v.selectedConceptId}`,
      });
    }
  }),
  { shape: conceptCompareBaseSchema.shape },
);

export type ConceptCompareInput = z.output<typeof conceptCompareInputSchema>;

export interface ConceptComparisonResult {
  advisoryOnly: true;
  selectedConceptId: string;
  selectedTitle: string;
  distinctnessCheck: {
    passed: boolean;
    differingDimensions: string[];
    warnings: string[];
  };
  antiTemplateWarnings: Array<{ conceptId: string; ruleId: string; warning: string }>;
  constraintIssues: string[];
  preferenceAlignmentNotes: string[];
  discardedConcepts: Array<{ conceptId: string; title: string; tradeoffs: string }>;
  next: string;
}

/**
 * 纯校验与结构化对比：不靠关键词伪造审美理解。
 * 外部 Agent 提出至少两个有实质差异的创作方案，本地核验差异度、反模板护栏、偏好与证据引用。
 */
export function evaluateCreativeConcepts(input: ConceptCompareInput): ConceptComparisonResult {
  if (!Array.isArray(input.concepts) || input.concepts.length < 2) {
    throw new Error('至少需要 2 个候选方案进行对比');
  }
  const seenConceptIds = new Set<string>();
  for (const c of input.concepts) {
    if (seenConceptIds.has(c.conceptId)) {
      throw new Error(`存在重复的 conceptId: ${c.conceptId}`);
    }
    seenConceptIds.add(c.conceptId);
  }
  const selected = input.concepts.find((c) => c.conceptId === input.selectedConceptId);
  if (!selected) {
    throw new Error(`selectedConceptId 不在候选方案列表中: ${input.selectedConceptId}`);
  }

  const differing = new Set<string>();
  const distinctWarnings: string[] = [];
  for (const other of input.concepts) {
    if (other.conceptId === selected.conceptId) continue;
    const diffs: string[] = [];
    if (other.narrativeStructure !== selected.narrativeStructure) diffs.push('narrativeStructure');
    if (other.pacingDirection !== selected.pacingDirection) diffs.push('pacingDirection');
    if (other.graphicsPolicy !== selected.graphicsPolicy) diffs.push('graphicsPolicy');
    if (other.audioDirection !== selected.audioDirection) diffs.push('audioDirection');
    if (other.visualStyle !== selected.visualStyle) diffs.push('visualStyle');
    if (other.needsAnimation !== selected.needsAnimation) diffs.push('needsAnimation');
    if (other.needsVoiceover !== selected.needsVoiceover) diffs.push('needsVoiceover');
    for (const d of diffs) differing.add(d);

    const structuralDiffs = diffs.filter((d) => d !== 'visualStyle');
    if (structuralDiffs.length === 0) {
      distinctWarnings.push(
        `方案 "${other.conceptId}" 与主选 "${selected.conceptId}" 仅视觉描述不同，缺少叙事/节奏/声音/图形策略的实质区分（避免假对比）。`,
      );
    }
  }

  const antiTemplateWarnings: ConceptComparisonResult['antiTemplateWarnings'] = [];
  for (const c of input.concepts) {
    const blob = `${c.title} ${c.purposeFit} ${c.visualStyle} ${c.narrativeStructure} ${c.tradeoffs} ${c.justificationForGraphics ?? ''}`;
    for (const rule of CLICHE_PATTERNS) {
      if (rule.pattern.test(blob)) {
        antiTemplateWarnings.push({ conceptId: c.conceptId, ruleId: rule.id, warning: rule.warning });
      }
    }
  }

  const constraintIssues: string[] = [];
  if (selected.audioDirection === 'authorized_music' && !input.hasAuthorizedMusic) {
    constraintIssues.push('主选方案标记为 authorized_music，但当前工程无用户授权配乐；应改为原声/对白/环境声桥，禁止合成 BGM。');
  }
  if (
    (selected.needsAnimation || selected.graphicsPolicy === 'selective_diagram' || selected.graphicsPolicy === 'openfilm_mixed') &&
    !selected.justificationForGraphics?.trim()
  ) {
    constraintIssues.push('主选方案启用了动画/图解，但未说明“实拍为何无法解释该信息”（justificationForGraphics）。');
  }
  if (selected.needsVoiceover) {
    constraintIssues.push('提示：主选方案使用旁白（voiceover），请确认有真人/授权录音，不要默认使用机械 TTS。');
  }

  const rejectedLower = input.rejectedTechniques.map((t) => t.toLowerCase());
  const selectedBlob = `${selected.visualStyle} ${selected.graphicsPolicy} ${selected.audioDirection} ${selected.pacingDirection}`.toLowerCase();
  for (const rej of rejectedLower) {
    if (rej && selectedBlob.includes(rej)) {
      constraintIssues.push(`主选方案可能触碰用户已拒绝手法：${rej}`);
    }
  }

  const preferenceAlignmentNotes = input.activePreferences.length
    ? [`已携带 ${input.activePreferences.length} 条明确偏好，请在最终成片审片阶段逐条核对。`]
    : ['当前无额外已确认偏好；按用户本次自然需求与真实素材判断。'];

  return {
    advisoryOnly: true,
    selectedConceptId: selected.conceptId,
    selectedTitle: selected.title,
    distinctnessCheck: {
      passed: distinctWarnings.length === 0 && differing.size >= 2,
      differingDimensions: [...differing],
      warnings: distinctWarnings,
    },
    antiTemplateWarnings,
    constraintIssues,
    preferenceAlignmentNotes,
    discardedConcepts: input.concepts
      .filter((c) => c.conceptId !== selected.conceptId)
      .map((c) => ({ conceptId: c.conceptId, title: c.title, tradeoffs: c.tradeoffs })),
    next: '将主选与舍弃理由写入 storyboard.create 或 story.create 的 explanation，确保每项视觉/声音决策都能回溯到真实源证据。',
  };
}
