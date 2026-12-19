"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { animate, motion, useReducedMotion } from "motion/react";

export interface JellyToggleProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  duration?: number;
  stretch?: number;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
}

const CONSTANTS = {
  TRACK_WIDTH: 104,
  TRACK_HEIGHT: 48,
  TRACK_RADIUS: 24,
  KNOB_SIZE: 36,
  TRAVEL: 56,
  MAX_STRETCH: 11,
  DRAG_SLOP: 3,
  FLICK_THRESHOLD: 350,
  MAX_VELOCITY: 1400,
  RELEASE_BOUNCE: 0.4,
  MIN_VISUAL_DURATION: 0.001,
  DEFAULT_CHECKED: false,
  DEFAULT_DURATION: 350,
  DEFAULT_STRETCH: 0.38,
  COLOR_DURATION_S: 0.22,
} as const;

const TRACK_OFF_BG = "rgba(237, 238, 240, 0.055)";
const TRACK_OFF_BORDER = "rgba(237, 238, 240, 0.14)";
const KNOB_OFF_BG = "#d9dbdf";
const KNOB_OFF_SHADOW =
  "0 6px 16px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.35)";

const TRACK_ON_BG = "rgba(201, 244, 90, 0.17)";
const TRACK_ON_BORDER = "rgba(201, 244, 90, 0.48)";
const KNOB_ON_BG = "#c9f45a";
const KNOB_ON_SHADOW =
  "0 6px 18px rgba(201, 244, 90, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.55)";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readCurrentTranslateX(el: HTMLElement, fallback: number): number {
  const raw = getComputedStyle(el).transform;
  if (!raw || raw === "none") return fallback;
  const matrix = new DOMMatrix(raw);
  return Number.isFinite(matrix.m41)
    ? clamp(matrix.m41, 0, CONSTANTS.TRAVEL)
    : fallback;
}

