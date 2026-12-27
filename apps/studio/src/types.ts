export type TrackKind = 'video' | 'audio' | 'text' | 'overlay' | 'any';
export type ClipType = 'video' | 'audio' | 'image' | 'scene' | 'text' | 'subtitle' | 'adjustment';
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
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  vignette?: number;
  lutPath?: string;
  lutName?: string;
  lutIntensity?: number;
  grain?: number;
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
}

export interface ClipOverride {
  at?: string;
  text?: string;
  style?: Record<string, string>;
  fade?: [number, number];
  t?: [number, number];
}

export type KeyframeEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'cubic-bezier' | 'hold';

export interface KeyframePoint {
  id: string;
  time: number;
  scale: number;
  left: number;
  top: number;
  rotate: number;
  opacity: number;
  easing: KeyframeEasing;
  bezier?: [number, number, number, number];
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
  id: string;
  type: ClipType;
  name: string;
  src?: string;
  at: number;
  inPoint: number;
  outPoint: number;
  duration: number;
  speed: number;
  reverse?: boolean;
  volume: number;
  muted?: boolean;
  disabled?: boolean;
  audioEq?: AudioEqPreset;
  fadeIn?: number;
  fadeOut?: number;
  transitionIn?: TransitionConfig;
  transitionOut?: TransitionConfig;
  transform: ClipTransform;
  keyframes?: KeyframePoint[];
  filter: ColorGradeConfig;
  text?: TextStyleConfig;
  overrides?: ClipOverride[];
  provenance?: ClipProvenance;
  shotGroup?: string;
  className?: string;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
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
  updatedAt: string;
  version: number;
}

export type AgentTargetId = string;

export type ActorSource = 'human' | 'cli' | 'system' | (string & {});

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

export interface SfxDefinition {
  id: 'whoosh' | 'pop' | 'shutter' | 'ding' | 'glitch' | 'riser';
  name: string;
  duration: number;
  tag: string;
  description: string;
}

export interface ShotCard {
  id: string;
  name: string;
  category: string;
  duration: number;
  summary: string;
  recommendedSfx: SfxDefinition['id'];
  sceneTemplate: string;
  defaultTitle: string;
  defaultSubtitle: string;
  accentColor: string;
  layoutHint?: string;
  motionFacePrompt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  aspectRatio: string;
  duration: number;
  clipCount: number;
  updatedAt: string;
}

