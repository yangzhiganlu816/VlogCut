import type { ProjectDocument } from './types.js';
export type ReviewNote = { at: number; message: string; severity?: string };
export function exportTimelineToOtio(
  project: ProjectDocument,
  options: {
    resolve?: (src: string) => string;
    notes?: ReviewNote[];
    decisions?: { clipId: string; reason: string; chapter?: string }[];
  } = {},
) {
  const rate = project.fps;
  if (!Number.isFinite(rate) || rate <= 0) throw Error('无效帧率');
  const frame = (s: number) => {
    if (!Number.isFinite(s) || s < 0) throw Error('无效时间');
    return Math.floor(s * rate + Number.EPSILON * Math.max(1, s * rate) * 2);
  };
  const rt = (value: number) => ({ OTIO_SCHEMA: 'RationalTime.1', value, rate });
  const range = (start: number, length: number) => ({
    OTIO_SCHEMA: 'TimeRange.1',
    start_time: rt(start),
    duration: rt(length),
  });
  const item = (name: string) => ({
    name,
    metadata: {},
    effects: [],
    markers: [],
    enabled: true,
    source_range: null,
  });
  const mark = (at: number, name: string, comment: string, color: string) => ({
    OTIO_SCHEMA: 'Marker.2',
    name,
    comment,
    color,
    metadata: {},
    marked_range: range(at, 1),
  });
  const markers = (project.markers ?? []).map((m) => mark(frame(m.time), m.label, m.label, 'BLUE'));
  for (const n of options.notes ?? []) markers.push(mark(frame(n.at), n.severity ?? 'QA', n.message, 'RED'));
  const decisions = new Map(options.decisions?.map((d) => [d.clipId, d]));
  const chapters = new Map<string, number>();
  const children = [];
  const end = Math.max(0, ...project.tracks.flatMap((t) => t.clips.map((c) => frame(c.at + c.duration))));
  for (const t of [...project.tracks].reverse()) {
    const lanes: { kind: string; until: number; items: object[] }[] = [];
    const gap = (from: number, to: number) => ({
      ...item(''),
      OTIO_SCHEMA: 'Gap.1',
      source_range: range(0, to - from),
    });
    for (const c of [...t.clips].sort((a, b) => a.at - b.at)) {
      const at = frame(c.at),
        len = frame(c.at + c.duration) - at;
      if (!c.src || !['video', 'audio', 'image'].includes(c.type) || len < 1) {
        markers.push(mark(at, c.type, c.text?.content || c.name, 'ORANGE'));
        continue;
      }
      const src = options.resolve?.(c.src) ?? c.src;
      if (
        /(?:^|[\\/])(?:\.vlogcut|proxies|proxy)(?:[\\/]|$)|(?:[._-]proxy|\.540p)\./i.test(
          decodeURIComponent(src.replace(/%(?![\da-f]{2})/gi, '%25')),
        )
      )
        throw Error('无法确认原片：' + c.src);
      const kind = c.type === 'audio' ? 'Audio' : 'Video';
      let lane = lanes.find((l) => l.kind === kind && l.until <= at);
      if (!lane) {
        lane = { kind, until: 0, items: [] };
        lanes.push(lane);
      }
      if (at > lane.until) lane.items.push(gap(lane.until, at));
      const d = decisions.get(c.id);
      if (d?.chapter) chapters.set(d.chapter, Math.min(at, chapters.get(d.chapter) ?? Infinity));
      const start = frame(c.inPoint),
        speed = c.reverse ? -c.speed : c.speed;
      lane.items.push({
        ...item(c.name),
        OTIO_SCHEMA: 'Clip.2',
        enabled: !c.disabled && !(kind === 'Audio' && (c.muted || t.muted)),
        source_range: range(start, len),
        metadata: { vlogcut: { id: c.id, outFrame: frame(c.outPoint), volume: c.volume } },
        markers: d ? [mark(start, 'AI', d.reason, 'GREEN')] : [],
        effects:
          speed === 1
            ? []
            : [
                {
                  OTIO_SCHEMA: 'LinearTimeWarp.1',
                  name: 'Speed',
                  effect_name: 'LinearTimeWarp',
                  metadata: {},
                  time_scalar: speed,
                },
              ],
        active_media_reference_key: 'DEFAULT_MEDIA',
        media_references: {
          DEFAULT_MEDIA: {
            OTIO_SCHEMA: 'ExternalReference.1',
            metadata: {},
            name: c.name,
            target_url: src,
            available_range: null,
            available_image_bounds: null,
          },
        },
      });
      lane.until = at + len;
    }
    if (!lanes.length && ['video', 'audio'].includes(t.kind))
      lanes.push({ kind: t.kind === 'video' ? 'Video' : 'Audio', until: 0, items: [] });
    for (const l of lanes) {
      if (l.until < end) l.items.push(gap(l.until, end));
      children.push({
        ...item(t.name),
        enabled: !t.hidden,
        OTIO_SCHEMA: 'Track.1',
        kind: l.kind,
        children: l.items,
      });
    }
  }
  for (const [name, at] of chapters) {
    const existing = markers.find((m) => m.name === name && m.marked_range.start_time.value === at);
    if (existing) existing.color = 'YELLOW';
    else markers.push(mark(at, name, name, 'YELLOW'));
  }
  return {
    OTIO_SCHEMA: 'Timeline.1',
    name: project.name,
    metadata: {},
    global_start_time: rt(0),
    tracks: { ...item('Tracks'), OTIO_SCHEMA: 'Stack.1', markers, children },
  };
}
