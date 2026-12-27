export type TrackKind = 'video' | 'audio' | 'text' | 'overlay' | 'any';

export type ClipType = 'video' | 'audio' | 'image' | 'scene' | 'text' | 'subtitle' | 'adjustment';

export type ActorSource = 'human' | 'cli' | 'system' | (string & {});

export type AspectRatioPreset = '16:9' | '9:16' | '1:1' | '4:3' | 'custom';

export type AudioEqPreset = 'flat' | 'clear-voice' | 'voice-denoise' | 'auto-duck' | 'bgm-duck' | 'podcast' | 'warm-bass';

export type LoudnessTarget = 'none' | 'youtube-14' | 'podcast-16' | 'broadcast-23';

export interface ClipTransform {
  left: number;
  top: number;
  width: number;
  height: number;
  rotate: number;
  opacity: number;
  borderRadius: number;
  objectFit: 'contain' | 'cover' | 'fill';
}

export interface ColorGradeConfig {
  presetId: string;
  brightness: number; // -0.5 to 0.5
  contrast: number; // 0.5 to 2.0
  saturation: number; // 0 to 2.5
  warmth: number; // -1 to 1
  vignette?: number; // 0 to 1
  lutPath?: string; // project-relative .cube path, e.g. luts/fuji_classic_nc.cube
  lutName?: string;
  lutIntensity?: number; // 0 to 1 (default 1)
  grain?: number; // 0 to 1 film grain intensity
}

export interface LutFileInfo {
  name: string;
  relativePath: string;
  sizeBytes: number;
  size?: number;
  title?: string;
  builtin?: boolean;
  modifiedAtMs?: number;
}

export interface TransitionConfig {
  type: 'none' | 'dissolve' | 'fade-black' | 'slide-left' | 'zoom-in' | 'whip_blur';
  duration: number;
}

export interface TextStyleConfig {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  backgroundColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right';
  letterSpacing?: number;
  lineHeight?: number;
  presetId?: string;
  secondaryContent?: string;
  secondaryFontSize?: number;
  secondaryColor?: string;
  animationStyle?: 'none' | 'karaoke-pop' | 'editorial-fade';
  highlightColor?: string;
  highlightBgColor?: string;
  /** When true, skips automatic CJK anti-orphan subtitle wrapping during ASS export. */
  noAutoWrap?: boolean;
}

export interface ClipOverride {
  at?: string;
  text?: string;
  style?: Record<string, string>;
  attrs?: Record<string, string | number | boolean | null>;
  classAdd?: string[];
  classRemove?: string[];
  hidden?: boolean;
  visible?: boolean;
  transform?: string;
  fade?: [number, number];
  t?: [number, number];
}

export type KeyframeEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'cubic-bezier' | 'hold';

export interface KeyframePoint {
  id: string;
  /** Local time in seconds relative to clip.at */
  time: number;
  /** Scale multiplier around clip center (1 = 100%) */
  scale: number;
  /** Logical clip left position before scale centering */
  left: number;
  /** Logical clip top position before scale centering */
  top: number;
  /** Rotation in degrees */
  rotate: number;
  /** Opacity 0..1 */
  opacity: number;
  easing: KeyframeEasing;
  /** Cubic-bezier control points [x1, y1, x2, y2] */
  bezier?: [number, number, number, number];
}

export type EditOrigin =
  | 'AI_GENERATED'
  | 'AI_SUGGESTED'
  | 'HUMAN_EDITED'
  | 'HUMAN_APPROVED'
  | 'HUMAN_PROTECTED';

export type CreationState =
  | 'ORGANIZING'
  | 'AI_ROUGH_CUT'
  | 'HUMAN_REVIEW'
  | 'HUMAN_FINE_EDIT'
  | 'AI_ASSIST'
  | 'FINAL_APPROVED';

export type ProtectionGranularity =
  | 'project'
  | 'track'
  | 'clip'
  | 'range'
  | 'shot_group'
  | 'keyframe'
  | 'cut_point'
  | 'audio'
  | 'subtitle'
  | 'color'
  | 'speed'
  | 'transform';

export interface ProtectionRule {
  ruleId: string;
  granularity: ProtectionGranularity;
  targetId?: string;
  startMs?: number;
  endMs?: number;
  protectedAspects?: Array<'visual' | 'audio' | 'color' | 'speed' | 'transform' | 'subtitles' | 'timing'>;
  owner: 'human' | 'system';
  reason?: string;
  createdAt: number;
}

export interface ClipEditLock {
  visual?: boolean;
  audio?: boolean;
  color?: boolean;
  speed?: boolean;
  transform?: boolean;
  subtitles?: boolean;
  timing?: boolean;
}

export interface AudioVolumePoint {
  time: number;
  volume: number;
}

export interface ClipProvenanceAlternative {
  shotId?: string;
  decisionId?: string;
  decisionType?: string;
  protectedRanges?: Array<{ startMs: number; endMs: number }>;
  verificationState?: 'VERIFIED' | 'SAMPLED' | 'UNVERIFIED';
  selectId: string;
  assetId?: string;
  sourcePath: string;
  sourceHash?: string;
  startMs: number;
  endMs: number;
  role?: string;
  reason?: string;
  tradeoff?: string;
}

