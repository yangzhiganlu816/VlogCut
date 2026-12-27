import {prioritizeRender} from './perception/runtime.js';
import fs from 'node:fs';
import path from 'node:path';
import type { AudioEqPreset, Clip, ExportOptions, LoudnessTarget, ProjectDocument, VideoEncoderMode } from '@vlogcut/core';
import {
  buildPiecewiseKeyframeExpr,
  evaluateClipTransformAt,
  getProjectDuration,
  gradeSpans,
  sampleClipKeyframeValues,
  splitKaraokeTokens,
  wrapCjkSubtitle,
} from '@vlogcut/core';
import { resolveProjectCacheDir } from './cache-dir.js';
import { execBinary, getFfmpegPath } from './ffmpeg.js';
import { buildVideoEncoderArgs, detectGpuCapabilities } from './gpu.js';
import { probeMedia } from './probe.js';
import { getProxyStatus } from './proxy.js';
import { planPreviewBlocks, planSmartRenderBlocks, type PreviewRenderTimings } from './preview-cache.js';
import { HeadlessSceneRenderer, type RasterizedSceneSequence } from './scene-rasterizer.js';

function eqFilterForPreset(preset?: AudioEqPreset): string | null {
  switch (preset) {
    case 'voice-denoise':
      return 'highpass=f=80,afftdn=nr=12:nf=-35:tn=1';
    case 'clear-voice':
      return 'highpass=f=90,equalizer=f=3000:width_type=o:width=1.2:g=4,acompressor';
    case 'bgm-duck':
      return 'lowpass=f=4500,volume=0.65';
    case 'podcast':
      return 'highpass=f=80,equalizer=f=200:width_type=o:width=1:g=2,equalizer=f=3500:width_type=o:width=1.2:g=3,acompressor';
    case 'warm-bass':
      return 'equalizer=f=120:width_type=o:width=1.2:g=4';
    default:
      return null;
  }
}

function loudnessFilter(target?: LoudnessTarget): string | null {
  switch (target) {
    case 'youtube-14':
      return 'loudnorm=I=-14:TP=-1.5:LRA=11';
    case 'podcast-16':
      return 'loudnorm=I=-16:TP=-1.5:LRA=11';
    case 'broadcast-23':
      return 'loudnorm=I=-23:TP=-2:LRA=7';
    default:
      return null;
  }
}

function formatAssTime(seconds: number): string {
  const ticks = Math.round(Math.max(0, seconds) * 100);
  const h = Math.floor(ticks / 360000);
  const m = Math.floor(ticks / 6000) % 60;
  const sec = Math.floor(ticks / 100) % 60;
  const cs = ticks % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

interface AssColor {
  bgr: string; // B B G G R R
  alpha: string; // ASS alpha: 00 = opaque, FF = transparent
}

function parseAssColor(input: string | undefined, fallbackAlpha = '00'): AssColor | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  if (!raw || raw === 'transparent') return null;
  const named: Record<string, string> = {
    black: '#000000',
    white: '#ffffff',
    red: '#ff0000',
    yellow: '#ffff00',
    gray: '#808080',
    grey: '#808080',
  };
  const normalized = named[raw] ?? raw;
  let r = 255;
  let g = 255;
  let b = 255;
  let opacity = 1;

  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(normalized);
  if (rgba) {
    r = Math.max(0, Math.min(255, Math.round(Number(rgba[1]))));
    g = Math.max(0, Math.min(255, Math.round(Number(rgba[2]))));
    b = Math.max(0, Math.min(255, Math.round(Number(rgba[3]))));
    if (rgba[4] !== undefined) opacity = Math.max(0, Math.min(1, Number(rgba[4])));
  } else {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(normalized);
    if (!hex) return null;
    let h = hex[1];
    if (h.length === 3) h = h.split('').map((c) => `${c}${c}`).join('');
    r = Number.parseInt(h.slice(0, 2), 16);
    g = Number.parseInt(h.slice(2, 4), 16);
    b = Number.parseInt(h.slice(4, 6), 16);
    if (h.length === 8) opacity = Number.parseInt(h.slice(6, 8), 16) / 255;
  }
  if (opacity <= 0.001) return null;
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  const assAlpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, '0').toUpperCase();
  return {
    bgr: `${toHex(b)}${toHex(g)}${toHex(r)}`,
    alpha: opacity >= 0.999 ? fallbackAlpha.toUpperCase() : assAlpha,
  };
}

function assColorTag(c: AssColor): string {
  return `&H${c.bgr}&`;
}

function escapeAssText(text: string): string {
  // Escape literal backslashes first so user text like "C:\\new" or "\\N" is
  // not interpreted as an ASS line break/hard-space escape.
  return text
    .replace(/\\/g, '\\\u200B')
    .replace(/\r?\n/g, '\\N')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

export function resolveAssFontName(fontFamily?: string): string {
  if (!fontFamily) return 'Microsoft YaHei';
  const families = fontFamily
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
  if (families.length === 0) return 'Microsoft YaHei';
  const first = families[0];
  const firstLower = first.toLowerCase();
  const hasSansFamily = families.some((f) =>
    /^(sans-serif|microsoft yahei|pingfang sc|heiti sc|arial|helvetica|sf pro)/i.test(f)
  );
  const isExplicitSerif =
    /^(serif|songti sc|stsong|simsun|noto serif|source han serif)/i.test(first) &&
    !/sans-serif/i.test(first);
  if (isExplicitSerif && !hasSansFamily) return 'SimSun';
  if (firstLower === 'sans-serif' || firstLower === 'serif') {
    return firstLower === 'serif' ? 'SimSun' : 'Microsoft YaHei';
  }
  if (process.platform === 'win32') {
    const yahei = families.find((f) => /yahei/i.test(f));
    if (yahei && /^(pingfang sc|sf pro|helvetica|arial|sans-serif)/i.test(first)) {
      return 'Microsoft YaHei';
    }
  }
  return first || 'Microsoft YaHei';
}

function estimateTokenWidthPx(token: string, fontSize: number, spacingPx: number): number {
  let width = 0;
  for (const ch of Array.from(token)) {
    if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef，。！？、；：…—]/.test(ch)) {
      width += fontSize;
    } else if (ch === ' ') {
      width += fontSize * 0.3;
    } else if (/[A-Z0-9]/.test(ch)) {
      width += fontSize * 0.62;
    } else if (/[a-z]/.test(ch)) {
      width += fontSize * 0.52;
    } else {
      width += fontSize * 0.4;
    }
    width += spacingPx;
  }
  return width;
}

