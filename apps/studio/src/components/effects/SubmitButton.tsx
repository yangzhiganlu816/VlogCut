"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

export type SubmitPhase =
  | "idle"
  | "shrinking"
  | "loading"
  | "success"
  | "error";

export interface SubmitButtonProps {
  label?: string;
  shrinkMs?: number;
  checkMs?: number;
  bounceMs?: number;
  successMs?: number;
  breathe?: boolean;
  simulateError?: boolean;
  onSubmit?: () => void | Promise<void>;
  id?: string;
  className?: string;
}

const DEFAULTS = {
  label: "提交",
  shrinkMs: 300,
  checkMs: 280,
  bounceMs: 460,
  successMs: 900,
  breathe: true,
  simulateError: false,
} as const;

const TIMELINE = {
  width: 236,
  height: 54,
  radius: 16,
  paddingX: 18,
  loadingMs: 760,
  spinMs: 900,
  breatheMs: 900,
  errorMs: 900,
  colorMs: 180,
} as const;

const COLORS = {
  idle: {
    color: "#edeef0",
    borderColor: "rgba(237, 238, 240, 0.16)",
    hoverBorderColor: "rgba(237, 238, 240, 0.32)",
    backgroundColor: "rgba(237, 238, 240, 0.04)",
  },
  success: {
    color: "#4ade80",
    borderColor: "rgba(74, 222, 128, 0.55)",
    backgroundColor: "rgba(74, 222, 128, 0.16)",
    halo: "0 0 0 4px rgba(74, 222, 128, 0.08)",
  },
  error: {
    color: "#f87171",
    borderColor: "rgba(248, 113, 113, 0.45)",
    backgroundColor: "rgba(248, 113, 113, 0.12)",
  },
} as const;

