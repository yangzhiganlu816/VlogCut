"use client";

import React, { useEffect, useRef, useState } from "react";

export interface StaggerListItem {
  id?: string;
  title: string;
  tag?: string;
}

export interface StaggerListProps {
  items: StaggerListItem[];
  stagger?: number;
  duration?: number;
  rise?: number;
  cap?: number;
  className?: string;
  style?: React.CSSProperties;
  label?: string;
}

const SPEC = {
  STAGGER_MS: 30,
  DURATION_MS: 320,
  RISE_PX: 12,
  CAP: 8,
  GAP_PX: 8,
  DEFAULT_LABEL: "列表",
} as const;

const SCOPED_CSS = `
@keyframes stagger-list-in {
  0% {
    opacity: 0;
    transform: translateY(var(--stagger-rise, 12px));
  }
  100% {
    opacity: 1;
    transform: translateY(0);
  }
}

.vc-stagger-row {
  animation: stagger-list-in var(--stagger-duration, 320ms) cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

@media (prefers-reduced-motion: reduce) {
  .vc-stagger-row {
    animation: none !important;
    opacity: 1 !important;
    transform: translateY(0) !important;
  }
}
`;

export function staggerStyle(
  index: number,
  step: number = SPEC.STAGGER_MS,
  max: number = SPEC.CAP
): React.CSSProperties {
  return {
    animationDelay: `${Math.min(index, max) * step}ms`,
  };
}

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const StaggerList: React.FC<StaggerListProps> = ({
  items,
  stagger = SPEC.STAGGER_MS,
  duration = SPEC.DURATION_MS,
  rise = SPEC.RISE_PX,
  cap = SPEC.CAP,
  className = "",
  style,
  label = SPEC.DEFAULT_LABEL,
}) => {
  const reducedAtMount = isReducedMotionActive();
  const completedRef = useRef<boolean>(reducedAtMount || items.length === 0);
  const mountedRef = useRef<boolean>(true);
  const [done, setDone] = useState<boolean>(completedRef.current);

  useEffect(() => {
    mountedRef.current = true;
    if (isReducedMotionActive() && !completedRef.current) {
      completedRef.current = true;
      setDone(true);
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isAnimating = !done && !completedRef.current && !isReducedMotionActive();
  const lastIndex = items.length - 1;

  const listStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: SPEC.GAP_PX,
    listStyle: "none",
    margin: 0,
    padding: 0,
    ...style,
    ...({
      "--stagger-duration": `${duration}ms`,
      "--stagger-rise": `${rise}px`,
    } as React.CSSProperties),
  };

  return (
    <>
      <style>{SCOPED_CSS}</style>
      <ul
        aria-label={label}
        style={listStyle}
        className={className}
      >
        {items.map((item, index) => {
          const isLast = index === lastIndex;
          return (
            <li
              key={item.id ?? `${item.title}-${index}`}
              className={isAnimating ? "vc-stagger-row" : undefined}
              style={{
                ...(isAnimating ? staggerStyle(index, stagger, cap) : undefined),
                borderRadius: 10,
                paddingTop: 8,
                paddingBottom: 8,
                paddingLeft: 12,
                paddingRight: 12,
                border: "1px solid rgba(237, 238, 240, 0.1)",
                backgroundColor: "rgba(237, 238, 240, 0.03)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
              onAnimationEnd={
                isAnimating && isLast
                  ? (e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.animationName !== "stagger-list-in") return;
                      completedRef.current = true;
                      if (mountedRef.current) {
                        setDone(true);
                      }
                    }
                  : undefined
              }
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "9999px",
                    backgroundColor: "#C9F45A",
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: "12.5px",
                    fontWeight: 500,
                    color: "#edeef0",
                  }}
                  className="truncate"
                >
                  {item.title}
                </span>
              </span>
              {item.tag && (
                <span
                  style={{
                    fontSize: "10px",
                    fontVariantNumeric: "tabular-nums",
                    fontFamily:
                      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                    color: "#98989d",
                    flexShrink: 0,
                  }}
                >
                  {item.tag}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
};

export default StaggerList;
