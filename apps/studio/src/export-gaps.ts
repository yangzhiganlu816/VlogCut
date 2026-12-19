import type { Track } from './types';

// 与渲染器一致，先裁到实际导出范围，再合并各可见轨上的画面覆盖。不是像素级检测。
export function exportGaps(
  tracks: Track[], total: number, range: { inPoint: number; outPoint: number } | undefined, fps: number,
): Array<[number, number]> {
  const start = range ? Math.max(0, Math.min(total, range.inPoint)) : 0;
  const stop = range ? Math.max(start, Math.min(total, range.outPoint)) : total;
  const spans = tracks.filter(t => !t.hidden).flatMap(t => t.clips)
    .filter(c => !c.disabled && c.src && ['video', 'image', 'scene'].includes(c.type)
      && c.at < stop && c.at + c.duration > start && c.duration > 0)
    .sort((a, b) => a.at - b.at);
  if (!spans.length) return [[start, stop]];
  const gaps: Array<[number, number]> = [];
  let cursor = start;
  const record = (end: number) => {
    if ((end - cursor) * fps >= 1 - 1e-6) gaps.push([cursor, end]);
  };
  for (const c of spans) {
    record(c.at);
    cursor = Math.max(cursor, c.at + c.duration);
    if (cursor >= stop) break;
  }
  record(stop);
  return gaps;
}
