"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

export interface PrecisionSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  fineStep?: number;
  defaultValue?: number;
  bipolar?: boolean;
  unit?: string;
  precision?: number;
  formatValue?: (value: number) => string;
  layout?: "stacked" | "inline";
  disabled?: boolean;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  className?: string;
}

const MAGNET_RADIUS_PX = 4;
const FINE_MULTIPLIER = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getDecimalPlaces(num: number): number {
  if (!Number.isFinite(num)) return 0;
  const str = num.toString().toLowerCase();
  if (str.includes("e-")) {
    const [base, exp] = str.split("e-");
    const frac = base.split(".")[1]?.length ?? 0;
    return frac + Number(exp);
  }
  return str.split(".")[1]?.length ?? 0;
}

function quantizeValue(
  raw: number,
  min: number,
  max: number,
  quantum: number,
  decimals: number
): number {
  const safeQuantum = quantum > 0 ? quantum : 1;
  const snapped = min + Math.round((raw - min) / safeQuantum) * safeQuantum;
  const clamped = clamp(snapped, min, max);
  const rounded = Number(clamped.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export const PrecisionSlider: React.FC<PrecisionSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  fineStep,
  defaultValue,
  bipolar = false,
  unit = "",
  precision,
  formatValue,
  layout = "stacked",
  disabled = false,
  onChange,
  onCommit,
  className = "",
}) => {
  const safeMin = Math.min(min, max);
  const safeMax = Math.max(min, max);
  const span = Math.max(1e-9, safeMax - safeMin);
  const resolvedFineStep =
    fineStep ?? Number((step * FINE_MULTIPLIER).toFixed(Math.min(6, getDecimalPlaces(step) + 1)));
  const decimals =
    precision ??
    Math.min(
      6,
      Math.max(
        getDecimalPlaces(step),
        getDecimalPlaces(resolvedFineStep),
        getDecimalPlaces(safeMin),
        getDecimalPlaces(safeMax)
      )
    );
  const resolvedDefault = quantizeValue(
    defaultValue !== undefined
      ? defaultValue
      : bipolar && safeMin < 0 && safeMax > 0
      ? 0
      : safeMin,
    safeMin,
    safeMax,
    resolvedFineStep,
    decimals
  );

  const trackRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const editHandledRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);
  const [isFineMode, setIsFineMode] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState("");

  const dragRef = useRef<{
    active: boolean;
    pointerId: number | null;
    lastClientX: number;
    rawValue: number;
    lastEmitted: number;
    fine: boolean;
  }>({
    active: false,
    pointerId: null,
    lastClientX: 0,
    rawValue: value,
    lastEmitted: value,
    fine: false,
  });

  const emitRounded = useCallback(
    (raw: number, fine: boolean, trackWidthPx: number): number => {
      if (!fine && trackWidthPx > 0) {
        const defaultRatio = (resolvedDefault - safeMin) / span;
        const rawRatio = (raw - safeMin) / span;
        const pxDist = Math.abs(rawRatio - defaultRatio) * trackWidthPx;
        if (pxDist <= MAGNET_RADIUS_PX) {
          return resolvedDefault;
        }
      }
      const quantum = fine ? resolvedFineStep : step;
      return quantizeValue(raw, safeMin, safeMax, quantum, decimals);
    },
    [decimals, resolvedDefault, resolvedFineStep, safeMax, safeMin, span, step]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const handleModifierKey = (e: KeyboardEvent) => {
      const nextFine = e.shiftKey || e.altKey;
      dragRef.current.fine = nextFine;
      setIsFineMode(nextFine);
    };
    const handleBlur = () => {
      dragRef.current.fine = false;
      setIsFineMode(false);
    };
    window.addEventListener("keydown", handleModifierKey);
    window.addEventListener("keyup", handleModifierKey);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleModifierKey);
      window.removeEventListener("keyup", handleModifierKey);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isDragging]);

  useEffect(() => {
    if (!isEditing) return;
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [isEditing]);

  const releaseCaptureSafely = (pointerId: number | null) => {
    const el = trackRef.current;
    if (!el || pointerId === null) return;
    try {
      if (el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore if capture was already released
    }
  };

  const resetToDefault = useCallback(() => {
    if (disabled) return;
    onChange(resolvedDefault);
    onCommit?.(resolvedDefault);
  }, [disabled, onChange, onCommit, resolvedDefault]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0 || isEditing) return;
    e.preventDefault();

    const el = trackRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });

    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without active pointer
    }

    const rect = el.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const ratio = clamp((e.clientX - rect.left) / width, 0, 1);
    const fine = e.shiftKey || e.altKey;
    const clickedRaw = safeMin + ratio * span;
    const next = emitRounded(clickedRaw, fine, width);

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      lastClientX: e.clientX,
      rawValue: next === resolvedDefault && !fine ? resolvedDefault : clickedRaw,
      lastEmitted: next,
      fine,
    };
    setIsDragging(true);
    setIsFineMode(fine);

    if (next !== value) {
      onChange(next);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId || disabled) return;
    e.preventDefault();

    const el = trackRef.current;
    if (!el) return;
    const width = Math.max(1, el.getBoundingClientRect().width);

    const dx = e.clientX - d.lastClientX;
    d.lastClientX = e.clientX;
    if (dx === 0 && (e.shiftKey || e.altKey) === d.fine) return;

    const fine = e.shiftKey || e.altKey;
    d.fine = fine;
    setIsFineMode(fine);

    const sensitivity = fine ? FINE_MULTIPLIER : 1;
    const deltaValue = (dx / width) * span * sensitivity;
    d.rawValue = clamp(d.rawValue + deltaValue, safeMin, safeMax);

    const next = emitRounded(d.rawValue, fine, width);
    if (next !== d.lastEmitted) {
      d.lastEmitted = next;
      onChange(next);
    }
  };

  const endDrag = (pointerId: number | null, shouldCommit: boolean) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== pointerId) return;

    const committedValue = d.lastEmitted;
    d.active = false;
    d.pointerId = null;
    d.fine = false;
    releaseCaptureSafely(pointerId);

    if (!mountedRef.current) return;
    setIsDragging(false);
    setIsFineMode(false);
    if (shouldCommit) {
      onCommit?.(committedValue);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    endDrag(e.pointerId, true);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    endDrag(e.pointerId, true);
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      endDrag(e.pointerId, true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || isEditing) return;
    const fine = e.shiftKey || e.altKey;
    const delta = fine ? resolvedFineStep : step;
    let next: number | null = null;

    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      next = quantizeValue(value - delta, safeMin, safeMax, delta, decimals);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      next = quantizeValue(value + delta, safeMin, safeMax, delta, decimals);
    } else if (e.key === "Home") {
      next = safeMin;
    } else if (e.key === "End") {
      next = safeMax;
    }

    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      if (next !== value) {
        onChange(next);
        onCommit?.(next);
      }
    }
  };

  const startInlineEdit = () => {
    if (disabled) return;
    editHandledRef.current = false;
    const initial = quantizeValue(value, safeMin, safeMax, resolvedFineStep, decimals);
    setDraftText(String(initial));
    setIsEditing(true);
  };

  const commitInlineEdit = () => {
    if (editHandledRef.current) return;
    editHandledRef.current = true;
    setIsEditing(false);
    const trimmed = draftText.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const next = quantizeValue(parsed, safeMin, safeMax, resolvedFineStep, decimals);
    onChange(next);
    onCommit?.(next);
  };

  const cancelInlineEdit = () => {
    editHandledRef.current = true;
    setIsEditing(false);
  };

  const clampedValue = clamp(value, safeMin, safeMax);
  const currentPct = ((clampedValue - safeMin) / span) * 100;
  const defaultPct = ((resolvedDefault - safeMin) / span) * 100;
  const anchorPct = bipolar ? defaultPct : 0;
  const fillLeftPct = Math.min(anchorPct, currentPct);
  const fillWidthPct = Math.abs(currentPct - anchorPct);

  const displayText = formatValue
    ? formatValue(clampedValue)
    : `${clampedValue.toFixed(decimals)}${unit}`;

  const accentActive = isFineMode || isFocused;

  const trackElement = (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={safeMin}
      aria-valuemax={safeMax}
      aria-valuenow={clampedValue}
      aria-disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onDoubleClick={resetToDefault}
      onKeyDown={handleKeyDown}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      style={{ height: 18 }}
      className={`group relative h-[18px] w-full flex items-center select-none [touch-action:pan-y] focus:outline-none ${
        disabled ? "opacity-40 cursor-not-allowed" : "cursor-ew-resize"
      }`}
    >
      {/* 2px restrained visual track */}
      <div className="relative h-[2px] w-full rounded-full bg-[var(--border-control)]">
        {/* Default baseline tick */}
        <span
          aria-hidden="true"
          style={{ left: `${defaultPct}%` }}
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[1px] h-2 bg-[var(--text-muted)]/70"
        />

        {/* Unipolar / Bipolar fill (0ms lag, no transition on position/width) */}
        <span
          aria-hidden="true"
          style={{
            left: `${fillLeftPct}%`,
            width: `${fillWidthPct}%`,
            backgroundColor: accentActive
              ? "var(--vc-accent, #909090)"
              : "var(--text-secondary)",
            transition: "background-color 110ms ease-out",
          }}
          className="pointer-events-none absolute inset-y-0 rounded-full"
        />

        {/* 2px x 12px needle cursor (0ms lag on `left`, 110ms subtle hover/fine highlight) */}
        <span
          aria-hidden="true"
          style={{
            left: `${currentPct}%`,
            backgroundColor: accentActive
              ? "var(--vc-accent, #909090)"
              : "var(--text-primary)",
            transition:
              "background-color 110ms ease-out, transform 110ms ease-out",
          }}
          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] rounded-[1px] ${
            isDragging
              ? "h-[14px] scale-x-125"
              : "h-3 group-hover:h-[14px] group-focus-visible:h-[14px]"
          }`}
        />
      </div>
    </div>
  );

  const valueElement = (
    <div className="h-5 w-16 shrink-0 flex items-center justify-end">
      {isEditing ? (
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label={`${label} 数值输入`}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onBlur={commitInlineEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              commitInlineEdit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelInlineEdit();
            }
          }}
          className="h-5 w-16 px-1 rounded bg-[var(--bg-panel)] border border-[var(--vc-accent,#909090)] text-[11px] leading-5 text-right text-[var(--text-primary)] tabular-nums focus:outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={startInlineEdit}
          title="点击输入精确数值"
          className="h-5 max-w-full px-1 rounded text-[11px] leading-5 text-right text-[var(--text-primary)] hover:bg-[var(--bg-hover)] tabular-nums cursor-text truncate transition-colors duration-100"
        >
          {displayText}
        </button>
      )}
    </div>
  );

  if (layout === "inline") {
    return (
      <div className={`h-8 flex items-center gap-2.5 select-none ${className}`}>
        <span
          onDoubleClick={resetToDefault}
          title="双击恢复默认值"
          className="w-20 shrink-0 text-[11px] leading-5 text-[var(--text-secondary)] truncate cursor-default"
        >
          {label}
        </span>
        <div className="flex-1 min-w-0">{trackElement}</div>
        {valueElement}
      </div>
    );
  }

  return (
    <div className={`select-none ${className}`}>
      <div className="h-5 flex items-center justify-between gap-2">
        <span
          onDoubleClick={resetToDefault}
          title="双击恢复默认值"
          className="text-[11px] leading-5 text-[var(--text-secondary)] truncate cursor-default"
        >
          {label}
        </span>
        {valueElement}
      </div>
      {trackElement}
    </div>
  );
};

export default PrecisionSlider;
