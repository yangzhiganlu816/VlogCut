import type {
  AspectRatioPreset,
  AudioEqPreset,
  AudioVolumePoint,
  Clip,
  ClipEditLock,
  ClipOverride,
  ClipProvenance,
  ClipTransform,
  ClipType,
  ColorGradeConfig,
  CreationState,
  EditOrigin,
  InOutRange,
  KeyframePoint,
  ProjectDocument,
  ProtectionRule,
  TextStyleConfig,
  TimelineMarker,
  Track,
  TrackKind,
  TransitionConfig,
  VlogProfileRef,
} from './types.js';
import { computeCssFilter } from './presets.js';

function decodeHtmlAttr(val: string): string {
  return val
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function encodeHtmlAttr(val: string): string {
  return val
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function encodeSingleQuotedAttr(val: string): string {
  // JSON payloads (data-text-style / overrides / keyframes) may contain <, >, &.
  // Escape them so the tag-level regex and entity decoding survive a round-trip.
  return val
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll("'", '&#39;');
}

function parseAttributes(raw: string): Record<string, string | true> {
  const attrs: Record<string, string | true> = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1].toLowerCase();
    if (m[2] !== undefined) attrs[key] = decodeHtmlAttr(m[2]);
    else if (m[3] !== undefined) attrs[key] = decodeHtmlAttr(m[3]);
    else if (m[4] !== undefined) attrs[key] = decodeHtmlAttr(m[4]);
    else attrs[key] = true;
  }
  return attrs;
}

function parseStyleString(styleStr?: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!styleStr) return map;
  for (const part of styleStr.split(';')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) map[k] = v;
  }
  return map;
}