export interface ClipProvenance {
  original?: Pick<ClipProvenance, 'selectId' | 'assetId' | 'shotId' | 'sourceHash' | 'decisionId' | 'decisionType' | 'inMs' | 'outMs' | 'reason'>;
  planId?: string;
  selectId?: string;
  audioSelectId?: string;
  assetId?: string;
  sourceHash?: string;
  shotId?: string;
  decisionId?: string;
  decisionType?: string;
  eventId?: string;
  eventName?: string;
  comparisonGroupId?: string;
  role?: string;
  reason?: string;
  inMs?: number;
  outMs?: number;
  protectedRanges?: Array<{ startMs: number; endMs: number }>;
  alternatives?: ClipProvenanceAlternative[];
  verificationState?: 'VERIFIED' | 'SAMPLED' | 'UNVERIFIED';
}

export interface Clip {
  sourceKind?:string;
  shotGroup?:string;
  id: string;
  type: ClipType;
  name: string;
  src?: string;
  at: number; // start time on project timeline (seconds)
  inPoint: number; // source trim in (seconds)
  outPoint: number; // source trim out (seconds)
  duration: number; // computed (outPoint - inPoint) / speed
  speed: number;
  reverse?: boolean;
  volume: number;
  muted?: boolean;
  disabled?: boolean;
  audioEq?: AudioEqPreset;
  fadeIn?: number;
  fadeOut?: number;
  audioAutomation?: AudioVolumePoint[];
  transitionIn?: TransitionConfig;
  transitionOut?: TransitionConfig;
  transform: ClipTransform;
  keyframes?: KeyframePoint[];
  filter: ColorGradeConfig;
  text?: TextStyleConfig;
  overrides?: ClipOverride[];
  provenance?: ClipProvenance;
  className?: string;
  origin?: EditOrigin;
  editLock?: ClipEditLock;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  role?: 'dialogue' | 'voiceover' | 'music' | 'ambience' | 'sfx' | 'foley';
  hidden?: boolean;
  muted?: boolean;
  locked?: boolean;
  clips: Clip[];
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color?: string;
}

export interface InOutRange {
  inPoint: number;
  outPoint: number;
}

export type VideoEncoderMode = 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'h264_qsv' | 'h264_amf' | 'h264_videotoolbox' | 'libx264';

export type VlogDurationTierId = 'short' | 'medium' | 'long';

export interface VlogProfileRef {
  genreId: string;
  durationTier: VlogDurationTierId;
}

export interface GpuCapabilities {
  detectedGpu: string | null;
  vendor: 'nvidia' | 'amd' | 'intel' | 'cpu';
  driverVersion?: string;
  vramMb?: number;
  availableEncoders: string[];
  recommendedEncoder: VideoEncoderMode;
}

export interface ProjectDocument {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  aspectRatio: AspectRatioPreset;
  customCss: string;
  tracks: Track[];
  markers?: TimelineMarker[];
  inOutRange?: InOutRange;
  vlogProfile?: VlogProfileRef;
  protections?: ProtectionRule[];
  creationState?: CreationState;
  updatedAt: string;
  version: number;
}

export interface AiAnnotation {
  id: string;
  createdAt: string;
  author: 'human' | 'ai';
  status: 'open' | 'resolved';
  time?: number;
  endTime?: number;
  clipId?: string;
  point?: { x: number; y: number };
  note: string;
}

export interface AiActivityLogEntry {
  id: string;
  timestamp: string;
  source: ActorSource;
  action: string;
  summary: string;
}

export interface AiCursorState {
  agent: string;
  time: number;
  label: string;
  updatedAt: string;
}

export interface ShotbookItem {
  id: string;
  index: number;
  start: number;
  end: number;
  scriptLine: string;
  layoutMode: 'fullscreen-host' | 'pip-evidence' | 'collage-broll' | 'callout-card' | 'broll-full';
  visualIdea: string;
  evidenceSrc?: string;
  sfx?: string;
  gateStatus: 'gate1-metaphor' | 'gate2-still' | 'gate3-approved' | 'applied';
  notes?: string;
}

export interface QaReviewEntry {
  id: string;
  version: number;
  createdAt: string;
  reviewer: string;
  hardFlaws: string[];
  comparedWithVersion?: number;
  winner?: 'current' | 'previous';
  scoreNotes: string;
  passed: boolean;
}

export interface MediaFileInfo {
  name: string;
  relativePath: string; // e.g. assets/vlog_clip_1.mp4
  kind: 'video' | 'audio' | 'image' | 'scene';
  sizeBytes: number;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAudio?: boolean;
  hasVideo?: boolean;
  proxyPath?: string;
  modifiedAtMs?: number;
  proxyModifiedAtMs?: number;
  proxyStatus?: 'none' | 'generating' | 'ready' | 'failed';
}

export interface SilenceInterval {
  start: number;
  end: number;
  duration: number;
}

export interface ExportOptions {
  outputPath?: string;
  width?: number;
  height?: number;
  fps?: number;
  crf?: number;
  format?: 'mp4' | 'film-html' | 'jianying-draft';
  loudnessTarget?: LoudnessTarget;
  useInOutRange?: boolean;
  encoder?: VideoEncoderMode;
  fastPreview?: boolean;
  preferProxy?: boolean;
  useBlockCache?: boolean;
  /**
   * Enables segment-level smart rendering for full-resolution multi-clip exports:
   * unchanged visual blocks are cached and stream-copied (-c:v copy) while audio
   * is mixed once across the full timeline. Defaults to true when not exporting an in/out range.
   */
  smartRender?: boolean;
}

export interface BatchTimelineOp {
  op:
    | 'add_track'
    | 'update_track'
    | 'delete_track'
    | 'add_clip'
    | 'update_clip'
    | 'split_clip'
    | 'delete_clip'
    | 'add_subtitles'
    | 'apply_color_preset'
    | 'add_adjustment'
    | 'speed_ramp'
    | 'apply_lut';
  [key: string]: unknown;
}
