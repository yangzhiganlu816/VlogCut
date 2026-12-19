import { z } from 'zod';
import {
  actionTripletSchema,
  compareShots,
  editingIntent,
  evidenceAckSchema,
  findRelatedShots,
  id,
  ms,
  ratio,
  shotIntentPlan,
  styleSettings,
  suggestNextShots,
  summarizeProjectAudio,
  validateShotSequence,
  type PartialEditOpType,
} from '@vlogcut/core/intelligence';
import {
  analyzeMusicStructure,
  assessAmbienceContinuity,
  suggestCutCandidates,
  rankUsableRanges,
} from '@vlogcut/media';
import { reviewIssueInput } from '@vlogcut/core/director';
import { op, page, paging } from './operations.js';
import {
  cancelDirector,
  finishDirector,
  getDirectorNext,
  getDirectorStatus,
  resumeDirector,
  startDirector,
  submitDirectorStep,
} from './director-runtime.js';
import {
  acknowledgeEvidence,
  batchShotEvidence,
  generateCutEvidence,
  generateMotionEvidence,
  listEvidenceLedger,
} from './evidence.js';
import { cancelPartialPreview, getTimelineRangeContext, previewOrApplyPartialEdit } from './partial.js';
import {
  compareReviewVersions,
  finishReview,
  getReviewContactSheet,
  getReviewWatch,
  inspectReviewAudio,
  inspectReviewCut,
  inspectReviewFrame,
  prepareReview,
  reviseFromReview,
  submitReviewFindings,
} from './review.js';
import { getKnowledge, recommendKnowledge, searchKnowledge } from './knowledge.js';
import { assetFor, currentSource, manifest, readShots, shotFor, transcripts } from './library.js';
import { project } from './plans.js';
import {
  extractAuthorizedProjectsStyle,
  getStyleDna,
  importStyleDna,
  rejectTechniqueInStyle,
  setStyleLearningEnabled,
} from './styles.js';
import {
  buildInspectReport,
  getSelectsManifest,
  submitSelectsBatch,
} from './selects.js';
import {
  compareSelectCandidates,
  getDecisionsManifest,
  getEventDetail,
  getPreferences,
  listEvents,
  submitDecisionsBatch,
  submitEventsBatch,
  suggestPreferences,
  validateSelectsSequence,
} from './decisions.js';
import {
  decisionsSubmitBaseSchema,
  eventsSubmitInputSchema,
  narrativeOrganizationModeSchema,
  preferenceSuggestInputSchema,
  selectsSubmitInputSchema,
} from '@vlogcut/core/intelligence';

import { inputCapabilities, observe, observeInput } from './observe.js';

import { observationInput, submitObservation, listObservations } from './observations.js';
let registered = false;

