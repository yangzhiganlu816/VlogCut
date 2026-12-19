import type { Clip, ClipTransform, KeyframeEasing, KeyframePoint } from './types.js';

export interface KeyframeCurvePreset {
  id: KeyframeEasing | 'spring-overshoot';
  name: string;
  easing: KeyframeEasing;
  bezier: [number, number, number, number];
}

export const KEYFRAME_CURVE_PRESETS: KeyframeCurvePreset[] = [
  { id: 'linear', name: '线性', easing: 'linear', bezier: [0, 0, 1, 1] },
  { id: 'ease-out', name: '先快后慢', easing: 'ease-out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'ease-in', name: '先慢后快', easing: 'ease-in', bezier: [0.55, 0.06, 0.68, 0.19] },
  { id: 'ease-in-out', name: '缓入缓出', easing: 'ease-in-out', bezier: [0.42, 0, 0.58, 1] },
  { id: 'spring-overshoot', name: '弹性回弹', easing: 'cubic-bezier', bezier: [0.34, 1.35, 0.64, 1] },
  { id: 'hold', name: '定格跳变', easing: 'hold', bezier: [0, 0, 0, 1] },
];

export function defaultBezierForEasing(easing: KeyframeEasing): [number, number, number, number] {
  switch (easing) {
    case 'linear':
      return [0, 0, 1, 1];
    case 'ease-in':
      return [0.55, 0.06, 0.68, 0.19];
    case 'ease-out':
      return [0.16, 1, 0.3, 1];
    case 'ease-in-out':
      return [0.42, 0, 0.58, 1];
    case 'hold':
      return [0, 0, 0, 1];
    default:
      return [0.25, 0.1, 0.25, 1];
  }
}

function sampleCubic(a: number, b: number, t: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * a + 3 * mt * t * t * b + t * t * t;
}

/**
 * Solves CSS-style cubic-bezier(x1, y1, x2, y2) for normalized progress u in [0, 1].
 * Supports overshoot curves (y1/y2 outside [0, 1]) such as spring bounce.
 */
export function evaluateCubicBezier(u: number, x1: number, y1: number, x2: number, y2: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (Math.abs(x1 - y1) < 1e-4 && Math.abs(x2 - y2) < 1e-4) return u;

  let lo = 0;
  let hi = 1;
  let s = u;
  for (let i = 0; i < 16; i++) {
    s = (lo + hi) * 0.5;
    const x = sampleCubic(x1, x2, s);
    if (Math.abs(x - u) < 1e-5) break;
    if (x < u) lo = s;
    else hi = s;
  }
  return sampleCubic(y1, y2, s);
}

export function evaluateKeyframeEasing(
  u: number,
  easing: KeyframeEasing,
  bezier?: [number, number, number, number]
): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (easing === 'linear') return u;
  if (easing === 'hold') return 0;
  const [x1, y1, x2, y2] = bezier ?? defaultBezierForEasing(easing);
  return evaluateCubicBezier(u, x1, y1, x2, y2);
}

export interface EvaluatedClipTransform extends ClipTransform {
  scale: number;
  baseLeft: number;
  baseTop: number;
}

/**
 * Evaluates a clip's effective transform at localTime (seconds from clip.at).
 * Scaling zooms smoothly from the clip's center (Jianying / Final Cut Pro behavior).
 */