export function buildAssFileContent(doc: ProjectDocument, targetW: number, targetH: number): string {
  const scaleX = targetW / Math.max(1, doc.width);
  const scaleY = targetH / Math.max(1, doc.height);
  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${targetW}`,
    `PlayResY: ${targetH}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Microsoft YaHei,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,48,1',
    // BorderStyle=3 renders a filled box behind the line; used for backgroundColor.
    'Style: BgBox,Microsoft YaHei,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,3,0,0,2,40,40,48,1',
    // BorderStyle=3 pill used for active karaoke tokens with highlightBgColor.
    'Style: KaraPill,Microsoft YaHei,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,3,0,0,2,40,40,48,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const textClips: Clip[] = [];
  for (const track of doc.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      if ((clip.type === 'text' || clip.type === 'subtitle') && clip.text?.content) {
        textClips.push(clip);
      }
    }
  }

  for (const clip of textClips) {
    const t = clip.text!;
    const start = formatAssTime(clip.at);
    const end = formatAssTime(clip.at + clip.duration);
    const fontName = resolveAssFontName(t.fontFamily);
    const fontSize = Math.max(16, Math.round((t.fontSize || 48) * scaleY));
    const logicalFontSize = t.fontSize || 48;
    const cx = Math.round((clip.transform.left + clip.transform.width / 2) * scaleX);
    const cy = Math.round((clip.transform.top + clip.transform.height / 2) * scaleY);
    const boxLeft = clip.transform.left * scaleX;
    const boxWidth = clip.transform.width * scaleX;
    const align = t.align ?? 'center';
    const sidePadding = Math.round(24 * scaleX);
    const anchor = align === 'left' ? '4' : align === 'right' ? '6' : '5';
    const posX =
      align === 'left'
        ? Math.round(boxLeft + sidePadding)
        : align === 'right'
        ? Math.round(boxLeft + boxWidth - sidePadding)
        : cx;
    const primary = parseAssColor(t.color) ?? { bgr: 'FFFFFF', alpha: '00' };
    const outline = parseAssColor(t.strokeColor ?? '#000000') ?? { bgr: '000000', alpha: '00' };
    const backgroundColor = parseAssColor(t.backgroundColor);
    const highlightColor = parseAssColor(t.highlightColor ?? '#FFD60A') ?? { bgr: '0AD6FF', alpha: '00' };
    const highlightBg = parseAssColor(t.highlightBgColor);
    const borderW = Math.max(0, Math.round((t.strokeWidth ?? 3) * scaleY));
    const boldTag = t.bold ? '\\b1' : '\\b0';
    const italicTag = t.italic ? '\\i1' : '\\i0';
    const spacingTag = t.letterSpacing ? `\\fsp${Math.round(t.letterSpacing * scaleX)}` : '';
    const fadeTag = t.animationStyle === 'editorial-fade' ? '\\fad(240,220)' : '';
    const boxPad = Math.max(4, Math.round(logicalFontSize * 0.16 * scaleY));
    const fontTags = `\\fn${fontName}\\fs${fontSize}${boldTag}${italicTag}${spacingTag}\\1c${assColorTag(primary)}\\1a&H${primary.alpha}&`;
    const normalOutlineTags = `\\3c${assColorTag(outline)}\\3a&H${outline.alpha}&\\bord${borderW}`;
    const bgBoxTags = backgroundColor
      ? `\\3c${assColorTag(backgroundColor)}\\3a&H${backgroundColor.alpha}&\\bord${boxPad}`
      : normalOutlineTags;
    const styleName = backgroundColor ? 'BgBox' : 'Default';
    const baseTags = `{\\an${anchor}\\pos(${posX},${cy})${fontTags}${bgBoxTags}${fadeTag}}`;

    let primaryLine = t.content;
    let secondaryLine = t.secondaryContent?.trim() ?? '';
    if (!secondaryLine && t.presetId === 'xhs-bilingual-minimal' && t.content.includes('\n')) {
      const parts = t.content.split(/\r?\n/);
      primaryLine = parts[0] ?? t.content;
      secondaryLine = parts.slice(1).join(' ').trim();
    }

    const isKaraoke = t.animationStyle === 'karaoke-pop';
    const karaokeTokens = isKaraoke ? splitKaraokeTokens(primaryLine) : [];
    const hasSpaces = /\s+/.test(primaryLine.trim());

    // Pill karaoke (e.g. trend-karaoke-pill) needs per-token background boxes, which
    // ASS cannot express inside one line. Emit one positioned event per token/state
    // so the active token gets its pill background and the preview/export colors match.
    if (isKaraoke && highlightBg && karaokeTokens.length > 0) {
      const duration = Math.max(0.01, clip.duration);
      const spacingPx = Math.max(0, Math.round((t.letterSpacing ?? 0) * scaleX));
      const gapPx = hasSpaces ? logicalFontSize * 0.28 * scaleX : 0;
      const widths = karaokeTokens.map((tok) => estimateTokenWidthPx(tok, fontSize, spacingPx));
      const totalWidth = widths.reduce((a, b) => a + b, 0) + gapPx * Math.max(0, karaokeTokens.length - 1);
      let cursorX =
        align === 'left'
          ? boxLeft + sidePadding
          : align === 'right'
          ? boxLeft + boxWidth - sidePadding - totalWidth
          : boxLeft + boxWidth / 2 - totalWidth / 2;
      karaokeTokens.forEach((tok, i) => {
        const tokenCx = Math.round(cursorX + widths[i] / 2);
        cursorX += widths[i] + gapPx;
        const t0 = (i / karaokeTokens.length) * duration;
        const t1 = ((i + 1) / karaokeTokens.length) * duration;
        const tokenStart = clip.at + t0;
        const tokenEnd = clip.at + t1;
        const tokenBody = escapeAssText(tok);
        const common = `\\an5\\pos(${tokenCx},${cy})\\fn${fontName}\\fs${fontSize}${boldTag}${italicTag}${spacingTag}`;
        const normalTags = `{${common}\\1c${assColorTag(primary)}\\1a&H47&\\3c${assColorTag(outline)}\\3a&H${outline.alpha}&\\bord${borderW}}`;
        const passedTags = `{${common}\\1c${assColorTag(primary)}\\1a&H${primary.alpha}&\\3c${assColorTag(outline)}\\3a&H${outline.alpha}&\\bord${borderW}}`;
        const activePillTags = `{${common}\\1c${assColorTag(highlightColor)}\\1a&H${highlightColor.alpha}&\\3c${assColorTag(highlightBg)}\\3a&H${highlightBg.alpha}&\\bord${Math.max(2, Math.round(logicalFontSize * 0.14 * scaleY))}\\t(0,60,\\fscx114\\fscy114)}`;
        if (t0 > 0.001) {
          lines.push(`Dialogue: 0,${formatAssTime(clip.at)},${formatAssTime(tokenStart)},Default,,0,0,0,,${normalTags}${tokenBody}`);
        }
        lines.push(`Dialogue: 0,${formatAssTime(tokenStart)},${formatAssTime(tokenEnd)},KaraPill,,0,0,0,,${activePillTags}${tokenBody}`);
        if (t1 < duration - 0.001) {
          lines.push(`Dialogue: 0,${formatAssTime(tokenEnd)},${formatAssTime(clip.at + duration)},Default,,0,0,0,,${passedTags}${tokenBody}`);
        }
      });
      continue;
    }

    let bodyAss = '';
    if (isKaraoke) {
      const tokens = karaokeTokens;
      const durMs = Math.max(100, Math.round(clip.duration * 1000));
      const sep = hasSpaces ? ' ' : '';
      bodyAss = tokens
        .map((tok, i) => {
          const t0 = Math.round((i / tokens.length) * durMs);
          const t1 = Math.round(((i + 1) / tokens.length) * durMs);
          const popEnd = Math.min(t1, t0 + 60);
          const settleEnd = Math.min(durMs, t1 + 60);
          const preAlpha = i === 0 ? '' : '\\alpha&H47&';
          const tag = `{${preAlpha}\\t(${t0},${popEnd},\\alpha&H00&\\1c${assColorTag(highlightColor)}\\fscx116\\fscy116)\\t(${t1},${settleEnd},\\1c${assColorTag(primary)}\\fscx100\\fscy100)}`;
          return `${tag}${escapeAssText(tok)}${i < tokens.length - 1 ? sep : ''}`;
        })
        .join('');
    } else {
      const shouldAutoWrap =
        !t.noAutoWrap &&
        !primaryLine.includes('\n') &&
        (clip.type === 'subtitle' || t.presetId === 'subtitle-pill-cn');
      if (shouldAutoWrap) {
        const usableW = Math.max(240, boxWidth - sidePadding * 2);
        const charAdvance = Math.max(12, fontSize + Math.max(0, (t.letterSpacing ?? 0) * scaleX));
        const maxUnits = Math.max(12, Math.min(28, Math.floor((usableW / charAdvance) * 0.94)));
        bodyAss = escapeAssText(wrapCjkSubtitle(primaryLine, maxUnits));
      } else {
        bodyAss = escapeAssText(primaryLine);
      }
    }

    if (secondaryLine) {
      const secFs = Math.max(12, Math.round((t.secondaryFontSize ?? Math.max(18, Math.round((t.fontSize || 36) * 0.56))) * scaleY));
      const secCol = parseAssColor(t.secondaryColor ?? '#D8D8DC') ?? { bgr: 'DCD8D8', alpha: '00' };
      const secFsp = Math.max(1, Math.round(2 * scaleX));
      bodyAss += `\\N{\\fnArial\\fs${secFs}\\b0\\fsp${secFsp}\\1c${assColorTag(secCol)}\\1a&H${secCol.alpha}&\\bord0}${escapeAssText(secondaryLine)}`;
    }

    lines.push(`Dialogue: 0,${start},${end},${styleName},,0,0,0,,${baseTags}${bodyAss}`);
  }

  return lines.join('\n') + '\n';
}

