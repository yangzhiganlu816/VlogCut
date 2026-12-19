import type { ShotRecord } from '../intelligence/contracts.js';
import type { DirectorStage, DirectorTask, DirectorWorkflowMode } from './director-contracts.js';

export interface TaskGraphInput {
  workflowMode?: DirectorWorkflowMode;
  assetCount: number;
  shots: ShotRecord[];
  pendingVisionCount: number;
  hasInspectReport?: boolean;
  selectsCount?: number;
  hasPlan: boolean;
  hasPreview: boolean;
  hasWatch: boolean;
  reviewRound: number;
  maxReviewRounds: number;
  openReviewIssues: number;
  isApplied: boolean;
  hasExport: boolean;
  isVerified: boolean;
  hasUserRequest?: boolean;
}

export function buildTaskGraph(input: TaskGraphInput, now = Date.now()): DirectorTask[] {
  const shotIds = input.shots.filter((s) => s.kind !== 'audio' && !s.excluded).map((s) => s.shotId);
  const pendingIds = input.shots
    .filter((s) => s.kind !== 'audio' && !s.excluded && s.status !== 'confirmed')
    .map((s) => s.shotId);

  const tasks: DirectorTask[] = [
    {
      taskId: 't_inventory',
      stage: 'INVENTORY',
      kind: 'index_library',
      goal: '扫描并增量索引工程素材与技术特征',
      status: input.assetCount > 0 && input.shots.length > 0 ? 'completed' : 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      taskId: 't_evidence',
      stage: 'SEMANTIC_REVIEW',
      kind: 'confirm_semantics',
      goal:
        pendingIds.length > 0
          ? `查看待确认镜头的视觉/音频证据并提交语义观察 (${pendingIds.length} 个待核查)`
          : '全部候选镜头已完成语义核查',
      status:
        input.shots.length === 0
          ? 'pending'
          : pendingIds.length === 0
            ? 'completed'
            : 'in_progress',
      candidates: pendingIds.slice(0, 12),
      dependsOn: ['t_inventory'],
      attempts: 0,
      updatedAt: now,
    },
  ];

  if (input.workflowMode === 'INSPECT_ONLY') {
    tasks.push({
      taskId: 't_inspect',
      stage: 'INSPECT_READY',
      kind: 'build_inspect_report',
      goal: '输出只读初检报告（素材清单、技术提示、候选源时间与未看/未听边界，不动时间轴）',
      status: input.hasInspectReport ? 'completed' : input.shots.length > 0 ? 'in_progress' : 'pending',
      candidates: shotIds.slice(0, 24),
      dependsOn: ['t_evidence'],
      attempts: 0,
      updatedAt: now,
    });
    return tasks;
  }

  if (input.workflowMode === 'SELECTS') {
    tasks.push({
      taskId: 't_selects',
      stage: 'SELECTS_READY',
      kind: 'curate_selects',
      goal: '提交并维护独立精选清单 SELECTS（多高光、最佳 Take、余量、声音保护与人工改选，不动时间轴）',
      status: (input.selectsCount ?? 0) > 0 ? 'completed' : input.shots.length > 0 ? 'in_progress' : 'pending',
      candidates: shotIds.slice(0, 24),
      dependsOn: ['t_evidence'],
      attempts: 0,
      updatedAt: now,
    });
    return tasks;
  }

  tasks.push(
    {
      taskId: 't_story',
      stage: 'STORY_DESIGN',
      kind: 'design_story',
      goal: '依据已核查素材与用户创作意图确定故事章节、选镜范围与剪辑策略',
      status: input.hasPlan ? 'completed' : pendingIds.length === 0 && shotIds.length > 0 ? 'pending' : 'pending',
      candidates: shotIds.slice(0, 24),
      dependsOn: ['t_evidence'],
      attempts: 0,
      updatedAt: now,
    },
    {
      taskId: 't_compile',
      stage: 'COMPILED',
      kind: 'compile_plan',
      goal: '编译剪辑计划为可编辑草稿并生成 480p 试看与审片证据',
      status: input.hasPreview && input.hasWatch ? 'completed' : input.hasPlan ? 'in_progress' : 'pending',
      dependsOn: ['t_story'],
      attempts: 0,
      updatedAt: now,
    },
    {
      taskId: 't_review',
      stage: 'REVIEWING',
      kind: 'review_cut',
      goal: '观看 480p 试看与切点证据，检查叙事、动作完整性、声音衔接与节奏',
      status:
        input.isApplied || (input.hasWatch && input.reviewRound > 0 && input.openReviewIssues === 0)
          ? 'completed'
          : input.hasWatch
            ? 'in_progress'
            : 'pending',
      dependsOn: ['t_compile'],
      attempts: 0,
      updatedAt: now,
    },
    {
      taskId: 't_apply',
      stage: 'APPLIED',
      kind: 'apply_plan',
      goal: '用户或代理确认草稿并通过双 ID 校验应用到正式时间轴',
      status: input.isApplied ? 'completed' : 'pending',
      dependsOn: ['t_review'],
      attempts: 0,
      updatedAt: now,
    },
    {
      taskId: 't_export',
      stage: 'VERIFIED',
      kind: 'verify_export',
      goal: '导出最终成片并执行 ffprobe 与关键帧真实质检',
      status: input.isVerified ? 'completed' : input.hasExport ? 'in_progress' : 'pending',
      dependsOn: ['t_apply'],
      attempts: 0,
      updatedAt: now,
    },
  );

  return tasks;
}

export function inferDirectorStage(input: TaskGraphInput): DirectorStage {
  if (input.workflowMode === 'INSPECT_ONLY') {
    if (input.assetCount === 0 || input.shots.length === 0) return 'INVENTORY';
    if (input.hasInspectReport) return 'INSPECT_READY';
    if (input.pendingVisionCount > 0) return 'SEMANTIC_REVIEW';
    return 'INSPECT_READY';
  }
  if (input.workflowMode === 'SELECTS') {
    if (input.assetCount === 0 || input.shots.length === 0) return 'INVENTORY';
    if ((input.selectsCount ?? 0) > 0) return 'SELECTS_READY';
    if (input.pendingVisionCount > 0) return 'SEMANTIC_REVIEW';
    return 'SELECTS_READY';
  }
  if (input.isVerified) return 'VERIFIED';
  if (input.hasExport) return 'EXPORTING';
  if (input.isApplied) return 'APPLIED';
  if (input.hasWatch) {
    if (input.openReviewIssues > 0 && input.reviewRound < input.maxReviewRounds) return 'REVISING';
    if (input.reviewRound > 0 && input.openReviewIssues === 0) return 'APPROVED';
    return 'REVIEWING';
  }
  if (input.hasPreview) return 'PREVIEW_READY';
  if (input.hasPlan) return 'COMPILED';
  if (input.assetCount === 0 || input.shots.length === 0) return 'INVENTORY';
  if (input.pendingVisionCount > 0) return 'SEMANTIC_REVIEW';
  return 'STORY_DESIGN';
}