export interface MediaFileInfo {
  name: string;
  relativePath: string;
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

export interface FilterPreset {
  id: string;
  name: string;
  nameEn: string;
  badgeColor: string;
  cssFilter: string;
  grade: ColorGradeConfig;
}

export interface TextPreset {
  id: string;
  name: string;
  category?: 'subtitle' | 'title';
  style: Omit<TextStyleConfig, 'content'>;
}

/** Subtitle presets sit at the bottom of the frame; titles/labels are free-positioned. */
export function isSubtitlePreset(preset: { category?: 'subtitle' | 'title'; id?: string }): boolean {
  if (preset.category) return preset.category === 'subtitle';
  return Boolean(preset.id && preset.id.includes('sub'));
}

export type VideoEncoderMode = 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'h264_qsv' | 'h264_amf' | 'h264_videotoolbox' | 'libx264';
export type VlogDurationTierId = 'short' | 'medium' | 'long';

export interface GpuCapabilities {
  detectedGpu: string | null;
  vendor: 'nvidia' | 'amd' | 'intel' | 'cpu';
  driverVersion?: string;
  vramMb?: number;
  availableEncoders: string[];
  recommendedEncoder: VideoEncoderMode;
}

export interface VlogGenreProfile {
  id: string;
  name: string;
  tagline: string;
  filterPresetId: string;
  textPresetId: string;
  voiceEq: AudioEqPreset;
  bgmEq: AudioEqPreset;
  bgmVolume: number;
  preferBeatCut: boolean;
  defaultFps: number;
  loudnessTarget: LoudnessTarget;
}

export interface VlogDurationTier {
  id: VlogDurationTierId;
  name: string;
  rangeLabel: string;
  defaultWidth: number;
  defaultHeight: number;
  avgShotSeconds: number;
  strategySummary: string;
}

export interface RenderJobState {
  id: string;
  projectId: string;
  status: 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  outputPath?: string;
  downloadUrl?: string;
  encoderUsed?: string;
  gpuName?: string | null;
  elapsedMs?: number;
  error?: string;
}

export interface IntegrationInfo {
  studioUrl: string;
  mcpEntry: string;
  repoRoot: string;
  projectsDir: string;
  command: string;
  args: string[];
  isPackaged?: boolean;
  dshMcpYaml: string;
  claudeMcpJson: string;
  antigravityMcpJson: string;
  codexToml: string;
  agentConfigs?: Partial<Record<AgentTargetId, string>>;
  genericEnv?: Record<string, string>;
  genericMcpJson?: string;
  genericVscodeMcpJson?: string;
  genericOpencodeMcpJson?: string;
  genericToml?: string;
  genericSkillSrc?: string;
  genericSkillPrompt?: string;
  genericCliCommand?: string;
  sharedSkillsSrc?: string;
  setupCommand: string;
  antigravitySkillSrc: string;
  codexSkillSrc: string;
}

export function computeCssFilter(grade?: ColorGradeConfig): string {
  if (!grade) return 'none';
  const b = Math.max(0.2, 1 + grade.brightness);
  const c = Math.max(0.2, grade.contrast);
  const s = Math.max(0, grade.saturation);
  const sepia = grade.warmth > 0 ? Math.min(0.6, grade.warmth * 0.45) : 0;
  const hue = grade.warmth < 0 ? grade.warmth * 20 : 0;
  if (
    Math.abs(b - 1) < 0.01 &&
    Math.abs(c - 1) < 0.01 &&
    Math.abs(s - 1) < 0.01 &&
    sepia === 0 &&
    hue === 0
  ) {
    return 'none';
  }
  return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)}) sepia(${sepia.toFixed(2)}) hue-rotate(${hue.toFixed(1)}deg)`;
}

export function formatTimecode(sec: number, fps = 30): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const frames = Math.min(fps - 1, Math.floor((s - Math.floor(s)) * fps));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export function getProjectDuration(doc: ProjectDocument | null): number {
  if (!doc) return 0;
  let maxEnd = 0;
  for (const t of doc.tracks) {
    for (const c of t.clips) {
      const end = c.at + c.duration;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return Number(maxEnd.toFixed(3));
}

export const KEYFRAME_CURVE_PRESETS: Array<{
  id: string;
  name: string;
  easing: KeyframeEasing;
  bezier: [number, number, number, number];
}> = [
  { id: 'linear', name: '线性', easing: 'linear', bezier: [0, 0, 1, 1] },
  { id: 'ease-out', name: '先快后慢', easing: 'ease-out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'ease-in', name: '先慢后快', easing: 'ease-in', bezier: [0.55, 0.06, 0.68, 0.19] },
  { id: 'ease-in-out', name: '缓入缓出', easing: 'ease-in-out', bezier: [0.42, 0, 0.58, 1] },
  { id: 'spring-overshoot', name: '弹性回弹', easing: 'cubic-bezier', bezier: [0.34, 1.35, 0.64, 1] },
  { id: 'hold', name: '定格跳变', easing: 'hold', bezier: [0, 0, 0, 1] },
];

export function defaultBezierForEasing(easing: KeyframeEasing): [number, number, number, number] {
  switch (easing) {
    case 'linear':
      return [0, 0, 1, 1];
    case 'ease-in':
      return [0.55, 0.06, 0.68, 0.19];
    case 'ease-out':
      return [0.16, 1, 0.3, 1];
    case 'ease-in-out':
      return [0.42, 0, 0.58, 1];
    case 'hold':
      return [0, 0, 0, 1];
    default:
      return [0.25, 0.1, 0.25, 1];
  }
}

function sampleCubic(a: number, b: number, t: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * a + 3 * mt * t * t * b + t * t * t;
}

export function evaluateCubicBezier(u: number, x1: number, y1: number, x2: number, y2: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (Math.abs(x1 - y1) < 1e-4 && Math.abs(x2 - y2) < 1e-4) return u;
  let lo = 0;
  let hi = 1;
  let s = u;
  for (let i = 0; i < 16; i++) {
    s = (lo + hi) * 0.5;
    const x = sampleCubic(x1, x2, s);
    if (Math.abs(x - u) < 1e-5) break;
    if (x < u) lo = s;
    else hi = s;
  }
  return sampleCubic(y1, y2, s);
}

export interface EvaluatedClipTransform extends ClipTransform {
  scale: number;
  baseLeft: number;
  baseTop: number;
}

export function evaluateClipTransformAt(clip: Clip, localTime: number): EvaluatedClipTransform {
  const base = clip.transform;
  const kfs = clip.keyframes;
  if (!kfs || kfs.length === 0) {
    return { ...base, scale: 1, baseLeft: base.left, baseTop: base.top };
  }
  const sorted = [...kfs].sort((a, b) => a.time - b.time);
  const t = Math.max(0, localTime);

  let scale = 1;
  let baseLeft = base.left;
  let baseTop = base.top;
  let rotate = base.rotate;
  let opacity = base.opacity;

  if (sorted.length === 1 || t <= sorted[0].time) {
    const k = sorted[0];
    scale = k.scale;
    baseLeft = k.left;
    baseTop = k.top;
    rotate = k.rotate;
    opacity = k.opacity;
  } else if (t >= sorted[sorted.length - 1].time) {
    const k = sorted[sorted.length - 1];
    scale = k.scale;
    baseLeft = k.left;
    baseTop = k.top;
    rotate = k.rotate;
    opacity = k.opacity;
  } else {
    let idx = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (t >= sorted[i].time && t < sorted[i + 1].time) {
        idx = i;
        break;
      }
    }
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const span = Math.max(0.0001, b.time - a.time);
    const u = Math.max(0, Math.min(1, (t - a.time) / span));
    let e = u;
    if (a.easing === 'hold') e = 0;
    else if (a.easing !== 'linear') {
      const [x1, y1, x2, y2] = a.bezier ?? defaultBezierForEasing(a.easing);
      e = evaluateCubicBezier(u, x1, y1, x2, y2);
    }
    scale = a.scale + (b.scale - a.scale) * e;
    baseLeft = a.left + (b.left - a.left) * e;
    baseTop = a.top + (b.top - a.top) * e;
    rotate = a.rotate + (b.rotate - a.rotate) * e;
    opacity = a.opacity + (b.opacity - a.opacity) * e;
  }

  const safeScale = Math.max(0.05, Math.min(8, scale));
  const scaledW = Math.max(2, base.width * safeScale);
  const scaledH = Math.max(2, base.height * safeScale);
  const centerX = baseLeft + base.width / 2;
  const centerY = baseTop + base.height / 2;

  return {
    ...base,
    left: centerX - scaledW / 2,
    top: centerY - scaledH / 2,
    width: scaledW,
    height: scaledH,
    rotate,
    opacity: Math.max(0, Math.min(1, opacity)),
    scale: safeScale,
    baseLeft,
    baseTop,
  };
}