function buildAtempoChain(speed: number): string {
  const filters: string[] = [];
  let s = Math.max(0.1, Math.min(100, speed));
  while (s > 2.0) {
    filters.push('atempo=2.0');
    s /= 2.0;
  }
  while (s < 0.5) {
    filters.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1.0) > 0.001) {
    filters.push(`atempo=${s.toFixed(4)}`);
  }
  return filters.length > 0 ? filters.join(',') : 'anull';
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function resolveInsideProject(projectDir: string, relativePath: string, label: string): string {
  const projectRoot = path.resolve(projectDir);
  const cleaned = String(relativePath || '').trim();
  if (!cleaned) throw new Error(`Missing ${label} path.`);
  if (path.isAbsolute(cleaned)) {
    throw new Error(`${label} path must be relative to the project directory: ${relativePath}`);
  }
  const target = path.resolve(projectRoot, cleaned);
  const rel = path.relative(projectRoot, target);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Forbidden ${label} path outside project directory: ${relativePath}`);
  }
  return target;
}

export interface RenderResult {
  outputPath: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  encoderUsed: string;
  gpuName: string | null;
  elapsedMs: number;
  timings?: PreviewRenderTimings;
}

export function renderProjectToMp4(...args:Parameters<typeof renderInternal>):Promise<RenderResult>{
  return prioritizeRender(()=>renderInternal(...args));
}

function sliceDocForBlock(doc: ProjectDocument, startSec: number, endSec: number): ProjectDocument {
  const dur = Math.max(0.1, endSec - startSec);
  return {
    ...doc,
    tracks: doc.tracks.map((t) => ({
      ...t,
      clips: t.clips
        .filter((c) => !c.disabled && c.at + c.duration > startSec + 0.002 && c.at < endSec - 0.002)
        .map((c) => {
          if (c.type === 'adjustment') {
            const relStart = Math.max(0, c.at - startSec);
            const relEnd = Math.min(dur, c.at + c.duration - startSec);
            return {
              ...c,
              at: Number(relStart.toFixed(3)),
              duration: Number(Math.max(0.05, relEnd - relStart).toFixed(3)),
              outPoint: Number(Math.max(0.05, relEnd - relStart).toFixed(3)),
            };
          }
          return {
            ...c,
            at: Number(Math.max(0, c.at - startSec).toFixed(3)),
          };
        }),
    })),
  };
}

interface InternalRenderOptions extends ExportOptions {
  _mode?: 'full' | 'video-only';
  _forcedDurationSec?: number;
  _forcedFrameCount?: number;
}

function sliceVisualDocForBlock(doc: ProjectDocument, startSec: number, endSec: number): ProjectDocument {
  const sliced = sliceDocForBlock(doc, startSec, endSec);
  return {
    ...sliced,
    tracks: sliced.tracks
      .filter((t) => t.kind !== 'audio')
      .map((t) => ({
        ...t,
        clips: t.clips.filter((c) => c.type !== 'audio'),
      })),
  };
}

function appendAudioFilterGraph(params: {
  audioClips: Array<{ clip: Clip; fromVideo: boolean }>;
  audioInputIdx: Map<string, number>;
  totalDuration: number;
  loudnessTarget?: LoudnessTarget;
  seek: (clip: Clip) => number;
  args: string[];
  nextInput: number;
  filterParts: string[];
}): number {
  const { audioClips, audioInputIdx, totalDuration, loudnessTarget, seek, args, filterParts } = params;
  let nextInput = params.nextInput;
  const audioLabels: string[] = [];
  const voices: string[] = [];
  const music: string[] = [];

  audioClips.forEach((item, idx) => {
    const inIdx = audioInputIdx.get(item.clip.id);
    if (inIdx === undefined) return;
    const c = item.clip;
    const aChain: string[] = [
      `atrim=start=${(c.inPoint - seek(c)).toFixed(3)}:end=${(c.outPoint - seek(c)).toFixed(3)}`,
      'asetpts=PTS-STARTPTS',
      'aresample=44100',
    ];
    if (c.reverse) aChain.push('areverse');
    if (Math.abs(c.speed - 1) > 0.001) aChain.push(buildAtempoChain(c.speed));
    aChain.push(`apad,atrim=duration=${c.duration.toFixed(3)}`);
    const eq = eqFilterForPreset(c.audioEq);
    if (eq) aChain.push(eq);
    if (c.audioAutomation && c.audioAutomation.length >= 2) {
      const sortedPts = [...c.audioAutomation]
        .sort((a, b) => a.time - b.time)
        .map((p) => ({ t: Math.max(0, p.time), v: Math.max(0, Math.min(2, p.volume * c.volume)) }));
      const volExpr = buildPiecewiseKeyframeExpr(sortedPts, 't', 3);
      aChain.push(`volume='${volExpr}':eval=frame`);
    } else if (Math.abs(c.volume - 1) > 0.001) {
      aChain.push(`volume=${c.volume.toFixed(3)}`);
    }
    if (c.fadeIn && c.fadeIn > 0) aChain.push(`afade=t=in:st=0:d=${c.fadeIn.toFixed(3)}`);
    if (c.fadeOut && c.fadeOut > 0 && c.duration > c.fadeOut) {
      aChain.push(`afade=t=out:st=${(c.duration - c.fadeOut).toFixed(3)}:d=${c.fadeOut.toFixed(3)}`);
    }
    const delayMs = Math.max(0, Math.round(c.at * 1000));
    const label = `aud${idx}`;
    if (delayMs > 0) {
      // Prepend explicit silence instead of adelay: FFmpeg 9.1 stalls its filter/muxer
      // scheduler at the delayed clip boundary when adelay>0 combines with trim/tpad/enable.
      const delaySec = (delayMs / 1000).toFixed(3);
      const rawLabel = `audraw${idx}`;
      const silLabel = `audsil${idx}`;
      aChain.push('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');
      filterParts.push(`[${inIdx}:a]${aChain.join(',')}[${rawLabel}]`);
      filterParts.push(`anullsrc=r=44100:cl=stereo:d=${delaySec}[${silLabel}]`);
      filterParts.push(`[${silLabel}][${rawLabel}]concat=n=2:v=0:a=1[${label}]`);
    } else {
      filterParts.push(`[${inIdx}:a]${aChain.join(',')}[${label}]`);
    }
    const bus =
      c.audioEq === 'auto-duck'
        ? music
        : c.audioEq === 'clear-voice' || c.audioEq === 'voice-denoise' || c.audioEq === 'podcast'
        ? voices
        : audioLabels;
    bus.push(`[${label}]`);
  });

  if (voices.length && music.length) {
    // 先对齐、补齐对白，避免最后一句结束时侧链提前截断背景音乐。
    const mix = (sources: string[]) =>
      sources.join('') +
      (sources.length === 1 ? 'anull' : 'amix=inputs=' + sources.length + ':duration=longest:normalize=0');
    filterParts.push(mix(voices) + ',apad=whole_dur=' + totalDuration.toFixed(3) + ',asplit=2[voice][key]');
    filterParts.push(mix(music) + '[music]');
    filterParts.push('[music][key]sidechaincompress=threshold=0.025:ratio=6:attack=20:release=350[ducked]');
    audioLabels.push('[voice]', '[ducked]');
  } else {
    audioLabels.push(...voices, ...music);
  }
  const loud = loudnessFilter(loudnessTarget);
  const loudSuffix = loud ? `,${loud}` : '';

  if (audioLabels.length === 0) {
    // Silent base track so output MP4 always has clean audio stream
    args.push('-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=44100:d=${totalDuration.toFixed(3)}`);
    const silentIdx = nextInput++;
    filterParts.push(`[${silentIdx}:a]anull[aout]`);
  } else if (audioLabels.length === 1) {
    filterParts.push(`${audioLabels[0]}apad=whole_dur=${totalDuration.toFixed(3)}${loudSuffix}[aout]`);
  } else {
    filterParts.push(
      `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0,apad=whole_dur=${totalDuration.toFixed(3)}${loudSuffix}[aout]`
    );
  }
  return nextInput;
}

