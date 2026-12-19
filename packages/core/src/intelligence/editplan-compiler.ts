import type { Clip } from '../types.js';
import type { ShotPlan } from './contracts.js';
const ramps = {
  walk_fast: [1, 1.4, 1.85, 1.6, 1],
  highlight_slow: [1, 0.84, 0.67, 0.84, 1],
  ramp_in_out: [0.75, 0.92, 1.15, 1.6, 2],
  hero_moment: [1.4, 0.82, 0.55, 0.82, 1.4],
};
export function rates(style: ShotPlan, sourceMs: number) {
  const speed = style.speedStyle;
  return !speed || speed === 'normal' || sourceMs < 1000 ? [1] : ramps[speed];
}
export function expandShot(clip: Clip, style: ShotPlan, speeds: number[]) {
  let cursor = clip.at;
  const pieces = speeds.map((speed, i) => {
    const point = (k: number) =>
      Math.round(1000 * (clip.inPoint + ((clip.outPoint - clip.inPoint) * k) / speeds.length)) / 1000;
    const inPoint = point(i),
      outPoint = point(i + 1),
      duration = Math.round((1000 * (outPoint - inPoint)) / speed) / 1000;
    const part: Clip = {
      ...clip,
      shotGroup: clip.id,
      id: i ? clip.id + '-r' + i : clip.id,
      inPoint,
      outPoint,
      duration,
      speed,
      at: cursor,
    };
    cursor = Math.round(1000 * (cursor + duration)) / 1000;
    return part;
  });
  const motion = style.motion;
  if (motion && motion !== 'static')
    for (const c of pieces) {
      const gain = style.intensity === 'subtle' ? 0.5 : 1;
      c.keyframes = [0, c.duration].map((time, i) => {
        const f = (c.at + time - clip.at) / (cursor - clip.at),
          p = pieces.length === 1 ? f : (1 - Math.cos(Math.PI * f)) / 2;
        const pan = motion === 'pan_drift';
        return {
          time,
          id: c.id + '-k' + i,
          scale: 1 + gain * (pan ? 0.06 : 0.08 * (motion === 'slow_pull' ? 1 - p : p)),
          left: c.transform.left + (pan ? (p - 0.5) * c.transform.width * 0.045 * gain : 0),
          top: c.transform.top,
          opacity: 1,
          rotate: 0,
          easing: pieces.length === 1 ? 'ease-in-out' : 'linear',
        };
      });
    }
  return { pieces, durationMs: Math.round((cursor - clip.at) * 1000) };
}