export const SubmitButton: React.FC<SubmitButtonProps> = ({
  label = DEFAULTS.label,
  shrinkMs = DEFAULTS.shrinkMs,
  checkMs = DEFAULTS.checkMs,
  bounceMs = DEFAULTS.bounceMs,
  successMs = DEFAULTS.successMs,
  breathe = DEFAULTS.breathe,
  simulateError = DEFAULTS.simulateError,
  onSubmit,
  id,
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

  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const [hovered, setHovered] = useState(false);

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const requestOutcomeRef = useRef<"pending" | "resolved" | "rejected">(
    "resolved"
  );
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (phase === "idle") {
      if (buttonRef.current) {
        buttonRef.current.style.removeProperty("transform");
      }
      return;
    }

    const delay =
      phase === "shrinking"
        ? shrinkMs
        : phase === "loading"
        ? TIMELINE.loadingMs
        : phase === "success"
        ? successMs
        : TIMELINE.errorMs;

    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      if (phase === "shrinking") {
        setPhase("loading");
      } else if (phase === "loading") {
        const failed =
          simulateError || requestOutcomeRef.current === "rejected";
        setPhase(failed ? "error" : "success");
      } else {
        setPhase("idle");
      }
    }, delay);

    return () => {
      window.clearTimeout(timer);
    };
  }, [phase, shrinkMs, simulateError, successMs]);

  const handleClick = () => {
    if (phase !== "idle") return;

    requestOutcomeRef.current = simulateError ? "rejected" : "pending";
    if (!simulateError) {
      if (onSubmit) {
        try {
          Promise.resolve(onSubmit()).then(
            () => {
              if (mountedRef.current) {
                requestOutcomeRef.current = "resolved";
              }
            },
            () => {
              if (mountedRef.current) {
                requestOutcomeRef.current = "rejected";
              }
            }
          );
        } catch {
          requestOutcomeRef.current = "rejected";
        }
      } else {
        requestOutcomeRef.current = "resolved";
      }
    }

    if (isReducedMotion()) {
      const failed =
        simulateError || requestOutcomeRef.current === "rejected";
      setPhase(failed ? "error" : "success");
      return;
    }

    setPhase("shrinking");
  };

  const reduced = isReducedMotion();
  const isIdleStyle =
    phase === "idle" || phase === "shrinking" || phase === "loading";

  const visualColors =
    phase === "success"
      ? {
          color: COLORS.success.color,
          borderColor: COLORS.success.borderColor,
          backgroundColor: COLORS.success.backgroundColor,
        }
      : phase === "error"
      ? {
          color: COLORS.error.color,
          borderColor: COLORS.error.borderColor,
          backgroundColor: COLORS.error.backgroundColor,
        }
      : {
          color: COLORS.idle.color,
          borderColor:
            phase === "idle" && hovered
              ? COLORS.idle.hoverBorderColor
              : COLORS.idle.borderColor,
          backgroundColor: COLORS.idle.backgroundColor,
        };

  const isSnapReset = phase === "idle" || reduced;
  const announcement =
    phase === "shrinking" || phase === "loading"
      ? "正在提交"
      : phase === "success"
      ? "提交成功"
      : phase === "error"
      ? "提交失败"
      : "";

  return (
    <motion.button
      ref={buttonRef}
      id={id}
      type="button"
      aria-label={label}
      aria-busy={phase === "shrinking" || phase === "loading"}
      onClick={handleClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      initial={false}
      animate={
        phase === "success" && !reduced
          ? { ...visualColors, scale: [1, 1.05, 1] }
          : visualColors
      }
      transition={{
        backgroundColor: {
          duration: isSnapReset ? 0 : TIMELINE.colorMs / 1000,
          ease: "easeOut",
        },
        borderColor: {
          duration: isSnapReset ? 0 : TIMELINE.colorMs / 1000,
          ease: "easeOut",
        },
        color: {
          duration: isSnapReset ? 0 : TIMELINE.colorMs / 1000,
          ease: "easeOut",
        },
        scale:
          phase === "success" && !reduced
            ? { duration: bounceMs / 1000, ease: "easeOut" }
            : { duration: 0 },
      }}
      onAnimationComplete={() => {
        if (phase === "idle" && buttonRef.current) {
          buttonRef.current.style.removeProperty("transform");
        }
      }}
      style={{
        width: TIMELINE.width,
        height: TIMELINE.height,
        borderRadius: TIMELINE.radius,
        paddingLeft: TIMELINE.paddingX,
        paddingRight: TIMELINE.paddingX,
        fontSize: 13,
        fontWeight: 600,
        letterSpacing: "0.01em",
        borderWidth: 1,
        borderStyle: "solid",
        boxSizing: "border-box",
        boxShadow: phase === "success" ? COLORS.success.halo : "none",
      }}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-[3px] ${className}`}
    >
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>

      {(phase === "idle" || phase === "shrinking") && (
        <motion.span
          aria-hidden="true"
          initial={false}
          animate={
            phase === "shrinking" && !reduced
              ? { opacity: 0, scale: 0.82 }
              : { opacity: 1, scale: 1 }
          }
          transition={
            phase === "shrinking" && !reduced
              ? { duration: shrinkMs / 1000, ease: "easeOut" }
              : { duration: 0 }
          }
          className="absolute inset-0 flex items-center justify-center whitespace-nowrap pointer-events-none"
        >
          {label}
        </motion.span>
      )}

      {phase === "loading" && !reduced && (
        <motion.span
          aria-hidden="true"
          initial={false}
          animate={
            breathe
              ? { scale: [1, 1.055, 1], opacity: [1, 0.62, 1] }
              : { scale: 1, opacity: 1 }
          }
          transition={
            breathe
              ? {
                  duration: TIMELINE.breatheMs / 1000,
                  repeat: Infinity,
                  ease: "easeInOut",
                }
              : { duration: 0 }
          }
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <motion.svg
            width={26}
            height={26}
            viewBox="0 0 26 26"
            fill="none"
            animate={{ rotate: 360 }}
            transition={{
              duration: TIMELINE.spinMs / 1000,
              ease: "linear",
              repeat: Infinity,
            }}
          >
            <circle
              cx={13}
              cy={13}
              r={10}
              stroke="rgba(237, 238, 240, 0.18)"
              strokeWidth={2}
            />
            <circle
              cx={13}
              cy={13}
              r={10}
              stroke={COLORS.idle.color}
              strokeWidth={2}
              strokeDasharray="3.2 7"
              strokeLinecap="round"
            />
          </motion.svg>
        </motion.span>
      )}

      {phase === "success" && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <svg
            width={22}
            height={22}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <motion.path
              d="M5 12.5L9.5 17L19 7.5"
              initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { duration: checkMs / 1000, ease: "easeOut" }
              }
            />
          </svg>
        </span>
      )}

      {phase === "error" && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <svg
            width={22}
            height={22}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
          >
            <motion.path
              d="M7 7L17 17"
              initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { duration: checkMs / 1000, ease: "easeOut" }
              }
            />
            <motion.path
              d="M17 7L7 17"
              initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { duration: checkMs / 1000, ease: "easeOut" }
              }
            />
          </svg>
        </span>
      )}

      {isIdleStyle && <span className="invisible">{label}</span>}
    </motion.button>
  );
};

export default SubmitButton;