async function muxSmartVideoWithAudio(
  projectDir: string,
  doc: ProjectDocument,
  concatVideoPath: string,
  outPath: string,
  totalDuration: number,
  options: ExportOptions,
): Promise<void> {
  const reversed = [...doc.tracks].reverse();
  const audioClips: Array<{ clip: Clip; fromVideo: boolean }> = [];
  for (const track of reversed) {
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      if (
        !track.hidden &&
        !track.muted &&
        !clip.muted &&
        (clip.volume > 0 || Boolean(clip.audioAutomation?.some((p) => p.volume > 0))) &&
        (clip.type === 'audio' || clip.type === 'video') &&
        clip.src
      ) {
        const abs = resolveInsideProject(projectDir, clip.src, 'Media');
        if (fs.existsSync(abs)) {
          audioClips.push({ clip, fromVideo: clip.type === 'video' });
        }
      }
    }
  }

  const uniqueSources = new Set<string>();
  for (const a of audioClips) if (a.clip.src) uniqueSources.add(a.clip.src);
  const probeCache = new Map<string, { hasAudio: boolean }>();
  for (const rel of uniqueSources) {
    try {
      const origAbs = resolveInsideProject(projectDir, rel, 'Media');
      const info = await probeMedia(origAbs, rel);
      probeCache.set(rel, { hasAudio: Boolean(info.hasAudio) });
    } catch {
      probeCache.set(rel, { hasAudio: false });
    }
  }

  const args: string[] = ['-y', '-v', 'error', '-i', concatVideoPath];
  const audioInputIdx = new Map<string, number>();
  let nextInput = 1;
  const seek = (clip: Clip) =>
    clip.type === 'video' && !clip.reverse && (clip.shotGroup || clip.inPoint >= 0.25) ? clip.inPoint : 0;
  const inputOptions = (clip: Clip) => {
    const s = seek(clip);
    return s > 0 || clip.shotGroup
      ? ['-threads', '2', '-ss', s.toFixed(3), '-t', (clip.outPoint - s + 0.1).toFixed(3)]
      : [];
  };

  for (const item of audioClips) {
    const info = probeCache.get(item.clip.src!);
    if (!info?.hasAudio) continue;
    const abs = resolveInsideProject(projectDir, item.clip.src!, 'Media');
    args.push(...inputOptions(item.clip), '-i', abs);
    audioInputIdx.set(item.clip.id, nextInput++);
  }

  const filterParts: string[] = [];
  appendAudioFilterGraph({
    audioClips,
    audioInputIdx,
    totalDuration,
    loudnessTarget: options.loudnessTarget,
    seek,
    args,
    nextInput,
    filterParts,
  });

  const res = await execBinary(getFfmpegPath(), [
    ...args,
    '-filter_complex_threads',
    '4',
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-t',
    totalDuration.toFixed(3),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    options.fastPreview ? '128k' : '192k',
    '-movflags',
    '+faststart',
    outPath,
  ]);
  if (res.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`Smart render audio mux failed (code ${res.code}): ${res.stderr.slice(-800)}`);
  }
}

