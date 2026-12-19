import React, { useRef } from 'react';
import {
  defaultBezierForEasing,
  KEYFRAME_CURVE_PRESETS,
  type KeyframeEasing,
} from '../types';

interface BezierCurveEditorProps {
  easing: KeyframeEasing;
  bezier?: [number, number, number, number];
  onChange: (nextEasing: KeyframeEasing, nextBezier: [number, number, number, number], commit?: boolean) => void;
}

const SVG_W = 224;
const SVG_H = 120;
const PAD_X = 22;
const PAD_Y = 22;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_Y * 2;

function toSvgX(nx: number): number {
  return PAD_X + nx * PLOT_W;
}

function toSvgY(ny: number): number {
  return PAD_Y + (1 - ny) * PLOT_H;
}

export const BezierCurveEditor: React.FC<BezierCurveEditorProps> = ({ easing, bezier, onChange }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const activeHandleRef = useRef<'p1' | 'p2' | null>(null);

  const [x1, y1, x2, y2] = bezier ?? defaultBezierForEasing(easing);

  const updateFromPointer = (clientX: number, clientY: number, commit: boolean) => {
    const svg = svgRef.current;
    const handle = activeHandleRef.current;
    if (!svg || !handle) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    const nx = Math.max(0, Math.min(1, (point.x - PAD_X) / PLOT_W));
    const ny = Math.max(-0.45, Math.min(1.45, 1 - (point.y - PAD_Y) / PLOT_H));
    const rx = Number(nx.toFixed(2));
    const ry = Number(ny.toFixed(2));
    const next: [number, number, number, number] =
      handle === 'p1' ? [rx, ry, x2, y2] : [x1, y1, rx, ry];
    onChange('cubic-bezier', next, commit);
  };

  const startDrag = (handle: 'p1' | 'p2') => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    activeHandleRef.current = handle;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!activeHandleRef.current) return;
    updateFromPointer(e.clientX, e.clientY, false);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!activeHandleRef.current) return;
    updateFromPointer(e.clientX, e.clientY, true);
    activeHandleRef.current = null;
  };

  const p0x = toSvgX(0);
  const p0y = toSvgY(0);
  const p3x = toSvgX(1);
  const p3y = toSvgY(1);
  const h1x = toSvgX(x1);
  const h1y = toSvgY(y1);
  const h2x = toSvgX(x2);
  const h2y = toSvgY(y2);

  const curvePath =
    easing === 'hold'
      ? `M ${p0x} ${p0y} L ${p3x} ${p0y} L ${p3x} ${p3y}`
      : `M ${p0x} ${p0y} C ${h1x} ${h1y}, ${h2x} ${h2y}, ${p3x} ${p3y}`;

  return (
    <div className="space-y-2">
      <div className="bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl p-2 flex flex-col items-center">
        <svg
          ref={svgRef}
          width={SVG_W}
          height={SVG_H}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { activeHandleRef.current = null; }}
          onLostPointerCapture={() => { activeHandleRef.current = null; }}
          className="overflow-visible select-none touch-none"
        >
          {/* Grid Frame */}
          <rect
            x={PAD_X}
            y={PAD_Y}
            width={PLOT_W}
            height={PLOT_H}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={1}
            rx={3}
          />
          {[0.25, 0.5, 0.75].map((f) => (
            <g key={f}>
              <line
                x1={toSvgX(f)}
                y1={PAD_Y}
                x2={toSvgX(f)}
                y2={PAD_Y + PLOT_H}
                stroke="rgba(255,255,255,0.04)"
                strokeWidth={1}
              />
              <line
                x1={PAD_X}
                y1={toSvgY(f)}
                x2={PAD_X + PLOT_W}
                y2={toSvgY(f)}
                stroke="rgba(255,255,255,0.04)"
                strokeWidth={1}
              />
            </g>
          ))}

          {/* Linear Reference */}
          <line
            x1={p0x}
            y1={p0y}
            x2={p3x}
            y2={p3y}
            stroke="rgba(255,255,255,0.12)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />

          {/* Tangent Stems */}
          {easing !== 'hold' && (
            <>
              <line x1={p0x} y1={p0y} x2={h1x} y2={h1y} stroke="var(--text-muted)" strokeWidth={1.25} />
              <line x1={p3x} y1={p3y} x2={h2x} y2={h2y} stroke="var(--text-muted)" strokeWidth={1.25} />
            </>
          )}

          {/* Bezier Curve Path */}
          <path d={curvePath} fill="none" stroke="var(--accent)" strokeWidth={2.25} strokeLinecap="round" />

          {/* Anchor Endpoints */}
          <circle cx={p0x} cy={p0y} r={3} fill="var(--text-secondary)" />
          <circle cx={p3x} cy={p3y} r={3} fill="var(--text-secondary)" />

          {/* Draggable Control Handles P1 & P2 */}
          {easing !== 'hold' && (
            <>
              <circle
                cx={h1x}
                cy={h1y}
                r={5.5}
                fill="var(--on-action)"
                stroke="var(--accent)"
                strokeWidth={2}
                onPointerDown={startDrag('p1')}
                className="cursor-grab active:cursor-grabbing"
              />
              <circle
                cx={h2x}
                cy={h2y}
                r={5.5}
                fill="var(--on-action)"
                stroke="var(--accent)"
                strokeWidth={2}
                onPointerDown={startDrag('p2')}
                className="cursor-grab active:cursor-grabbing"
              />
            </>
          )}
        </svg>

        <div className="w-full flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums px-1 pt-1">
          <span>贝塞尔变速曲线</span>
          <span className="font-mono text-[var(--text-secondary)]">
            {easing === 'hold' ? 'step-end' : `(${x1.toFixed(2)}, ${y1.toFixed(2)}, ${x2.toFixed(2)}, ${y2.toFixed(2)})`}
          </span>
        </div>
      </div>

      {/* Curve Presets */}
      <div className="grid grid-cols-3 gap-1">
        {KEYFRAME_CURVE_PRESETS.map((preset) => {
          const active =
            preset.easing === easing &&
            Math.abs(preset.bezier[0] - x1) < 0.03 &&
            Math.abs(preset.bezier[1] - y1) < 0.03 &&
            Math.abs(preset.bezier[2] - x2) < 0.03 &&
            Math.abs(preset.bezier[3] - y2) < 0.03;
          return (
            <button
              key={preset.id}
              onClick={() => onChange(preset.easing, preset.bezier, true)}
              className={`py-1 px-1.5 rounded-md text-[11px] border transition-colors duration-150 cursor-pointer ${
                active
                  ? 'bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--text-primary)] font-medium'
                  : 'bg-[var(--bg-elevated)] border-white/[0.06] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {preset.name}
            </button>
          );
        })}
      </div>
    </div>
  );
};
