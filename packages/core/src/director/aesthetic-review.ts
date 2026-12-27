import { z } from 'zod';
import { id, ms } from '../intelligence/contracts.js';

export const aestheticDimensionValues = [
  'hook_strength',
  'template_cliche',
  'visual_repetition',
  'mobile_readability',
  'motion_info_value',
  'meaningless_transition',
  'rhythm_mechanical',
  'sound_naturalness',
  'intent_alignment',
] as const;

export type AestheticDimension = typeof aestheticDimensionValues[number];

export const aestheticCheckItemSchema = z.object({
  dimension: z.enum(aestheticDimensionValues),
  verdict: z.enum(['pass', 'issue', 'not_applicable', 'unverified']),
  observation: z.string().trim().min(1).max(260),
  evidenceIds: z.array(id).max(12).default([]),
  startMs: ms.optional(),
  endMs: ms.optional(),
  clipId: id.optional(),
  suggestion: z.string().trim().max(260).optional(),
}).strict().refine((c) => c.startMs === undefined || c.endMs === undefined || c.endMs > c.startMs, {
  message: 'endMs 必须大于 startMs',
});

export const aestheticReviewInputSchema = z.object({
  planId: id.optional(),
  styleId: z.string().trim().min(1).max(120).optional(),
  checks: z.array(aestheticCheckItemSchema).min(1).max(27),
  subtractionCheck: z.object({
    packagingRemovedWouldLoseInfo: z.boolean(),
    removableElements: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
    note: z.string().trim().min(1).max(260),
  }).strict(),
  technicalDecodeOnly: z.boolean().default(false),
  visualEvidenceInspected: z.boolean(),
  audioEvidenceInspected: z.boolean(),
}).strict();

export type AestheticReviewInput = z.output<typeof aestheticReviewInputSchema>;

export interface StyleGateFinding {
  ruleId: string;
  severity: 'block' | 'warn';
  message: string;
  fix: string;
  clipId?: string;
  scenePath?: string;
}

export interface AestheticReviewResult {
  passed: boolean;
  requiresRework: boolean;
  blockedReasons: string[];
  issuesToRework: Array<{
    dimension: AestheticDimension;
    startMs?: number;
    endMs?: number;
    clipId?: string;
    observation: string;
    suggestion: string;
  }>;
  styleGateFindings?: StyleGateFinding[];
  missingDimensions: AestheticDimension[];
  honestyLabel: 'actual_multimodal_checked' | 'visual_only_audio_unverified' | 'unverified_blocked';
  note: string;
}

const CORE_VISUAL_DIMENSIONS: ReadonlySet<AestheticDimension> = new Set([
  'hook_strength',
  'mobile_readability',
  'intent_alignment',
]);

/**
 * Beta 2 审美审片门禁：
 * 严禁仅凭 FFmpeg 解码通过、无黑场或自动化测试通过就宣称作品审美合格。
 */
export function evaluateAestheticReview(input: AestheticReviewInput): AestheticReviewResult {
  const blockedReasons: string[] = [];
  if (input.technicalDecodeOnly || !input.visualEvidenceInspected) {
    blockedReasons.push('未实际观看预演视觉证据，禁止标记审美审片通过（技术解码通过≠审美合格）。');
  }

  const seen = new Set(input.checks.map((c) => c.dimension));
  const missingDimensions = aestheticDimensionValues.filter((d) => !seen.has(d));

  if (input.checks.every((c) => c.verdict === 'not_applicable')) {
    blockedReasons.push('所有维度均标记为 not_applicable，未提供任何实质审片判断与证据，禁止通过审美审片。');
  }

  const passWithEvidenceCount = input.checks.filter(
    (c) => c.verdict === 'pass' && c.evidenceIds.length > 0,
  ).length;
  if (passWithEvidenceCount === 0) {
    blockedReasons.push('至少需要一个附带真实 evidenceIds 的 pass 维度，禁止在零实质通过证据下放行。');
  }

  const issuesToRework: AestheticReviewResult['issuesToRework'] = [];
  for (const c of input.checks) {
    if (c.verdict === 'unverified') {
      blockedReasons.push(`维度 ${c.dimension} 尚处于 unverified 状态，禁止通过审美审片。`);
    }
    if (c.verdict === 'not_applicable' && CORE_VISUAL_DIMENSIONS.has(c.dimension)) {
      blockedReasons.push(`核心视觉维度 ${c.dimension} 不可标记为 not_applicable，必须给出真实审片结论与证据。`);
    }
    if (c.verdict === 'pass' && c.evidenceIds.length === 0) {
      blockedReasons.push(`维度 ${c.dimension} 标记 pass 但未引用任何真实证据 ID。`);
    }
    if (c.dimension === 'sound_naturalness' && c.verdict === 'pass' && !input.audioEvidenceInspected) {
      blockedReasons.push('未实际听审或核验音频证据，禁止将 sound_naturalness 标记为 pass。');
    }
    if (c.verdict === 'issue') {
      issuesToRework.push({
        dimension: c.dimension,
        startMs: c.startMs,
        endMs: c.endMs,
        clipId: c.clipId,
        observation: c.observation,
        suggestion: c.suggestion?.trim() || '局部调整对应区间并重新预演复核。',
      });
    }
  }

  if (!input.subtractionCheck.packagingRemovedWouldLoseInfo && input.subtractionCheck.removableElements.length > 0) {
    issuesToRework.push({
      dimension: 'template_cliche',
      observation: `减法对照显示存在可删包装元素：${input.subtractionCheck.removableElements.join('、')}`,
      suggestion: '删除去掉后不损失信息的装饰性卡片/贴纸/转场，再次复核。',
    });
  }

  const passed = blockedReasons.length === 0 && issuesToRework.length === 0 && missingDimensions.length === 0;
  const hasValidSoundPassEvidence = input.checks.some(
    (c) => c.dimension === 'sound_naturalness' && c.verdict === 'pass' && c.evidenceIds.length > 0,
  );
  const honestyLabel: AestheticReviewResult['honestyLabel'] =
    !input.visualEvidenceInspected || input.technicalDecodeOnly
      ? 'unverified_blocked'
      : input.audioEvidenceInspected && hasValidSoundPassEvidence
        ? 'actual_multimodal_checked'
        : 'visual_only_audio_unverified';

  return {
    passed,
    requiresRework: issuesToRework.length > 0,
    blockedReasons,
    issuesToRework,
    missingDimensions,
    honestyLabel,
    note: passed
      ? '审美审片 9 维自查通过（仅代表本轮证据范围内无阻塞问题；最终质量仍需真人创作者盲评）。'
      : '审美审片未通过或证据不足，请针对 issuesToRework 局部返工或补齐缺失检查/证据。',
  };
}