export function evaluateClipTransformAt(clip: Clip, localTime: number): EvaluatedClipTransform {
  const base = clip.transform;
  const kfs = clip.keyframes;
  if (!kfs || kfs.length === 0) {
    return { ...base, scale: 1, baseLeft: base.left, baseTop: base.top };
  }

  const sorted = [...kfs].sort((a, b) => a.time - b.time);
  const t = Math.max(0, localTime);

  let scale = 1;
  let baseLeft = base.left;
  let baseTop = base.top;
  let rotate = base.rotate;
  let opacity = base.opacity;

  if (sorted.length === 1 || t <= sorted[0].time) {
    const k = sorted[0];
    scale = k.scale;
    baseLeft = k.left;
    baseTop = k.top;
    rotate = k.rotate;
    opacity = k.opacity;
  } else if (t >= sorted[sorted.length - 1].time) {
    const k = sorted[sorted.length - 1];
    scale = k.scale;
    baseLeft = k.left;
    baseTop = k.top;
    rotate = k.rotate;
    opacity = k.opacity;
  } else {
    let idx = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (t >= sorted[i].time && t < sorted[i + 1].time) {
        idx = i;
        break;
      }
    }
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const span = Math.max(0.0001, b.time - a.time);
    const u = Math.max(0, Math.min(1, (t - a.time) / span));
    const e = evaluateKeyframeEasing(u, a.easing, a.bezier);

    scale = a.scale + (b.scale - a.scale) * e;
    baseLeft = a.left + (b.left - a.left) * e;
    baseTop = a.top + (b.top - a.top) * e;
    rotate = a.rotate + (b.rotate - a.rotate) * e;
    opacity = a.opacity + (b.opacity - a.opacity) * e;
  }

  const safeScale = Math.max(0.05, Math.min(8, scale));
  const scaledW = Math.max(2, base.width * safeScale);
  const scaledH = Math.max(2, base.height * safeScale);
  const centerX = baseLeft + base.width / 2;
  const centerY = baseTop + base.height / 2;

  return {
    ...base,
    left: centerX - scaledW / 2,
    top: centerY - scaledH / 2,
    width: scaledW,
    height: scaledH,
    rotate,
    opacity: Math.max(0, Math.min(1, opacity)),
    scale: safeScale,
    baseLeft,
    baseTop,
  };
}

/**
 * Generates an FFmpeg piecewise-linear expression sampling the exact solved cubic-bezier curve.
 */
export function buildPiecewiseKeyframeExpr(
  samples: Array<{ t: number; v: number }>,
  tVar: string,
  decimals = 2
): string {
  const fmt = (v: number) => v.toFixed(decimals);
  const epsilon = 0.5 * 10 ** -decimals;
  if (samples.length === 0) return '0';
  if (samples.length === 1) return fmt(samples[0].v);

  let expr = fmt(samples[samples.length - 1].v);
  for (let i = samples.length - 2; i >= 0; i--) {
    const a = samples[i];
    const b = samples[i + 1];
    const dt = Math.max(0.0001, b.t - a.t);
    const dv = b.v - a.v;
    const seg =
      Math.abs(dv) < epsilon
        ? fmt(a.v)
        : `(${fmt(a.v)}${dv >= 0 ? '+' : ''}${fmt(dv)}*(${tVar}-${a.t.toFixed(3)})/${dt.toFixed(4)})`;
    expr = `if(lt(${tVar},${b.t.toFixed(3)}),${seg},${expr})`;
  }
  const first = samples[0];
  return `if(lte(${tVar},${first.t.toFixed(3)}),${fmt(first.v)},${expr})`;
}

export function sampleClipKeyframeValues(
  clip: Clip,
  scaleX: number,
  scaleY: number,
  subdivisionsPerSegment = 6
): Array<{ t: number; x: number; y: number; w: number; h: number; opacity: number; rotate: number }> {
  const kfs = [...(clip.keyframes ?? [])].sort((a, b) => a.time - b.time);
  if (kfs.length === 0) return [];

  const ts = new Set<number>([0, clip.duration]);
  for (const k of kfs) {
    ts.add(Math.max(0, Math.min(clip.duration, k.time)));
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (a.easing === 'hold') {
      ts.add(Math.max(0, b.time - 0.002));
      continue;
    }
    const steps = a.easing === 'linear' ? 1 : subdivisionsPerSegment;
    for (let s = 1; s < steps; s++) {
      const mt = a.time + ((b.time - a.time) * s) / steps;
      if (mt > 0 && mt < clip.duration) ts.add(Number(mt.toFixed(3)));
    }
  }

  const sortedTs = Array.from(ts).sort((a, b) => a - b);
  return sortedTs.map((t) => {
    const ev = evaluateClipTransformAt(clip, t);
    return {
      t,
      x: ev.left * scaleX,
      y: ev.top * scaleY,
      w: Math.max(4, ev.width * scaleX),
      h: Math.max(4, ev.height * scaleY),
      opacity: ev.opacity,
      rotate: ev.rotate,
    };
  });
}
