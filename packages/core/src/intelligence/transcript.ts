import type { Clip, ProjectDocument, Track } from '../types.js';
import { defaultClipForDoc } from '../timeline-ops.js';
import { TEXT_PRESETS } from '../presets.js';
import { evaluateClipTransformAt } from '../keyframes.js';
import { segment, type Segment } from './contracts.js';
const ms = (n: number) => Math.round(n * 1000);
function stamp(s: string) {
  const values = s.replace(',', '.').split(':').map(Number);
  return ms(values.reduce((n, v) => 60 * n + v, 0));
}
export function parseTranscript(raw: string | unknown[], offset = 0) {
  const data = typeof raw === 'string' ? raw.trim().replace(/^\uFEFF/, '') : raw;
  const parsed =
    typeof data !== 'string'
      ? data
      : /^[\[{]/.test(data)
        ? JSON.parse(data)
        : data.split(/\r?\n\s*\r?\n/).flatMap((block) => {
            const match = block.match(/(?:^|\n)([\d:.,]+)\s*-->\s*([\d:.,]+)[^\n]*\n([\s\S]+)/);
            return match ? [{ startMs: stamp(match[1]), endMs: stamp(match[2]), text: match[3].trim() }] : [];
          });
  const rows = Array.isArray(parsed) ? parsed : parsed.segments;
  if (!Array.isArray(rows) || !rows.length) throw Error('未找到有效 SRT、VTT 或 JSON 时间段');
  return rows.map((raw) => {
    const r = segment.parse(raw);
    const startMs = r.startMs + offset,
      endMs = r.endMs + offset;
    if (startMs < 0 || endMs <= startMs) throw Error('转写时码无效');
    let last = r.startMs;
    for (const w of r.words ?? []) {
      if (w.startMs < last || w.endMs <= w.startMs || w.endMs > r.endMs)
        throw Error('逐词时间超出句段或顺序错误');
      last = w.endMs;
    }
    return {
      ...r,
      startMs,
      endMs,
      words: r.words?.map((w) => ({ ...w, startMs: w.startMs + offset, endMs: w.endMs + offset })),
    };
  });
}
export function suggestions(rows: Segment[]) {
  const seen = new Set<string>();
  return rows.flatMap((s, i) => {
    const reasons: string[] = [];
    const key = s.text.toLowerCase().replace(/[\s\p{P}]/gu, '');
    if (/(?:^|[，。\s])(?:嗯+|啊+|就是|然后)(?:[，。\s]|$)/.test(s.text)) reasons.push('疑似口头禅');
    if (/重新来|这段不要|再来一遍|重录/.test(s.text)) reasons.push('疑似 NG');
    if (seen.has(key)) reasons.push('重复句 / 重录候选');
    seen.add(key);
    if (i && s.startMs - rows[i - 1].endMs > 1500) reasons.push('长停顿');
    return reasons.length ? [{ segmentId: s.segmentId, text: s.text, reasons, locked: !!s.locked }] : [];
  });
}
export function sentences(text: string) {
  return text
    .split(/(?<=[。！？；!?])|(?<=\.)\s+(?=[A-Z])/u)
    .map((s) => s.trim())
    .filter(Boolean);
}
export function mapSegment(c: Clip, r: { startMs: number; endMs: number }) {
  const lo = Math.max(ms(c.inPoint), r.startMs),
    hi = Math.min(ms(c.outPoint), r.endMs);
  if (hi <= lo) return;
  const position = (t: number) =>
    ms(c.at) + Math.round((c.reverse ? ms(c.outPoint) - t : t - ms(c.inPoint)) / c.speed);
  const a = position(lo),
    b = position(hi);
  return {
    clipId: c.id,
    atMs: Math.min(a, b),
    endMs: Math.max(a, b),
    partial: lo !== r.startMs || hi !== r.endMs,
    reverse: !!c.reverse,
  };
}
function piece(c: Clip, from: number, to: number, at: number, id: string) {
  const begin = (from - ms(c.at)) / 1000,
    finish = (to - ms(c.at)) / 1000;
  const lo = c.reverse ? c.outPoint - finish * c.speed : c.inPoint + begin * c.speed;
  const hi = c.reverse ? c.outPoint - begin * c.speed : c.inPoint + finish * c.speed;
  const edge = (t: number, side: string) => {
    const ev = evaluateClipTransformAt(c, t);
    return {
      id: id + side,
      time: t - begin,
      scale: ev.scale,
      left: ev.baseLeft,
      top: ev.baseTop,
      rotate: ev.rotate,
      opacity: ev.opacity,
      easing: 'linear' as const,
    };
  };
  const keyframes = c.keyframes?.length
    ? [
        edge(begin, 'in'),
        ...c.keyframes
          .filter((k) => k.time > begin && k.time < finish)
          .map((k) => ({ ...k, time: k.time - begin })),
        edge(finish, 'out'),
      ]
    : undefined;
  return {
    ...c,
    id,
    at: at / 1000,
    inPoint: Math.max(0, lo),
    outPoint: hi,
    duration: (to - from) / 1000,
    keyframes,
    fadeIn: begin === 0 ? Math.min(c.fadeIn ?? 0, (to - from) / 1000) : 0,
    fadeOut: ms(finish) === ms(c.duration) ? Math.min(c.fadeOut ?? 0, (to - from) / 1000) : 0,
  };
}
export function transcriptEdit(
  doc: ProjectDocument,
  src: string,
  rows: Segment[],
  action: 'subtitles' | 'remove-caption' | 'cut',
  clipId?: string,
  paddingMs = 0,
) {
  const ranges = doc.tracks
    .flatMap((t) =>
      t.clips
        .filter((c) => c.src === src && (!clipId || c.id === clipId) && !c.disabled)
        .flatMap((c) =>
          rows.flatMap((r) => {
            const match = mapSegment(c, r);
            return match ? [{ ...match, line: r }] : [];
          }),
        ),
    )
    .sort((a, b) => a.atMs - b.atMs);
  if (!ranges.length) throw Error('所选句段未出现在时间轴');
  if (action !== 'subtitles' && rows.some((s) => s.locked)) throw Error('不能删除锁定句子');
  if (action === 'subtitles') {
    const ids = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    const track: Track = {
      id: 'captions-' + ranges[0].line.segmentId + '-' + doc.tracks.length,
      name: '文稿字幕',
      kind: 'text',
      clips: [],
    };
    for (const r of ranges) {
      const id = `cap-${r.line.segmentId}-${r.clipId}`;
      if (ids.has(id)) continue;
      if (r.endMs - r.atMs < 100) throw Error('字幕不足 100ms');
      track.clips.push(
        defaultClipForDoc(doc, {
          id,
          type: 'subtitle',
          at: r.atMs / 1000,
          duration: (r.endMs - r.atMs) / 1000,
          text: { ...TEXT_PRESETS[0].style, content: r.line.text },
        }),
      );
    }
    if (!track.clips.length) throw Error('字幕已经生成');
    return { ...doc, tracks: [track, ...doc.tracks] };
  }
  if (!clipId && new Set(ranges.map((r) => r.clipId)).size > 1) throw Error('素材多次引用，请指定 clipId');
  if (action === 'remove-caption') {
    let removed = 0;
    const tracks = doc.tracks.map((t) => ({
      ...t,
      clips: t.clips.filter((c) => {
        if (
          c.type !== 'subtitle' ||
          !ranges.some(
            (r) => r.line.text === c.text?.content && ms(c.at) < r.endMs && ms(c.at + c.duration) > r.atMs,
          )
        )
          return true;
        if (t.locked) throw Error('字幕轨已锁定');
        removed++;
        return false;
      }),
    }));
    if (!removed) throw Error('没有匹配字幕');
    return { ...doc, tracks };
  }
  let current = doc;
  let limit = Infinity;
  for (const r of ranges.reverse()) {
    const a = r.atMs + paddingMs,
      b = r.endMs - paddingMs,
      delta = b - a;
    if (delta < 50 || b > limit) throw Error('剪除区域过短或重叠');
    limit = a;
    const move = (t: number) => (t < a ? t : Math.max(a, t - delta));
    const tracks = current.tracks.map((t) => ({
      ...t,
      clips: t.clips.flatMap((c) => {
        const x = ms(c.at),
          y = ms(c.at + c.duration);
        if (y <= a) return [c];
        if (t.locked) throw Error('联动会影响锁定轨道');
        if (x >= b) return [{ ...c, at: (x - delta) / 1000 }];
        if (c.overrides?.length || c.transitionIn || c.transitionOut)
          throw Error('剪点涉及人工覆盖或转场，请手动确认');
        if ((x < a && a - x < 50) || (y > b && y - b < 50)) throw Error('将产生小于 50ms 的碎片');
        return [
          ...(x < a ? [piece(c, x, a, x, c.id)] : []),
          ...(y > b ? [piece(c, b, y, a, x < a ? `${c.id}-r${a}` : c.id)] : []),
        ];
      }),
    }));
    const io = current.inOutRange;
    current = {
      ...current,
      tracks,
      markers: current.markers?.map((m) => ({ ...m, time: move(ms(m.time)) / 1000 })),
      inOutRange: io && { inPoint: move(ms(io.inPoint)) / 1000, outPoint: move(ms(io.outPoint)) / 1000 },
    };
  }
  return current;
}
