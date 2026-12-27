import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function quantize(v: number, min: number, max: number, step: number): number {
  const decimals = Math.max(0, (step.toString().split('.')[1] ?? '').length);
  const snapped = Math.round((v - min) / step) * step + min;
  return Number(clamp(snapped, min, max).toFixed(decimals));
}

export interface SpringSnapSliderProps {
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  detents?: number[];
  onChange: (val: number) => void;
  onCommit?: (val: number) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * #4 Velocity-Based Slider Snap:
 * Slow drags magnetically lock onto detents (e.g. 0 / 1x / 100%),
 * fast scrubs bypass detents, and fast flick releases coast briefly with damping.
 */
export const SpringSnapSlider: React.FC<SpringSnapSliderProps> = ({
  value,
  min,
  max,
  step,
  defaultValue,
  detents = [],
  onChange,
  onCommit,
  ariaLabel,
  disabled = false,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    lastX: number;
    lastTime: number;
    signedVx: number;
    latestVal: number;
  }>({ active: false, lastX: 0, lastTime: 0, signedVx: 0, latestVal: value });

  const [dragging, setDragging] = useState(false);
  const [snappedDetent, setSnappedDetent] = useState(false);
  const snapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
    };
  }, []);

  const range = Math.max(1e-6, max - min);
  const clamped = clamp(value, min, max);
  const pct = ((clamped - min) / range) * 100;

  const triggerDetentPulse = () => {
    setSnappedDetent(true);
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = window.setTimeout(() => setSnappedDetent(false), 180);
  };

  const computeFromClientX = (clientX: number, speedPxPerMs: number): { val: number; hitDetent: boolean } => {
    const el = trackRef.current;
    if (!el) return { val: clamped, hitDetent: false };
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1);
    const raw = min + ratio * range;

    // Bypass detents during rapid scrub (vx >= 0.45 px/ms)
    if (speedPxPerMs < 0.45 && detents.length > 0) {
      const snapRadius = range * 0.035;
      let nearest = raw;
      let bestDist = Infinity;
      for (const d of detents) {
        const dist = Math.abs(raw - d);
        if (dist <= snapRadius && dist < bestDist) {
          bestDist = dist;
          nearest = d;
        }
      }
      if (bestDist <= snapRadius) {
        return { val: quantize(nearest, min, max, step), hitDetent: true };
      }
    }
    return { val: quantize(raw, min, max, step), hitDetent: false };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    const { val, hitDetent } = computeFromClientX(e.clientX, 0);
    dragStateRef.current = {
      active: true,
      lastX: e.clientX,
      lastTime: now,
      signedVx: 0,
      latestVal: val,
    };
    setDragging(true);
    if (hitDetent && val !== clamped) triggerDetentPulse();
    if (val !== clamped) onChange(val);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active || disabled) return;
    const now = performance.now();
    const dt = Math.max(now - dragStateRef.current.lastTime, 1);
    const dx = e.clientX - dragStateRef.current.lastX;
    const signedVx = dx / dt;
    const speed = Math.abs(signedVx);
    const prevVal = dragStateRef.current.latestVal;
    const { val, hitDetent } = computeFromClientX(e.clientX, speed);

    dragStateRef.current.lastX = e.clientX;
    dragStateRef.current.lastTime = now;
    dragStateRef.current.signedVx = signedVx * 0.65 + dragStateRef.current.signedVx * 0.35;
    dragStateRef.current.latestVal = val;

    if (hitDetent && val !== prevVal) triggerDetentPulse();
    if (val !== prevVal) onChange(val);
  };

  const finishDrag = () => {
    if (!dragStateRef.current.active) return;
    dragStateRef.current.active = false;
    setDragging(false);

    const rectWidth = trackRef.current?.getBoundingClientRect().width || 180;
    const vx = dragStateRef.current.signedVx;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (Math.abs(vx) > 0.18 && !reduced) {
      let currentVal = dragStateRef.current.latestVal;
      let valVel = (vx * 16 / Math.max(rectWidth, 1)) * range;
      let steps = 0;

      const tick = () => {
        valVel *= 0.84;
        currentVal = clamp(currentVal + valVel, min, max);
        steps += 1;

        // If slowing near a detent, lock onto it cleanly
        if (Math.abs(valVel) < range * 0.008 && detents.length > 0) {
          for (const d of detents) {
            if (Math.abs(currentVal - d) <= range * 0.025) {
              const qd = quantize(d, min, max, step);
              onChange(qd);
              onCommit?.(qd);
              triggerDetentPulse();
              rafRef.current = null;
              return;
            }
          }
        }

        const q = quantize(currentVal, min, max, step);
        onChange(q);

        if (Math.abs(valVel) < range * 0.002 || steps >= 10 || currentVal === min || currentVal === max) {
          rafRef.current = null;
          onCommit?.(q);
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } else {
      onCommit?.(dragStateRef.current.latestVal);
    }
  };

  const handleDoubleClick = () => {
    if (disabled) return;
    const target = quantize(defaultValue ?? detents[0] ?? min, min, max, step);
    triggerDetentPulse();
    onChange(target);
    onCommit?.(target);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let next: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = quantize(clamped - step, min, max, step);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = quantize(clamped + step, min, max, step);
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      onChange(next);
      onCommit?.(next);
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={`relative h-5 flex items-center select-none touch-none focus:outline-none group ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-ew-resize'
      }`}
    >
      <div className="relative w-full h-[2px] rounded-[1px] bg-[var(--border-control)] overflow-visible">
        <div
          className="h-full rounded-[1px] bg-[var(--accent)]"
          style={{
            width: `${pct}%`,
            transition: dragging ? 'none' : 'width 160ms var(--vc-spring)',
          }}
        />
        {detents.map((d) => {
          const dPct = ((clamp(d, min, max) - min) / range) * 100;
          return (
            <span
              key={d}
              style={{ left: `${dPct}%` }}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[1px] h-2 bg-[var(--text-muted)]/75 pointer-events-none"
            />
          );
        })}
        <div
          style={{
            left: `${pct}%`,
            transition: dragging
              ? 'transform 110ms ease-out, background-color 110ms ease-out, box-shadow 110ms ease-out'
              : 'left 160ms var(--vc-spring), transform 110ms ease-out, background-color 110ms ease-out, box-shadow 110ms ease-out',
          }}
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[3px] h-3 rounded-[1px] shadow-[0_0_0_1px_var(--bg-panel)] ${
            snappedDetent
              ? 'bg-[var(--accent)] scale-x-[1.35] scale-y-[1.33] ring-2 ring-[var(--accent)]/35'
              : dragging
              ? 'bg-[var(--accent)] scale-x-[1.35] scale-y-[1.18] ring-2 ring-[var(--accent)]/25'
              : 'bg-[var(--text-primary)] group-hover:bg-[var(--accent)] group-hover:scale-x-[1.3] group-hover:scale-y-[1.16] group-focus-visible:bg-[var(--accent)] group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)]/40'
          }`}
        />
      </div>
    </div>
  );
};

export interface ExpandingTagOption {
  id: string;
  label: string;
  count?: number;
}

export interface ExpandingTagGroupProps {
  options: ExpandingTagOption[];
  value: string;
  onChange: (id: string) => void;
  size?: 'sm' | 'xs';
  className?: string;
}

/**
 * #10 Expanding Tag Selection:
 * Pill filters expand smoothly with an animated check badge when selected.
 */
export const ExpandingTagGroup: React.FC<ExpandingTagGroupProps> = ({
  options,
  value,
  onChange,
  size = 'xs',
  className = '',
}) => {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-2 py-0.5 text-[10.5px]';
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`} role="radiogroup">
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.id)}
            style={{ transition: 'background-color 160ms var(--vc-spring), border-color 160ms var(--vc-spring), color 160ms var(--vc-spring), transform 130ms var(--vc-spring)' }}
            className={`inline-flex items-center rounded-full border font-medium cursor-pointer select-none ${pad} ${
              active
                ? 'bg-[var(--accent)] border-[var(--accent)] text-white shadow-sm'
                : 'bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              style={{ transition: 'max-width 180ms var(--vc-spring), margin-right 180ms var(--vc-spring), opacity 160ms var(--vc-spring), transform 180ms var(--vc-spring)' }}
              className={`inline-flex items-center overflow-hidden ${
                active ? 'max-w-[16px] mr-1 opacity-100 scale-100' : 'max-w-0 mr-0 opacity-0 scale-50'
              }`}
            >
              <Check className="w-3 h-3 shrink-0" strokeWidth={2.5} />
            </span>
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className={`ml-1 text-[9.5px] tabular-nums ${active ? 'opacity-80' : 'text-[var(--text-muted)]'}`}>
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export interface AnimatedDisclosureProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * #5 Animated Text Disclosure:
 * Smoothly expands/collapses content height via CSS grid-template-rows without abrupt jumps.
 */
export const AnimatedDisclosure: React.FC<AnimatedDisclosureProps> = ({ open, children, className = '' }) => (
  <div
    style={{
      gridTemplateRows: open ? '1fr' : '0fr',
      transition: 'grid-template-rows 260ms var(--vc-spring)',
    }}
    className={`grid ${className}`}
    aria-hidden={!open}
  >
    <div className="overflow-hidden">
      <div
        style={{ transition: 'opacity 220ms var(--vc-spring), transform 260ms var(--vc-spring)' }}
        className={open ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-1'}
      >
        {children}
      </div>
    </div>
  </div>
);

export interface RippleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * #7 Ripple Feedback for Related Switches:
 * Emits a concentric ring pulse when toggled to visually acknowledge linked adjustments.
 */
export const RippleSwitch: React.FC<RippleSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}) => {
  const [rippleKey, setRippleKey] = useState(0);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        setRippleKey((k) => k + 1);
        onChange(!checked);
      }}
      className={`relative w-9 h-5 rounded-full p-0.5 transition-colors duration-150 cursor-pointer disabled:opacity-45 ${
        checked ? 'bg-[var(--accent)]' : 'bg-[var(--bg-elevated)]'
      }`}
    >
      {rippleKey > 0 && (
        <span
          key={rippleKey}
          className="vc-switch-ripple pointer-events-none absolute -inset-1 rounded-full border-2 border-[var(--accent)]/70"
        />
      )}
      <div
        style={{ transition: 'transform 220ms var(--vc-spring-bounce)' }}
        className={`w-4 h-4 rounded-full bg-white shadow-sm ${checked ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  );
};

