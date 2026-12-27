import type { ShotRecord } from '../intelligence/contracts.js';
import type { DirectorSessionState, NextActionPayload } from './director-contracts.js';

const STAGE_LABELS: Record<string, string> = {
  CREATED: '初始化任务',
  INVENTORY: '正在整理素材',
  TECHNICAL_ANALYSIS: '正在技术分析素材',
  EVIDENCE_READY: '素材证据已就绪',
  SEMANTIC_REVIEW: '正在核查镜头语义',
  INSPECT_READY: '初检报告已就绪（未动时间轴）',
  SELECTS_READY: '精选清单已就绪（未动时间轴）',
  STORY_DESIGN: '正在规划故事结构',
  SHOT_SELECTION: '正在选择镜头与区间',
  EDIT_PLANNING: '正在编制剪辑计划',
  COMPILED: '已编译为可编辑草稿',
  PREVIEW_READY: '480p 试看已就绪',
  REVIEWING: '正在审片核查',
  REVISING: '正在局部修改返工',
  APPROVED: '审片通过，待应用时间轴',
  APPLIED: '已应用到时间轴',
  EXPORTING: '正在导出成片',
  VERIFIED: '成片质检通过',
  WAITING_AGENT: '等待外部 Agent 决策',
  WAITING_USER: '等待用户确认',
  WAITING_BUDGET: '等待预算授权',
  PARTIAL: '部分完成',
  FAILED: '任务失败',
  CANCELLED: '任务已取消',
};

export interface NextActionContext {
  session: DirectorSessionState;
  shots: ShotRecord[];
  pendingShotIds: string[];
  availableEvidenceIds: string[];
  projectRevision: string;
  estimatedUsd?: number;
}

