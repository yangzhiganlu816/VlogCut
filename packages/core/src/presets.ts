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
];

// Explicit subtitle presets (bottom-of-frame captions). Title/label presets stay 'title'.
const SUBTITLE_PRESET_IDS = new Set<string>([
  'vlog-yellow-sub',
  'vlog-white-sub',
  'xhs-bilingual-minimal',
  'xhs-magazine-sub',
  'trend-karaoke-pop',
  'trend-karaoke-pill',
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
  | 'xhs-editorial-title';

export interface SceneTemplateOptions {
  template: SceneTemplateId;
  title?: string;
  subtitle?: string;
  accentColor?: string;
  duration?: number;
  width?: number;
  height?: number;
  collageItems?: string[];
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
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }
  .wrap { position: absolute; left: 84px; bottom: 130px; display: flex; align-items: center; gap: 18px; padding: 18px 30px; border-radius: 999px; background: rgba(13, 15, 20, 0.84); border: 2px solid ${accent}; box-shadow: 0 18px 40px rgba(0,0,0,0.45); backdrop-filter: blur(12px); }
  .dot { width: 18px; height: 18px; border-radius: 50%; background: ${accent}; box-shadow: 0 0 18px ${accent}; }
  .title { font-size: 38px; font-weight: 800; color: #ffffff; letter-spacing: 1px; }
  .sub { font-size: 26px; color: ${accent}; font-weight: 600; }
</style>
</head>
<body>
  <div class="wrap" id="badge">
    <div class="dot" id="dot"></div>
    <div>
      <div class="title" id="title">${title}</div>
      <div class="sub" id="subtitle">${subtitle}</div>
    </div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.45);
    const exit = t > ${duration} - 0.4 ? easeOut((${duration} - t) / 0.4) : 1;
    const p = Math.min(enter, exit);
    const badge = document.getElementById('badge');
    badge.style.opacity = String(p);
    badge.style.transform = \`translateX(\${(1 - p) * -60}px) scale(\${0.92 + 0.08 * p})\`;
    const pulse = 1 + Math.sin(t * 6) * 0.16;
    document.getElementById('dot').style.transform = \`scale(\${pulse})\`;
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

  // Default: vlog-intro
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: radial-gradient(circle at 25% 20%, rgba(0, 224, 198, 0.28), rgba(10, 12, 18, 0.86) 65%); font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #fff; }
  .stage { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 80px; text-align: center; }
  .eyebrow { display: inline-flex; align-items: center; gap: 10px; padding: 10px 26px; border-radius: 999px; border: 1.5px solid ${accent}; background: rgba(0, 224, 198, 0.14); color: ${accent}; font-size: 26px; font-weight: 700; letter-spacing: 3px; margin-bottom: 32px; }
  h1 { font-size: 104px; font-weight: 900; letter-spacing: 4px; line-height: 1.1; text-shadow: 0 12px 36px rgba(0,0,0,0.55); }
  .line { width: 420px; height: 6px; border-radius: 99px; background: rgba(255,255,255,0.16); margin-top: 38px; overflow: hidden; }
  .fill { height: 100%; width: 100%; background: ${accent}; transform-origin: left; }
</style>
</head>
<body>
  <div class="stage" id="stage">
    <div class="eyebrow" id="subtitle">${subtitle}</div>
    <h1 id="title">${title}</h1>
    <div class="line"><div class="fill" id="fill"></div></div>
  </div>
<script>
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.film = {
  width: ${width},
  height: ${height},
  duration: ${duration},
  frame(t) {
    const enter = easeOut(t / 0.5);
    const exit = t > ${duration} - 0.35 ? Math.max(0, (${duration} - t) / 0.35) : 1;
    const alpha = Math.min(enter, exit);
    const stage = document.getElementById('stage');
    stage.style.opacity = String(alpha);
    document.getElementById('title').style.transform = \`translateY(\${(1 - enter) * 40}px) scale(\${0.94 + 0.06 * enter})\`;
    document.getElementById('subtitle').style.transform = \`translateY(\${(1 - enter) * 20}px)\`;
    document.getElementById('fill').style.transform = \`scaleX(\${Math.min(1, Math.max(0, t / ${duration}))})\`;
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
