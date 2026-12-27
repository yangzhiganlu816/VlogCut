import type { ColorGradeConfig, TextStyleConfig } from './types.js';

export interface FilterPreset {
  id: string;
  name: string;
  nameEn: string;
  badgeColor: string;
  cssFilter: string;
  grade: ColorGradeConfig;
}

export const FILTER_PRESETS: FilterPreset[] = [
  {
    id: 'original',
    name: '原片',
    nameEn: 'Original',
    badgeColor: '#64748b',
    cssFilter: 'none',
    grade: { presetId: 'original', brightness: 0, contrast: 1, saturation: 1, warmth: 0 },
  },
  {
    id: 'japanese-fresh',
    name: '日系清透',
    nameEn: 'Japanese Fresh',
    badgeColor: '#38bdf8',
    cssFilter: 'brightness(1.06) contrast(0.95) saturate(1.12)',
    grade: { presetId: 'japanese-fresh', brightness: 0.05, contrast: 0.95, saturation: 1.12, warmth: -0.05 },
  },
  {
    id: 'film-vintage',
    name: '胶片复古',
    nameEn: 'Film Vintage',
    badgeColor: '#f59e0b',
    cssFilter: 'contrast(1.1) saturate(0.88) sepia(0.18)',
    grade: { presetId: 'film-vintage', brightness: -0.02, contrast: 1.1, saturation: 0.88, warmth: 0.2 },
  },
  {
    id: 'teal-orange',
    name: '电影青橙',
    nameEn: 'Teal & Orange',
    badgeColor: '#00e0c6',
    cssFilter: 'contrast(1.16) saturate(1.18) hue-rotate(-6deg)',
    grade: { presetId: 'teal-orange', brightness: -0.02, contrast: 1.16, saturation: 1.18, warmth: 0.12 },
  },
  {
    id: 'food-warm',
    name: '美食暖调',
    nameEn: 'Warm Foodie',
    badgeColor: '#fb7185',
    cssFilter: 'brightness(1.05) contrast(1.06) saturate(1.26) sepia(0.1)',
    grade: { presetId: 'food-warm', brightness: 0.04, contrast: 1.06, saturation: 1.26, warmth: 0.25 },
  },
  {
    id: 'black-gold',
    name: '黑金高级',
    nameEn: 'Black Gold',
    badgeColor: '#eab308',
    cssFilter: 'brightness(0.94) contrast(1.24) saturate(0.75) sepia(0.15)',
    grade: { presetId: 'black-gold', brightness: -0.05, contrast: 1.24, saturation: 0.75, warmth: 0.15 },
  },
  {
    id: 'bw-doc',
    name: '黑白纪实',
    nameEn: 'B&W Doc',
    badgeColor: '#94a3b8',
    cssFilter: 'grayscale(1) contrast(1.2)',
    grade: { presetId: 'bw-doc', brightness: 0, contrast: 1.2, saturation: 0, warmth: 0 },
  },
];

