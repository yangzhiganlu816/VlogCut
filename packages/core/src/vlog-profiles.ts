import type {
  ActorSource,
  AudioEqPreset,
  LoudnessTarget,
  ProjectDocument,
  ShotbookItem,
  VlogDurationTierId,
} from './types.js';
import type { SfxId } from './shotcards.js';
import { FILTER_PRESETS } from './presets.js';
import { addMarker, reframeProject, isAiActor } from './timeline-ops.js';

export interface VlogGenreProfile {
  id: string;
  name: string;
  tagline: string;
  filterPresetId: string;
  textPresetId: string;
  voiceEq: AudioEqPreset;
  bgmEq: AudioEqPreset;
  bgmVolume: number;
  jumpCut: {
    enabled: boolean;
    noiseDb: number;
    minSilence: number;
    padding: number;
  };
  preferBeatCut: boolean;
  recommendedShotCards: string[];
  recommendedTemplates?: string[];
  stylePlaybookId?: string;
  overlayLevel?: 'L0' | 'L1' | 'L2' | 'L3';
  recommendedSfx: SfxId[];
  defaultFps: number;
  defaultGrain?: number;
  loudnessTarget: LoudnessTarget;
}

export interface VlogDurationTier {
  id: VlogDurationTierId;
  name: string;
  rangeLabel: string;
  defaultWidth: number;
  defaultHeight: number;
  avgShotSeconds: number;
  subtitleDensity: 'high' | 'medium' | 'low';
  chapterCount: number;
  strategySummary: string;
}