export interface SpringStepperProps {
  steps: Array<{ id: string; label: string }>;
  activeIndex: number;
  completedCount: number;
  failed?: boolean;
}

/**
 * #6 Spring Stepper Progress:
 * Multi-stage export progress with spring active pulse and animated SVG checkmarks.
 */
export const SpringStepper: React.FC<SpringStepperProps> = ({
  steps,
  activeIndex,
  completedCount,
  failed = false,
}) => {
  const maxStep = Math.max(1, steps.length - 1);
  const progressPct = clamp((Math.max(activeIndex, completedCount - 1) / maxStep) * 100, 0, 100);

  return (
    <div className="relative pt-1 pb-0.5">
      <div className="relative flex items-start justify-between">
        <div className="absolute left-3 right-3 top-2.5 h-[2px] bg-[var(--bg-hover)] rounded-full overflow-hidden">
          <div
            style={{
              width: `${progressPct}%`,
              transition: 'width 360ms var(--vc-spring)',
            }}
            className={`h-full rounded-full ${failed ? 'bg-[var(--error)]' : 'bg-[var(--accent)]'}`}
          />
        </div>

        {steps.map((step, idx) => {
          const isDone = idx < completedCount;
          const isActive = !isDone && idx === activeIndex;
          return (
            <div key={step.id} className="relative z-10 flex flex-col items-center gap-1 min-w-[48px]">
              <div
                style={{ transition: 'background-color 220ms var(--vc-spring), border-color 220ms var(--vc-spring), color 220ms var(--vc-spring), transform 220ms var(--vc-spring)' }}
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold border ${
                  isDone
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-action)]'
                    : isActive && failed
                    ? 'bg-[var(--error)] border-[var(--error)] text-white vc-step-active'
                    : isActive
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-action)] ring-4 ring-[var(--accent)]/25 vc-step-active'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-control)] text-[var(--text-muted)]'
                }`}
              >
                {isDone ? (
                  <svg viewBox="0 0 16 16" className="w-3 h-3 fill-none stroke-current" strokeWidth={2.2}>
                    <path className="vc-check-path" d="M3.5 8.5L6.5 11.5L12.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  idx + 1
                )}
              </div>
              <span
                className={`text-[11px] leading-tight ${
                  isDone || isActive ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-muted)]'
                }`}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