// Beta 2 任务书指定权重（总计 100%）
export const BLIND_RUBRIC_WEIGHTS = {
  materialSelection: 20, // 素材理解与选择
  narrativeStructure: 15, // 叙事结构
  editingRhythm: 15, // 剪辑节奏
  visualAesthetic: 15, // 视觉审美
  shotContinuity: 10, // 镜头衔接
  soundDesign: 10, // 声音设计
  intentMatch: 10, // 用户需求匹配
  technicalQuality: 5, // 技术质量
} as const;

export const blindRubricScoresSchema = z.object({
  materialSelection: z.number().min(0).max(10),
  narrativeStructure: z.number().min(0).max(10),
  editingRhythm: z.number().min(0).max(10),
  visualAesthetic: z.number().min(0).max(10),
  shotContinuity: z.number().min(0).max(10),
  soundDesign: z.number().min(0).max(10),
  intentMatch: z.number().min(0).max(10),
  technicalQuality: z.number().min(0).max(10),
  evaluatorType: z.enum(['human_blind_review', 'agent_self_review']),
  blindReviewRecordId: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(500).optional(),
}).strict();

export function calculateWeightedRubricScore(
  scores: z.output<typeof blindRubricScoresSchema>,
  opts: { hasVerifiedIndependentRecord?: boolean } = {},
) {
  const weighted =
    scores.materialSelection * BLIND_RUBRIC_WEIGHTS.materialSelection +
    scores.narrativeStructure * BLIND_RUBRIC_WEIGHTS.narrativeStructure +
    scores.editingRhythm * BLIND_RUBRIC_WEIGHTS.editingRhythm +
    scores.visualAesthetic * BLIND_RUBRIC_WEIGHTS.visualAesthetic +
    scores.shotContinuity * BLIND_RUBRIC_WEIGHTS.shotContinuity +
    scores.soundDesign * BLIND_RUBRIC_WEIGHTS.soundDesign +
    scores.intentMatch * BLIND_RUBRIC_WEIGHTS.intentMatch +
    scores.technicalQuality * BLIND_RUBRIC_WEIGHTS.technicalQuality;
  const independentVerified = scores.evaluatorType === 'human_blind_review' && opts.hasVerifiedIndependentRecord === true;
  const verificationTier: 'self_reported' | 'self_declared_unverified' | 'independent_verified' =
    independentVerified
      ? 'independent_verified'
      : scores.evaluatorType === 'human_blind_review'
        ? 'self_declared_unverified'
        : 'self_reported';
  const warning =
    verificationTier === 'self_reported'
      ? '注意：此分数为 Agent 自评，不能替代真实作品盲评。'
      : verificationTier === 'self_declared_unverified'
        ? '注意：调用方仅自报 human_blind_review，缺少经独立核验的 Studio 真人盲评记录（评审员/盲测分组/渲染哈希），不能标记为真人已验证。'
        : undefined;
  return {
    scoreOutOf100: Number((weighted / 10).toFixed(2)),
    evaluatorType: scores.evaluatorType,
    verificationTier,
    isBlindHumanVerified: independentVerified,
    warning,
  };
}
