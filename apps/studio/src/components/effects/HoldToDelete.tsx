"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

export interface HoldToDeleteProps {
  deleted?: boolean;
  defaultDeleted?: boolean;
  onConfirm?: () => void;
  holdMs?: number;
  resetMs?: number;
  ringWidth?: number;
  label?: string;
  deletedLabel?: string;
  id?: string;
  className?: string;
}

const SPEC = {
  HOLD_MS: 1500,
  RESET_MS: 180,
  RING_WIDTH: 3,
  BOX_WIDTH: 216,
  BOX_HEIGHT: 52,
  BOX_RADIUS: 14,
  RING_OUTSET: 4,
  LABEL: "长按删除",
  DELETED_LABEL: "已删除 / Deleted",
} as const;

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const HoldToDelete: React.FC<HoldToDeleteProps> = ({
  deleted,
  defaultDeleted = false,
  onConfirm,
  holdMs = SPEC.HOLD_MS,
  resetMs = SPEC.RESET_MS,
  ringWidth = SPEC.RING_WIDTH,
  label = SPEC.LABEL,
  deletedLabel = SPEC.DELETED_LABEL,
  id,
  className = "",
}) => {
  const isControlled = deleted !== undefined;
  const [internalDeleted, setInternalDeleted] = useState<boolean>(defaultDeleted);
  const isDeleted = isControlled ? deleted : internalDeleted;

  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [announcement, setAnnouncement] = useState<string>("");

  const ringRef = useRef<SVGRectElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const retractTimerRef = useRef<number | null>(null);
  const holdingRef = useRef<boolean>(false);
  const confirmedRef = useRef<boolean>(false);
  const startTimeRef = useRef<number>(0);
  const progressRef = useRef<number>(0);
  const inputSourceRef = useRef<"pointer" | "key" | null>(null);
  const mountedRef = useRef<boolean>(true);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopRetractTimer = useCallback(() => {
    if (retractTimerRef.current !== null) {
      window.clearTimeout(retractTimerRef.current);
      retractTimerRef.current = null;
    }
  }, []);

  const clearRingTransition = useCallback(() => {
    stopRetractTimer();
    if (ringRef.current) {
      ringRef.current.style.removeProperty("transition");
    }
  }, [stopRetractTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      holdingRef.current = false;
      stopRaf();
      stopRetractTimer();
    };
  }, [stopRaf, stopRetractTimer]);

  useEffect(() => {
    stopRaf();
    clearRingTransition();
    holdingRef.current = false;
    progressRef.current = 0;
    if (!isDeleted) {
      confirmedRef.current = false;
    }
    if (ringRef.current) {
      ringRef.current.style.strokeDashoffset = "100";
    }
    if (!isDeleted) {
      setIsHolding(false);
      setAnnouncement("");
    }
  }, [clearRingTransition, isDeleted, stopRaf]);

  const cancelHold = useCallback(() => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    inputSourceRef.current = null;
    stopRaf();

    const currentProgress = progressRef.current;
    progressRef.current = 0;

    if (mountedRef.current) {
      setIsHolding(false);
      setAnnouncement("已取消删除");
    }

    const ring = ringRef.current;
    if (!ring) return;

    if (isReducedMotionActive() || currentProgress <= 0 || resetMs <= 0) {
      clearRingTransition();
      ring.style.strokeDashoffset = "100";
      return;
    }

    const retractDuration = Math.max(
      1,
      Math.round(currentProgress * resetMs)
    );
    clearRingTransition();
    void ring.getBoundingClientRect();
    ring.style.transition = `stroke-dashoffset ${retractDuration}ms linear`;
    ring.style.strokeDashoffset = "100";

    retractTimerRef.current = window.setTimeout(() => {
      retractTimerRef.current = null;
      if (ringRef.current) {
        ringRef.current.style.removeProperty("transition");
      }
    }, retractDuration + 50);
  }, [clearRingTransition, resetMs, stopRaf]);

  const startHold = useCallback(
    (source: "pointer" | "key") => {
      if (isDeleted || holdingRef.current || confirmedRef.current) return;

      stopRaf();
      clearRingTransition();

      holdingRef.current = true;
      inputSourceRef.current = source;
      startTimeRef.current = performance.now();
      progressRef.current = 0;

      if (ringRef.current) {
        ringRef.current.style.strokeDashoffset = "100";
      }

      setIsHolding(true);
      setAnnouncement("正在长按确认删除");

      const tick = (now: number) => {
        if (!mountedRef.current || !holdingRef.current) return;
        const elapsed = now - startTimeRef.current;
        const nextProgress = Math.min(1, Math.max(0, elapsed / holdMs));
        progressRef.current = nextProgress;

        if (ringRef.current) {
          ringRef.current.style.strokeDashoffset = String(
            100 * (1 - nextProgress)
          );
        }

        if (nextProgress >= 1) {
          holdingRef.current = false;
          inputSourceRef.current = null;
          rafRef.current = null;
          if (!confirmedRef.current) {
            confirmedRef.current = true;
            if (!isControlled) {
              setInternalDeleted(true);
            }
            setIsHolding(false);
            setAnnouncement("已删除");
            onConfirmRef.current?.();
          }
          return;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [clearRingTransition, holdMs, isControlled, isDeleted, stopRaf]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    startHold("pointer");
  };

  const handlePointerEnd = () => {
    if (holdingRef.current && inputSourceRef.current === "pointer") {
      cancelHold();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape") {
      if (holdingRef.current) {
        e.preventDefault();
        cancelHold();
      }
      return;
    }

    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) {
        startHold("key");
      }
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (
      (e.key === " " || e.key === "Enter") &&
      holdingRef.current &&
      inputSourceRef.current === "key"
    ) {
      e.preventDefault();
      cancelHold();
    }
  };

  const svgWidth = SPEC.BOX_WIDTH + SPEC.RING_OUTSET * 2;
  const svgHeight = SPEC.BOX_HEIGHT + SPEC.RING_OUTSET * 2;
  const rectInset = ringWidth / 2;
  const rectWidth = svgWidth - ringWidth;
  const rectHeight = svgHeight - ringWidth;
  const rectRadius = SPEC.BOX_RADIUS + SPEC.RING_OUTSET - rectInset;

  const holdSecondsText = (holdMs / 1000).toFixed(holdMs % 1000 === 0 ? 1 : 2).replace(/\.0$/, "");
  const accessibleName = `${label}，需按住 ${holdSecondsText} 秒确认`;

  const stateTransitionMs = isReducedMotionActive() ? 0 : 120;

  const borderColor = isDeleted
    ? "rgba(74, 222, 128, 0.55)"
    : isHolding
    ? "rgba(201, 244, 90, 0.55)"
    : "rgba(237, 238, 240, 0.16)";
  const backgroundColor = isDeleted
    ? "rgba(74, 222, 128, 0.12)"
    : isHolding
    ? "rgba(201, 244, 90, 0.10)"
    : "rgba(237, 238, 240, 0.04)";
  const textColor = isDeleted ? "#4ade80" : "#edeef0";

  return (
    <button
      id={id}
      type="button"
      aria-label={accessibleName}
      aria-pressed={isHolding}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={cancelHold}
      style={{
        position: "relative",
        width: SPEC.BOX_WIDTH,
        height: SPEC.BOX_HEIGHT,
        borderRadius: SPEC.BOX_RADIUS,
        paddingLeft: 16,
        paddingRight: 16,
        fontSize: 13,
        fontWeight: 600,
        boxSizing: "border-box",
        borderWidth: 1,
        borderStyle: "solid",
        borderColor,
        backgroundColor,
        color: textColor,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        transition: `background-color ${stateTransitionMs}ms ease-out, border-color ${stateTransitionMs}ms ease-out, color ${stateTransitionMs}ms ease-out`,
      }}
      className={`shrink-0 select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-[3px] ${className}`}
    >
      <svg
        aria-hidden="true"
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        fill="none"
        style={{
          position: "absolute",
          top: -SPEC.RING_OUTSET,
          left: -SPEC.RING_OUTSET,
          pointerEvents: "none",
          overflow: "visible",
          opacity: isDeleted ? 0 : 1,
        }}
      >
        <rect
          x={rectInset}
          y={rectInset}
          width={rectWidth}
          height={rectHeight}
          rx={rectRadius}
          stroke="rgba(201, 244, 90, 0.14)"
          strokeWidth={ringWidth}
        />
        <rect
          ref={ringRef}
          x={rectInset}
          y={rectInset}
          width={rectWidth}
          height={rectHeight}
          rx={rectRadius}
          pathLength={100}
          stroke={isHolding || progressRef.current > 0 ? "#c9f45a" : "#c9f45a"}
          strokeWidth={ringWidth}
          strokeDasharray={100}
          strokeDashoffset={100}
          strokeLinecap="round"
          onTransitionEnd={(e) => {
            if (e.target === ringRef.current && e.propertyName === "stroke-dashoffset") {
              clearRingTransition();
            }
          }}
        />
      </svg>

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>

      {isDeleted ? (
        <svg
          width={15}
          height={15}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12.5L9.5 17L19 7.5" />
        </svg>
      ) : (
        <svg
          width={15}
          height={15}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
        </svg>
      )}

      <span>{isDeleted ? deletedLabel : label}</span>
    </button>
  );
};

export default HoldToDelete;