export function computeNextAction(ctx: NextActionContext): NextActionPayload {
  const { session, shots, pendingShotIds, availableEvidenceIds, projectRevision } = ctx;
  const stage = session.stage;
  const openIssues = session.reviewIssues.filter((i) => i.status === 'open');
  const activeTask =
    session.tasks.find((t) => t.status === 'in_progress') ??
    session.tasks.find((t) => t.status === 'pending') ??
    session.tasks.at(-1);

  const base: Omit<
    NextActionPayload,
    'taskId' | 'goal' | 'allowedActions' | 'nextAction' | 'paramHints' | 'candidates' | 'evidence'
  > = {
    sessionId: session.sessionId,
    stage,
    confirmedFacts: session.confirmedFacts.slice(-8),
    unresolvedQuestions: session.unresolvedQuestions.slice(-6),
    constraints: session.constraints,
    projectRevision,
    estimatedCost:
      ctx.estimatedUsd !== undefined
        ? {
            usd: ctx.estimatedUsd,
            remainingBudgetUsd:
              session.maxBudgetUsd !== undefined
                ? Math.max(0, Number((session.maxBudgetUsd - ctx.estimatedUsd).toFixed(4)))
                : undefined,
            note: '仅本地估算；外部 Agent 宿主费用由宿主自行计费',
          }
        : undefined,
    stageStatusLabel: STAGE_LABELS[stage] ?? stage,
  };

  if (stage === 'CREATED' || stage === 'INVENTORY' || stage === 'TECHNICAL_ANALYSIS') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_inventory',
      goal: '增量索引工程素材，获取镜头分段、技术质量、动作峰值与声音摘要',
      allowedActions: ['library.index', 'library.status', 'library.assets'],
      paramHints: { 'library.index': '{ projectId, wait: true }' },
      nextAction: 'library.index',
    };
  }

  if (stage === 'EVIDENCE_READY' || stage === 'SEMANTIC_REVIEW') {
    const batchCandidates = pendingShotIds.slice(0, 6);
    const isInspectOnly = session.workflowMode === 'INSPECT_ONLY';
    const isSelectsOnly = session.workflowMode === 'SELECTS';
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_evidence',
      goal: `获取待审镜头的视觉证据（contact sheet / 原帧），阅读真实画面后提交语义观察与最佳动作区间 (${pendingShotIds.length} 个待确认)`,
      candidates: batchCandidates,
      evidence: availableEvidenceIds.slice(0, 8),
      allowedActions: isInspectOnly
        ? ['evidence.observe', 'evidence.batch', 'vision.evidence', 'evidence.motion', 'evidence.ack', 'vision.submit', 'inspect.report', 'director.finish']
        : isSelectsOnly
          ? ['evidence.observe', 'evidence.batch', 'vision.evidence', 'evidence.motion', 'evidence.ack', 'vision.submit', 'shots.compare', 'selects.submit', 'selects.get', 'decisions.submit', 'decisions.get', 'events.submit', 'events.list', 'preferences.get', 'director.finish']
          : ['evidence.observe', 'evidence.batch', 'vision.evidence', 'evidence.ack', 'vision.submit', 'director.submit'],
      paramHints: {
        'evidence.observe': '{ projectId, shotId, capabilities: { image, video, audio, localFiles } }',
        'evidence.batch': '{ projectId, shotIds, tier: 1 }',
        'vision.submit': '{ projectId, taskId, shotId, description, subjects, actions, confidence, evidenceFrameIds }',
      },
      nextAction: batchCandidates.length
        ? 'evidence.batch'
        : isInspectOnly
          ? 'inspect.report'
          : isSelectsOnly
            ? 'selects.submit'
            : 'story.create',
    };
  }

  if (stage === 'INSPECT_READY') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_inspect',
      goal: '输出或核验只读初检报告（不修改时间轴），缺失未看/未听项需诚实标明',
      candidates: shots.filter((s) => !s.excluded).map((s) => s.shotId).slice(0, 12),
      evidence: availableEvidenceIds.slice(0, 8),
      allowedActions: ['inspect.report', 'evidence.batch', 'evidence.motion', 'evidence.ack', 'vision.submit', 'director.finish'],
      paramHints: {
        'inspect.report': '{ projectId }',
      },
      nextAction: 'inspect.report',
    };
  }

  if (stage === 'SELECTS_READY') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_selects',
      goal: '维护独立精选清单 SELECTS、最佳 Take 比较、事件组织与结构化决策（不改写时间轴）',
      candidates: shots.filter((s) => !s.excluded).map((s) => s.shotId).slice(0, 12),
      evidence: availableEvidenceIds.slice(0, 8),
      allowedActions: [
        'selects.get',
        'selects.submit',
        'shots.compare',
        'decisions.get',
        'decisions.submit',
        'events.list',
        'events.get',
        'events.submit',
        'sequence.validate',
        'preferences.get',
        'preferences.manage',
        'inspect.report',
        'director.finish',
      ],
      paramHints: {
        'shots.compare': '{ projectId, selectIds: [...] }',
        'decisions.submit': '{ projectId, expectedLibraryRevision, expectedSelectsRevision, comparisonGroups, relations, decisions }',
        'events.submit': '{ projectId, expectedLibraryRevision, events: [...] }',
      },
      nextAction: 'selects.get',
    };
  }

  if (stage === 'STORY_DESIGN' || stage === 'SHOT_SELECTION' || stage === 'EDIT_PLANNING') {
    const readyShots = shots.filter((s) => s.kind !== 'audio' && !s.excluded).map((s) => s.shotId);
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_story',
      goal: '根据已核查镜头、镜头关系图与最佳时刻，编写带创作意图的剪辑计划',
      candidates: readyShots.slice(0, 12),
      evidence: availableEvidenceIds.slice(0, 8),
      allowedActions: [
        'sequence.suggest',
        'shots.related',
        'audio.summary',
        'audio.design',
        'craft.analyze',
        'knowledge.concepts',
        'knowledge.direction',
        'knowledge.recommend',
        'storyboard.create',
        'storyboard.get',
        'storyboard.update',
        'storyboard.preview',
        'scene.validate',
        'scene.create_editable',
        'scene.update_overrides',
        'scene.preview_frame',
        'preferences.manage',
        'story.create',
        'director.submit',
      ],
      paramHints: {
        'knowledge.concepts': '提出至少2个实质不同的创作方案（叙事/节奏/声音/图形不同），核验反模板护栏与偏好。',
        'knowledge.direction': '先按观众目的及已确认素材比较剪法，再写方案。缺证先补，不套模板。',
        'storyboard.create': '正式剪辑前建立可编辑分镜（简单日常可 simplified:true 简化），支持 storyboard.preview 低成本预览。',
        'storyboard.update': '{ projectId, expectedRevision, patches: [{ sceneId, patch }], explanation? }',
        'storyboard.preview': '{ projectId, sceneIds?, maxPreviews? }',
        'scene.create_editable': '{ projectId, template, title, subtitle?, duration?, width?, height?, scenePath? }',
        'scene.update_overrides': '{ projectId, clipId, overrides: [{ at, text?, style?, attrs?, classAdd?, classRemove?, hidden?, visible?, transform?, fade?, t? }] }',
        'scene.preview_frame': '{ projectId, scenePath|clipId, timeSec, width?, height?, overrides? }',
        'story.create':
          '{ projectId, brief, chapters: [{ id, name, sequence|shotIds, intent?, overrides? }], explanation }',
      },
      nextAction: 'story.create',
    };
  }

  if (stage === 'COMPILED') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_compile',
      goal: '生成 480p 低延迟试看并准备审片视觉/切点/声音证据',
      candidates: session.activePlanId ? [session.activePlanId] : undefined,
      allowedActions: ['review.prepare', 'roughcut.preview', 'qa.inspect'],
      paramHints: {
        'review.prepare': '{ projectId, planId }',
      },
      nextAction: 'review.prepare',
    };
  }

  if (stage === 'PREVIEW_READY' || stage === 'REVIEWING') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_review',
      goal: '查看 480p 试看拼图、切点前后原帧及声音摘要，检查开场兑现、重复包装、手机可读性与声音连贯，再记录实际发现',
      evidence: session.watchFile ? [session.watchFile, ...availableEvidenceIds.slice(0, 6)] : availableEvidenceIds.slice(0, 6),
      allowedActions: [
        'review.watch',
        'review.contact_sheet',
        'review.inspect_cut',
        'review.inspect_frame',
        'review.inspect_audio',
        'review.aesthetic',
        'review.rubric',
        'scene.preview_frame',
        'storyboard.get',
        'preferences.manage',
        'audio.design',
        'craft.analyze',
        'review.submit',
        'review.finish',
      ],
      paramHints: {
        'review.contact_sheet': '{ projectId, planId, grid: 4 }',
        'review.aesthetic': '{ projectId, planId?, checks: [...], subtractionCheck: {...}, technicalDecodeOnly: false, visualEvidenceInspected: true, audioEvidenceInspected }',
        'review.rubric': '{ materialSelection, narrativeStructure, editingRhythm, visualAesthetic, shotContinuity, soundDesign, intentMatch, technicalQuality, evaluatorType }',
        'review.submit': '{ projectId, sessionId?, issues: [...], passed?: boolean }',
      },
      nextAction: 'review.contact_sheet',
    };
  }

  if (stage === 'REVISING') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_revise',
      goal: `局部修改未解决的审片问题 (${openIssues.length} 项)，避免推翻未受影响区间`,
      candidates: openIssues.slice(0, 5).map((i) => i.issueId),
      evidence: openIssues.flatMap((i) => i.evidenceIds).slice(0, 8),
      allowedActions: [
        'review.revise',
        'edit.replace_range',
        'edit.replace_shot',
        'edit.retime',
        'edit.audio_only',
        'edit.rewrite_chapter',
        'scene.update_overrides',
        'scene.preview_frame',
        'scene.validate',
        'storyboard.update',
        'storyboard.preview',
        'craft.analyze',
        'audio.design',
        'review.aesthetic',
        'preferences.manage',
        'review.compare',
      ],
      paramHints: {
        'review.revise': '{ projectId, planId, issueIds, patch }',
      },
      nextAction: 'review.revise',
    };
  }

  if (stage === 'APPROVED') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_apply',
      goal: '将审片通过的草稿通过 expectedRevision + previewId 双 ID 校验应用到正式时间轴',
      candidates: session.activePlanId ? [session.activePlanId] : undefined,
      allowedActions: ['roughcut.preview', 'roughcut.apply'],
      paramHints: {
        'roughcut.apply': `{ projectId, planId: "${session.activePlanId ?? ''}", expectedRevision: "${projectRevision}", previewId: "${session.previewId ?? ''}" }`,
      },
      nextAction: 'roughcut.apply',
    };
  }

  if (stage === 'APPLIED') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_export',
      goal: '工程已更新；导出成片并通过 qa.inspect(output) 进行真实解码与切点抽帧检查',
      allowedActions: ['vlog_render_video', 'qa.inspect', 'export.otio', 'edit.replace_range'],
      paramHints: {
        vlog_render_video: '{ projectId, outputPath }',
      },
      nextAction: 'vlog_render_video',
    };
  }

  if (stage === 'EXPORTING') {
    return {
      ...base,
      taskId: activeTask?.taskId ?? 't_export',
      goal: '检查已导出成片的音视频流完整性、响度与多点抽帧画面',
      candidates: session.exportFile ? [session.exportFile] : undefined,
      allowedActions: ['qa.inspect', 'review.inspect_frame', 'director.finish'],
      paramHints: {
        'qa.inspect': `{ projectId, output: "${session.exportFile ?? 'exports/final.mp4'}" }`,
      },
      nextAction: 'qa.inspect',
    };
  }

  return {
    ...base,
    taskId: 't_done',
    goal: stage === 'VERIFIED' ? '全流程已完成并验证通过，可继续局部微调或结束会话' : `当前状态：${stage}`,
    allowedActions:
      stage === 'VERIFIED'
        ? ['edit.replace_range', 'qa.inspect', 'export.otio', 'review.rubric', 'preferences.manage', 'director.finish']
        : ['edit.replace_range', 'qa.inspect', 'export.otio', 'preferences.manage', 'director.finish'],
    nextAction: 'director.finish',
  };
}