export function registerV3Operations() {
  if (registered) return;
  registered = true;

  // 1. Agent Director Runtime
  op(
    'director.start',
    false,
    'Start an external-agent Director session with brief, workflowMode (FULL/INSPECT_ONLY/SELECTS), and optional indexing.',
    {
      brief: z.record(z.unknown()),
      workflowMode: z.enum(['FULL', 'INSPECT_ONLY', 'SELECTS']).default('FULL'),
      actor: z.string().min(1).max(64).default('external-agent'),
      maxReviewRounds: z.number().int().min(1).max(6).default(3),
      maxBudgetUsd: z.number().nonnegative().optional(),
      maxTokens: z.number().int().positive().optional(),
      constraints: z.array(z.string().min(1)).default([]),
      autoIndex: z.boolean().default(true),
    },
    (v, a) => startDirector(v, a),
  );
  op(
    'director.status',
    true,
    'Get current Director session stage, tasks, open issues, and next action.',
    { sessionId: id.optional() },
    (v, a) => getDirectorStatus(v, a.sessionId),
  );
  op(
    'director.next',
    true,
    'Get minimal next task payload, candidates, evidence refs, and constraints.',
    { sessionId: id.optional(), actor: z.string().optional(), capabilities: inputCapabilities.optional() },
    (v, a) => {
      const next = getDirectorNext(v, a.sessionId, a.actor);
      if (!a.capabilities || next.nextAction !== 'evidence.batch' || !next.candidates?.length) return next;
      return { ...next, nextAction: 'evidence.observe', goal: '按当前宿主能力核查素材，未观察的模态保持未知',
        suggestedCall: { op: 'evidence.observe', args: { projectId: v.id, shotId: next.candidates[0], capabilities: a.capabilities } } };
    },
  );
  op(
    'director.submit',
    false,
    'Idempotently submit Director task output and advance workflow stage.',
    {
      sessionId: id,
      taskId: id.optional(),
      idempotencyKey: z.string().min(1).max(120).optional(),
      stage: z.string().optional(),
      action: z.enum([
        'confirm_inventory',
        'submit_vision',
        'complete_inspect',
        'submit_selects',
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
    },
    (v, a) => submitDirectorStep(v, a),
  );
  op(
    'director.resume',
    true,
    'Resume an existing Director session from any external Agent or restart.',
    { sessionId: id.optional(), actor: z.string().optional() },
    (v, a) => resumeDirector(v, a.sessionId, a.actor),
  );
  op(
    'director.cancel',
    false,
    'Cancel an active Director session without modifying project media.',
    { sessionId: id.optional(), reason: z.string().optional() },
    (v, a) => cancelDirector(v, a.sessionId, a.reason),
  );
  op(
    'director.finish',
    false,
    'Finalize Director session summary and ledger count.',
    { sessionId: id.optional() },
    (v, a) => finishDirector(v, a.sessionId),
  );

  op('observations.submit', false, 'Record an Agent observation from one confirmed source artifact; separate inference, unknowns and editing advice. Points omit endMs.', observationInput.shape, submitObservation);
  op('observations.list', true, 'Read the source-time observation timeline for one shot. Invalidated notes are redacted.',
    {shotId:id,offset:ms.default(0),limit:z.number().int().min(1).max(30).default(10)}, listObservations);
  // 2. Editing Evidence Engine
  op('evidence.observe', true,
    'Route one shot to actual host inputs: local video/audio files, inline images, or indirect text. Source ms. Follow nextStartMs until null. Never auto-confirms.',
    observeInput.shape, observe);
  op(
    'evidence.batch',
    true,
    'Batch fetch tier-1 contact sheets or tier-2 source frames for multiple shots.',
    {
      shotIds: z.array(id).min(1).max(8),
      tier: z.union([z.literal(1), z.literal(2)]).default(1),
      model: id.default('external'),
      reason: z.string().optional(),
    },
    (v, a) => batchShotEvidence(v, a.shotIds, a),
  );
  op(
    'evidence.cut',
    true,
    'Inspect cut boundary with 6-frame sheet (-1s/-0.25s/OUT | IN/+0.25s/+1s) and audio continuity.',
    {
      leftShotId: id,
      rightShotId: id,
      leftOutMs: ms.optional(),
      rightInMs: ms.optional(),
    },
    (v, a) => generateCutEvidence(v, a.leftShotId, a.rightShotId, a),
  );
  op(
    'evidence.motion',
    true,
    'Get 8/12/24fps sequence sheet, 1-5s motion AV clip, source-res ROI crop, or audio snippet.',
    {
      shotId: id,
      mode: z.enum(['frame_sequence', 'motion_clip', 'roi_frame', 'audio_snippet']).default('frame_sequence'),
      startMs: ms.optional(),
      endMs: ms.optional(),
      fps: z.union([z.literal(8), z.literal(12), z.literal(24)]).default(8),
      timeMs: ms.optional(),
      roi: z
        .object({ x: ratio, y: ratio, w: ratio, h: ratio })
        .strict()
        .optional(),
    },
    (v, a) => generateMotionEvidence(v, a.shotId, a.mode, a),
  );
  op(
    'evidence.ack',
    false,
    'Confirm which evidence items and time ranges were actually inspected by the Agent.',
    { acks: z.array(evidenceAckSchema).min(1).max(20) },
    (v, a) => acknowledgeEvidence(v, a.acks),
  );
  op(
    'evidence.ledger',
    true,
    'List tracked evidence delivery and confirmation states.',
    { shotId: id.optional(), ...paging },
    (v, a) => page(listEvidenceLedger(v, a.shotId), a, 'evidence'),
  );

  // 3. Best Moment Engine & Action Triplets
  op(
    'shots.moments',
    true,
    'Inspect multi-candidate moment ranges (stable, motion, action, audio, opening, closing) and cut points.',
    { shotId: id, intent: editingIntent.optional() },
    (v, a) => {
      const s = shotFor(v, a.shotId);
      return {
        shotId: s.shotId,
        durationMs: s.durationMs,
        rankedMoments: rankUsableRanges(s, a.intent),
        bestStableRange: s.bestStableRange,
        bestMotionRange: s.bestMotionRange,
        bestActionRange: s.bestActionRange,
        bestAudioRange: s.bestAudioRange,
        bestOpeningRange: s.bestOpeningRange,
        bestClosingRange: s.bestClosingRange,
        actionTriplets: s.actionTriplets ?? [],
        cutCandidates: s.quality ? suggestCutCandidates(s.quality, s.startMs, s.endMs) : [],
      };
    },
  );
  op(
    'shots.action_triplet',
    false,
    'Persist Agent-confirmed SETUP/ACTION/REACTION triplet and protected action range on a shot.',
    actionTripletSchema.shape,
    (v, a) =>
      v.lock(async () => {
        const s = shotFor(v, a.shotId);
        const prot = a.protectedRange ?? a.actionRange;
        if (prot[0] < s.startMs || prot[1] > s.endMs || prot[1] <= prot[0]) {
          throw Error('保护区间超出镜头范围');
        }
        const map = v.get<Record<string, (typeof a)[]>>('action-triplets', {});
        const existing = (map[a.shotId] ?? []).filter((t) => t.action !== a.action);
        map[a.shotId] = [...existing, a];
        v.put('action-triplets', map);
        return { shotId: a.shotId, triplets: map[a.shotId] };
      }),
  );

  // 4. Shot Relationship Graph
  op(
    'shots.related',
    true,
    'Find related shots via indexed shot relationship graph (action, scale, direction, color, audio bridge).',
    {
      shotId: id,
      relation: z
        .enum([
          'SAME_EVENT',
          'BEFORE_AFTER',
          'SAME_SUBJECT',
          'ESTABLISH_DETAIL',
          'ACTION_REACTION',
          'MATCH_ACTION',
          'MATCH_DIRECTION',
          'MATCH_COMPOSITION',
          'MATCH_COLOR',
          'AUDIO_BRIDGE',
          'CONTRAST',
          'DUPLICATE',
          'CONTINUITY_RISK',
        ])
        .optional(),
      limit: z.number().int().min(1).max(20).default(8),
    },
    (v, a) =>
      findRelatedShots(readShots(v), a.shotId, { relation: a.relation, limit: a.limit }).map((r) => ({
        shotId: r.shotId,
        score: r.score,
        relations: r.relations.map((e) => ({
          relation: e.relation,
          weight: e.weight,
          confirmedByAgent: e.confirmedByAgent,
          reasons: e.reasons,
          risks: e.risks,
        })),
        durationMs: r.shot.durationMs,
        scene: r.shot.scene,
        shotScale: r.shot.shotScale,
      })),
  );
  op(
    'shots.neighbors',
    true,
    'Get chronological and same-asset neighboring shots around a given shotId.',
    { shotId: id, radius: z.number().int().min(1).max(10).default(3) },
    (v, a) => {
      const ordered = readShots(v)
        .filter((s) => s.kind !== 'audio' && !s.excluded)
        .sort((x, y) => x.captureTime.localeCompare(y.captureTime) || x.startMs - y.startMs);
      const idx = ordered.findIndex((s) => s.shotId === a.shotId);
      if (idx < 0) throw Error('镜头不存在：' + a.shotId);
      return {
        shotId: a.shotId,
        before: ordered.slice(Math.max(0, idx - a.radius), idx).map((s) => ({
          shotId: s.shotId,
          assetId: s.assetId,
          durationMs: s.durationMs,
          scene: s.scene,
        })),
        after: ordered.slice(idx + 1, idx + 1 + a.radius).map((s) => ({
          shotId: s.shotId,
          assetId: s.assetId,
          durationMs: s.durationMs,
          scene: s.scene,
        })),
      };
    },
  );
  op(
    'shots.compare',
    true,
    'Compare multiple candidate shots or SELECTS items side-by-side on source ranges, alignments, technical hints, evidence gaps, and human decisions.',
    {
      shotIds: z.array(id).min(2).max(8).optional(),
      selectIds: z.array(id).min(2).max(12).optional(),
      comparisonGroupId: id.optional(),
      autoGroups: z.boolean().optional(),
      offset: ms.optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
    (v, a) => {
      if (a.shotIds) return compareShots(readShots(v), a.shotIds);
      return compareSelectCandidates(v, a);
    },
  );
  op(
    'sequence.suggest',
    true,
    'Suggest next candidate shots after/before an anchor shot with editing intent.',
    {
      afterShotId: id.optional(),
      beforeShotId: id.optional(),
      intent: z.string().optional(),
      excludeShotIds: z.array(id).optional(),
      limit: z.number().int().min(1).max(15).default(5),
    },
    (v, a) => suggestNextShots(readShots(v), a),
  );
  op(
    'sequence.validate',
    true,
    'Validate continuity, action/dialogue protection, and intentional breaks across an ordered shotIds or selectIds/eventId sequence.',
    {
      shotIds: z.array(id).min(1).optional(),
      selectIds: z.array(id).min(1).optional(),
      eventId: id.optional(),
      styles: z.record(id, shotIntentPlan).optional(),
      intentionalBreaks: z
        .array(
          z
            .object({
              fromId: id,
              toId: id,
              reason: z.string().trim().min(1).max(240),
              source: z.enum(['agent', 'human']).optional(),
            })
            .strict(),
        )
        .optional(),
    },
    (v, a) => {
      if (a.selectIds || a.eventId) {
        return validateSelectsSequence(v, {
          selectIds: a.selectIds,
          eventId: a.eventId,
          intentionalBreaks: a.intentionalBreaks,
        });
      }
      if (!a.shotIds?.length) throw Error('需要提供 shotIds、selectIds 或 eventId');
      return validateShotSequence(readShots(v), a.shotIds, a.styles);
    },
  );
  op(
    'cuts.inspect',
    true,
    'Inspect cut compatibility between adjacent shots (continuity, ambience, dialogue overlap).',
    { leftShotId: id, rightShotId: id, leftStyle: shotIntentPlan.optional(), rightStyle: shotIntentPlan.optional() },
    (v, a) => {
      const left = shotFor(v, a.leftShotId);
      const right = shotFor(v, a.rightShotId);
      const validation = validateShotSequence(readShots(v), [a.leftShotId, a.rightShotId], {
        [a.leftShotId]: a.leftStyle ?? {},
        [a.rightShotId]: a.rightStyle ?? {},
      });
      return {
        leftShotId: a.leftShotId,
        rightShotId: a.rightShotId,
        ambience: assessAmbienceContinuity(left.audioFeatures, right.audioFeatures),
        findings: validation.findings,
      };
    },
  );

  // 5. Partial Re-editing & Timeline Range
  op(
    'timeline.range',
    true,
    'Fetch clips, audio summary, and transitions only within a target timeline scope (never dumps full project).',
    {
      clipId: id.optional(),
      clipIds: z.array(id).optional(),
      shotGroupId: id.optional(),
      startMs: ms.optional(),
      endMs: ms.optional(),
      trackId: id.optional(),
    },
    (v, a) => getTimelineRangeContext(v, a),
  );

  const partialScopeShape = {
    clipId: id.optional(),
    clipIds: z.array(id).optional(),
    shotGroupId: id.optional(),
    chapterId: id.optional(),
    startMs: ms.optional(),
    endMs: ms.optional(),
    trackId: id.optional(),
    trackIds: z.array(id).optional(),
    audioRole: z.enum(['dialogue', 'voiceover', 'music', 'ambience', 'sfx', 'foley']).optional(),
    mediaType: z.enum(['video', 'audio', 'image', 'scene', 'subtitle', 'text', 'adjustment']).optional(),
    excludeProtected: z.boolean().optional(),
  };
  const partialReplacementShape = z.object({
    shotId: id.optional(),
    src: z.string().optional(),
    inMs: ms.optional(),
    outMs: ms.optional(),
    durationMs: ms.optional(),
    speed: z.number().positive().optional(),
    volume: z.number().min(0).max(2).optional(),
    style: shotIntentPlan.optional(),
    text: z.string().optional(),
  });

  const partialOps: Array<[PartialEditOpType, string]> = [
    ['replace_range', 'Partially replace a timeline range in LOCK_DURATION or RIPPLE mode with 3-way merge safety.'],
    ['replace_shot', 'Replace a specific clip/shotGroup without re-generating the rest of the timeline.'],
    ['reorder', 'Reorder selected clips in place without touching external tracks.'],
    ['insert_broll', 'Insert B-Roll overlay over a target range while preserving A-Roll dialogue.'],
    ['remove_range', 'Remove a timeline range cleanly with keyframe slicing and optional ripple.'],
    ['retime', 'Retime selected clips with keyframe scaling and LOCK_DURATION or RIPPLE support.'],
    ['audio_only', 'Adjust volume/fades on audio in a scope without re-rendering untouched video.'],
    ['grade_only', 'Adjust color look on clips in a scope without altering timing.'],
    ['rewrite_chapter', 'Rewrite a single chapter range while preserving all other chapters.'],
    ['restore_range', 'Restore a target timeline range from prior snapshot without discarding other edits.'],
  ];

  for (const [opKind, desc] of partialOps) {
    op(
      'edit.' + opKind,
      false,
      desc,
      {
        mode: z.enum(['LOCK_DURATION', 'RIPPLE']).optional(),
        scope: z.object(partialScopeShape).optional(),
        replacements: z.array(partialReplacementShape).optional(),
        orderClipIds: z.array(id).optional(),
        speed: z.number().positive().optional(),
        volume: z.number().min(0).max(2).optional(),
        fadeInSec: z.number().nonnegative().optional(),
        fadeOutSec: z.number().nonnegative().optional(),
        lookPreset: z
          .enum(['campus_fresh', 'film_warm', 'japanese_airy', 'night_cinematic', 'natural_clean'])
          .optional(),
        reason: z.string().optional(),
        expectedRevision: id.optional(),
        previewId: id.optional(),
        renderPreview: z.boolean().default(false),
      },
      (v, a) =>
        previewOrApplyPartialEdit(v, {
          request: {
            op: opKind,
            mode: a.mode,
            scope: a.scope,
            replacements: a.replacements,
            orderClipIds: a.orderClipIds,
            speed: a.speed,
            volume: a.volume,
            fadeInSec: a.fadeInSec,
            fadeOutSec: a.fadeOutSec,
            lookPreset: a.lookPreset,
            reason: a.reason,
          },
          expectedRevision: a.expectedRevision,
          previewId: a.previewId,
          renderPreview: a.renderPreview,
        }),
    );
  }
  op(
    'edit.cancel',
    false,
    'Cancel an uncommitted partial edit preview transaction.',
    { previewId: id },
    (v, a) => cancelPartialPreview(v, a.previewId),
  );

  // 6. External Agent Review & Revision Loop
  op(
    'review.prepare',
    false,
    'Compile draft (or current timeline), render 480p watch proxy, generate contact sheet & audio summary.',
    { planId: id.optional(), maxRounds: z.number().int().min(1).max(6).default(3), generateSheet: z.boolean().default(true) },
    (v, a) => prepareReview(v, a),
  );
  op('review.watch', true, 'Get 480p preview watch file metadata and render timings.', { planId: id.optional() }, (v, a) =>
    getReviewWatch(v, a.planId),
  );
  op(
    'review.contact_sheet',
    true,
    'Generate and return 3x3 or 4x4 contact sheet image of the 480p preview.',
    { planId: id.optional(), grid: z.union([z.literal(3), z.literal(4)]).default(4) },
    (v, a) => getReviewContactSheet(v, a.planId, a.grid),
  );
  op(
    'review.inspect_cut',
    true,
    'Extract before/after frames around a timeline cut timestamp (seconds) plus clip metadata.',
    { atSec: z.number().nonnegative(), planId: id.optional() },
    (v, a) => inspectReviewCut(v, a.atSec, a.planId),
  );
  op(
    'review.inspect_frame',
    true,
    'Extract full frame PNG at a specific preview timestamp (seconds).',
    { timeSec: z.number().nonnegative(), planId: id.optional() },
    (v, a) => inspectReviewFrame(v, a.timeSec, a.planId),
  );
  op(
    'review.inspect_audio',
    true,
    'Get dialogue, ambience, music conflicts, and breathing room summary for preview.',
    { planId: id.optional() },
    (v, a) => inspectReviewAudio(v, a.planId),
  );
  op(
    'review.submit',
    false,
    'Submit structured ReviewIssue findings with evidence bindings, round & stagnation protection.',
    {
      planId: id.optional(),
      issues: z.array(reviewIssueInput).default([]),
      passed: z.boolean().optional(),
      maxRounds: z.number().int().min(1).max(6).optional(),
      evidenceIds: z.array(id).optional(),
      reviewedRanges: z.array(z.object({ startMs: ms, endMs: ms })).optional(),
      capabilities: z.object({ visual: z.boolean().optional(), audio: z.boolean().optional() }).optional(),
    },
    (v, a) => submitReviewFindings(v, a),
  );
  op(
    'review.revise',
    false,
    'Apply targeted shotOverrides or partialEdit to resolve review issues and re-render preview.',
    {
      planId: id,
      issueIds: z.array(id).optional(),
      shotOverrides: z.record(id, shotIntentPlan).optional(),
      partialEdit: z.record(z.unknown()).optional(),
      explanation: z.string().optional(),
    },
    (v, a) =>
      reviseFromReview(v, {
        planId: a.planId,
        issueIds: a.issueIds,
        shotOverrides: a.shotOverrides,
        partialEdit: a.partialEdit as never,
        explanation: a.explanation,
      }),
  );
  op(
    'review.compare',
    true,
    'Compare previous vs current watch preview and open/resolved review issues.',
    { planId: id.optional() },
    (v, a) => compareReviewVersions(v, a.planId),
  );
  op(
    'review.finish',
    false,
    'Close the review session with bound evidence & explicit human/modality verification status.',
    {
      planId: id.optional(),
      passed: z.boolean().optional(),
      humanApproved: z.boolean().optional(),
      evidenceIds: z.array(id).optional(),
      audioVerified: z.boolean().optional(),
    },
    (v, a) => finishReview(v, a.planId, a.passed, {
      humanApproved: a.humanApproved,
      evidenceIds: a.evidenceIds,
      audioVerified: a.audioVerified,
    }),
  );

  // 7. Music Structure & Sound Narrative
  op(
    'audio.structure',
    true,
    'Analyze user-provided audio/music for BPM candidates, beat grid, phrase boundaries, climax & ending candidates.',
    { assetId: id },
    async (v, a) => {
      const asset = assetFor(v, a.assetId);
      if (!asset.meta.hasAudio) throw Error('素材不含音轨');
      const key = 'music-structure/' + asset.assetId;
      const cached = v.get<Awaited<ReturnType<typeof analyzeMusicStructure>> | null>(key, null);
      if (cached) return cached;
      const file = await currentSource(v, asset);
      const report = await analyzeMusicStructure(file);
      v.put(key, report);
      return report;
    },
  );
  op(
    'audio.summary',
    true,
    'Summarize timeline dialogue, high-value ambience, music entry/pause points, and conflicts.',
    {},
    (v) =>
      summarizeProjectAudio(
        project(v).doc,
        readShots(v),
        manifest(v).assets.flatMap((a) => transcripts(v, a.assetId)),
      ),
  );

  // 8. Style DNA 2.0
  op(
    'style.dna',
    true,
    'Inspect Style DNA 2.0 (computed, confirmed, inferred layers, rejection memory, learning config).',
    { styleId: id, genre: id.default('daily-lifestyle') },
    (v, a) => getStyleDna(v, a.styleId, a.genre),
  );
  op(
    'style.learn_toggle',
    false,
    'Enable/disable style learning and choose explicitly authorized project IDs.',
    { enabled: z.boolean(), authorizedProjects: z.array(id).optional() },
    (v, a) => setStyleLearningEnabled(v, a.enabled, a.authorizedProjects),
  );
  op(
    'style.reject_technique',
    false,
    'Record user rejection of an editing technique so future drafts avoid it.',
    { styleId: id, technique: z.string().min(1), reason: z.string().optional() },
    (v, a) => rejectTechniqueInStyle(v, a.styleId, a.technique, a.reason),
  );
  op(
    'style.extract_authorized',
    false,
    'Extract Style DNA across explicitly authorized local VlogCut projects.',
    { name: z.string().min(1), authorizedProjectIds: z.array(id).min(1), authorized: z.literal(true) },
    (v, a) => extractAuthorizedProjectsStyle(v, a.name, a.authorizedProjectIds),
  );
  op(
    'style.export',
    true,
    'Export a Style DNA 2.0 profile JSON for reuse across projects.',
    { styleId: id, genre: id.default('daily-lifestyle') },
    (v, a) => getStyleDna(v, a.styleId, a.genre).dna,
  );
  op(
    'style.import',
    false,
    'Import a portable Style DNA 2.0 profile into this project.',
    {
      id: id.optional(),
      name: z.string().min(1),
      settings: styleSettings,
      source: z.string().default('imported'),
      metrics: z.record(z.unknown()).optional(),
      feedback: z.record(z.number()).optional(),
    },
    (v, a) =>
      importStyleDna(v, {
        id: a.id || '',
        name: a.name,
        revision: '',
        source: a.source,
        settings: a.settings,
        computed: {},
        confirmed: {},
        inferred: {},
        rejectedTechniques: {},
        authorizedProjectIds: [v.id],
        metrics: a.metrics,
        feedback: a.feedback,
        updatedAt: Date.now(),
      }),
  );

  // 9. Editorial Knowledge Base (On-Demand)
  op(
    'knowledge.search',
    true,
    'Search modular editorial knowledge entries on demand.',
    { query: z.string().default(''), category: z.string().optional(), limit: z.number().int().min(1).max(20).default(6) },
    (_v, a) => searchKnowledge(a.query, a.category, a.limit),
  );
  op(
    'knowledge.get',
    true,
    'Read one full editorial knowledge guide by id (e.g. continuity/cut-on-action).',
    { id: z.string().min(1) },
    (_v, a) => getKnowledge(a.id),
  );
  op(
    'knowledge.recommend',
    true,
    'Recommend relevant editorial principles for the current stage, intent, or genre.',
    {
      stage: z.string().optional(),
      intent: z.string().optional(),
      genre: z.string().optional(),
      hasDialogue: z.boolean().optional(),
      hasMusic: z.boolean().optional(),
      limit: z.number().int().min(1).max(8).default(4),
    },
    (_v, a) => recommendKnowledge(a),
  );

  // 10. Read-only Inspection (INSPECT_ONLY) & Non-destructive Selects (SELECTS)
  op(
    'inspect.report',
    true,
    'Read-only material inspection: asset inventory, advisory technical flags, candidate source spans, evidence coverage, unseen/unheard gaps (never modifies timeline).',
    {
      assetId: id.optional(),
      includeUnseen: z.boolean().default(true),
      summaryOnly: z.boolean().optional(),
      offset: ms.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      knownRevision: z.string().optional(),
    },
    (v, a) => buildInspectReport(v, a),
  );
  op(
    'selects.get',
    true,
    'Read non-destructive SELECTS manifest grouped by event, reconciling live asset hashes and human decisions.',
    {
      eventGroup: z.string().optional(),
      assetId: id.optional(),
      takeRole: z.enum(['best', 'alternative', 'highlight', 'broll', 'ambience', 'dialogue', 'reject']).optional(),
      includeExcluded: z.boolean().default(true),
      includeStale: z.boolean().default(true),
      summaryOnly: z.boolean().optional(),
      offset: ms.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      fields: z.array(z.string()).optional(),
      knownRevision: z.string().optional(),
    },
    (v, a) => getSelectsManifest(v, a),
  );
  op(
    'selects.submit',
    false,
    'Use expectedLibraryRevision from inspect.report. Batch submit non-destructive SELECTS highlights with handles, evidence checks, version binding & human-lock preservation (never edits timeline).',
    selectsSubmitInputSchema.shape,
    (v, a) => submitSelectsBatch(v, a),
  );

  // 11. 3.1-B Shot Decisions, Event Narrative Organization & Scoped Preferences (Non-destructive)
  op(
    'decisions.get',
    true,
    'Read live-reconciled structured shot decisions, take comparison groups, candidate relations, story gaps & continuity checks (never edits timeline).',
    {
      eventId: id.optional(),
      comparisonGroupId: id.optional(),
      selectId: id.optional(),
      decisionType: z.enum(['preferred', 'alternative', 'complementary', 'replacement', 'fallback', 'excluded', 'needs_review']).optional(),
      summaryOnly: z.boolean().optional(),
      offset: ms.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      fields: z.array(z.string()).optional(),
      knownRevision: z.string().optional(),
    },
    (v, a) => getDecisionsManifest(v, a),
  );
  op(
    'decisions.submit',
    false,
    'Atomically submit structured best-take comparison groups, candidate relations, explainable decisions, story gaps & continuity notes with evidence & human-lock protection.',
    decisionsSubmitBaseSchema.shape,
    (v, a) => submitDecisionsBatch(v, a),
  );
  op(
    'events.list',
    true,
    'List narrative events preserving independent chronological order, human order, narrative order, capture-time reliability & story gap counts.',
    {
      organizationMode: narrativeOrganizationModeSchema.optional(),
      offset: ms.optional(),
      limit: z.number().int().min(1).max(100).optional(),
      knownRevision: z.string().optional(),
    },
    (v, a) => listEvents(v, a),
  );
  op(
    'events.get',
    true,
    'Inspect full detail of one narrative event (selects, take comparisons, decisions, relations, gaps & continuity).',
    { eventId: id },
    (v, a) => getEventDetail(v, a.eventId),
  );
  op(
    'events.submit',
    false,
    'Create, rename, merge, split, or reorder narrative events with stable eventId and human-lock preservation (never edits timeline).',
    eventsSubmitInputSchema.shape,
    (v, a) => submitEventsBatch(v, a),
  );
  op(
    'preferences.get',
    true,
    'Read scoped editorial preferences (item/comparison_group/event/project/genre/long_term), recent human corrections, and learning config.',
    {
      scope: z.string().optional(),
      targetId: id.optional(),
      includeSuggestions: z.boolean().optional(),
    },
    (v, a) => getPreferences(v, a),
  );
  op(
    'preferences.suggest',
    false,
    'Propose a non-authoritative scoped preference suggestion (confirmedByHuman stays false until user confirms in Studio).',
    preferenceSuggestInputSchema.shape,
    (v, a) => suggestPreferences(v, a),
  );
}