export const JellyToggle: React.FC<JellyToggleProps> = ({
  checked,
  defaultChecked = CONSTANTS.DEFAULT_CHECKED,
  onChange,
  duration = CONSTANTS.DEFAULT_DURATION,
  stretch = CONSTANTS.DEFAULT_STRETCH,
  id,
  "aria-label": ariaLabel = "果冻开关",
  "aria-labelledby": ariaLabelledBy,
  className = "",
}) => {
  const motionReducedMotion = useReducedMotion();
  const isReducedMotion = useCallback(
    () =>
      Boolean(motionReducedMotion) ||
      (typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches),
    [motionReducedMotion]
  );
  const prefersReducedMotion = isReducedMotion();
  const isControlled = checked !== undefined;
  const [uncontrolledChecked, setUncontrolledChecked] = useState<boolean>(
    () => defaultChecked
  );
  const currentChecked = isControlled ? checked : uncontrolledChecked;

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const knobRef = useRef<HTMLSpanElement | null>(null);
  const animRef = useRef<ReturnType<typeof animate> | null>(null);
  const mountedRef = useRef<boolean>(true);
  const targetXRef = useRef<number>(currentChecked ? CONSTANTS.TRAVEL : 0);
  const ignoreNextClickRef = useRef<boolean>(false);

  const gestureRef = useRef<{
    active: boolean;
    pointerId: number | null;
    downClientX: number;
    startX: number;
    currentX: number;
    dragging: boolean;
    prevSample: { x: number; t: number } | null;
    lastSample: { x: number; t: number } | null;
  }>({
    active: false,
    pointerId: null,
    downClientX: 0,
    startX: currentChecked ? CONSTANTS.TRAVEL : 0,
    currentX: currentChecked ? CONSTANTS.TRAVEL : 0,
    dragging: false,
    prevSample: null,
    lastSample: null,
  });

  const stopActiveAnimation = useCallback(() => {
    if (animRef.current) {
      animRef.current.stop();
      animRef.current = null;
    }
  }, []);

  const finalizeKnobDom = useCallback((targetX: number) => {
    const knob = knobRef.current;
    if (!knob || !mountedRef.current) return;
    knob.style.transformOrigin = "";
    knob.style.transform =
      targetX === 0 ? "" : `translateX(${targetX}px)`;
    targetXRef.current = targetX;
  }, []);

  const animateToTarget = useCallback(
    (nextChecked: boolean, velocityPxPerSec: number, instant = false) => {
      const knob = knobRef.current;
      const targetX = nextChecked ? CONSTANTS.TRAVEL : 0;
      targetXRef.current = targetX;
      if (!knob) return;

      stopActiveAnimation();

      if (isReducedMotion() || instant) {
        finalizeKnobDom(targetX);
        return;
      }

      const clampedVelocity = clamp(
        velocityPxPerSec,
        -CONSTANTS.MAX_VELOCITY,
        CONSTANTS.MAX_VELOCITY
      );
      const visualDuration = Math.max(
        CONSTANTS.MIN_VISUAL_DURATION,
        duration / 1000
      );
      const bounce = stretch * CONSTANTS.RELEASE_BOUNCE;

      animRef.current = animate(
        knob,
        { x: targetX, scaleX: 1, scaleY: 1 },
        {
          x: {
            type: "spring",
            visualDuration,
            bounce,
            velocity: clampedVelocity,
            restDelta: 0.4,
            restSpeed: 2,
          },
          scaleX: {
            type: "spring",
            visualDuration,
            bounce,
            restDelta: 0.004,
            restSpeed: 0.04,
          },
          scaleY: {
            type: "spring",
            visualDuration,
            bounce,
            restDelta: 0.004,
            restSpeed: 0.04,
          },
          onComplete: () => {
            animRef.current = null;
            finalizeKnobDom(targetX);
          },
        }
      );
    },
    [duration, finalizeKnobDom, prefersReducedMotion, stopActiveAnimation, stretch]
  );

  const commitChecked = useCallback(
    (next: boolean) => {
      if (!mountedRef.current) return;
      if (!isControlled) {
        setUncontrolledChecked(next);
      }
      onChange?.(next);
    },
    [isControlled, onChange]
  );

  useEffect(() => {
    mountedRef.current = true;
    const knob = knobRef.current;
    if (knob) {
      const initialX = currentChecked ? CONSTANTS.TRAVEL : 0;
      targetXRef.current = initialX;
      knob.style.transformOrigin = "";
      knob.style.transform =
        initialX === 0 ? "" : `translateX(${initialX}px)`;
    }

    return () => {
      mountedRef.current = false;
      stopActiveAnimation();
      const btn = buttonRef.current;
      const pointerId = gestureRef.current.pointerId;
      if (btn && pointerId !== null) {
        try {
          if (btn.hasPointerCapture(pointerId)) {
            btn.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore if capture already released by browser
        }
      }
      gestureRef.current.active = false;
      gestureRef.current.pointerId = null;
      gestureRef.current.prevSample = null;
      gestureRef.current.lastSample = null;
    };
  }, [stopActiveAnimation]);

  useEffect(() => {
    if (gestureRef.current.active) return;
    const desiredX = currentChecked ? CONSTANTS.TRAVEL : 0;
    if (desiredX !== targetXRef.current) {
      animateToTarget(currentChecked, 0, prefersReducedMotion);
    }
  }, [animateToTarget, currentChecked, prefersReducedMotion]);

  const releaseCapture = (pointerId: number | null) => {
    const btn = buttonRef.current;
    if (!btn || pointerId === null) return;
    try {
      if (btn.hasPointerCapture(pointerId)) {
        btn.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore if capture already released
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();

    const btn = e.currentTarget;
    const knob = knobRef.current;
    if (!knob) return;

    btn.focus({ preventScroll: true });
    stopActiveAnimation();

    const liveX = readCurrentTranslateX(
      knob,
      currentChecked ? CONSTANTS.TRAVEL : 0
    );
    const now = e.timeStamp || performance.now();

    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events without active pointer
    }

    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      downClientX: e.clientX,
      startX: liveX,
      currentX: liveX,
      dragging: false,
      prevSample: null,
      lastSample: { x: e.clientX, t: now },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;
    e.preventDefault();

    const knob = knobRef.current;
    if (!knob) return;

    const now = e.timeStamp || performance.now();
    g.prevSample = g.lastSample;
    g.lastSample = { x: e.clientX, t: now };

    const dx = e.clientX - g.downClientX;
    if (!g.dragging && Math.abs(dx) <= CONSTANTS.DRAG_SLOP) {
      return;
    }

    g.dragging = true;
    const x = clamp(g.startX + dx, 0, CONSTANTS.TRAVEL);
    g.currentX = x;

    stopActiveAnimation();

    if (isReducedMotion()) {
      knob.style.transformOrigin = "";
      knob.style.transform = x === 0 ? "" : `translateX(${x}px)`;
      return;
    }

    const stretchPixels = Math.min(CONSTANTS.MAX_STRETCH, Math.abs(dx));
    const ratio = stretchPixels / CONSTANTS.KNOB_SIZE;
    const scaleX = 1 + ratio;
    const scaleY = 1 - stretch * ratio;
    knob.style.transformOrigin = dx >= 0 ? "left center" : "right center";

    animRef.current = animate(knob, { x, scaleX, scaleY }, { duration: 0 });
  };

  const settleFromGesture = (cancelled: boolean, pointerId: number) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== pointerId) return;

    const wasDragging = g.dragging;
    const endX = g.currentX;
    let velocity = 0;
    if (!cancelled && g.prevSample && g.lastSample) {
      const dtSec = (g.lastSample.t - g.prevSample.t) / 1000;
      if (dtSec > 0) {
        velocity = (g.lastSample.x - g.prevSample.x) / dtSec;
      }
    }

    g.active = false;
    g.pointerId = null;
    g.dragging = false;
    g.prevSample = null;
    g.lastSample = null;
    releaseCapture(pointerId);

    if (cancelled) {
      animateToTarget(currentChecked, 0, isReducedMotion());
      return;
    }

    ignoreNextClickRef.current = true;

    if (!wasDragging) {
      const nextChecked = !currentChecked;
      commitChecked(nextChecked);
      animateToTarget(nextChecked, 0, isReducedMotion());
      return;
    }

    const nextChecked =
      Math.abs(velocity) > CONSTANTS.FLICK_THRESHOLD
        ? velocity > 0
        : endX > CONSTANTS.TRAVEL / 2;

    if (nextChecked !== currentChecked) {
      commitChecked(nextChecked);
    }
    animateToTarget(nextChecked, velocity, isReducedMotion());
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    settleFromGesture(false, e.pointerId);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    settleFromGesture(true, e.pointerId);
  };

  const handleLostPointerCapture = (
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (gestureRef.current.active && gestureRef.current.pointerId === e.pointerId) {
      settleFromGesture(true, e.pointerId);
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (ignoreNextClickRef.current && e.detail !== 0) {
      ignoreNextClickRef.current = false;
      return;
    }
    ignoreNextClickRef.current = false;

    const nextChecked = !currentChecked;
    commitChecked(nextChecked);
    animateToTarget(nextChecked, 0, isReducedMotion());
  };

  const colorTransitionDuration = prefersReducedMotion
    ? 0
    : CONSTANTS.COLOR_DURATION_S;
  const colorTransitionCss = `${colorTransitionDuration}s ease-out`;

  return (
    <motion.button
      ref={buttonRef}
      id={id}
      type="button"
      role="switch"
      aria-checked={currentChecked}
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onClick={handleClick}
      initial={false}
      animate={{
        backgroundColor: currentChecked ? TRACK_ON_BG : TRACK_OFF_BG,
        borderColor: currentChecked ? TRACK_ON_BORDER : TRACK_OFF_BORDER,
      }}
      transition={{ duration: colorTransitionDuration, ease: "easeOut" }}
      style={{
        width: CONSTANTS.TRACK_WIDTH,
        height: CONSTANTS.TRACK_HEIGHT,
        borderRadius: CONSTANTS.TRACK_RADIUS,
        borderWidth: 1,
        borderStyle: "solid",
        padding: 5,
        boxSizing: "border-box",
      }}
      className={`relative inline-flex shrink-0 items-center select-none cursor-pointer [touch-action:pan-y] focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-[3px] ${className}`}
    >
      <span
        ref={knobRef}
        aria-hidden="true"
        style={{
          display: "block",
          flexShrink: 0,
          width: CONSTANTS.KNOB_SIZE,
          height: CONSTANTS.KNOB_SIZE,
          borderRadius: "9999px",
          backgroundColor: currentChecked ? KNOB_ON_BG : KNOB_OFF_BG,
          boxShadow: currentChecked ? KNOB_ON_SHADOW : KNOB_OFF_SHADOW,
          transition: `background-color ${colorTransitionCss}, box-shadow ${colorTransitionCss}`,
          pointerEvents: "none",
          willChange: "transform",
        }}
      />
    </motion.button>
  );
};

export default JellyToggle;
