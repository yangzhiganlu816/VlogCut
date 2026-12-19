import type { Clip, ColorGradeConfig, ProjectDocument } from './types.js';

// 上方调整片段只影响下方视频、图片；字幕和动态图形保留设计色。最上方有效 LUT 优先。
export function gradeSpans(doc: Pick<ProjectDocument, 'tracks'>, trackId: string, clip: Clip) {
  const end = clip.at + clip.duration;
  const base = [{ start: 0, end: clip.duration, grade: clip.filter }];
  if (clip.type !== 'video' && clip.type !== 'image') return base;
  const index = doc.tracks.findIndex(t => t.id === trackId);
  if (index <= 0) return base;
  const layers = doc.tracks.slice(0, index).reverse().flatMap(t => t.hidden ? [] : t.clips.filter(c =>
    c.type === 'adjustment' && !c.disabled && c.at < end && c.at + c.duration > clip.at));
  if (!layers.length) return base;
  const edges = [...new Set([clip.at, end, ...layers.flatMap(c => [Math.max(c.at, clip.at), Math.min(c.at + c.duration, end)])])].sort((a,b) => a-b);
  return edges.slice(0, -1).map((start, i) => {
    const grade: ColorGradeConfig = { ...clip.filter };
    for (const layer of layers) {
      if (start < layer.at || start >= layer.at + layer.duration) continue;
      const g = layer.filter;
      grade.brightness = Math.max(-0.5, Math.min(0.5, grade.brightness + g.brightness));
      grade.contrast = Math.min(2, grade.contrast * g.contrast);
      grade.saturation = Math.min(2.5, grade.saturation * g.saturation);
      grade.warmth = Math.max(-1, Math.min(1, grade.warmth + g.warmth));
      grade.grain = Math.min(1, (grade.grain ?? 0) + (g.grain ?? 0));
      grade.vignette = Math.max(grade.vignette ?? 0, g.vignette ?? 0);
      if (g.lutPath && (g.lutIntensity ?? 1) > 0) {
        grade.lutPath = g.lutPath;
        grade.lutIntensity = g.lutIntensity ?? 1;
        grade.lutName = g.lutName;
      }
    }
    return { start: start - clip.at, end: edges[i+1] - clip.at, grade };
  });
}