export function computeCssFilter(grade?: ColorGradeConfig): string {
  if (!grade) return 'none';
  if (grade.presetId && grade.presetId !== 'original') {
    const preset = FILTER_PRESETS.find((p) => p.id === grade.presetId);
    if (
      preset &&
      Math.abs(grade.brightness - preset.grade.brightness) < 0.001 &&
      Math.abs(grade.contrast - preset.grade.contrast) < 0.001 &&
      Math.abs(grade.saturation - preset.grade.saturation) < 0.001 &&
      Math.abs(grade.warmth - preset.grade.warmth) < 0.001
    ) {
      return preset.cssFilter;
    }
  }
  const b = Math.max(0.2, 1 + grade.brightness);
  const c = Math.max(0.2, grade.contrast);
  const s = Math.max(0, grade.saturation);
  const sepia = grade.warmth > 0 ? Math.min(0.6, grade.warmth * 0.45) : 0;
  const hue = grade.warmth < 0 ? grade.warmth * 20 : 0;
  return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)}) sepia(${sepia.toFixed(2)}) hue-rotate(${hue.toFixed(1)}deg)`;
}

export interface TextPreset {
  id: string;
  name: string;
  /** Whether this preset is a bottom-of-frame subtitle or a free title/label. */
  category?: 'subtitle' | 'title';
  style: Omit<TextStyleConfig, 'content'>;
}

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'vlog-yellow-sub',
    name: '黄字黑边字幕',
    style: {
      presetId: 'vlog-yellow-sub',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 48,
      color: '#ffe44d',
      strokeColor: '#0b0c10',
      strokeWidth: 4,
      bold: true,
      align: 'center',
      backgroundColor: 'transparent',
    },
  },
  {
    id: 'vlog-white-sub',
    name: '经典白字字幕',
    style: {
      presetId: 'vlog-white-sub',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 44,
      color: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 3,
      bold: true,
      align: 'center',
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
  },
  {
    id: 'vlog-title-hero',
    name: '大片主标题',
    style: {
      presetId: 'vlog-title-hero',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 82,
      color: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 2,
      bold: true,
      align: 'center',
      letterSpacing: 4,
    },
  },
  {
    id: 'vlog-location-pill',
    name: '打卡地点标签',
    style: {
      presetId: 'vlog-location-pill',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 34,
      color: '#0d0e12',
      backgroundColor: '#00e0c6',
      bold: true,
      align: 'center',
      strokeWidth: 0,
    },
  },
  {
    id: 'vlog-chapter',
    name: '章节小标',
    style: {
      presetId: 'vlog-chapter',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 56,
      color: '#e2e8f0',
      backgroundColor: 'rgba(13, 14, 18, 0.72)',
      bold: true,
      align: 'left',
      letterSpacing: 2,
    },
  },
  {
    id: 'xhs-bilingual-minimal',
    name: '双语极简字幕',
    style: {
      presetId: 'xhs-bilingual-minimal',
      fontFamily: '"PingFang SC", "Microsoft YaHei", sans-serif',
      fontSize: 36,
      color: '#F5F5F7',
      backgroundColor: 'transparent',
      strokeColor: '#000000',
      strokeWidth: 0,
      bold: false,
      align: 'center',
      letterSpacing: 3,
      secondaryContent: 'Capturing quiet moments in the city.',
      secondaryFontSize: 20,
      secondaryColor: '#D8D8DC',
      animationStyle: 'editorial-fade',
    },
  },
  {
    id: 'xhs-magazine-sub',
    name: '小红书衬线留白字幕',
    style: {
      presetId: 'xhs-magazine-sub',
      fontFamily: '"Songti SC", "STSong", "Noto Serif SC", "SimSun", Georgia, serif',
      fontSize: 40,
      color: '#FAF7F2',
      backgroundColor: 'transparent',
      strokeColor: '#000000',
      strokeWidth: 0,
      bold: false,
      align: 'center',
      letterSpacing: 5,
      animationStyle: 'editorial-fade',
    },
  },
  {
    id: 'trend-karaoke-pop',
    name: '逐词卡拉 OK 高亮',
    style: {
      presetId: 'trend-karaoke-pop',
      fontFamily: '"PingFang SC", "Microsoft YaHei", sans-serif',
      fontSize: 54,
      color: '#FFFFFF',
      backgroundColor: 'transparent',
      strokeColor: '#0B0C10',
      strokeWidth: 4,
      bold: true,
      align: 'center',
      letterSpacing: 1,
      animationStyle: 'karaoke-pop',
      highlightColor: '#FFD60A',
      highlightBgColor: 'transparent',
    },
  },
  {
    id: 'trend-karaoke-pill',
    name: '逐词撞色胶囊字幕',
    style: {
      presetId: 'trend-karaoke-pill',
      fontFamily: '"PingFang SC", "Microsoft YaHei", sans-serif',
      fontSize: 52,
      color: '#FFFFFF',
      backgroundColor: 'transparent',
      strokeColor: '#0B0C10',
      strokeWidth: 3,
      bold: true,
      align: 'center',
      letterSpacing: 1,
      animationStyle: 'karaoke-pop',
      highlightColor: '#0A0A0C',
      highlightBgColor: '#FFD60A',
    },
  },
  {
    id: 'subtitle-pill-cn',
    name: '中文防孤字柔黑胶囊字幕',
    style: {
      presetId: 'subtitle-pill-cn',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 40,
      color: '#FFFFFF',
      backgroundColor: 'rgba(10, 14, 24, 0.74)',
      strokeColor: '#0B0F18',
      strokeWidth: 2,
      bold: true,
      align: 'center',
      letterSpacing: 1,
      lineHeight: 1.32,
      animationStyle: 'none',
    },
  },
  {
    id: 'subtitle-cinema-cn',
    name: '电影感无框中文字幕',
    style: {
      presetId: 'subtitle-cinema-cn',
      fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      fontSize: 38,
      color: '#FAF8F4',
      backgroundColor: 'transparent',
      strokeColor: '#0A0C10',
      strokeWidth: 2,
      bold: false,
      align: 'center',
      letterSpacing: 1.5,
      lineHeight: 1.34,
      animationStyle: 'none',
    },
  },
];

// Explicit subtitle presets (bottom-of-frame captions). Title/label presets stay 'title'.
const SUBTITLE_PRESET_IDS = new Set<string>([
  'vlog-yellow-sub',
  'vlog-white-sub',
  'xhs-bilingual-minimal',
  'xhs-magazine-sub',
  'trend-karaoke-pop',
  'trend-karaoke-pill',
  'subtitle-pill-cn',
  'subtitle-cinema-cn',
]);
for (const preset of TEXT_PRESETS) {
  preset.category = SUBTITLE_PRESET_IDS.has(preset.id) ? 'subtitle' : 'title';
}

/**
 * Splits a caption line into rhythmic word/phrase chunks for word-by-word karaoke pop highlight.
 */
export function splitKaraokeTokens(text: string): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const chars = Array.from(clean);
  const tokens: string[] = [];
  const isCjk = (ch: string) => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
  const isPunct = (ch: string) => /[，。！？、,.!?;:：；·…—]/.test(ch);
  const isSpace = (ch: string) => /\s/.test(ch);
  let i = 0;
  let pendingPunct = '';
  while (i < chars.length) {
    if (isSpace(chars[i])) {
      i += 1;
      continue;
    }
    if (isPunct(chars[i])) {
      pendingPunct += chars[i];
      i += 1;
      continue;
    }
    if (isCjk(chars[i])) {
      let chunk = chars[i];
      i += 1;
      if (i < chars.length && isCjk(chars[i])) {
        chunk += chars[i];
        i += 1;
      }
      while (i < chars.length && isPunct(chars[i])) {
        chunk += chars[i];
        i += 1;
      }
      tokens.push(`${pendingPunct}${chunk}`);
      pendingPunct = '';
      continue;
    }
    let word = pendingPunct;
    pendingPunct = '';
    while (i < chars.length && !isSpace(chars[i]) && !isCjk(chars[i]) && !isPunct(chars[i])) {
      word += chars[i];
      i += 1;
    }
    while (i < chars.length && isPunct(chars[i])) {
      word += chars[i];
      i += 1;
    }
    if (word) tokens.push(word);
  }
  if (pendingPunct) {
    if (tokens.length > 0) tokens[tokens.length - 1] += pendingPunct;
    else tokens.push(pendingPunct);
  }
  return tokens;
}

export type SceneTemplateId =
  | 'vlog-intro'
  | 'chapter-card'
  | 'location-badge'
  | 'kinetic-quote'
  | 'ruler-progress'
  | 'terminal-typer'
  | 'hand-circle-callout'
  | 'apple-kinetic-title'
  | 'metric-counter'
  | 'split-reveal-card'
  | 'collage-broll'
  | 'polaroid-frame'
  | 'film-35mm-frame'
  | 'rec-timecode-hud'
  | 'xhs-editorial-title'
  | 'portrait-pip'
  | 'quote-card'
  | 'three-col-spotlight'
  | 'timeline-stepper';

export interface SceneTemplateItem {
  label: string;
  title: string;
  desc?: string;
}

export interface SceneTemplateOptions {
  template: SceneTemplateId;
  title?: string;
  subtitle?: string;
  accentColor?: string;
  duration?: number;
  width?: number;
  height?: number;
  collageItems?: string[];
  /** Relative asset path or data URI for portrait-pip template. */
  imageSrc?: string;
  /** Optional eyebrow/tag badge text (portrait-pip, quote-card). */
  tag?: string;
  /** Optional small attribution/credit line (portrait-pip, quote-card). */
  credit?: string;
  /** Side anchor for portrait-pip ('right' default or 'left'). */
  position?: 'left' | 'right';
  /** Optional top question line for Q&A quote-card variant. */
  question?: string;
  /** Structured items for three-col-spotlight (up to 3) or timeline-stepper (2-5). */
  items?: SceneTemplateItem[];
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Generates an OpenFilm Protocol 0.1 compatible web page implementing `window.film.frame(t)`.
 */
export function generateOpenFilmSceneHtml(opts: SceneTemplateOptions): string {
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const duration = opts.duration ?? 3.5;
  const accent = opts.accentColor ?? '#00e0c6';
  const title = escapeHtmlText(opts.title ?? 'DAILY VLOG');
  const subtitle = escapeHtmlText(opts.subtitle ?? '记录生活的每一帧');

  if (opts.template === 'location-badge') {
    const isPortrait = height > width;
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  .wrap {
    position: absolute;
    left: ${isPortrait ? 44 : 64}px;
    top: ${isPortrait ? 86 : 52}px;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .hairline {
    width: 1px;
    height: 30px;
    background: rgba(250, 248, 244, 0.72);
    transform-origin: top;
    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
  }
  .copy { display: flex; flex-direction: column; gap: 3px; }
  .title {
    font-family: "Songti SC", "STSong", "Noto Serif SC", "Microsoft YaHei", serif;
    font-size: 22px;
    font-weight: 500;
    color: #faf8f4;
    letter-spacing: 2px;
    line-height: 1.15;
    text-shadow: 0 2px 12px rgba(0, 0, 0, 0.78), 0 1px 3px rgba(0, 0, 0, 0.85);
  }
  .sub {
    font-size: 11px;
    font-weight: 400;
    letter-spacing: 3px;
    text-transform: uppercase;
    color: rgba(246, 243, 236, 0.82);
    text-shadow: 0 1px 10px rgba(0, 0, 0, 0.82), 0 1px 2px rgba(0, 0, 0, 0.88);
  }
</style>
</head>
<body>
  <div class="wrap" id="badge">
    <div class="hairline" id="dot"></div>
    <div class="copy">
      <div class="title" id="title" data-edit-key="title">${title}</div>
      <div class="sub" id="subtitle" data-edit-key="subtitle">${subtitle}</div>
    </div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.65);
    const exit = t > ${duration} - 0.50 ? easeOut((${duration} - t) / 0.50) : 1;
    const p = Math.min(enter, exit);
    const badge = document.getElementById('badge');
    badge.style.opacity = String(p);
    badge.style.transform = \`translateX(\${(1 - enter) * -10}px)\`;
    document.getElementById('dot').style.transform = \`scaleY(\${easeOut(t / 0.55)})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'chapter-card') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: rgba(10, 12, 16, 0.72); font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #fff; }
  .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 64px; }
  .pill { font-size: 24px; font-weight: 700; letter-spacing: 6px; color: ${accent}; text-transform: uppercase; margin-bottom: 20px; }
  h1 { font-size: 92px; font-weight: 900; letter-spacing: 4px; text-shadow: 0 10px 30px rgba(0,0,0,0.6); }
  .bar { height: 6px; width: 180px; background: ${accent}; border-radius: 99px; margin-top: 28px; transform-origin: center; }
</style>
</head>
<body>
  <div class="center" id="root">
    <div class="pill" id="subtitle">${subtitle}</div>
    <h1 id="title">${title}</h1>
    <div class="bar" id="bar"></div>
  </div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const enter = ease(t / 0.55);
    const fadeOut = t > ${duration} - 0.35 ? Math.max(0, (${duration} - t) / 0.35) : 1;
    document.getElementById('root').style.opacity = String(Math.min(enter, fadeOut));
    document.getElementById('title').style.transform = \`translateY(\${(1 - enter) * 32}px)\`;
    document.getElementById('bar').style.transform = \`scaleX(\${enter})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'kinetic-quote') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }
  .box { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 80px; text-align: center; }
  .quote { font-size: 72px; font-weight: 900; color: #fff; text-shadow: 0 8px 28px rgba(0,0,0,0.65); line-height: 1.25; }
  .tag { margin-top: 24px; padding: 10px 24px; border-radius: 999px; background: ${accent}; color: #0d0e12; font-size: 28px; font-weight: 800; }
</style>
</head>
<body>
  <div class="box" id="box">
    <div class="quote" id="title">${title}</div>
    <div class="tag" id="subtitle">${subtitle}</div>
  </div>
<script>
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const p = Math.min(1, Math.max(0, t / 0.45));
    const scale = 0.88 + 0.12 * (1 - Math.pow(1 - p, 3));
    const box = document.getElementById('box');
    box.style.opacity = String(p);
    box.style.transform = \`scale(\${scale})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'ruler-progress') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #fff; }
  .panel { position: absolute; left: 50%; bottom: 130px; transform: translateX(-50%); width: 76%; padding: 28px 36px; border-radius: 24px; background: rgba(13, 15, 22, 0.88); border: 1.5px solid rgba(255,255,255,0.14); box-shadow: 0 24px 60px rgba(0,0,0,0.55); }
  .top { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 18px; }
  .title { font-size: 36px; font-weight: 800; }
  .sub { font-size: 32px; font-weight: 800; color: ${accent}; font-variant-numeric: tabular-nums; }
  .ruler { position: relative; height: 42px; background: #191d28; border-radius: 10px; overflow: hidden; border: 1px solid #2a3142; }
  .ticks { position: absolute; inset: 0; background: repeating-linear-gradient(90deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 24px); }
  .fill { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, ${accent}66, ${accent}); width: 100%; transform-origin: left; }
</style>
</head>
<body>
  <div class="panel" id="panel">
    <div class="top"><div class="title" id="title">${title}</div><div class="sub" id="subtitle">${subtitle}</div></div>
    <div class="ruler"><div class="fill" id="fill"></div><div class="ticks"></div></div>
  </div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = ease(t / 0.45);
    const p = Math.min(0.92, Math.max(0.05, ease(t / (${duration} * 0.8))));
    document.getElementById('panel').style.opacity = String(enter);
    document.getElementById('fill').style.transform = \`scaleX(\${p})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'terminal-typer') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: rgba(9, 11, 16, 0.78); font-family: "Cascadia Code", "Consolas", "Microsoft YaHei", monospace; color: #e2e8f0; display: flex; align-items: center; justify-content: center; }
  .win { width: 78%; border-radius: 20px; background: #0f1219; border: 1.5px solid #2b3245; box-shadow: 0 30px 80px rgba(0,0,0,0.65); overflow: hidden; }
  .bar { height: 46px; background: #171b26; padding: 0 20px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #252b3b; }
  .dot { width: 14px; height: 14px; border-radius: 50%; }
  .body { padding: 36px 40px; font-size: 34px; line-height: 1.55; }
  .prompt { color: ${accent}; font-weight: 700; margin-right: 12px; }
  .cursor { display: inline-block; width: 16px; height: 34px; background: ${accent}; vertical-align: middle; margin-left: 6px; }
  .out { margin-top: 22px; font-size: 26px; color: #94a3b8; }
</style>
</head>
<body>
  <div class="win" id="win">
    <div class="bar"><div class="dot" style="background:#ef4444"></div><div class="dot" style="background:#f59e0b"></div><div class="dot" style="background:#10b981"></div></div>
    <div class="body">
      <div><span class="prompt">$</span><span id="typed"></span><span class="cursor" id="cur"></span></div>
      <div class="out" id="subtitle">${subtitle}</div>
    </div>
  </div>
<script>
const fullText = ${JSON.stringify(opts.title ?? 'npx vlogcut jumpcut demo-vlog')};
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const p = Math.min(1, Math.max(0, t / (${duration} * 0.65)));
    const count = Math.floor(p * fullText.length);
    document.getElementById('typed').textContent = fullText.slice(0, count);
    document.getElementById('cur').style.opacity = Math.floor(t * 4) % 2 === 0 ? '1' : '0.15';
    const subP = Math.min(1, Math.max(0, (t - ${duration} * 0.55) / 0.35));
    document.getElementById('subtitle').style.opacity = String(subP);
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'hand-circle-callout') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; }
  .wrap { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  svg { width: 640px; height: 240px; overflow: visible; }
  .label { margin-top: 10px; padding: 10px 26px; border-radius: 999px; background: ${accent}; color: #fff; font-size: 34px; font-weight: 800; box-shadow: 0 12px 30px rgba(0,0,0,0.45); }
</style>
</head>
<body>
  <div class="wrap" id="wrap">
    <svg viewBox="0 0 640 240">
      <ellipse id="ring" cx="320" cy="120" rx="280" ry="92" fill="none" stroke="${accent}" stroke-width="10" stroke-linecap="round" stroke-dasharray="1400" stroke-dashoffset="1400" transform="rotate(-3 320 120)" />
    </svg>
    <div class="label" id="title">${title}</div>
  </div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const draw = ease(t / 0.55);
    const fade = t > ${duration} - 0.3 ? Math.max(0, (${duration} - t) / 0.3) : 1;
    document.getElementById('ring').style.strokeDashoffset = String(1400 * (1 - draw));
    document.getElementById('wrap').style.opacity = String(fade);
    document.getElementById('title').style.transform = \`scale(\${0.85 + 0.15 * draw})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'apple-kinetic-title') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: radial-gradient(circle at 50% 45%, ${accent}30, #050608 72%); font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #fff; }
  .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 80px; }
  .sub { font-size: 24px; font-weight: 700; letter-spacing: 8px; color: ${accent}; margin-bottom: 24px; }
  h1 { font-size: 98px; font-weight: 900; letter-spacing: -1px; line-height: 1.08; background: linear-gradient(180deg, #ffffff 30%, #94a3b8 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
</style>
</head>
<body>
  <div class="center" id="root">
    <div class="sub" id="subtitle">${subtitle}</div>
    <h1 id="title">${title}</h1>
  </div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const p = ease(t / 0.7);
    const out = t > ${duration} - 0.35 ? Math.max(0, (${duration} - t) / 0.35) : 1;
    const root = document.getElementById('root');
    root.style.opacity = String(Math.min(p, out));
    document.getElementById('title').style.transform = \`scale(\${1.08 - 0.08 * p}) translateY(\${(1 - p) * 24}px)\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'metric-counter') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; display: flex; align-items: center; justify-content: center; }
  .card { padding: 48px 72px; border-radius: 32px; background: rgba(13, 15, 22, 0.9); border: 2px solid ${accent}; text-align: center; box-shadow: 0 28px 70px rgba(0,0,0,0.6); }
  .num { font-size: 132px; font-weight: 900; color: ${accent}; font-variant-numeric: tabular-nums; line-height: 1; }
  .sub { margin-top: 16px; font-size: 32px; font-weight: 700; color: #f8fafc; }
</style>
</head>
<body>
  <div class="card" id="card">
    <div class="num" id="title">${title}</div>
    <div class="sub" id="subtitle">${subtitle}</div>
  </div>
<script>
const raw = ${JSON.stringify(opts.title ?? '380%')};
const numMatch = /([0-9.]+)/.exec(raw);
const targetNum = numMatch ? Number(numMatch[1]) : 100;
const suffix = raw.replace(/[0-9.]+/, '');
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.4);
    const countP = easeOut(t / Math.min(1.6, ${duration} * 0.65));
    const val = Math.round(targetNum * countP);
    document.getElementById('title').textContent = String(val) + suffix;
    const card = document.getElementById('card');
    card.style.opacity = String(enter);
    card.style.transform = \`scale(\${0.88 + 0.12 * enter})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'split-reveal-card') {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #0a0c12; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #fff; }
  .half { position: absolute; top: 0; bottom: 0; width: 50%; display: flex; flex-direction: column; justify-content: center; padding: 64px; }
  .left { left: 0; background: #111521; align-items: flex-end; text-align: right; border-right: 3px solid ${accent}; }
  .right { right: 0; background: linear-gradient(135deg, ${accent}25, #0a0c12); align-items: flex-start; text-align: left; }
  .tag { font-size: 24px; font-weight: 700; color: ${accent}; letter-spacing: 3px; margin-bottom: 14px; }
  h2 { font-size: 62px; font-weight: 900; line-height: 1.15; }
</style>
</head>
<body>
  <div class="half left" id="left"><div class="tag">BEFORE</div><h2>${title}</h2></div>
  <div class="half right" id="right"><div class="tag">AFTER</div><h2>${subtitle}</h2></div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const p = ease(t / 0.55);
    document.getElementById('left').style.transform = \`translateY(\${(1 - p) * 100}%)\`;
    document.getElementById('right').style.transform = \`translateY(\${(p - 1) * 100}%)\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'collage-broll') {
    return generateCollageBrollHtml({
      title: opts.title ?? '好流程把灵感十倍放大',
      subtitle: opts.subtitle ?? 'HALFTONE PAPER COLLAGE',
      bgColor: opts.accentColor ?? '#5b21b6',
      duration,
      width,
      height,
      elements: opts.collageItems ?? ['核心隐喻卡片', '半调剪贴主视觉', '高反差标注纸条'],
    });
  }

  if (opts.template === 'polaroid-frame') {
    const isPortrait = height > width;
    const padX = isPortrait ? 5.2 : 4.2;
    const padTop = isPortrait ? 3.8 : 4.5;
    const padBottom = isPortrait ? 13.5 : 15.5;
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif; }
  .frame {
    position: absolute;
    inset: 0;
    background: transparent;
    border-style: solid;
    border-color: #F5F2EB;
    border-left-width: ${padX}vw;
    border-right-width: ${padX}vw;
    border-top-width: ${padTop}vh;
    border-bottom-width: ${padBottom}vh;
    box-shadow: inset 0 0 0 1.5px rgba(24,24,27,0.14), inset 0 8px 28px rgba(0,0,0,0.22);
    transform-origin: center;
  }
  .chin {
    position: absolute;
    left: ${padX}vw;
    right: ${padX}vw;
    bottom: 0;
    height: ${padBottom}vh;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 18px;
    color: #1D1D1F;
  }
  .title { font-size: ${Math.max(24, Math.round(height * 0.036))}px; font-weight: 600; letter-spacing: 3px; }
  .sub { font-family: "SF Mono", Consolas, monospace; font-size: ${Math.max(16, Math.round(height * 0.02))}px; color: #6E6E73; letter-spacing: 2px; text-transform: uppercase; }
</style>
</head>
<body>
  <div class="frame" id="frame"></div>
  <div class="chin" id="chin">
    <div class="title" id="title">${title}</div>
    <div class="sub" id="subtitle">${subtitle}</div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.45);
    const exit = t > ${duration} - 0.3 ? Math.max(0, (${duration} - t) / 0.3) : 1;
    const p = Math.min(enter, exit);
    const frame = document.getElementById('frame');
    const chin = document.getElementById('chin');
    frame.style.opacity = String(p);
    frame.style.transform = \`scale(\${1.03 - 0.03 * enter})\`;
    chin.style.opacity = String(p);
    chin.style.transform = \`translateY(\${(1 - enter) * 14}px)\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'film-35mm-frame') {
    const stripH = height > width ? 6.5 : 8.5;
    const perfDots = Array.from({ length: 18 }, () => '<span class="hole"></span>').join('');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "SF Mono", Consolas, monospace; }
  .strip { position: absolute; left: 0; right: 0; height: ${stripH}vh; background: #101012; display: flex; flex-direction: column; justify-content: space-between; padding: 8px 28px; }
  .strip.top { top: 0; border-bottom: 1.5px solid rgba(255, 169, 64, 0.32); }
  .strip.bottom { bottom: 0; border-top: 1.5px solid rgba(255, 169, 64, 0.32); }
  .perfs { display: flex; justify-content: space-between; gap: 16px; }
  .hole { width: 28px; height: 14px; border-radius: 3px; background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.22); }
  .meta { display: flex; justify-content: space-between; align-items: center; color: #FFB340; font-size: ${Math.max(14, Math.round(height * 0.018))}px; letter-spacing: 3px; text-shadow: 0 0 8px rgba(255,179,64,0.35); }
  .gate { position: absolute; left: 0; right: 0; top: ${stripH}vh; bottom: ${stripH}vh; border-left: 16px solid #101012; border-right: 16px solid #101012; box-shadow: inset 0 0 0 1px rgba(255,179,64,0.14); pointer-events: none; }
</style>
</head>
<body>
  <div class="strip top" id="topStrip">
    <div class="perfs">${perfDots}</div>
    <div class="meta"><span>◀ 35MM FILM · PORTRA 400</span><span id="subtitle">${subtitle}</span></div>
  </div>
  <div class="gate" id="gate"></div>
  <div class="strip bottom" id="bottomStrip">
    <div class="meta"><span id="title">${title}</span><span>36A · EXP 2026</span></div>
    <div class="perfs">${perfDots}</div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.35);
    const exit = t > ${duration} - 0.25 ? Math.max(0, (${duration} - t) / 0.25) : 1;
    const p = Math.min(enter, exit);
    const jitter = Math.sin(Math.floor(t * 12) * 1.7) * 0.8;
    document.getElementById('topStrip').style.opacity = String(p);
    document.getElementById('bottomStrip').style.opacity = String(p);
    document.getElementById('gate').style.opacity = String(p);
    document.getElementById('gate').style.transform = \`translateY(\${jitter}px)\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'rec-timecode-hud') {
    const fontSz = Math.max(18, Math.round(height * 0.024));
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "SF Mono", Consolas, monospace; color: #F5F5F7; }
  .corner { position: absolute; width: 42px; height: 42px; border-color: rgba(255,255,255,0.72); border-style: solid; }
  .tl { top: 44px; left: 48px; border-width: 2.5px 0 0 2.5px; }
  .tr { top: 44px; right: 48px; border-width: 2.5px 2.5px 0 0; }
  .bl { bottom: 44px; left: 48px; border-width: 0 0 2.5px 2.5px; }
  .br { bottom: 44px; right: 48px; border-width: 0 2.5px 2.5px 0; }
  .top-left { position: absolute; top: 64px; left: 76px; display: flex; align-items: center; gap: 14px; font-size: ${fontSz}px; font-weight: 700; letter-spacing: 2px; text-shadow: 0 2px 10px rgba(0,0,0,0.65); }
  .rec-dot { width: 14px; height: 14px; border-radius: 50%; background: #FF3B30; box-shadow: 0 0 14px rgba(255,59,48,0.85); }
  .top-right { position: absolute; top: 64px; right: 76px; display: flex; align-items: center; gap: 12px; font-size: ${fontSz - 2}px; letter-spacing: 2px; color: rgba(245,245,247,0.88); text-shadow: 0 2px 10px rgba(0,0,0,0.65); }
  .bat { width: 32px; height: 16px; border: 2px solid rgba(255,255,255,0.82); border-radius: 3px; padding: 2px; position: relative; }
  .bat-fill { width: 72%; height: 100%; background: #30D158; border-radius: 1px; }
  .bottom-left { position: absolute; bottom: 68px; left: 76px; font-size: ${fontSz + 2}px; font-weight: 700; letter-spacing: 3px; color: #FF9F0A; text-shadow: 0 0 12px rgba(255,159,10,0.45), 0 2px 8px rgba(0,0,0,0.8); }
  .bottom-right { position: absolute; bottom: 68px; right: 76px; font-size: ${fontSz - 3}px; letter-spacing: 2px; color: rgba(255,255,255,0.75); text-shadow: 0 2px 8px rgba(0,0,0,0.7); }
</style>
</head>
<body>
  <div id="hud">
    <div class="corner tl"></div><div class="corner tr"></div>
    <div class="corner bl"></div><div class="corner br"></div>
    <div class="top-left">
      <div class="rec-dot" id="dot"></div>
      <span>REC</span>
      <span id="tc">00:00:00:00</span>
    </div>
    <div class="top-right">
      <span id="subtitle">${subtitle}</span>
      <div class="bat"><div class="bat-fill"></div></div>
    </div>
    <div class="bottom-left" id="title">${title}</div>
    <div class="bottom-right">ISO 400 · F2.8 · 1/60</div>
  </div>
<script>
const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = Math.min(1, Math.max(0, t / 0.25));
    const exit = t > ${duration} - 0.25 ? Math.max(0, (${duration} - t) / 0.25) : 1;
    document.getElementById('hud').style.opacity = String(Math.min(enter, exit));
    document.getElementById('dot').style.opacity = Math.floor(t * 2) % 2 === 0 ? '1' : '0.18';
    const secs = Math.floor(t);
    const frames = Math.floor((t - secs) * 30);
    document.getElementById('tc').textContent = \`00:\${pad2(secs / 60)}:\${pad2(secs % 60)}:\${pad2(frames)}\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'xhs-editorial-title') {
    const titleSz = Math.max(42, Math.round(height * 0.068));
    const subSz = Math.max(16, Math.round(height * 0.02));
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; color: #FAF7F2; }
  .editorial {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 8%;
    text-align: center;
    background: linear-gradient(180deg, rgba(10,10,12,0.18) 0%, rgba(10,10,12,0.38) 50%, rgba(10,10,12,0.22) 100%);
  }
  .top-note {
    position: absolute;
    top: 48px;
    left: 56px;
    right: 56px;
    display: flex;
    justify-content: space-between;
    font-family: "SF Mono", Consolas, sans-serif;
    font-size: ${Math.max(13, subSz - 3)}px;
    letter-spacing: 5px;
    color: rgba(250,247,242,0.72);
    text-transform: uppercase;
  }
  .eyebrow {
    font-family: "SF Pro Display", "Helvetica Neue", sans-serif;
    font-size: ${subSz}px;
    letter-spacing: 7px;
    text-transform: uppercase;
    color: ${accent};
    margin-bottom: 22px;
  }
  h1 {
    font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
    font-size: ${titleSz}px;
    font-weight: 500;
    letter-spacing: 8px;
    line-height: 1.25;
    text-shadow: 0 8px 32px rgba(0,0,0,0.45);
  }
  .rule { width: 110px; height: 1px; background: rgba(250,247,242,0.75); margin-top: 26px; transform-origin: center; }
</style>
</head>
<body>
  <div class="editorial" id="root">
    <div class="top-note"><span>ISSUE NO. 2026</span><span>VISUAL DIARY</span></div>
    <div class="eyebrow" id="subtitle">${subtitle}</div>
    <h1 id="title">${title}</h1>
    <div class="rule" id="rule"></div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.65);
    const exit = t > ${duration} - 0.45 ? Math.max(0, (${duration} - t) / 0.45) : 1;
    document.getElementById('root').style.opacity = String(Math.min(enter, exit));
    document.getElementById('title').style.transform = \`translateY(\${(1 - enter) * 18}px)\`;
    document.getElementById('subtitle').style.transform = \`translateY(\${(1 - enter) * 10}px)\`;
    document.getElementById('rule').style.transform = \`scaleX(\${enter})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'portrait-pip') {
    const isPortrait = height > width;
    const side = opts.position === 'left' ? 'left' : 'right';
    const slideSign = side === 'left' ? -1 : 1;
    const alignRight = side === 'right';
    const tag = opts.tag ? escapeHtmlText(opts.tag) : '';
    const credit = opts.credit ? escapeHtmlText(opts.credit) : '';
    const safeImg = opts.imageSrc ? escapeHtmlText(opts.imageSrc) : '';
    const cardW = isPortrait ? 196 : 206;
    const photoH = isPortrait ? 210 : 224;
    const edgeOffset = isPortrait ? 44 : 58;
    const topOffset = isPortrait ? 130 : 62;
    const monogram = escapeHtmlText((opts.title ?? 'P').trim().slice(0, 2).toUpperCase());
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  .card {
    position: absolute;
    ${side}: ${edgeOffset}px;
    top: ${topOffset}px;
    width: ${cardW}px;
    display: flex;
    flex-direction: column;
    align-items: ${alignRight ? 'flex-end' : 'flex-start'};
    text-align: ${alignRight ? 'right' : 'left'};
  }
  .print {
    width: 100%;
    padding: 5px;
    background: #f4f1ea;
    border-radius: 1px;
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.28);
  }
  .frame { position: relative; width: 100%; height: ${photoH}px; background: #1e2126; overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .frame img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; display: block; filter: contrast(1.03); }
  .monogram { width: 76px; height: 76px; border-radius: 50%; border: 1px solid rgba(245, 242, 235, 0.55); display: flex; align-items: center; justify-content: center; font-family: Georgia, serif; font-size: 30px; color: #f5f2eb; letter-spacing: 2px; }
  .meta { margin-top: 10px; display: flex; flex-direction: column; align-items: ${alignRight ? 'flex-end' : 'flex-start'}; gap: 3px; }
  .tag { font-size: 10px; font-weight: 500; letter-spacing: 3px; text-transform: uppercase; color: rgba(245, 242, 235, 0.78); text-shadow: 0 1px 10px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.95); }
  .name { font-family: "Songti SC", "STSong", "Noto Serif SC", "Microsoft YaHei", serif; font-size: 21px; font-weight: 500; line-height: 1.2; letter-spacing: 1.2px; color: #faf8f4; text-shadow: 0 2px 14px rgba(0, 0, 0, 0.90), 0 1px 3px rgba(0, 0, 0, 0.92); }
  .role { font-size: 13px; font-weight: 400; line-height: 1.35; color: rgba(245, 242, 235, 0.88); text-shadow: 0 1px 12px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.95); }
  .credit { margin-top: 1px; font-size: 10px; color: rgba(245, 242, 235, 0.68); letter-spacing: 0.3px; text-shadow: 0 1px 10px rgba(0, 0, 0, 0.94); }
</style>
</head>
<body>
  <div class="card" id="card">
    <div class="print">
      <div class="frame">
        ${safeImg ? `<img id="portrait" src="${safeImg}" alt="${title}">` : `<div class="monogram" id="monogram">${monogram}</div>`}
      </div>
    </div>
    <div class="meta">
      ${tag ? `<div class="tag" data-edit-key="tag">${tag}</div>` : ''}
      <div class="name" id="title" data-edit-key="title">${title}</div>
      <div class="role" id="subtitle" data-edit-key="subtitle">${subtitle}</div>
      ${credit ? `<div class="credit" data-edit-key="credit">${credit}</div>` : ''}
    </div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.62);
    const exit = t > ${duration} - 0.50 ? easeOut((${duration} - t) / 0.50) : 1;
    const p = Math.min(enter, exit);
    const card = document.getElementById('card');
    card.style.opacity = String(p);
    card.style.transform = \`translateX(\${(1 - enter) * ${slideSign * 14}}px)\`;
    const img = document.getElementById('portrait');
    if (img) {
      const ken = 1 + Math.min(1, Math.max(0, t / ${duration})) * 0.03;
      img.style.transform = \`scale(\${ken})\`;
    }
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'quote-card') {
    const isPortrait = height > width;
    const tag = opts.tag ? escapeHtmlText(opts.tag) : '';
    const question = opts.question ? escapeHtmlText(opts.question) : '';
    const credit = opts.credit ? escapeHtmlText(opts.credit) : '';
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  /* Asymmetric documentary sky-corner whisper: zero full-screen veil, zero centered Keynote slide */
  .panel {
    position: absolute;
    left: ${isPortrait ? 48 : 82}px;
    top: ${isPortrait ? 140 : 96}px;
    max-width: ${isPortrait ? 620 : 640}px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    text-align: left;
  }
  .eyebrow { font-size: 11px; font-weight: 500; letter-spacing: 4px; color: rgba(246, 243, 236, 0.78); text-transform: uppercase; margin-bottom: 10px; text-shadow: 0 1px 10px rgba(0, 0, 0, 0.85); }
  .qline { font-size: 16px; font-weight: 400; color: rgba(245, 242, 235, 0.82); margin-bottom: 10px; line-height: 1.4; text-shadow: 0 1px 12px rgba(0, 0, 0, 0.88); }
  .quote {
    font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
    font-size: ${isPortrait ? 34 : 38}px;
    font-weight: 500;
    line-height: 1.42;
    letter-spacing: 3px;
    color: #faf8f4;
    text-shadow: 0 3px 22px rgba(0, 0, 0, 0.82), 0 1px 4px rgba(0, 0, 0, 0.88);
  }
  .footer { margin-top: 14px; display: flex; align-items: center; gap: 14px; }
  .rail { width: 28px; height: 1px; background: rgba(250, 248, 244, 0.65); transform-origin: left; }
  .author { font-size: 15px; font-weight: 400; letter-spacing: 1.8px; color: rgba(250, 248, 244, 0.88); text-shadow: 0 2px 12px rgba(0, 0, 0, 0.88), 0 1px 3px rgba(0, 0, 0, 0.9); }
  .credit { margin-top: 5px; padding-left: 42px; font-family: Georgia, serif; font-style: italic; font-size: 13px; letter-spacing: 0.4px; color: rgba(245, 242, 235, 0.72); text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9); }
</style>
</head>
<body>
  <div class="panel" id="panel">
    ${tag ? `<div class="eyebrow" data-edit-key="tag">${tag}</div>` : ''}
    ${question ? `<div class="qline" id="question" data-edit-key="question">${question}</div>` : ''}
    <div class="quote" id="title" data-edit-key="title">${title}</div>
    <div class="footer">
      <div class="rail" id="rail"></div>
      <div class="author" id="subtitle" data-edit-key="subtitle">${subtitle}</div>
    </div>
    ${credit ? `<div class="credit" data-edit-key="credit">${credit}</div>` : ''}
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.78);
    const exit = t > ${duration} - 0.55 ? easeOut((${duration} - t) / 0.55) : 1;
    const p = Math.min(enter, exit);
    const panel = document.getElementById('panel');
    panel.style.opacity = String(p);
    panel.style.transform = \`translateY(\${(1 - enter) * 10}px)\`;
    document.getElementById('rail').style.transform = \`scaleX(\${easeOut((t - 0.12) / 0.60)})\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'three-col-spotlight') {
    const isPortrait = height > width;
    const rawItems = (opts.items && opts.items.length > 0
      ? opts.items
      : [
          { label: '01', title: '坡道与铃声' },
          { label: '02', title: '海风与浪壁' },
          { label: '03', title: '峭壁与晚霞' },
        ]).slice(0, 3);
    const rowsHtml = rawItems
      .map(
        (item, idx) => `
      <div class="row" id="col-${idx}">
        <span class="tick" id="tick-${idx}"></span>
        <span class="kicker" data-edit-key="item-${idx + 1}-label">${escapeHtmlText(item.label)}</span>
        <span class="ctitle" data-edit-key="item-${idx + 1}-title">${escapeHtmlText(item.title)}</span>
      </div>`,
      )
      .join('');
    const count = rawItems.length;
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  /* Compact upper-left documentary chapter index: zero dark veil, zero 3-column PPT grid! */
  .scrim {
    position: absolute;
    inset: 0;
    background: radial-gradient(560px 340px at 0% 0%, rgba(8, 10, 14, 0.36) 0%, rgba(8, 10, 14, 0.12) 45%, rgba(8, 10, 14, 0) 72%);
    pointer-events: none;
  }
  .stage {
    position: absolute;
    left: ${isPortrait ? 44 : 64}px;
    top: ${isPortrait ? 86 : 52}px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .head { display: flex; flex-direction: column; gap: 3px; margin-bottom: 4px; }
  .sub { font-size: 10px; font-weight: 500; letter-spacing: 3.5px; color: rgba(246, 243, 236, 0.72); text-transform: uppercase; text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9); }
  .htitle { font-family: "Songti SC", "STSong", "Noto Serif SC", "Microsoft YaHei", serif; font-size: 16px; font-weight: 500; letter-spacing: 2px; color: rgba(250, 248, 244, 0.86); text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9); }
  .list { display: flex; flex-direction: column; gap: 11px; }
  .row { display: flex; align-items: center; gap: 12px; }
  .tick { width: 14px; height: 1px; background: rgba(250, 248, 244, 0.40); transform-origin: left; }
  .kicker { font-size: 11px; font-weight: 500; letter-spacing: 2px; color: rgba(246, 243, 236, 0.78); text-shadow: 0 1px 10px rgba(0, 0, 0, 0.92), 0 1px 2px rgba(0, 0, 0, 0.95); }
  .ctitle { font-family: "Songti SC", "STSong", "Noto Serif SC", "Microsoft YaHei", serif; font-size: 21px; font-weight: 500; letter-spacing: 2px; color: #faf8f4; text-shadow: 0 2px 14px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.95); }
</style>
</head>
<body>
  <div class="scrim" id="veil"></div>
  <div class="stage" id="stage">
    <div class="head">
      <div class="sub" id="subtitle" data-edit-key="subtitle">${subtitle}</div>
      <div class="htitle" id="title" data-edit-key="title">${title}</div>
    </div>
    <div class="list">${rowsHtml}</div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const cardCount = ${count};
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.65);
    const exit = t > ${duration} - 0.50 ? easeOut((${duration} - t) / 0.50) : 1;
    const alpha = Math.min(enter, exit);
    document.getElementById('stage').style.opacity = String(alpha);
    document.getElementById('veil').style.opacity = String(alpha);
    const phaseDur = Math.max(0.45, (${duration} - 1.0) / Math.max(1, cardCount));
    const activeIdx = t < ${duration} - 0.6 ? Math.min(cardCount - 1, Math.floor(Math.max(0, t - 0.4) / phaseDur)) : -1;
    for (let i = 0; i < cardCount; i++) {
      const el = document.getElementById('col-' + i);
      const tick = document.getElementById('tick-' + i);
      const cEnter = easeOut((t - 0.14 * i) / 0.50);
      const isFocus = activeIdx === -1 || activeIdx === i;
      el.style.opacity = String(cEnter * (isFocus ? 1 : 0.48));
      el.style.transform = \`translateX(\${(1 - cEnter) * -8}px)\`;
      tick.style.width = activeIdx === i ? '22px' : '10px';
      tick.style.background = activeIdx === i ? '#faf8f4' : 'rgba(250, 248, 244, 0.42)';
    }
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  if (opts.template === 'timeline-stepper') {
    const isPortrait = height > width;
    const rawItems = (opts.items && opts.items.length > 0
      ? opts.items
      : [
          { label: '08:30', title: '旧金山' },
          { label: '13:00', title: '太平洋海岸' },
          { label: '18:30', title: '优胜美地' },
        ]).slice(0, 5);
    const count = rawItems.length;
    const nodesHtml = rawItems
      .map(
        (item, idx) => `
      <div class="node" id="node-${idx}">
        <div class="ring" id="ring-${idx}"></div>
        <div class="ncopy">
          <div class="ntitle" data-edit-key="step-${idx + 1}-title">${escapeHtmlText(item.title)}</div>
          <div class="nlabel" data-edit-key="step-${idx + 1}-label">${escapeHtmlText(item.label)}</div>
        </div>
      </div>`,
      )
      .join('');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  /* Quiet left-margin vertical route trail: zero full-width banner, zero sky blocking */
  .scrim {
    position: absolute;
    inset: 0;
    background: radial-gradient(460px 380px at 0% 10%, rgba(8, 10, 14, 0.46) 0%, rgba(8, 10, 14, 0.16) 46%, rgba(8, 10, 14, 0) 74%);
    pointer-events: none;
  }
  .dock {
    position: absolute;
    left: ${isPortrait ? 44 : 64}px;
    top: ${isPortrait ? 90 : 54}px;
  }
  .sub { font-size: 11px; font-weight: 500; letter-spacing: 3.5px; color: rgba(250, 248, 244, 0.90); text-transform: uppercase; margin-bottom: 14px; text-shadow: 0 2px 12px rgba(0, 0, 0, 0.96), 0 1px 3px rgba(0, 0, 0, 0.98); }
  .track { position: relative; display: flex; flex-direction: column; gap: 20px; padding-left: 22px; }
  .rail-bg { position: absolute; left: 4px; top: 6px; bottom: 6px; width: 1px; background: rgba(250, 248, 244, 0.34); }
  .rail-fill { position: absolute; left: 4px; top: 6px; bottom: 6px; width: 1.5px; background: #faf8f4; transform-origin: top; }
  .node { position: relative; display: flex; align-items: flex-start; gap: 12px; }
  .ring { position: absolute; left: -21px; top: 6px; width: 7px; height: 7px; border-radius: 50%; background: rgba(10, 12, 16, 0.75); border: 1.5px solid rgba(250, 248, 244, 0.6); }
  .ncopy { display: flex; flex-direction: column; gap: 2px; }
  .ntitle { font-family: "Songti SC", "STSong", "Noto Serif SC", "Microsoft YaHei", serif; font-size: 20px; font-weight: 500; color: #faf8f4; letter-spacing: 1.5px; line-height: 1.2; text-shadow: 0 2px 14px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.95); }
  .nlabel { font-size: 11px; font-weight: 500; letter-spacing: 2px; color: rgba(250, 248, 244, 0.90); text-shadow: 0 2px 12px rgba(0, 0, 0, 0.96), 0 1px 3px rgba(0, 0, 0, 0.98); }
</style>
</head>
<body>
  <div class="scrim" id="scrim"></div>
  <div class="dock" id="dock">
    <div class="sub" id="subtitle" data-edit-key="subtitle">${subtitle || title}</div>
    <div class="track">
      <div class="rail-bg"></div>
      <div class="rail-fill" id="railFill"></div>
      ${nodesHtml}
    </div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const nodeCount = ${count};
window.film = {
  width: ${width}, height: ${height}, duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.62);
    const exit = t > ${duration} - 0.48 ? easeOut((${duration} - t) / 0.48) : 1;
    const p = Math.min(enter, exit);
    const dock = document.getElementById('dock');
    dock.style.opacity = String(p);
    dock.style.transform = \`translateX(\${(1 - enter) * -10}px)\`;
    document.getElementById('scrim').style.opacity = String(p);
    const progress = Math.min(1, Math.max(0, (t - 0.30) / Math.max(0.5, ${duration} - 0.95)));
    document.getElementById('railFill').style.transform = \`scaleY(\${progress})\`;
    for (let i = 0; i < nodeCount; i++) {
      const threshold = nodeCount <= 1 ? 0 : i / (nodeCount - 1);
      const reached = progress + 0.04 >= threshold;
      const ring = document.getElementById('ring-' + i);
      const node = document.getElementById('node-' + i);
      ring.style.borderColor = reached ? '#faf8f4' : 'rgba(250, 248, 244, 0.50)';
      ring.style.background = reached ? '#faf8f4' : 'rgba(10, 12, 16, 0.70)';
      node.style.opacity = reached ? '1' : '0.58';
    }
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
  }

  // Default: vlog-intro (pure airy cinema title directly over bright natural footage — zero dark screen veil)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #faf8f4; }
  .stage { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 80px 140px; text-align: center; }
  h1 {
    font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
    font-size: 64px;
    font-weight: 500;
    letter-spacing: 16px;
    padding-left: 16px;
    line-height: 1.2;
    color: #faf8f4;
    text-shadow: 0 4px 26px rgba(0, 0, 0, 0.62), 0 1px 6px rgba(0, 0, 0, 0.55);
  }
  .eyebrow {
    margin-top: 14px;
    font-size: 13px;
    font-weight: 400;
    letter-spacing: 7px;
    padding-left: 7px;
    text-transform: uppercase;
    color: rgba(250, 248, 244, 0.86);
    text-shadow: 0 2px 14px rgba(0, 0, 0, 0.72), 0 1px 3px rgba(0, 0, 0, 0.75);
  }
</style>
</head>
<body>
  <div class="stage" id="stage">
    <h1 id="title" data-edit-key="title">${title}</h1>
    <div class="eyebrow" id="subtitle" data-edit-key="subtitle">${subtitle}</div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.80);
    const exit = t > ${duration} - 0.55 ? easeOut((${duration} - t) / 0.55) : 1;
    const alpha = Math.min(enter, exit);
    const stage = document.getElementById('stage');
    stage.style.opacity = String(alpha);
    document.getElementById('title').style.transform = \`translateY(\${(1 - enter) * 10}px)\`;
    document.getElementById('subtitle').style.transform = \`translateY(\${(1 - enter) * 6}px)\`;
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
}

export interface CollageBrollOptions {
  title: string;
  subtitle?: string;
  bgColor?: string;
  accentColor?: string;
  duration?: number;
  width?: number;
  height?: number;
  elements?: string[];
}

/**
 * Generates a gbro-collage-broll inspired halftone paper-collage stop-motion HTML page.
 * Starts from an empty paper color field and snaps cutout cards sequentially into place.
 */
export function generateCollageBrollHtml(opts: CollageBrollOptions): string {
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const duration = opts.duration ?? 4.5;
  const bg = opts.bgColor ?? '#5b21b6';
  const accent = opts.accentColor ?? '#fde047';
  const title = escapeHtmlText(opts.title);
  const subtitle = escapeHtmlText(opts.subtitle ?? 'HALFTONE PAPER COLLAGE');
  const items = (opts.elements && opts.elements.length > 0
    ? opts.elements
    : ['隐喻核心剪贴', '高反差标注卡', '停格节奏条']
  ).slice(0, 4);

  const cardsHtml = items
    .map(
      (item, idx) =>
        `<div class="cutout c${idx}" id="cut${idx}"><div class="halftone"></div><span>${escapeHtmlText(
          item
        )}</span></div>`
    )
    .join('\n    ');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: ${bg}; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }
  .grain { position: absolute; inset: 0; background-image: radial-gradient(rgba(0,0,0,0.22) 1.5px, transparent 1.5px); background-size: 10px 10px; opacity: 0.45; }
  .sheet { position: relative; width: 100%; height: 100%; padding: 70px; display: flex; flex-direction: column; justify-content: center; align-items: center; }
  .banner { background: #111318; color: #fff; padding: 20px 38px; border: 4px solid #fff; box-shadow: 12px 12px 0 rgba(0,0,0,0.45); transform: rotate(-1.5deg); text-align: center; z-index: 4; }
  .sub { font-size: 22px; font-weight: 800; letter-spacing: 5px; color: ${accent}; margin-bottom: 10px; }
  .banner h1 { font-size: 64px; font-weight: 900; }
  .cards { display: flex; gap: 28px; margin-top: 44px; z-index: 3; flex-wrap: wrap; justify-content: center; }
  .cutout { position: relative; min-width: 240px; padding: 24px 30px; background: #f8fafc; color: #0f172a; border: 4px solid #0f172a; box-shadow: 10px 10px 0 #0f172a; font-size: 30px; font-weight: 900; overflow: hidden; }
  .cutout.c1 { background: ${accent}; transform: rotate(2.5deg); }
  .cutout.c2 { background: #e2e8f0; transform: rotate(-2deg); }
  .halftone { position: absolute; inset: 0; background-image: radial-gradient(rgba(15,23,42,0.16) 2px, transparent 2px); background-size: 8px 8px; pointer-events: none; }
  .cutout span { position: relative; z-index: 2; }
</style>
</head>
<body>
  <div class="grain"></div>
  <div class="sheet">
    <div class="banner" id="banner"><div class="sub">${subtitle}</div><h1 id="title">${title}</h1></div>
    <div class="cards">${cardsHtml}</div>
  </div>
<script>
const snapStep = (t, fps = 12) => Math.floor(t * fps) / fps;
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(rawT) {
    const t = snapStep(rawT, 12);
    const banner = document.getElementById('banner');
    const bp = Math.min(1, Math.max(0, (t - 0.15) / 0.25));
    banner.style.opacity = bp > 0.05 ? '1' : '0';
    banner.style.transform = \`translateY(\${(1 - bp) * -120}px) rotate(\${-1.5 + (1 - bp) * 6}deg)\`;
    const count = ${items.length};
    for (let i = 0; i < count; i++) {
      const el = document.getElementById('cut' + i);
      if (!el) continue;
      const start = 0.55 + i * 0.45;
      const p = Math.min(1, Math.max(0, (t - start) / 0.2));
      el.style.opacity = p > 0.05 ? '1' : '0';
      const dir = i % 2 === 0 ? -1 : 1;
      el.style.transform = \`translateX(\${(1 - p) * dir * 180}px) rotate(\${(i === 1 ? 2.5 : -2) + (1 - p) * 12}deg)\`;
    }
  }
};
window.film.frame(0);
</script>
</body>
</html>`;
}