export const VLOG_GENRE_PROFILES: VlogGenreProfile[] = [
  {
    id: 'daily-lifestyle',
    name: '日常碎片 / 校园真实 Vlog',
    tagline: '原色直出 + 紧凑生活切镜 + 极简无框白字（零贴纸）',
    filterPresetId: 'original',
    textPresetId: 'vlog-white-sub',
    voiceEq: 'clear-voice',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.3,
    jumpCut: { enabled: true, noiseDb: -34, minSilence: 0.65, padding: 0.14 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-hook-vlog-opener', 'sc-vlog-location', 'sc-vlog-outro'],
    recommendedTemplates: [],
    stylePlaybookId: 'styles/authentic-campus-daily',
    overlayLevel: 'L1',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'youtube-14',
  },
  {
    id: 'travel-cinematic',
    name: '旅行风光纪录片 / 公路漫步',
    tagline: '自然原色层次 + 零 PPT 三分法落款 + 柔黑胶囊字幕',
    filterPresetId: 'original',
    textPresetId: 'subtitle-pill-cn',
    voiceEq: 'clear-voice',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.35,
    jumpCut: { enabled: false, noiseDb: -36, minSilence: 0.8, padding: 0.16 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-hook-apple-headline', 'sc-vlog-chapter', 'sc-vlog-location'],
    recommendedTemplates: ['vlog-intro', 'location-badge', 'timeline-stepper', 'quote-card'],
    stylePlaybookId: 'styles/travel-documentary-cinematic',
    overlayLevel: 'L2',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'youtube-14',
  },
  {
    id: 'food-explore',
    name: '美食探店 / 烟火气记录',
    tagline: '克制暖调保食欲 + 保留烹调原声 + 柔黑字幕与角落店名',
    filterPresetId: 'food-warm',
    textPresetId: 'subtitle-pill-cn',
    voiceEq: 'clear-voice',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.25,
    jumpCut: { enabled: true, noiseDb: -31, minSilence: 0.45, padding: 0.08 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-vlog-location', 'sc-vlog-beat-freeze'],
    recommendedTemplates: ['location-badge'],
    stylePlaybookId: 'styles/food-street-warmth',
    overlayLevel: 'L1',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'youtube-14',
  },
  {
    id: 'talking-head-knowledge',
    name: '知识科普 / 人物志与评测精讲',
    tagline: '紧凑去气口 + 档案人像小窗/轻目录 + 柔黑防孤字字幕',
    filterPresetId: 'original',
    textPresetId: 'subtitle-pill-cn',
    voiceEq: 'podcast',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.16,
    jumpCut: { enabled: true, noiseDb: -30, minSilence: 0.38, padding: 0.06 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-seecut-pip-evidence', 'sc-vlog-chapter'],
    recommendedTemplates: ['vlog-intro', 'portrait-pip', 'three-col-spotlight', 'timeline-stepper', 'quote-card'],
    stylePlaybookId: 'styles/knowledge-explainer-clean',
    overlayLevel: 'L3',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'podcast-16',
  },
  {
    id: 'study-desk-cozy',
    name: '学习陪伴 / 书桌沉浸流',
    tagline: '稳定长镜 + 保留翻书/雨声白噪音 + L0 极少打断',
    filterPresetId: 'original',
    textPresetId: 'subtitle-cinema-cn',
    voiceEq: 'warm-bass',
    bgmEq: 'flat',
    bgmVolume: 0.28,
    jumpCut: { enabled: false, noiseDb: -42, minSilence: 1.5, padding: 0.25 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-vlog-progress-day', 'sc-vlog-chapter'],
    recommendedTemplates: [],
    stylePlaybookId: 'styles/study-work-companion',
    overlayLevel: 'L0',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'podcast-16',
  },
  {
    id: 'tech-dev-vlog',
    name: '软件演示 / 科技效率精讲',
    tagline: '真实录屏为主 + 按需 OpenFilm 架构图解 + 柔黑字幕（零黑绿霓虹）',
    filterPresetId: 'original',
    textPresetId: 'subtitle-pill-cn',
    voiceEq: 'clear-voice',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.2,
    jumpCut: { enabled: true, noiseDb: -32, minSilence: 0.42, padding: 0.08 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-seecut-terminal', 'sc-launch-split'],
    recommendedTemplates: ['vlog-intro', 'three-col-spotlight', 'timeline-stepper'],
    stylePlaybookId: 'styles/knowledge-explainer-clean',
    overlayLevel: 'L3',
    recommendedSfx: [],
    defaultFps: 30,
    loudnessTarget: 'youtube-14',
  },
  {
    id: 'xhs-film-aesthetic',
    name: '静谧氛围 / 胶片情绪美学',
    tagline: 'L0 零文字长镜呼吸 + 影调统一 + 克制柔和胶片质感',
    filterPresetId: 'film-vintage',
    textPresetId: 'subtitle-cinema-cn',
    voiceEq: 'warm-bass',
    bgmEq: 'bgm-duck',
    bgmVolume: 0.35,
    jumpCut: { enabled: false, noiseDb: -38, minSilence: 0.9, padding: 0.2 },
    preferBeatCut: false,
    recommendedShotCards: ['sc-trend-xhs-magazine', 'sc-trend-polaroid'],
    recommendedTemplates: [],
    stylePlaybookId: 'styles/ambient-landscape-immersion',
    overlayLevel: 'L0',
    recommendedSfx: [],
    defaultFps: 30,
    defaultGrain: 0.14,
    loudnessTarget: 'youtube-14',
  },
];

export const VLOG_DURATION_TIERS: VlogDurationTier[] = [
  {
    id: 'short',
    name: '短视频高燃版',
    rangeLabel: '15秒 – 60秒',
    defaultWidth: 1080,
    defaultHeight: 1920,
    avgShotSeconds: 2.2,
    subtitleDensity: 'high',
    chapterCount: 1,
    strategySummary: '9:16 竖屏强钩子开场 + 高频切镜与去气口 + 密集花字字幕',
  },
  {
    id: 'medium',
    name: '标准叙事 Vlog',
    rangeLabel: '3分钟 – 10分钟',
    defaultWidth: 1920,
    defaultHeight: 1080,
    avgShotSeconds: 4.5,
    subtitleDensity: 'medium',
    chapterCount: 3,
    strategySummary: '16:9 横屏三幕式叙事 + 章节卡过渡 + B-Roll 与口播交替',
  },
  {
    id: 'long',
    name: '深度长片 Vlog',
    rangeLabel: '10分钟 – 30分钟+',
    defaultWidth: 1920,
    defaultHeight: 1080,
    avgShotSeconds: 7.5,
    subtitleDensity: 'low',
    chapterCount: 5,
    strategySummary: '16:9 横屏章节标记导航 + 留白呼吸感 + RTX 3070 硬件加速导出',
  },
];

export function applyVlogProfile(
  doc: ProjectDocument,
  genreId: string,
  durationTier: VlogDurationTierId,
  actor: ActorSource = 'human'
): { project: ProjectDocument; summary: string; genre: VlogGenreProfile; tier: VlogDurationTier } {
  const genre = VLOG_GENRE_PROFILES.find((g) => g.id === genreId) ?? VLOG_GENRE_PROFILES[0];
  const tier = VLOG_DURATION_TIERS.find((t) => t.id === durationTier) ?? VLOG_DURATION_TIERS[1];
  const preset = FILTER_PRESETS.find((p) => p.id === genre.filterPresetId) ?? FILTER_PRESETS[0];

  let next = reframeProject(doc, tier.defaultWidth, tier.defaultHeight, actor).project;
  next.fps = genre.defaultFps;
  next.vlogProfile = { genreId: genre.id, durationTier: tier.id };

  for (const track of next.tracks) {
    if (track.locked && isAiActor(actor)) continue;
    for (const clip of track.clips) {
      if (clip.type === 'video' || clip.type === 'image') {
        clip.filter = {
          ...preset.grade,
          ...(genre.defaultGrain !== undefined ? { grain: genre.defaultGrain } : {}),
        };
        if (clip.type === 'video') clip.audioEq = genre.voiceEq;
      } else if (clip.type === 'audio') {
        clip.audioEq = genre.bgmEq;
        if (!clip.name.startsWith('SFX')) {
          clip.volume = genre.bgmVolume;
        }
      }
    }
  }

  // Add helpful chapter markers for medium/long Vlogs if none exist yet
  if (tier.chapterCount > 1 && (!next.markers || next.markers.length === 0)) {
    const step = tier.id === 'long' ? 120 : 45;
    for (let i = 0; i < tier.chapterCount; i++) {
      next = addMarker(next, {
        time: i * step,
        label: `PART 0${i + 1}`,
        color: '#00e0c6',
      }).project;
    }
  }

  return {
    project: next,
    genre,
    tier,
    summary: `已套用 Vlog 方案「${genre.name} · ${tier.name}」(${tier.defaultWidth}×${tier.defaultHeight}, ${genre.defaultFps}fps, 滤镜:${preset.name})`,
  };
}

export function generateVlogBlueprint(
  genreId: string,
  durationTier: VlogDurationTierId,
  targetSeconds = 45,
  topic = '我的日常 Vlog'
): ShotbookItem[] {
  const genre = VLOG_GENRE_PROFILES.find((g) => g.id === genreId) ?? VLOG_GENRE_PROFILES[0];
  const tier = VLOG_DURATION_TIERS.find((t) => t.id === durationTier) ?? VLOG_DURATION_TIERS[0];
  const shotLen = tier.avgShotSeconds;
  const count = Math.max(3, Math.min(12, Math.round(targetSeconds / shotLen)));
  const perShot = Number((targetSeconds / count).toFixed(2));

  const items: ShotbookItem[] = [];
  for (let i = 0; i < count; i++) {
    const start = Number((i * perShot).toFixed(2));
    const end = Number(((i + 1) * perShot).toFixed(2));
    let layoutMode: ShotbookItem['layoutMode'] = 'broll-full';
    let visualIdea = `${genre.name} 氛围画面 + ${genre.filterPresetId} 滤镜`;
    let scriptLine = `${topic} · 片段 ${i + 1}`;

    if (i === 0) {
      layoutMode = 'callout-card';
      scriptLine = `开场 3 秒钩子：${topic}`;
      visualIdea = `使用镜头卡 ${genre.recommendedShotCards[0] ?? 'sc-hook-vlog-opener'}`;
    } else if (i === count - 1) {
      layoutMode = 'fullscreen-host';
      scriptLine = '片尾总结与互动引导';
      visualIdea = '片尾引导卡 + BGM 淡出';
    } else if (genre.id === 'talking-head-knowledge' && i % 2 === 1) {
      layoutMode = i % 4 === 1 ? 'pip-evidence' : 'collage-broll';
      scriptLine = `核心干货第 ${i} 点拆解`;
      visualIdea = layoutMode === 'pip-evidence' ? '右下圆角人像小窗 + 实景/截图证据' : '半调纸拼贴 B-Roll 隐喻动画';
    } else if (i % 3 === 1) {
      layoutMode = 'fullscreen-host';
      scriptLine = `口播/现场收音段落 #${i}`;
      visualIdea = genre.jumpCut.enabled ? '去气口紧凑口播 + 字幕' : '自然呼吸感原声画面';
    }

    items.push({
      id: `bp-${i + 1}`,
      index: i + 1,
      start,
      end,
      scriptLine,
      layoutMode,
      visualIdea,
      sfx: genre.recommendedSfx.length ? genre.recommendedSfx[i % genre.recommendedSfx.length] : undefined,
      gateStatus: 'gate1-metaphor',
    });
  }
  return items;
}