async function renderInternal(
  projectDir: string,
  doc: ProjectDocument,
  options: ExportOptions = {},
  onProgress?: (percent: number, message?: string) => void
): Promise<RenderResult> {
  assertMusic(doc.tracks);
  const tStart = Date.now();
  const width = options.width ?? doc.width;
  const height = options.height ?? doc.height;
  const fps = options.fps ?? doc.fps ?? 30;
  const crf = options.crf ?? 20;

  const exportsDir = path.join(projectDir, 'exports');
  const cacheDir = resolveProjectCacheDir(projectDir);
  fs.mkdirSync(exportsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const outPath = options.outputPath
    ? resolveInsideProject(projectDir, options.outputPath, 'Output')
    : path.join(
        exportsDir,
        `${doc.id || 'vlog'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}.mp4`
      );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  if (options.useBlockCache && !options.useInOutRange && width <= 960) {
    const cacheCheckStart = Date.now();
    const blocks = await planPreviewBlocks(projectDir, doc, {
      width,
      height,
      fps,
      crf,
      preferProxy: Boolean(options.preferProxy),
    });
    const cacheCheckMs = Date.now() - cacheCheckStart;
    if (blocks.length >= 1) {
      let cacheHits = 0;
      let cacheMisses = 0;
      let encodeMs = 0;
      let usedProxies = 0;
      let encoderUsed = 'cached';
      let gpuName: string | null = null;

      for (const block of blocks) {
        if (block.cached) {
          cacheHits++;
          continue;
        }
        cacheMisses++;
        const blockDoc = sliceDocForBlock(doc, block.startSec, block.endSec);
        const tmpBlock = `${block.cachePath}.${process.pid}.${Date.now().toString(36)}.tmp.mp4`;
        const encStart = Date.now();
        const r = await renderSinglePass(projectDir, blockDoc, {
          ...options,
          outputPath: tmpBlock,
          useBlockCache: false,
        });
        encodeMs += Date.now() - encStart;
        encoderUsed = r.encoderUsed;
        gpuName = r.gpuName;
        usedProxies += r.timings?.usedProxies ?? 0;
        if (!fs.existsSync(block.cachePath)) fs.renameSync(r.outputPath, block.cachePath);
        else fs.rmSync(r.outputPath, { force: true });
      }

      const concatStart = Date.now();
      if (blocks.length === 1) {
        fs.copyFileSync(blocks[0].cachePath, outPath);
      } else {
        const listPath = path.join(cacheDir, `concat_${process.pid}_${Date.now().toString(36)}.txt`);
        fs.writeFileSync(
          listPath,
          blocks.map((b) => `file '${b.cachePath.replace(/'/g, "'\\''")}'`).join('\n'),
          'utf8',
        );
        try {
          const res = await execBinary(getFfmpegPath(), [
            '-y',
            '-v',
            'error',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            listPath,
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-movflags',
            '+faststart',
            outPath,
          ]);
          if (res.code !== 0 || !fs.existsSync(outPath)) {
            throw new Error(`Preview block concat failed: ${res.stderr.slice(-400)}`);
          }
        } finally {
          fs.rmSync(listPath, { force: true });
        }
      }
      const concatMs = Date.now() - concatStart;
      const totalDuration = Math.max(1, getProjectDuration(doc));
      const totalMs = Date.now() - tStart;
      return {
        outputPath: outPath,
        duration: Number(totalDuration.toFixed(3)),
        width,
        height,
        fps,
        encoderUsed,
        gpuName,
        elapsedMs: totalMs,
        timings: {
          openAndValidateMs: 0,
          probeMs: 0,
          cacheCheckMs,
          encodeMs,
          concatMs,
          totalMs,
          cacheHits,
          cacheMisses,
          usedProxies,
        },
      };
    }
  }

  if (!options.useBlockCache && !options.useInOutRange && options.smartRender !== false) {
    const gpu = await detectGpuCapabilities();
    const encPlan = buildVideoEncoderArgs(options.encoder ?? 'auto', crf, gpu, Boolean(options.fastPreview));
    const cacheCheckStart = Date.now();
    const blocks = await planSmartRenderBlocks(projectDir, doc, {
      width,
      height,
      fps,
      crf,
      encoder: encPlan.encoderUsed,
      fastPreview: Boolean(options.fastPreview),
      preferProxy: Boolean(options.preferProxy),
    });
    const cacheCheckMs = Date.now() - cacheCheckStart;
    if (blocks.length >= 2) {
      let cacheHits = 0;
      let cacheMisses = 0;
      let encodeMs = 0;
      let usedProxies = 0;
      let fallbackNeeded = false;
      const totalDuration = Math.max(0.1, getProjectDuration(doc));

      onProgress?.(4, `Smart Render：检测到 ${blocks.length} 个独立视觉分段...`);
      for (let bi = 0; bi < blocks.length; bi++) {
        const block = blocks[bi]!;
        if (block.cached) {
          cacheHits++;
          onProgress?.(Math.min(84, Math.floor(6 + (78 * (bi + 1)) / blocks.length)), `命中缓存分段 ${bi + 1}/${blocks.length}`);
          continue;
        }
        cacheMisses++;
        const startFrame = Math.round(block.startSec * fps);
        const endFrame = Math.round(block.endSec * fps);
        const frameCount = Math.max(1, endFrame - startFrame);
        const exactDur = frameCount / fps;
        const blockDoc = sliceVisualDocForBlock(doc, block.startSec, block.endSec);
        const tmpBlock = `${block.cachePath}.${process.pid}.${Date.now().toString(36)}.tmp.mp4`;
        const encStart = Date.now();
        onProgress?.(
          Math.min(82, Math.floor(6 + (76 * bi) / blocks.length)),
          `Smart Render：编码变更分段 ${bi + 1}/${blocks.length} (${encPlan.encoderUsed})...`,
        );
        const r = await renderSinglePass(projectDir, blockDoc, {
          ...options,
          encoder: encPlan.encoderUsed as VideoEncoderMode,
          outputPath: tmpBlock,
          useBlockCache: false,
          smartRender: false,
          _mode: 'video-only',
          _forcedDurationSec: exactDur,
          _forcedFrameCount: frameCount,
        });
        encodeMs += Date.now() - encStart;
        usedProxies += r.timings?.usedProxies ?? 0;
        if (r.encoderUsed !== encPlan.encoderUsed) {
          fs.rmSync(r.outputPath, { force: true });
          fallbackNeeded = true;
          break;
        }
        if (!fs.existsSync(block.cachePath)) fs.renameSync(r.outputPath, block.cachePath);
        else fs.rmSync(r.outputPath, { force: true });
      }

      if (!fallbackNeeded) {
        const concatStart = Date.now();
        const tag = `${process.pid}_${Date.now().toString(36)}`;
        const listPath = path.join(cacheDir, `smart_concat_${tag}.txt`);
        const tmpConcatVideo = path.join(cacheDir, `smart_video_${tag}.mp4`);
        fs.writeFileSync(
          listPath,
          blocks.map((b) => `file '${b.cachePath.replace(/'/g, "'\\''")}'`).join('\n'),
          'utf8',
        );
        try {
          onProgress?.(88, `Smart Render：无损拼接 ${blocks.length} 段视频流 (${cacheHits} 命中 / ${cacheMisses} 重编)...`);
          const cRes = await execBinary(getFfmpegPath(), [
            '-y',
            '-v',
            'error',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            listPath,
            '-c:v',
            'copy',
            '-an',
            tmpConcatVideo,
          ]);
          if (cRes.code !== 0 || !fs.existsSync(tmpConcatVideo)) {
            throw new Error(`Smart render video concat failed: ${cRes.stderr.slice(-400)}`);
          }
          onProgress?.(93, 'Smart Render：全片音频混音与响度标准化封装...');
          await muxSmartVideoWithAudio(projectDir, doc, tmpConcatVideo, outPath, totalDuration, options);
        } finally {
          fs.rmSync(listPath, { force: true });
          fs.rmSync(tmpConcatVideo, { force: true });
        }
        const concatMs = Date.now() - concatStart;
        const totalMs = Date.now() - tStart;
        const encoderUsed = cacheMisses === 0 ? `${encPlan.encoderUsed} (cached)` : encPlan.encoderUsed;
        onProgress?.(100, `Smart Render 导出完成 (${encoderUsed}, 命中 ${cacheHits}/${blocks.length} 段, ${(totalMs / 1000).toFixed(1)}s)`);
        return {
          outputPath: outPath,
          duration: Number(totalDuration.toFixed(3)),
          width,
          height,
          fps,
          encoderUsed,
          gpuName: gpu.detectedGpu,
          elapsedMs: totalMs,
          timings: {
            openAndValidateMs: 0,
            probeMs: 0,
            cacheCheckMs,
            encodeMs,
            concatMs,
            totalMs,
            cacheHits,
            cacheMisses,
            usedProxies,
          },
        };
      }
    }
  }

  return renderSinglePass(projectDir, doc, { ...options, outputPath: outPath }, onProgress);
}

async function renderSinglePass(
  projectDir: string,
  doc: ProjectDocument,
  options: InternalRenderOptions = {},
  onProgress?: (percent: number, message?: string) => void
): Promise<RenderResult> {
  const tOpen = Date.now();
  const videoOnly = options._mode === 'video-only';
  const width = options.width ?? doc.width;
  const height = options.height ?? doc.height;
  const fps = options.fps ?? doc.fps ?? 30;
  const crf = options.crf ?? 20;
  const scaleX = width / Math.max(1, doc.width);
  const scaleY = height / Math.max(1, doc.height);

  const totalDuration = options._forcedDurationSec
    ? Math.max(0.1, options._forcedDurationSec)
    : Math.max(0.1, getProjectDuration(doc));
  const exportsDir = path.join(projectDir, 'exports');
  const cacheDir = resolveProjectCacheDir(projectDir);
  fs.mkdirSync(exportsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const outPath = options.outputPath
    ? path.isAbsolute(options.outputPath)
      ? options.outputPath
      : resolveInsideProject(projectDir, options.outputPath, 'Output')
    : path.join(
        exportsDir,
        `${doc.id || 'vlog'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}.mp4`
      );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // Collect visual and audio clips in stack order (bottom track first -> top track last).
  // Keep non-overlay video/image tracks underneath overlay/scene tracks so dynamic scenes remain visible.
  const reversed = [...doc.tracks].reverse();
  const orderedTracks = [
    ...reversed.filter((t) => t.kind !== 'overlay'),
    ...reversed.filter((t) => t.kind === 'overlay'),
  ];
  const visualClips: Clip[] = [];
  const trackByClip = new Map<string, string>();
  const audioClips: Array<{ clip: Clip; fromVideo: boolean }> = [];
  let hasSubtitles = false;

  for (const track of orderedTracks) {
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      if (!track.hidden && clip.src && !fs.existsSync(resolveInsideProject(projectDir, clip.src, 'Media')))
        throw new Error('素材离线，请先重连：' + clip.src);
      if (!track.hidden && (clip.type === 'video' || clip.type === 'image' || clip.type === 'scene') && clip.src) {
        const abs = resolveInsideProject(projectDir, clip.src, 'Media');
        if (fs.existsSync(abs)) {
          trackByClip.set(clip.id, track.id);
          visualClips.push(clip);
        }
      }
      if (!track.hidden && (clip.type === 'text' || clip.type === 'subtitle') && clip.text?.content) {
        hasSubtitles = true;
      }
      if (
        !videoOnly &&
        !track.hidden &&
        !track.muted &&
        !clip.muted &&
        (clip.volume > 0 || Boolean(clip.audioAutomation?.some((p) => p.volume > 0))) &&
        (clip.type === 'audio' || clip.type === 'video') &&
        clip.src
      ) {
        const abs = resolveInsideProject(projectDir, clip.src, 'Media');
        if (fs.existsSync(abs)) {
          audioClips.push({ clip, fromVideo: clip.type === 'video' });
        }
      }
    }
  }

  // Pre-rasterize OpenFilm HTML scene clips deterministically via headless Chromium CDP
  const sceneSequences = new Map<string, RasterizedSceneSequence>();
  const sceneClips = visualClips.filter((c) => c.type === 'scene' && c.src);
  if (sceneClips.length > 0) {
    onProgress?.(3, `正在光栅化 ${sceneClips.length} 个 OpenFilm 动态 HTML 场景...`);
    const sceneRenderer = new HeadlessSceneRenderer();
    try {
      for (const sc of sceneClips) {
        const scW = Math.max(2, Math.round(sc.transform.width * scaleX));
        const scH = Math.max(2, Math.round(sc.transform.height * scaleY));
        const seq = await sceneRenderer.rasterize({
          htmlPath: resolveInsideProject(projectDir, sc.src!, 'Scene HTML'),
          cacheRootDir: cacheDir,
          width: scW,
          height: scH,
          logicalWidth: sc.transform.width,
          logicalHeight: sc.transform.height,
          fps,
          inPoint: sc.inPoint,
          outPoint: sc.outPoint,
          speed: sc.speed,
          reverse: sc.reverse,
          overrides: sc.overrides,
        });
        sceneSequences.set(sc.id, seq);
      }
    } finally {
      sceneRenderer.dispose();
    }
  }

  // Probe media inputs so we know which video files contain audio streams
  const tProbeStart = Date.now();
  const uniqueSources = new Set<string>();
  for (const c of visualClips) if (c.src && c.type !== 'scene') uniqueSources.add(c.src);
  for (const a of audioClips) if (a.clip.src) uniqueSources.add(a.clip.src);

  const probeCache = new Map<string, { hasAudio: boolean }>();
  const proxyMap = new Map<string, string>();
  let usedProxies = 0;
  for (const rel of uniqueSources) {
    try {
      const origAbs = resolveInsideProject(projectDir, rel, 'Media');
      const info = await probeMedia(origAbs, rel);
      probeCache.set(rel, { hasAudio: Boolean(info.hasAudio) });
      if (options.preferProxy && width <= 960 && info.kind === 'video') {
        const ps = getProxyStatus(projectDir, rel);
        if (ps.proxyStatus === 'ready' && ps.proxyPath) {
          const pAbs = resolveInsideProject(projectDir, ps.proxyPath, 'Proxy');
          if (fs.existsSync(pAbs)) {
            proxyMap.set(rel, pAbs);
            usedProxies++;
          }
        }
      }
    } catch {
      probeCache.set(rel, { hasAudio: false });
    }
  }
  const probeMs = Date.now() - tProbeStart;
  const openAndValidateMs = tProbeStart - tOpen;

  const args: string[] = ['-y'];
  // Input 0: black base canvas
  args.push('-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps}:d=${totalDuration.toFixed(3)}`);

  // Map each unique source once? Simpler and safer for trim/loop: pass each visual clip input & audio clip input
  const visualInputIdx = new Map<string, number>();
  const audioInputIdx = new Map<string, number>();
  let nextInput = 1;
  // 对非倒放视频片段统一启用入点前快速 seek，避免从 0 秒解码被裁掉的片头。
  const seek = (clip: Clip) =>
    clip.type === 'video' && !clip.reverse && (clip.shotGroup || clip.inPoint >= 0.25) ? clip.inPoint : 0;
  const inputOptions = (clip: Clip) => {
    const s = seek(clip);
    return s > 0 || clip.shotGroup
      ? ['-threads', '2', '-ss', s.toFixed(3), '-t', (clip.outPoint - s + 0.1).toFixed(3)]
      : [];
  };

  for (const clip of visualClips) {
    const abs =
      clip.type === 'scene'
        ? null
        : proxyMap.get(clip.src!) ?? resolveInsideProject(projectDir, clip.src!, 'Media');
    if (clip.type === 'scene') {
      const seq = sceneSequences.get(clip.id)!;
      args.push('-framerate', String(seq.fps), '-i', seq.framePattern);
    } else if (clip.type === 'image') {
      args.push('-loop', '1', '-t', clip.duration.toFixed(3), '-i', abs!);
    } else {
      args.push(...inputOptions(clip), '-i', abs!);
    }
    visualInputIdx.set(clip.id, nextInput++);
  }

  for (const item of audioClips) {
    const info = probeCache.get(item.clip.src!);
    if (!info?.hasAudio) continue;
    if (visualInputIdx.has(item.clip.id)) {
      audioInputIdx.set(item.clip.id, visualInputIdx.get(item.clip.id)!);
    } else {
      const abs = proxyMap.get(item.clip.src!) ?? resolveInsideProject(projectDir, item.clip.src!, 'Media');
      args.push(...inputOptions(item.clip), '-i', abs);
      audioInputIdx.set(item.clip.id, nextInput++);
    }
  }

  const filterParts: string[] = [];
  let lastVideoLabel = '0:v';

  // 仅把实际重叠的同轨转场组合成局部画布。绝对端点取整，不累加每段的帧舍入误差。
  const frame=(t:number)=>Math.round(t*fps);
  const links=visualClips.map((c,i)=>{
    const n=visualClips[i+1],tr=c.transitionOut;
    if(!n||!tr||trackByClip.get(n.id)!==trackByClip.get(c.id)||Math.abs(c.at+c.duration-tr.duration-n.at)>.002||tr.duration<=0||tr.duration>=Math.min(c.duration,n.duration))return '';
    return tr.type==='dissolve'?'fade':tr.type==='fade-black'?'fadeblack':tr.type==='whip_blur'?'hblur':'';
  });
  let groupStart=0,groupLabel='';
  visualClips.forEach((clip, idx) => {
    const grouped=!!(links[idx]||links[idx-1]);
    const inIdx = visualInputIdx.get(clip.id)!;
    const hasKeyframes = Boolean(clip.keyframes && clip.keyframes.length > 0);
    const hasAnimatedKeyframes = Boolean(clip.keyframes && clip.keyframes.length >= 2);
    const staticEval = hasKeyframes ? evaluateClipTransformAt(clip, 0) : null;

    const baseTf = staticEval && !hasAnimatedKeyframes ? staticEval : clip.transform;
    const w = Math.max(2, Math.round(baseTf.width * scaleX));
    const h = Math.max(2, Math.round(baseTf.height * scaleY));
    const x = Math.round(baseTf.left * scaleX);
    const y = Math.round(baseTf.top * scaleY);
    const evenW = w % 2 === 0 ? w : w + 1;
    const evenH = h % 2 === 0 ? h : h + 1;

    const vChain: string[] = [];
    if (clip.type === 'video') {
      vChain.push(`trim=start=${(clip.inPoint-seek(clip)).toFixed(3)}:end=${(clip.outPoint-seek(clip)).toFixed(3)}`);
      vChain.push('setpts=PTS-STARTPTS');
      if (clip.reverse) vChain.push('reverse');
      if (Math.abs(clip.speed - 1) > 0.001) {
        vChain.push(`setpts=PTS/${clip.speed.toFixed(4)}`);
      }
    } else {
      vChain.push('setpts=PTS-STARTPTS');
    }

    vChain.push(`fps=${fps}`);
    if (clip.type === 'scene' || clip.transform.objectFit === 'fill') {
      vChain.push(`scale=${evenW}:${evenH}`);
    } else {
      const fit = clip.transform.objectFit === 'cover' ? 'increase' : 'decrease';
      vChain.push(`scale=${evenW}:${evenH}:force_original_aspect_ratio=${fit}`);
      if (clip.transform.objectFit === 'cover') {
        vChain.push(`crop=${evenW}:${evenH}`);
      } else {
        vChain.push(`pad=${evenW}:${evenH}:(ow-iw)/2:(oh-ih)/2:color=black@0`);
      }
    }

    const spans = gradeSpans(doc, trackByClip.get(clip.id)!, clip);
    const applyGrade = (g: Clip['filter'], inputTag: string, vChain: string[], gradeId: string, gate = '') => {
      if (g) {
        if (Math.abs(g.brightness) > 0.001 || Math.abs(g.contrast - 1) > 0.001 || Math.abs(g.saturation - 1) > 0.001) {
          vChain.push(
            `eq=brightness=${g.brightness.toFixed(3)}:contrast=${g.contrast.toFixed(3)}:saturation=${g.saturation.toFixed(3)}${gate}`
          );
        }
        if (Math.abs(g.warmth) > 0.01) {
          const wFactor = Math.max(-1, Math.min(1, g.warmth));
          vChain.push(
            `colorbalance=rs=${(wFactor * 0.22).toFixed(3)}:gs=${(wFactor * 0.04).toFixed(3)}:bs=${(-wFactor * 0.22).toFixed(3)}${gate}`
          );
        }
        if ((g.vignette ?? 0) > 0.01) {
          const angle = ((Math.PI / 4) * Math.min(1, g.vignette!)).toFixed(3);
          vChain.push(`vignette=angle=${angle}${gate}`);
        }
  
        if (g.lutPath) {
          const absLut = resolveInsideProject(projectDir, g.lutPath, 'LUT');
          if (path.extname(absLut).toLowerCase() !== '.cube') {
            throw new Error(`Invalid LUT file (expected .cube): ${g.lutPath}`);
          }
          const master=path.basename(absLut,'.cube');
          if(!fs.existsSync(absLut)&&Object.hasOwn(grades,master)&&g.lutPath==='luts/'+master+'.cube'){
            fs.mkdirSync(path.dirname(absLut),{recursive:true});
            fs.writeFileSync(absLut,generateBuiltinCubeLutContent(master as keyof typeof grades),{flag:'wx'});
          }
          if (!fs.existsSync(absLut)) {
            throw new Error(`LUT file not found for clip "${clip.name}": ${g.lutPath}`);
          }
          {
            const escapedLut = escapeFilterPath(absLut);
            const lutInt = g.lutIntensity !== undefined ? Math.max(0, Math.min(1, g.lutIntensity)) : 1;
            if (lutInt >= 1) {
              vChain.push(`lut3d=file='${escapedLut}':interp=trilinear${gate}`);
            } else if (lutInt > 0) {
              const preFilters = vChain.length > 0 ? `${vChain.join(',')},` : '';
              const aLabel = `vluta${gradeId}`;
              const bLabel = `vlutb${gradeId}`;
              const cLabel = `vlutc${gradeId}`;
              const postLutLabel = `vpostlut${gradeId}`;
              filterParts.push(`[${inputTag}]${preFilters}format=gbrp,split=2[${aLabel}][${bLabel}]`);
              filterParts.push(`[${bLabel}]lut3d=file='${escapedLut}':interp=trilinear${gate},format=gbrp[${cLabel}]`);
              filterParts.push(
                `[${aLabel}][${cLabel}]blend=all_expr='A*${(1 - lutInt).toFixed(3)}+B*${lutInt.toFixed(3)}'[${postLutLabel}]`
              );
              inputTag = postLutLabel;
              vChain.length = 0;
            }
          }
        }
  
        if ((g.grain ?? 0) > 0.005) {
          const gVal = Math.max(0, Math.min(1, g.grain!));
          const lumaS = Math.max(1, Math.round(gVal * 28));
          vChain.push('format=yuv444p');
          vChain.push(`noise=c0s=${lumaS}:c0f=t+u:c1s=0:c2s=0${gate}`);
        }
      }
      return inputTag;
    };
    let inputTag = `${inIdx}:v`;
    // 用帧时间窗启用滤镜，避免长视频分流等待后续区间时缓存整段画面。
    for (const [i, span] of spans.entries()) {
      const gate = spans.length === 1 ? '' : ":enable='gte(t," + span.start.toFixed(6) + ")*lt(t," + span.end.toFixed(6) + ")'";
      inputTag = applyGrade(span.grade, inputTag, vChain, idx + '_' + i, gate);
    }

    const kfSamples = hasAnimatedKeyframes ? sampleClipKeyframeValues(clip, scaleX, scaleY, 6) : [];
    const hasDynamicScale =
      kfSamples.length >= 2 &&
      kfSamples.some((s) => Math.abs(s.w - evenW) > 1.5 || Math.abs(s.h - evenH) > 1.5);
    if (hasDynamicScale) {
      const wExpr = buildPiecewiseKeyframeExpr(
        kfSamples.map((s) => ({ t: s.t, v: s.w })),
        't'
      );
      const hExpr = buildPiecewiseKeyframeExpr(
        kfSamples.map((s) => ({ t: s.t, v: s.h })),
        't'
      );
      vChain.push(`scale=w='max(4,trunc((${wExpr})/2)*2)':h='max(4,trunc((${hExpr})/2)*2)':eval=frame`);
    }

    vChain.push('format=yuva420p');

    const rCorner = Math.max(0, Math.round((clip.transform.borderRadius ?? 0) * Math.min(scaleX, scaleY)));
    if (rCorner >= 2 && evenW * evenH <= 921600 && !hasDynamicScale) {
      const r = Math.min(rCorner, Math.floor(Math.min(evenW, evenH) / 2));
      vChain.push(
        'format=rgba',
        `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*if(gt(X,${r})*lt(X,W-${r})+gt(Y,${r})*lt(Y,H-${r}),1,if(lte(hypot(if(lte(X,${r}),${r}-X,X-(W-${r})),if(lte(Y,${r}),${r}-Y,Y-(H-${r}))),${r}),1,0))'`,
        'format=yuva420p'
      );
    }

    // Opacity: honor keyframed opacity so export matches the animated preview
    // (e.g. the pop-in motion preset fades opacity 0.15 -> 1).
    const baseOpacity = staticEval ? staticEval.opacity : clip.transform.opacity;
    const opacityAnimates =
      kfSamples.length >= 2 &&
      Math.max(...kfSamples.map((s) => s.opacity)) - Math.min(...kfSamples.map((s) => s.opacity)) > 0.01;
    if (opacityAnimates) {
      const opExpr = buildPiecewiseKeyframeExpr(
        kfSamples.map((s) => ({ t: s.t, v: Math.max(0, Math.min(1, s.opacity)) })),
        'T'
      );
      // Per-frame alpha modulation; geq runs at clip size and only when opacity truly animates.
      vChain.push(
        `geq=lum_expr='lum(X,Y)':cb_expr='cb(X,Y)':cr_expr='cr(X,Y)':alpha_expr='alpha(X,Y)*(${opExpr})'`
      );
    } else if (baseOpacity < 0.999) {
      const op = Math.max(0, Math.min(1, baseOpacity));
      vChain.push(`colorchannelmixer=aa=${op.toFixed(3)}`);
    }

    if (clip.fadeIn && clip.fadeIn > 0) {
      vChain.push(`fade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}:alpha=1`);
    }
    if (clip.fadeOut && clip.fadeOut > 0 && clip.duration > clip.fadeOut) {
      vChain.push(`fade=t=out:st=${(clip.duration - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}:alpha=1`);
    }

    let overlayXExpr = String(x);
    let overlayYExpr = String(y);
    let overlayEvalMode = '';

    if (hasAnimatedKeyframes && kfSamples.length >= 2) {
      const localTVar = !grouped && clip.at > 0.001 ? `(t-${clip.at.toFixed(3)})` : 't';
      const hasAnyRotate = kfSamples.some((s) => Math.abs(s.rotate) > 0.05);
      if (hasAnyRotate) {
        const bounds = kfSamples.reduce(
          (acc, s) => {
            const a = Math.abs((s.rotate * Math.PI) / 180);
            const rw = Math.abs(s.w * Math.cos(a)) + Math.abs(s.h * Math.sin(a));
            const rh = Math.abs(s.w * Math.sin(a)) + Math.abs(s.h * Math.cos(a));
            return { w: Math.max(acc.w, rw), h: Math.max(acc.h, rh) };
          },
          { w: 0, h: 0 }
        );
        const outW = Math.max(evenW, Math.ceil(bounds.w) + 2);
        const outH = Math.max(evenH, Math.ceil(bounds.h) + 2);
        const rotExpr = buildPiecewiseKeyframeExpr(
          kfSamples.map((s) => ({ t: s.t, v: (s.rotate * Math.PI) / 180 })),
          't',
          5
        );
        // Precompute the largest rotated bounding box across all keyframe samples.
        // FFmpeg's rotate filter fixes ow/oh on the first frame; rotw(maxRad) alone
        // can also undersize intermediate angles for non-square clips.
        vChain.push(`rotate=a='${rotExpr}':c=none:ow='${outW}':oh='${outH}'`);
        const cxExpr = buildPiecewiseKeyframeExpr(
          kfSamples.map((s) => ({ t: s.t, v: s.x + s.w / 2 })),
          localTVar
        );
        const cyExpr = buildPiecewiseKeyframeExpr(
          kfSamples.map((s) => ({ t: s.t, v: s.y + s.h / 2 })),
          localTVar
        );
        overlayXExpr = `'(${cxExpr})-overlay_w/2'`;
        overlayYExpr = `'(${cyExpr})-overlay_h/2'`;
      } else {
        const xExpr = buildPiecewiseKeyframeExpr(
          kfSamples.map((s) => ({ t: s.t, v: s.x })),
          localTVar
        );
        const yExpr = buildPiecewiseKeyframeExpr(
          kfSamples.map((s) => ({ t: s.t, v: s.y })),
          localTVar
        );
        overlayXExpr = `'${xExpr}'`;
        overlayYExpr = `'${yExpr}'`;
      }
      overlayEvalMode = ':eval=frame';
    } else if (Math.abs(baseTf.rotate) > 0.05) {
      const rad = ((baseTf.rotate * Math.PI) / 180).toFixed(4);
      vChain.push(`rotate=${rad}:c=none:ow=rotw(${rad}):oh=roth(${rad})`);
      const cx = Math.round(x + evenW / 2);
      const cy = Math.round(y + evenH / 2);
      overlayXExpr = `${cx}-overlay_w/2`;
      overlayYExpr = `${cy}-overlay_h/2`;
    }

    if(!grouped)vChain.push(`tpad=stop_mode=clone:stop_duration=0.15,settb=1/${fps},setpts=N+${frame(clip.at)}`);

    const prepLabel = `vprep${idx}`;
    filterParts.push(`[${inputTag}]${vChain.join(',')}[${prepLabel}]`);

    const outLabel = `vcomp${idx}`;
    if(grouped){
      const begin=frame(clip.at),end=frame(clip.at+clip.duration),count=end-begin;
      const normal=`scale=${width}:${height},setsar=1,fps=${fps},settb=AVTB,format=yuv420p`;
      filterParts.push(`color=black:s=${width}x${height}:r=${fps},trim=end_frame=${count}[bg${idx}]`);
      filterParts.push(`[bg${idx}][${prepLabel}]overlay=x=${overlayXExpr}:y=${overlayYExpr}${overlayEvalMode}:eof_action=repeat,${normal}[local${idx}]`);
      if(!links[idx-1]){groupStart=begin;groupLabel='local'+idx;}
      else {
        const prev=visualClips[idx-1],overlap=frame(prev.at+prev.duration)-begin;
        filterParts.push(`[${groupLabel}][local${idx}]xfade=transition=${links[idx-1]}:duration=${overlap/fps}:offset=${(begin-groupStart)/fps},${normal}[mix${idx}]`);
        groupLabel='mix'+idx;
      }
      if(links[idx])return;
      filterParts.push(`[${groupLabel}]settb=1/${fps},setpts=N+${groupStart}[placed${idx}]`);
      filterParts.push(`[${lastVideoLabel}][placed${idx}]overlay=enable='gte(t,${(groupStart-.5)/fps})*lt(t,${(end-.5)/fps})':eof_action=repeat[${outLabel}]`);
      lastVideoLabel=outLabel;return;
    }
    const startT = (frame(clip.at)-.5)/fps;
    const endT = (frame(clip.at+clip.duration)-.5)/fps;
    filterParts.push(
      `[${lastVideoLabel}][${prepLabel}]overlay=x=${overlayXExpr}:y=${overlayYExpr}${overlayEvalMode}:enable='between(t,${startT},${endT})':eof_action=pass[${outLabel}]`
    );
    lastVideoLabel = outLabel;
  });

  let generatedAssPath: string | null = null;
  if (hasSubtitles) {
    generatedAssPath = path.join(
      cacheDir,
      `render_subs_${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}.ass`
    );
    fs.writeFileSync(generatedAssPath, buildAssFileContent(doc, width, height), 'utf8');
    const escapedAss = escapeFilterPath(generatedAssPath);
    const subLabel = 'vsub';
    filterParts.push(`[${lastVideoLabel}]ass='${escapedAss}'[${subLabel}]`);
    lastVideoLabel = subLabel;
  }

  // Ensure final pixel format
  filterParts.push(`[${lastVideoLabel}]format=yuv420p[vout]`);

  // Audio graph (skipped for video-only smart-render blocks)
  if (!videoOnly) {
    nextInput = appendAudioFilterGraph({
      audioClips,
      audioInputIdx,
      totalDuration,
      loudnessTarget: options.loudnessTarget,
      seek,
      args,
      nextInput,
      filterParts,
    });
  }

  const useRange = Boolean(options.useInOutRange && doc.inOutRange);
  const trimStart = useRange ? Math.max(0, Math.min(totalDuration, doc.inOutRange!.inPoint)) : 0;
  const trimEnd = useRange ? Math.max(trimStart, Math.min(totalDuration, doc.inOutRange!.outPoint)) : totalDuration;
  const trimDur = useRange ? Math.max(0.2, trimEnd - trimStart) : totalDuration;

  const gpu = await detectGpuCapabilities();
  const encPlan = buildVideoEncoderArgs(options.encoder ?? 'auto', crf, gpu, Boolean(options.fastPreview));

  const baseArgs = [
    ...args,
    '-nostats', '-progress', 'pipe:2',
    '-filter_complex_threads','4','-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    ...(videoOnly ? [] : ['-map', '[aout]']),
    ...(useRange ? ['-ss', trimStart.toFixed(3)] : []),
    ...(options._forcedFrameCount
      ? ['-frames:v', String(options._forcedFrameCount)]
      : ['-t', trimDur.toFixed(3)]),
    '-r',
    String(fps),
  ];

  const tailArgs = videoOnly
    ? ['-an', '-video_track_timescale', '90000', '-movflags', '+faststart', outPath]
    : ['-c:a', 'aac', '-b:a', options.fastPreview ? '128k' : '192k', '-movflags', '+faststart', outPath];

  const runRender = async (videoArgs: string[], label: string) => {
    let pending = '';
    const started = Date.now();
    onProgress?.(5, `正在使用 ${label} 初始化渲染管线...`);
    return execBinary(getFfmpegPath(), [...baseArgs, ...videoArgs, ...tailArgs], {
      onStderrChunk: (chunk) => {
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop() ?? '';
        for (const line of lines) {
          const match = /^out_time_us=(\d+)$/.exec(line);
          if (!match || !onProgress) continue;
          const cur = Math.min(trimDur, Number(match[1]) / 1e6);
          const pct = Math.floor(5 + 93 * cur / trimDur);
          const eta = cur >= 0.5 ? ' · 剩余约 ' + Math.ceil((Date.now() - started) / 1000 * (trimDur / cur - 1)) + ' 秒' : '';
          onProgress(pct, pct === 98 ? '正在封装 MP4…' : label + ' · ' + cur.toFixed(1) + ' / ' + trimDur.toFixed(1) + ' 秒' + eta);
        }
      },
    });
  };

  const startedAt = Date.now();
  let encoderUsed = encPlan.encoderUsed;
  let res = await runRender(encPlan.args, gpu.detectedGpu ? `${gpu.detectedGpu} (${encoderUsed})` : encoderUsed);

  // Automatic fallback to libx264 only if auto-selected hardware encode failed at runtime
  if ((res.code !== 0 || !fs.existsSync(outPath)) && (!options.encoder || options.encoder === 'auto') && encoderUsed !== 'libx264') {
    const cpuPlan = buildVideoEncoderArgs('libx264', crf, gpu, Boolean(options.fastPreview));
    encoderUsed = 'libx264 (fallback)';
    res = await runRender(cpuPlan.args, encoderUsed);
  }

  if (res.code !== 0 || !fs.existsSync(outPath)) {
    if (generatedAssPath) {
      try {
        fs.rmSync(generatedAssPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
    }
    throw new Error(`FFmpeg render failed (code ${res.code}): ${res.stderr.slice(-1500)}`);
  }

  if (generatedAssPath) {
    try {
      fs.rmSync(generatedAssPath, { force: true });
    } catch {
      // ignore cleanup failure
    }
  }

  const elapsedMs = Date.now() - startedAt;
  const totalMs = Date.now() - tOpen;
  onProgress?.(100, `导出完成 (${encoderUsed}, ${(elapsedMs / 1000).toFixed(1)}s)`);
  return {
    outputPath: outPath,
    duration: Number(trimDur.toFixed(3)),
    width,
    height,
    fps,
    encoderUsed,
    gpuName: gpu.detectedGpu,
    elapsedMs,
    timings: {
      openAndValidateMs,
      probeMs,
      cacheCheckMs: 0,
      encodeMs: elapsedMs,
      concatMs: 0,
      totalMs,
      cacheHits: 0,
      cacheMisses: 1,
      usedProxies,
    },
  };
}

export function exportJianyingDraft(
  projectDir: string,
  doc: ProjectDocument,
  outDir?: string
): { draftDir: string; files: string[] } {
  const targetDir = outDir
    ? path.resolve(projectDir, outDir)
    : path.join(projectDir, 'exports', `${doc.id}_jianying_draft`);
  fs.mkdirSync(targetDir, { recursive: true });

  const toMicro = (sec: number) => Math.round(sec * 1_000_000);
  const videos: unknown[] = [];
  const audios: unknown[] = [];
  const texts: unknown[] = [];
  const tracks: unknown[] = [];

  for (const track of doc.tracks) {
    const segments = track.clips.map((clip) => {
      if (clip.type === 'video' || clip.type === 'image') {
        videos.push({
          id: `mat-${clip.id}`,
          material_name: clip.name,
          path: clip.src ? path.resolve(projectDir, clip.src) : '',
          type: clip.type === 'image' ? 'photo' : 'video',
          width: doc.width,
          height: doc.height,
        });
      } else if (clip.type === 'audio') {
        audios.push({
          id: `mat-${clip.id}`,
          name: clip.name,
          path: clip.src ? path.resolve(projectDir, clip.src) : '',
          type: 'extract_music',
        });
      } else if (clip.type === 'text' || clip.type === 'subtitle') {
        texts.push({
          id: `mat-${clip.id}`,
          content: clip.text?.content ?? '',
          font_size: clip.text?.fontSize ?? 48,
          type: clip.type,
        });
      }

      return {
        id: clip.id,
        material_id: `mat-${clip.id}`,
        speed: clip.speed,
        volume: clip.volume,
        source_timerange: {
          start: toMicro(clip.inPoint),
          duration: toMicro(clip.outPoint - clip.inPoint),
        },
        target_timerange: {
          start: toMicro(clip.at),
          duration: toMicro(clip.duration),
        },
      };
    });

    tracks.push({
      id: track.id,
      type: track.kind === 'audio' ? 'audio' : track.kind === 'text' ? 'text' : 'video',
      segments,
    });
  }

  const draftContent = {
    id: doc.id,
    name: doc.name,
    fps: doc.fps,
    duration: toMicro(getProjectDuration(doc)),
    canvas_config: { width: doc.width, height: doc.height, ratio: doc.aspectRatio },
    materials: { videos, audios, texts },
    tracks,
  };

  const draftMeta = {
    draft_id: doc.id,
    draft_name: doc.name,
    draft_fold_path: targetDir,
    tm_duration: toMicro(getProjectDuration(doc)),
  };

  const contentPath = path.join(targetDir, 'draft_content.json');
  const metaPath = path.join(targetDir, 'draft_meta_info.json');
  fs.writeFileSync(contentPath, JSON.stringify(draftContent, null, 2), 'utf8');
  fs.writeFileSync(metaPath, JSON.stringify(draftMeta, null, 2), 'utf8');

  return { draftDir: targetDir, files: [contentPath, metaPath] };
}
import {assertMusic,grades} from '@vlogcut/core/intelligence';
import {generateBuiltinCubeLutContent} from '@vlogcut/core';