function numFromPx(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseFloat(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseSrcFragment(rawSrc: string): { src: string; inPoint: number; outPoint?: number } {
  const hashIdx = rawSrc.indexOf('#');
  if (hashIdx === -1) {
    return { src: rawSrc, inPoint: 0 };
  }
  const src = rawSrc.slice(0, hashIdx);
  const frag = rawSrc.slice(hashIdx + 1);
  const match = /(?:^|&)t=([0-9.]+)(?:,([0-9.]+))?/.exec(frag);
  if (!match) {
    return { src, inPoint: 0 };
  }
  const inPoint = Number.parseFloat(match[1]) || 0;
  const outPoint = match[2] !== undefined ? Number.parseFloat(match[2]) : undefined;
  return { src, inPoint, outPoint };
}

export function inferAspectRatio(width: number, height: number): AspectRatioPreset {
  if (width === 1920 && height === 1080) return '16:9';
  if (width === 1080 && height === 1920) return '9:16';
  if (width === 1080 && height === 1080) return '1:1';
  if (width === 1440 && height === 1080) return '4:3';
  const ratio = width / Math.max(1, height);
  if (Math.abs(ratio - 16 / 9) < 0.03) return '16:9';
  if (Math.abs(ratio - 9 / 16) < 0.03) return '9:16';
  if (Math.abs(ratio - 1) < 0.03) return '1:1';
  if (Math.abs(ratio - 4 / 3) < 0.03) return '4:3';
  return 'custom';
}

function defaultTransform(width: number, height: number, type: ClipType): ClipTransform {
  if (type === 'text' || type === 'subtitle') {
    const isSub = type === 'subtitle';
    return {
      left: Math.round(width * 0.08),
      top: isSub ? Math.round(height * 0.8) : Math.round(height * 0.38),
      width: Math.round(width * 0.84),
      height: Math.round(height * 0.14),
      rotate: 0,
      opacity: 1,
      borderRadius: 0,
      objectFit: 'contain',
    };
  }
  return {
    left: 0,
    top: 0,
    width,
    height,
    rotate: 0,
    opacity: 1,
    borderRadius: 0,
    objectFit: 'contain',
  };
}

function defaultGrade(): ColorGradeConfig {
  return { presetId: 'original', brightness: 0, contrast: 1, saturation: 1, warmth: 0 };
}

function parseJsonAttr<T>(val: string | true | undefined): T | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  try {
    return JSON.parse(val) as T;
  } catch {
    return undefined;
  }
}

export function createEmptyProject(id: string, name: string, width = 1920, height = 1080, fps = 30): ProjectDocument {
  return {
    id,
    name,
    width,
    height,
    fps,
    aspectRatio: inferAspectRatio(width, height),
    customCss: '.vlog-card { border-radius: 16px; object-fit: cover; }',
    tracks: [
      { id: 'track-text', name: '字幕 / 标题', kind: 'text', clips: [] },
      { id: 'track-main', name: '主视频轨', kind: 'video', clips: [] },
      { id: 'track-audio', name: '背景音乐 / 音效', kind: 'audio', clips: [] },
    ],
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

export function parseFilmHtml(html: string, meta?: Partial<ProjectDocument>): ProjectDocument {
  let width = meta?.width ?? 1920;
  let height = meta?.height ?? 1080;
  let fps = meta?.fps ?? 30;
  let name = meta?.name ?? 'Untitled Vlog';

  const vpMatch = /<meta[^>]*name=["']viewport["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (vpMatch) {
    const wM = /width\s*=\s*(\d+)/i.exec(vpMatch[1]);
    const hM = /height\s*=\s*(\d+)/i.exec(vpMatch[1]);
    if (wM) width = Number.parseInt(wM[1], 10) || width;
    if (hM) height = Number.parseInt(hM[1], 10) || height;
  }

  const fpsMatch = /<meta[^>]*name=["']vlogcut-fps["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (fpsMatch) {
    fps = Number.parseFloat(fpsMatch[1]) || fps;
  }

  let markers: TimelineMarker[] | undefined;
  const markersMatch = /<meta[^>]*name=["']vlogcut-markers["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (markersMatch) {
    markers = parseJsonAttr<TimelineMarker[]>(decodeHtmlAttr(markersMatch[1]));
  }

  let inOutRange: InOutRange | undefined;
  const rangeMatch = /<meta[^>]*name=["']vlogcut-range["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (rangeMatch) {
    inOutRange = parseJsonAttr<InOutRange>(decodeHtmlAttr(rangeMatch[1]));
  }

  let vlogProfile: VlogProfileRef | undefined;
  const profMatch = /<meta[^>]*name=["']vlogcut-profile["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (profMatch) {
    vlogProfile = parseJsonAttr<VlogProfileRef>(decodeHtmlAttr(profMatch[1]));
  }

  let protections: ProtectionRule[] | undefined;
  const protMatch = /<meta[^>]*name=["']vlogcut-protections["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (protMatch) {
    protections = parseJsonAttr<ProtectionRule[]>(decodeHtmlAttr(protMatch[1]));
  }

  let creationState: CreationState | undefined;
  const stateMatch = /<meta[^>]*name=["']vlogcut-creation-state["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
  if (stateMatch) {
    creationState = decodeHtmlAttr(stateMatch[1]) as CreationState;
  }

  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch && !meta?.name) {
    name = decodeHtmlAttr(titleMatch[1].trim()) || name;
  }

  const styleMatch = /<style[^>]*>([\s\S]*?)<\/style>/i.exec(html);
  const customCss = styleMatch ? styleMatch[1].trim() : '';

  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const bodyContent = bodyMatch ? bodyMatch[1] : html;

  const tracks: Track[] = [];
  const sectionRe = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  let secMatch: RegExpExecArray | null;
  let trackIdx = 0;

  while ((secMatch = sectionRe.exec(bodyContent)) !== null) {
    trackIdx += 1;
    const secAttrs = parseAttributes(secMatch[1]);
    const inner = secMatch[2];
    const kindRaw = typeof secAttrs['data-kind'] === 'string' ? secAttrs['data-kind'] : 'any';
    const kind: TrackKind =
      kindRaw === 'video' || kindRaw === 'audio' || kindRaw === 'text' || kindRaw === 'overlay'
        ? kindRaw
        : 'any';

    const track: Track = {
      id: typeof secAttrs.id === 'string' ? secAttrs.id : `track-${trackIdx}`,
      name: typeof secAttrs.title === 'string' ? secAttrs.title : `轨道 ${trackIdx}`,
      kind,
      role: typeof secAttrs['data-role'] === 'string' ? (secAttrs['data-role'] as Track['role']) : undefined,
      hidden: secAttrs.hidden !== undefined,
      muted: secAttrs.muted !== undefined,
      locked: secAttrs.locked !== undefined,
      clips: [],
    };

    const clipRe = /<(video|audio|img|iframe|div)\b([^>]*)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
    let cMatch: RegExpExecArray | null;
    let clipIdx = 0;
    while ((cMatch = clipRe.exec(inner)) !== null) {
      clipIdx += 1;
      const tag = cMatch[1].toLowerCase();
      const attrs = parseAttributes(cMatch[2]);
      const innerHtml = cMatch[3] ?? '';

      let type: ClipType = 'video';
      if (tag === 'audio') type = 'audio';
      else if (tag === 'img') type = 'image';
      else if (tag === 'iframe') type = 'scene';
      else if (tag === 'div') {
        const dt = typeof attrs['data-type'] === 'string' ? attrs['data-type'] : 'text';
        type = dt === 'adjustment' ? 'adjustment' : dt === 'subtitle' ? 'subtitle' : 'text';
      }

      const rawSrc = typeof attrs.src === 'string' ? attrs.src : '';
      const parsedFrag = rawSrc ? parseSrcFragment(rawSrc) : { src: '', inPoint: 0, outPoint: undefined };
      const speed = typeof attrs.speed === 'string' ? Math.max(0.1, Number.parseFloat(attrs.speed) || 1) : 1;
      const inPoint = parsedFrag.inPoint;
      const explicitDur = typeof attrs['data-duration'] === 'string' ? Number.parseFloat(attrs['data-duration']) : undefined;
      const outPoint =
        parsedFrag.outPoint ??
        (explicitDur !== undefined ? inPoint + explicitDur * speed : inPoint + 4);
      const duration = Math.max(0.001, Number(((outPoint - inPoint) / speed).toFixed(3)));
      const at = typeof attrs.at === 'string' ? Number.parseFloat(attrs.at) || 0 : 0;
      const volume = typeof attrs.volume === 'string' ? Number.parseFloat(attrs.volume) : 1;

      const cssMap = parseStyleString(typeof attrs.style === 'string' ? attrs.style : undefined);
      const baseTf = defaultTransform(width, height, type);
      const parsedOpacity = cssMap.opacity !== undefined ? Number.parseFloat(cssMap.opacity) : Number.NaN;
      const transform: ClipTransform = {
        left: numFromPx(cssMap.left, baseTf.left),
        top: numFromPx(cssMap.top, baseTf.top),
        width: numFromPx(cssMap.width, baseTf.width),
        height: numFromPx(cssMap.height, baseTf.height),
        rotate: numFromPx(cssMap.rotate, 0),
        opacity: Number.isFinite(parsedOpacity) ? Math.min(1, Math.max(0, parsedOpacity)) : 1,
        borderRadius: numFromPx(cssMap['border-radius'], 0),
        objectFit:
          cssMap['object-fit'] === 'cover' || cssMap['object-fit'] === 'fill'
            ? cssMap['object-fit']
            : 'contain',
      };

      const filter = parseJsonAttr<ColorGradeConfig>(attrs['data-color-grade']) ?? defaultGrade();
      const transitionIn = parseJsonAttr<TransitionConfig>(attrs['data-transition-in']);
      const transitionOut = parseJsonAttr<TransitionConfig>(attrs['data-transition-out']);
      const keyframes = parseJsonAttr<KeyframePoint[]>(attrs['data-keyframes']);
      const overrides = parseJsonAttr<ClipOverride[]>(attrs.overrides);
      const rawTextParsed = parseJsonAttr<unknown>(attrs['data-text-style']);
      const textParsed = rawTextParsed && typeof rawTextParsed === 'object' && !Array.isArray(rawTextParsed)
        ? (rawTextParsed as Partial<TextStyleConfig>)
        : undefined;
      const fallbackTextContent = typeof rawTextParsed === 'string' && rawTextParsed ? rawTextParsed : undefined;

      const textContent = innerHtml.replace(/<[^>]+>/g, '').trim();
      const text: TextStyleConfig | undefined =
        type === 'text' || type === 'subtitle'
          ? {
              content: typeof textParsed?.content === 'string' ? textParsed.content : (fallbackTextContent || textContent || '输入字幕文案'),
              fontFamily: textParsed?.fontFamily ?? '"Microsoft YaHei", "PingFang SC", sans-serif',
              fontSize: textParsed?.fontSize ?? (type === 'subtitle' ? 48 : 72),
              color: textParsed?.color ?? (type === 'subtitle' ? '#ffe44d' : '#ffffff'),
              backgroundColor: textParsed?.backgroundColor,
              strokeColor: textParsed?.strokeColor ?? '#000000',
              strokeWidth: textParsed?.strokeWidth ?? 3,
              bold: typeof textParsed?.bold === 'boolean' ? textParsed.bold : true,
              italic: typeof textParsed?.italic === 'boolean' ? textParsed.italic : false,
              align: textParsed?.align ?? 'center',
              letterSpacing: textParsed?.letterSpacing ?? 0,
              lineHeight: textParsed?.lineHeight,
              presetId: textParsed?.presetId,
              secondaryContent: textParsed?.secondaryContent,
              secondaryFontSize: textParsed?.secondaryFontSize,
              secondaryColor: textParsed?.secondaryColor,
              animationStyle: textParsed?.animationStyle,
              highlightColor: textParsed?.highlightColor,
              highlightBgColor: textParsed?.highlightBgColor,
            }
          : undefined;

      const fadeIn =
        typeof attrs['data-fade-in'] === 'string'
          ? Number.parseFloat(attrs['data-fade-in'])
          : overrides?.[0]?.fade?.[0];
      const fadeOut =
        typeof attrs['data-fade-out'] === 'string'
          ? Number.parseFloat(attrs['data-fade-out'])
          : overrides?.[0]?.fade?.[1];

      const fallbackName = parsedFrag.src
        ? parsedFrag.src.split('/').pop() ?? `clip-${clipIdx}`
        : text?.content.slice(0, 14) ?? `clip-${clipIdx}`;

      const audioAutomation =
        typeof attrs['data-audio-automation'] === 'string'
          ? parseJsonAttr<AudioVolumePoint[]>(attrs['data-audio-automation'])
          : undefined;
      const origin =
        typeof attrs['data-origin'] === 'string' ? (attrs['data-origin'] as EditOrigin) : undefined;
      const editLock =
        typeof attrs['data-edit-lock'] === 'string'
          ? parseJsonAttr<ClipEditLock>(attrs['data-edit-lock'])
          : undefined;
      const provenance =
        typeof attrs['data-provenance'] === 'string'
          ? parseJsonAttr<ClipProvenance>(attrs['data-provenance'])
          : undefined;

      const clip: Clip = {
        id: typeof attrs.id === 'string' ? attrs.id : `clip-${trackIdx}-${clipIdx}`,
        type,
        name: typeof attrs['data-name'] === 'string' ? attrs['data-name'] : fallbackName,
        src: parsedFrag.src || undefined,
        at,
        inPoint,
        outPoint,
        duration,
        speed,
        reverse: attrs.reverse !== undefined,
        volume: Number.isFinite(volume) ? volume : 1,
        muted: attrs.muted !== undefined,
        disabled: attrs.disabled !== undefined,
        audioEq: typeof attrs['data-audio-eq'] === 'string' ? (attrs['data-audio-eq'] as AudioEqPreset) : undefined,
        fadeIn: Number.isFinite(fadeIn) ? fadeIn : undefined,
        fadeOut: Number.isFinite(fadeOut) ? fadeOut : undefined,
        audioAutomation,
        shotGroup:attrs['data-shot-group'] as string|undefined,
        sourceKind:attrs['data-source-kind'] as string|undefined,
        transitionIn,
        transitionOut,
        transform,
        keyframes,
        filter,
        text,
        overrides,
        provenance,
        className: typeof attrs.class === 'string' ? attrs.class : undefined,
        origin,
        editLock,
      };

      track.clips.push(clip);
    }

    tracks.push(track);
  }

  return {
    id: meta?.id ?? 'project',
    name,
    width,
    height,
    fps,
    aspectRatio: inferAspectRatio(width, height),
    customCss,
    tracks: tracks.length > 0 ? tracks : createEmptyProject(meta?.id ?? 'project', name, width, height, fps).tracks,
    markers,
    inOutRange,
    vlogProfile,
    protections,
    creationState,
    updatedAt: meta?.updatedAt ?? new Date().toISOString(),
    version: meta?.version ?? 1,
  };
}

function buildClipStyle(clip: Clip): string {
  const parts: string[] = [];
  if (clip.type !== 'audio') {
    parts.push(`left: ${Math.round(clip.transform.left)}px`);
    parts.push(`top: ${Math.round(clip.transform.top)}px`);
    parts.push(`width: ${Math.round(clip.transform.width)}px`);
    parts.push(`height: ${Math.round(clip.transform.height)}px`);
    if (clip.transform.rotate) parts.push(`rotate: ${clip.transform.rotate}deg`);
    if (clip.transform.opacity !== 1) parts.push(`opacity: ${clip.transform.opacity}`);
    if (clip.transform.borderRadius) parts.push(`border-radius: ${clip.transform.borderRadius}px`);
    if (clip.transform.objectFit && clip.transform.objectFit !== 'contain') {
      parts.push(`object-fit: ${clip.transform.objectFit}`);
    }
    const cssFilter = computeCssFilter(clip.filter);
    if (cssFilter !== 'none') parts.push(`filter: ${cssFilter}`);
  }
  return parts.join('; ');
}

export function serializeFilmHtml(doc: ProjectDocument): string {
  const lines: string[] = [];
  lines.push('<!doctype html>');
  lines.push('<html lang="zh-CN">');
  lines.push('<head>');
  lines.push('<meta charset="utf-8">');
  lines.push(`<meta name="viewport" content="width=${doc.width}, height=${doc.height}">`);
  lines.push(`<meta name="vlogcut-fps" content="${doc.fps}">`);
  if (doc.markers && doc.markers.length > 0) {
    lines.push(`<meta name="vlogcut-markers" content="${encodeHtmlAttr(JSON.stringify(doc.markers))}">`);
  }
  if (doc.inOutRange) {
    lines.push(`<meta name="vlogcut-range" content="${encodeHtmlAttr(JSON.stringify(doc.inOutRange))}">`);
  }
  if (doc.vlogProfile) {
    lines.push(`<meta name="vlogcut-profile" content="${encodeHtmlAttr(JSON.stringify(doc.vlogProfile))}">`);
  }
  if (doc.protections && doc.protections.length > 0) {
    lines.push(`<meta name="vlogcut-protections" content="${encodeHtmlAttr(JSON.stringify(doc.protections))}">`);
  }
  if (doc.creationState) {
    lines.push(`<meta name="vlogcut-creation-state" content="${encodeHtmlAttr(doc.creationState)}">`);
  }
  lines.push(`<title>${encodeHtmlAttr(doc.name)}</title>`);
  if (doc.customCss.trim()) {
    lines.push('<style>');
    lines.push(doc.customCss.trim());
    lines.push('</style>');
  }
  lines.push('</head>');
  lines.push('<body>');

  for (const track of doc.tracks) {
    const trackAttrs: string[] = [
      `id="${encodeHtmlAttr(track.id)}"`,
      `title="${encodeHtmlAttr(track.name)}"`,
      `data-kind="${encodeHtmlAttr(track.kind)}"`,
    ];
    if (track.role) trackAttrs.push(`data-role="${encodeHtmlAttr(track.role)}"`);
    if (track.hidden) trackAttrs.push('hidden');
    if (track.muted) trackAttrs.push('muted');
    if (track.locked) trackAttrs.push('locked');

    lines.push(`<section ${trackAttrs.join(' ')}>`);
    const sortedClips = [...track.clips].sort((a, b) => a.at - b.at);

    for (const clip of sortedClips) {
      const attrs: string[] = [`id="${encodeHtmlAttr(clip.id)}"`];
      if (clip.name) attrs.push(`data-name="${encodeHtmlAttr(clip.name)}"`);
      if (clip.className) attrs.push(`class="${encodeHtmlAttr(clip.className)}"`);

      if (clip.src) {
        const fragSrc = `${clip.src}#t=${Number(clip.inPoint.toFixed(3))},${Number(clip.outPoint.toFixed(3))}`;
        attrs.push(`src="${encodeHtmlAttr(fragSrc)}"`);
      } else {
        attrs.push(`data-duration="${Number(clip.duration.toFixed(3))}"`);
      }

      if (clip.at !== 0) attrs.push(`at="${Number(clip.at.toFixed(3))}"`);
      if (clip.speed !== 1) attrs.push(`speed="${Number(clip.speed.toFixed(3))}"`);
      if (clip.reverse) attrs.push('reverse');
      if (clip.type === 'video' || clip.type === 'audio') {
        if (clip.volume !== 1) attrs.push(`volume="${Number(clip.volume.toFixed(3))}"`);
        if (clip.muted) attrs.push('muted');
      }
      if (clip.disabled) attrs.push('disabled');
      if (clip.audioEq && clip.audioEq !== 'flat') attrs.push(`data-audio-eq="${encodeHtmlAttr(clip.audioEq)}"`);
      if (clip.fadeIn) attrs.push(`data-fade-in="${clip.fadeIn}"`);
      if (clip.fadeOut) attrs.push(`data-fade-out="${clip.fadeOut}"`);
      if (clip.audioAutomation && clip.audioAutomation.length > 0) {
        attrs.push(`data-audio-automation='${encodeSingleQuotedAttr(JSON.stringify(clip.audioAutomation))}'`);
      }
      if (clip.origin) attrs.push(`data-origin="${encodeHtmlAttr(clip.origin)}"`);
      if (clip.editLock) attrs.push(`data-edit-lock='${encodeSingleQuotedAttr(JSON.stringify(clip.editLock))}'`);
      if (clip.provenance) attrs.push(`data-provenance='${encodeSingleQuotedAttr(JSON.stringify(clip.provenance))}'`);
      if(clip.shotGroup) attrs.push(`data-shot-group='${encodeSingleQuotedAttr(clip.shotGroup)}'`);
      if(clip.sourceKind) attrs.push(`data-source-kind='${encodeSingleQuotedAttr(clip.sourceKind)}'`);
      if (clip.transitionIn && clip.transitionIn.type !== 'none') {
        attrs.push(`data-transition-in='${encodeSingleQuotedAttr(JSON.stringify(clip.transitionIn))}'`);
      }
      if (clip.transitionOut && clip.transitionOut.type !== 'none') {
        attrs.push(`data-transition-out='${encodeSingleQuotedAttr(JSON.stringify(clip.transitionOut))}'`);
      }
      const hasCustomGrade =
        Boolean(clip.filter) &&
        (clip.filter.presetId !== 'original' ||
          Boolean(clip.filter.lutPath) ||
          Math.abs(clip.filter.brightness) > 0.0005 ||
          Math.abs(clip.filter.contrast - 1) > 0.0005 ||
          Math.abs(clip.filter.saturation - 1) > 0.0005 ||
          Math.abs(clip.filter.warmth) > 0.0005 ||
          Math.abs(clip.filter.vignette ?? 0) > 0.0005 ||
          Math.abs(clip.filter.grain ?? 0) > 0.0005);
      if (hasCustomGrade) {
        attrs.push(`data-color-grade='${encodeSingleQuotedAttr(JSON.stringify(clip.filter))}'`);
      }

      const styleStr = buildClipStyle(clip);
      if (styleStr) attrs.push(`style="${encodeHtmlAttr(styleStr)}"`);

      if (clip.overrides && clip.overrides.length > 0) {
        attrs.push(`overrides='${encodeSingleQuotedAttr(JSON.stringify(clip.overrides))}'`);
      }
      if (clip.keyframes && clip.keyframes.length > 0) {
        attrs.push(`data-keyframes='${encodeSingleQuotedAttr(JSON.stringify(clip.keyframes))}'`);
      }

      if (clip.type === 'video') {
        lines.push(`  <video ${attrs.join(' ')}></video>`);
      } else if (clip.type === 'audio') {
        lines.push(`  <audio ${attrs.join(' ')}></audio>`);
      } else if (clip.type === 'image') {
        lines.push(`  <img ${attrs.join(' ')} />`);
      } else if (clip.type === 'scene') {
        lines.push(`  <iframe ${attrs.join(' ')}></iframe>`);
      } else {
        attrs.push(`data-type="${clip.type}"`);
        if (clip.text) {
          attrs.push(`data-text-style='${encodeSingleQuotedAttr(JSON.stringify(clip.text))}'`);
        }
        const safeText = (clip.text?.content ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;');
        lines.push(`  <div ${attrs.join(' ')}>${safeText}</div>`);
      }
    }

    lines.push('</section>');
  }

  lines.push('</body>');
  lines.push('</html>');
  return lines.join('\n') + '\n';
}
