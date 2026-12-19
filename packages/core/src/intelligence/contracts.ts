import { z } from 'zod';
export interface ProviderCapabilities {
  text: boolean;
  vision: boolean;
  audioTranscription: boolean;
  video: boolean;
  structuredOutput: boolean;
  streaming: boolean;
  promptCaching: boolean;
}
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const ms = z.number().int().nonnegative().safe();
export const ratio = z.number().min(0).max(1);
const labels = z.array(z.string().min(1));
export const range = z
  .object({ startMs: ms, endMs: ms })
  .strict()
  .refine((v) => v.endMs > v.startMs, '时间范围无效');
export const vision = z
  .object({
    taskId: id,
    shotId: id,
    description: z.string().trim().min(1),
    subjects: labels,
    actions: labels,
    objects: labels.optional(),
    emotions: labels.optional(),
    tags: labels.optional(),
    location: z.string().optional(),
    scene: z.string().optional(),
    mood: z.string().optional(),
    shotScale: z.string().optional(),
    composition: z.string().optional(),
    cameraMotion: z.string().optional(),
    readableText: labels.optional(),
    bestRange: range.optional(),
    confidence: ratio,
    evidenceFrameIds: z.array(id).min(1),
    uncertain: z.boolean().default(false),
    recommendedUsage: labels.optional(),
    narrativeRole: labels.optional(),
    semanticScore: ratio.optional(),
    storyScore: ratio.optional(),
    audioRole: z.enum(['dialogue', 'voiceover', 'music', 'ambience', 'foley', 'unknown']).optional(),
    reviewDetail: z.boolean().optional(),
    subjectPosition: z.enum(['left', 'center', 'right', 'full']).optional(),
    motionDirection: z.enum(['left', 'right', 'up', 'down', 'push', 'pull', 'static', 'mixed']).optional(),
    dominantColors: labels.optional(),
    actionTriplets: z
      .array(
        z
          .object({
            shotId: id,
            action: z.string().min(1),
            setup: z.tuple([ms, ms]).optional(),
            actionRange: z.tuple([ms, ms]),
            reaction: z.tuple([ms, ms]).optional(),
            preferredRange: z.tuple([ms, ms]).optional(),
            protectedRange: z.tuple([ms, ms]).optional(),
            confidence: ratio.default(0.85),
            evidenceIds: z.array(id).default([]),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type VisionAnalysisResult = z.output<typeof vision>;
export interface Evidence {
  id: string;
  hash: string;
  tier: 1 | 2;
  timeMs: number;
  image: string;
  width: number;
  height: number;
}
export interface VisionAnalysisTask {
  taskId: string;
  assetId: string;
  shotIds: string[];
  sourceHash: string;
  evidenceFrames: Evidence[];
  requestedFields: string[];
  reason: string;
  status: 'pending' | 'review' | 'confirmed';
  model: string;
}
export interface TimeRange {
  startMs: number;
  endMs: number;
}
export type MomentKind =
  | 'stable'
  | 'motion'
  | 'audio'
  | 'dialogue'
  | 'opening'
  | 'closing'
  | 'action'
  | 'user_protected';
export interface MomentCandidate {
  kind: MomentKind;
  startMs: number;
  endMs: number;
  score: number;
  reason: string;
}
export const actionTripletSchema = z
  .object({
    shotId: id,
    action: z.string().min(1),
    setup: z.tuple([ms, ms]).optional(),
    actionRange: z.tuple([ms, ms]),
    reaction: z.tuple([ms, ms]).optional(),
    preferredRange: z.tuple([ms, ms]).optional(),
    protectedRange: z.tuple([ms, ms]).optional(),
    confidence: ratio.default(0.85),
    evidenceIds: z.array(id).default([]),
  })
  .strict();
export type ActionTriplet = z.output<typeof actionTripletSchema>;
export type EvidenceState = 'AVAILABLE' | 'DELIVERED' | 'REVIEWED' | 'CONFIRMED' | 'UNVERIFIED';
export type EvidenceKind =
  | 'asset'
  | 'shot'
  | 'cut'
  | 'motion_clip'
  | 'frame_sequence'
  | 'roi_frame'
  | 'audio_snippet'
  | 'contact_sheet'
  | 'full_frame';
export interface EvidenceRecord {
  evidenceId: string;
  projectId?: string;
  planId?: string;
  previewId?: string;
  renderHash?: string;
  modality?: 'visual' | 'audio' | 'audiovisual';
  timelineStartMs?: number;
  timelineEndMs?: number;
  assetId?: string;
  shotId?: string;
  kind: EvidenceKind;
  state: EvidenceState;
  sourceHash: string;
  sourceTimeMs: number;
  sourceFrameIndex?: number;
  timelineTimeMs?: number;
  resolution: { width: number; height: number };
  qualityTier: 0 | 1 | 2 | 3;
  generationVersion: string;
  path?: string;
  mimeType?: string;
  createdAt: number;
  deliveredAt?: number;
  reviewedAt?: number;
  confirmedAt?: number;
  meta?: Record<string, unknown>;
}
export const evidenceAckSchema = z
  .object({
    evidenceId: id,
    visibleRange: range.optional(),
    verified: z.boolean().default(true),
    findings: z.string().optional(),
    uncertain: z.boolean().optional(),
  })
  .strict();
export type EvidenceAck = z.output<typeof evidenceAckSchema>;
export interface Quality {
  brightness?: number;
  stableRanges?: { startMs: number; endMs: number; motion: string }[];
  motionWindows?: { startMs: number; endMs: number; motion: string; usable: boolean }[];
  sharpness: number;
  under: number;
  over: number;
  blackRatio: number;
  freezeRatio: number;
  motion: number;
  shake: number;
  usableStartMs: number;
  usableEndMs: number;
  sampleCount: number;
  flags: string[];
  motionPeaksMs?: number[];
  exposureDelta?: number;
  focusRiskRanges?: TimeRange[];
  dominantColors?: string[];
  motionDirection?: 'left' | 'right' | 'up' | 'down' | 'push' | 'pull' | 'static' | 'mixed';
}
export interface AudioInfo {
  state: 'none' | 'silent' | 'unclassified';
  peakDb?: number;
  rmsDb?: number;
  lufs?: number;
  truePeakDb?: number;
  dynamicDb?: number;
  silenceRatio?: number;
  clippingRisk?: boolean;
  usable?: { startMs: number; endMs: number }[];
}
export interface ShotRecord extends Partial<Omit<VisionAnalysisResult, 'shotId'>> {
  shotId: string;
  assetId: string;
  sourceHash: string;
  sourcePath: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  captureTime: string;
  captureTimeSource: string;
  date: string;
  kind: 'video' | 'image' | 'audio';
  width?: number;
  height?: number;
  fps?: number;
  quality?: Quality;
  audioFeatures: AudioInfo;
  technicalScore: number;
  userPreferenceScore?: number;
  fingerprints: string[];
  partialMatchId?: string;
  duplicateGroupId?: string;
  bestTakeRank?: number;
  reasons: string[];
  transcriptRefs?: string[];
  analysisVersion: string;
  status: string;
  favorite?: boolean;
  protected?: boolean;
  excluded?: boolean;
  evidence?: Evidence[];
  moments?: MomentCandidate[];
  bestStableRange?: TimeRange;
  bestMotionRange?: TimeRange;
  bestAudioRange?: TimeRange;
  bestDialogueRange?: TimeRange;
  bestOpeningRange?: TimeRange;
  bestClosingRange?: TimeRange;
  bestActionRange?: TimeRange;
  userProtectedRange?: TimeRange;
  actionTriplets?: ActionTriplet[];
  subjectPosition?: 'left' | 'center' | 'right' | 'full';
  motionDirection?: 'left' | 'right' | 'up' | 'down' | 'push' | 'pull' | 'static' | 'mixed';
  dominantColors?: string[];
  audioEvents?: string[];
}
export const segment = z
  .object({
    segmentId: id.optional(),
    startMs: ms,
    endMs: ms,
    text: z.string().min(1),
    speakerId: z.string().optional(),
    language: z.string().optional(),
    confidence: ratio.optional(),
    locked: z.boolean().optional(),
    words: z.array(z.object({ startMs: ms, endMs: ms, text: z.string() })).optional(),
  })
  .strict();
export type Segment = z.infer<typeof segment> & {
  assetId: string;
  sourceHash: string;
  segmentId: string;
  source: string;
};
const unit = z.number().min(0).max(1);
export const selectionContext = z.object({
  clipIds: z.array(z.string()).max(5000),
  time: z.number().nonnegative(),
  range: z
    .object({ start: z.number().nonnegative(), end: z.number().nonnegative() })
    .refine((r) => r.end > r.start)
    .optional(),
  region: z
    .object({ x: unit, y: unit, w: unit, h: unit, time: z.number().nonnegative() })
    .refine((r) => r.w > 0 && r.h > 0 && r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001)
    .optional(),
});
export type SelectionContext = z.infer<typeof selectionContext>;
export const brief = z
  .object({
    selectionContext: selectionContext.optional(),
    topic: z.string().trim().min(1),
    genre: id.default('daily-lifestyle'),
    targetDurationSec: z.number().min(0.1).max(86400),
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', 'custom']).optional(),
    audience: z.string().optional(),
    platform: z.string().optional(),
    narrativeMode: z
      .enum([
        'chronological',
        'cinematic',
        'emotional',
        'documentary',
        'montage',
        'talking-head',
        'immersive',
      ])
      .default('chronological'),
    mood: labels.default([]),
    rhythm: ratio.optional(),
    storyStrength: ratio.default(0.6),
    naturalSoundRatio: ratio.optional(),
    musicIntensity: ratio.optional(),
    subtitleDensity: ratio.optional(),
    transitionDensity: ratio.optional(),
    mustInclude: labels.default([]),
    mustAvoid: labels.default([]),
    lockedShotIds: z.array(id).default([]),
    styleProfileId: id.optional(),
    styleStrength: ratio.default(1),
    musicAssetId: id.optional(),
    audioOverlapMs: z.number().int().min(0).max(500).default(0),
    preserveDialogue: z.boolean().default(true),
    preferNaturalSound: z.boolean().optional(),
    matchBroll: z.boolean().default(true),
    deduplicate: z.boolean().default(true),
    mandatorySelectIds: z.array(id).optional(),
    allowReframe: z.boolean().optional(),
  })
  .strict();
export type CreativeBrief = z.infer<typeof brief>;
export const shotPlan = z
  .object({
    motion: z.enum(['static', 'slow_push', 'slow_pull', 'pan_drift']).optional(),
    intensity: z.enum(['subtle', 'medium']).optional(),
    speedStyle: z.enum(['normal', 'walk_fast', 'highlight_slow', 'ramp_in_out', 'hero_moment']).optional(),
    transitionOut: z.enum(['cut', 'dissolve', 'fade_black', 'whip_blur']).optional(),
    transitionSec: z.number().min(0.2).max(0.6).optional(),
    audioLeadSec: z.number().min(-1.5).max(1.5).optional(),
    audioCrossfadeSec: z.number().min(0).max(1.5).optional(),
    lookPreset: z
      .enum(['campus_fresh', 'film_warm', 'japanese_airy', 'night_cinematic', 'natural_clean'])
      .optional(),
    titleStyle: z.enum(['minimal_fade', 'cinematic_bar', 'vlog_chapter_tag', 'caption_clean']).optional(),
  })
  .strict();
export type ShotPlan = z.infer<typeof shotPlan>;
export type GlobalStyle = ShotPlan;
export const editingIntent = z.enum([
  'establish_place',
  'emphasize_emotion',
  'show_detail',
  'time_transition',
  'accelerate_pace',
  'slow_pace',
  'build_anticipation',
  'bridge_next',
  'preserve_authenticity',
  'highlight_action',
  'emotional_shift',
  'emotional_pause',
  'breathing_room',
  'closing_reflection',
  'explore',
]);
export type EditingIntent = z.infer<typeof editingIntent>;
export const shotIntentPlan = shotPlan
  .extend({
    intent: editingIntent.optional(),
    reason: z.string().optional(),
    preferredDurationSec: z.number().positive().optional(),
    duration: z.number().positive().optional(),
    naturalSound: z.enum(['preserve', 'reduce', 'mute', 'auto']).optional(),
    musicAction: z.enum(['keep', 'duck', 'fade_in', 'fade_out', 'pause']).optional(),
    protectedAudioRange: z.tuple([ms, ms]).optional(),
    evidenceRefs: z.array(id).optional(),
    allowContinuityBreak: z.boolean().optional(),
    continuityBreakReason: z.string().optional(),
    role: z.string().optional(),
  })
  .strict();
export type ShotIntentPlan = z.infer<typeof shotIntentPlan>;
export const roughCutEntry = z
  .object({
    entryId: id.optional(),
    selectId: id,
    audioSelectId: id.optional(),
    eventId: id.optional(),
    comparisonGroupId: id.optional(),
    startMs: ms.optional(),
    endMs: ms.optional(),
    role: z.string().trim().min(1).max(40).optional(),
    trackRole: z.enum(['main', 'overlay', 'ambience', 'voices']).optional(),
    volume: z.number().min(0).max(2).optional(),
    objectFit: z.enum(['contain', 'cover', 'fill']).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strict();
export type RoughCutEntry = z.infer<typeof roughCutEntry>;
export const chapter = z
  .object({
    id,
    name: z.string().min(1),
    shotIds: z.array(id).min(1).optional(),
    sequence: z.array(id).min(1).optional(),
    selectIds: z.array(id).min(1).optional(),
    audioSelectIds: z.array(id).optional(),
    entries: z.array(roughCutEntry).min(1).optional(),
    eventId: id.optional(),
    intent: editingIntent.optional(),
    rhythm: z.union([z.enum(['slow', 'medium', 'fast']), ratio]).optional(),
    preserve: z.array(z.string().min(1)).optional(),
    overrides: z.record(id, shotIntentPlan).optional(),
    style: shotIntentPlan.optional(),
    title: z.string().trim().min(1).max(40).optional(),
    ranges: z.record(id, range).optional(),
    targetDurationSec: z.number().positive().optional(),
    mood: z.string().optional(),
    rules: z
      .object({
        preserveDialogue: z.boolean().optional(),
        preferNaturalSound: z.boolean().optional(),
        rhythm: ratio.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (c) =>
      (c.shotIds?.length ?? 0) > 0 ||
      (c.sequence?.length ?? 0) > 0 ||
      (c.selectIds?.length ?? 0) > 0 ||
      (c.entries?.length ?? 0) > 0,
    '章节必须包含 shotIds、sequence、selectIds 或 entries',
  );
export const directive = z
  .object({
    globalStyle: shotIntentPlan.optional(),
    shots: z.record(id, shotIntentPlan).optional(),
    snapToBeats: z.boolean().optional(),
    chapters: z.array(chapter).min(1),
    explanation: z.string().min(1),
    allowStaticCuts: z.boolean().optional(),
    organizationMode: z
      .enum(['chronological', 'hook_then_chronological', 'character_thread', 'atmosphere_thread', 'casual_fragments', 'custom'])
      .optional(),
    allowPartialSelects: z.boolean().optional(),
  })
  .strict();
export type Directive = z.infer<typeof directive>;
export type NormalizedChapter = Omit<z.infer<typeof chapter>, 'shotIds'> & { shotIds: string[] };
export interface NormalizedDirective extends Omit<Directive, 'chapters'> {
  chapters: NormalizedChapter[];
}
export function normalizeDirective(input: Directive): NormalizedDirective {
  const mergedShots: Record<string, ShotIntentPlan> = { ...(input.shots ?? {}) };
  const chapters: NormalizedChapter[] = input.chapters.map((ch) => {
    const shotIds = ch.shotIds?.length ? ch.shotIds : (ch.sequence ?? []);
    if (ch.overrides) {
      for (const [sid, ov] of Object.entries(ch.overrides)) {
        mergedShots[sid] = {
          ...mergedShots[sid],
          ...ov,
          ...(ov.duration !== undefined && ov.preferredDurationSec === undefined
            ? { preferredDurationSec: ov.duration }
            : {}),
        };
      }
    }
    const rules = ch.preserve?.length
      ? {
          ...ch.rules,
          ...(ch.preserve.includes('dialogue') ? { preserveDialogue: true } : {}),
          ...(ch.preserve.includes('natural-sound') ? { preferNaturalSound: true } : {}),
        }
      : ch.rules;
    const rhythmVal =
      typeof ch.rhythm === 'string'
        ? ch.rhythm === 'slow'
          ? 0.25
          : ch.rhythm === 'fast'
            ? 0.8
            : 0.5
        : ch.rhythm;
    return {
      ...ch,
      shotIds,
      style: ch.intent && !ch.style?.intent ? { ...ch.style, intent: ch.intent } : ch.style,
      rules: rhythmVal !== undefined ? { ...rules, rhythm: rules?.rhythm ?? rhythmVal } : rules,
    };
  });
  return { ...input, chapters, shots: Object.keys(mergedShots).length ? mergedShots : undefined };
}
export interface EditPlan extends Directive {
  version: 1;
  projectId: string;
  baseRevision: string;
  libraryRevision: string;
  planId: string;
  variant: string;
  brief: CreativeBrief;
  chapters: Directive['chapters'];
  explanation: string;
  styleRevision?: string;
  mode?: 'shots' | 'selects';
  selectsRevision?: string;
  decisionRevision?: string;
  evidenceRevision?: string;
  sourceRevision?: string;
  sourceHashes?: Record<string, string>;
  warnings: string[];
}
export interface AgentSession {
  sessionId: string;
  projectId: string;
  projectRevision: string;
  libraryRevision: string;
  styleRevision?: string;
  activePlanId?: string;
  completedTasks: number;
  pendingTasks: number;
  evidenceRefs: number;
  budgetUsage: unknown;
  nextRecommendedAction: string;
}
export const styleSettings = z
  .object({
    rhythm: ratio.optional(),
    naturalSoundRatio: ratio.optional(),
    subtitleDensity: ratio.optional(),
    musicIntensity: ratio.optional(),
    medianSec: z.number().positive().optional(),
    matchBroll: z.boolean().optional(),
  })
  .strict();
export type StyleSettings = z.infer<typeof styleSettings>;
export type ReviewCategory =
  | 'STORY'
  | 'PACING'
  | 'SHOT_SELECTION'
  | 'CONTINUITY'
  | 'ACTION'
  | 'COMPOSITION'
  | 'COLOR'
  | 'AUDIO'
  | 'MUSIC'
  | 'SUBTITLE'
  | 'TRANSITION'
  | 'TECHNICAL'
  | 'STYLE'
  | 'USER_REQUIREMENT';
export type ReviewSeverity = 'ERROR' | 'WARNING' | 'SUGGESTION' | 'INTENTIONAL' | 'UNVERIFIED';
export interface ReviewIssue {
  issueId: string;
  startMs: number;
  endMs: number;
  category: ReviewCategory;
  severity: ReviewSeverity;
  observation: string;
  evidenceIds: string[];
  suggestedFix: string;
  confidence: number;
  status: 'open' | 'resolved' | 'ignored' | 'intentional';
  source?: 'mechanical' | 'agent';
  round?: number;
}
