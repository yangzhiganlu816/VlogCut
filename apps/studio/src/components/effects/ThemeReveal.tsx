"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

export type ThemeMode = "light" | "dark";

export interface ThemeRevealProps {
  duration?: number;
  easing?: string;
  fromClick?: boolean;
  fade?: boolean;
  target?: HTMLElement | React.RefObject<HTMLElement | null> | null;
  defaultTheme?: ThemeMode;
  onThemeChange?: (theme: ThemeMode) => void;
  labels?: {
    light?: string;
    dark?: string;
  };
  id?: string;
  className?: string;
  "aria-label"?: string;
}

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

const SPEC = {
  DURATION_MS: 350,
  EASING: "ease-out",
  FROM_CLICK: true,
  FADE: false,
  FADE_DURATION_MS: 120,
  FADE_FROM_OPACITY: 0.55,
  STORAGE_KEY: "theme-reveal",
  TARGET_TRANSITION_NAME: "theme-reveal-target",
  DEFAULT_THEME: "dark" as ThemeMode,
} as const;

const SCOPED_CSS = `
::view-transition-old(root),
::view-transition-new(root),
::view-transition-old(${SPEC.TARGET_TRANSITION_NAME}),
::view-transition-new(${SPEC.TARGET_TRANSITION_NAME}) {
  animation: none;
  mix-blend-mode: normal;
}

::view-transition-old(root),
::view-transition-old(${SPEC.TARGET_TRANSITION_NAME}) {
  z-index: 1;
}

::view-transition-new(root),
::view-transition-new(${SPEC.TARGET_TRANSITION_NAME}) {
  z-index: 2;
}
`;

function resolveTargetElement(
  target: ThemeRevealProps["target"]
): HTMLElement | null {
  if (typeof document === "undefined") return null;
  if (!target) return document.documentElement;
  if ("current" in target) return target.current ?? document.documentElement;
  return target;
}

function readThemeFromElement(
  el: HTMLElement | null,
  fallback: ThemeMode
): ThemeMode {
  if (!el) return fallback;
  const attr = el.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") return attr;
  return fallback;
}

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const ThemeReveal: React.FC<ThemeRevealProps> = ({
  duration = SPEC.DURATION_MS,
  easing = SPEC.EASING,
  fromClick = SPEC.FROM_CLICK,
  fade = SPEC.FADE,
  target,
  defaultTheme = SPEC.DEFAULT_THEME,
  onThemeChange,
  labels,
  id,
  className = "",
  "aria-label": ariaLabel,
}) => {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const initialEl = resolveTargetElement(target);
    const attr = initialEl?.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") return attr;
    if (typeof window !== "undefined" && (!target || initialEl === document.documentElement)) {
      try {
        const stored = window.localStorage.getItem(SPEC.STORAGE_KEY);
        if (stored === "light" || stored === "dark") return stored;
      } catch {
        // ignore storage access issues
      }
    }
    return defaultTheme;
  });

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const transitionRef = useRef<ViewTransitionLike | null>(null);
  const animRef = useRef<Animation | null>(null);
  const styledTargetRef = useRef<HTMLElement | null>(null);

  const clearTempTransitionName = useCallback(() => {
    if (styledTargetRef.current) {
      styledTargetRef.current.style.removeProperty("view-transition-name");
      styledTargetRef.current = null;
    }
  }, []);

  const cancelRunningTransition = useCallback(() => {
    if (animRef.current) {
      try {
        animRef.current.cancel();
      } catch {
        // ignore
      }
      animRef.current = null;
    }
    if (transitionRef.current) {
      try {
        transitionRef.current.skipTransition();
      } catch {
        // ignore if already finished
      }
      transitionRef.current = null;
    }
    clearTempTransitionName();
  }, [clearTempTransitionName]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      cancelRunningTransition();
    };
  }, [cancelRunningTransition]);

  useEffect(() => {
    const el = resolveTargetElement(target);
    const attr = el?.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") {
      setTheme(attr);
    }
  }, [target]);

  const applyThemeSync = useCallback(
    (el: HTMLElement, nextTheme: ThemeMode) => {
      el.setAttribute("data-theme", nextTheme);
      if (el === document.documentElement) {
        try {
          window.localStorage.setItem(SPEC.STORAGE_KEY, nextTheme);
        } catch {
          // ignore storage access issues
        }
      }
      setTheme(nextTheme);
      onThemeChange?.(nextTheme);
    },
    [onThemeChange]
  );

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const targetEl = resolveTargetElement(target);
    if (!targetEl || !targetEl.isConnected) return;

    const current = readThemeFromElement(targetEl, theme);
    const nextTheme: ThemeMode = current === "dark" ? "light" : "dark";
    const isRoot = targetEl === document.documentElement;

    const targetRect = isRoot
      ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
      : targetEl.getBoundingClientRect();

    const width = Math.max(1, targetRect.width);
    const height = Math.max(1, targetRect.height);

    let originX = width / 2;
    let originY = height / 2;

    if (fromClick) {
      if (e.detail === 0) {
        const btnRect = e.currentTarget.getBoundingClientRect();
        originX = btnRect.left + btnRect.width / 2 - targetRect.left;
        originY = btnRect.top + btnRect.height / 2 - targetRect.top;
      } else {
        originX = e.clientX - targetRect.left;
        originY = e.clientY - targetRect.top;
      }
    }

    const radius = Math.hypot(
      Math.max(originX, width - originX),
      Math.max(originY, height - originY)
    );

    const mySeq = ++seqRef.current;
    cancelRunningTransition();

    const reduced = isReducedMotionActive();
    const doc = document as DocumentWithViewTransition;

    if (reduced || typeof doc.startViewTransition !== "function") {
      flushSync(() => {
        applyThemeSync(targetEl, nextTheme);
      });
      if (!reduced && fade && typeof targetEl.animate === "function") {
        const fadeAnim = targetEl.animate(
          [{ opacity: SPEC.FADE_FROM_OPACITY }, { opacity: 1 }],
          {
            duration: SPEC.FADE_DURATION_MS,
            easing,
          }
        );
        animRef.current = fadeAnim;
        fadeAnim.finished
          .catch(() => undefined)
          .finally(() => {
            if (animRef.current === fadeAnim) {
              animRef.current = null;
            }
          });
      }
      return;
    }

    const transitionName = isRoot ? "root" : SPEC.TARGET_TRANSITION_NAME;
    if (!isRoot) {
      targetEl.style.setProperty("view-transition-name", transitionName);
      styledTargetRef.current = targetEl;
    }

    let vt: ViewTransitionLike;
    try {
      vt = doc.startViewTransition(() => {
        flushSync(() => {
          applyThemeSync(targetEl, nextTheme);
        });
      });
    } catch {
      clearTempTransitionName();
      flushSync(() => {
        applyThemeSync(targetEl, nextTheme);
      });
      return;
    }

    transitionRef.current = vt;

    vt.ready
      .then(() => {
        if (!mountedRef.current || seqRef.current !== mySeq) return;
        const anim = document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${originX}px ${originY}px)`,
              `circle(${radius}px at ${originX}px ${originY}px)`,
            ],
          },
          {
            duration,
            easing,
            fill: "forwards",
            pseudoElement: `::view-transition-new(${transitionName})`,
          }
        );
        animRef.current = anim;
      })
      .catch(() => {
        if (seqRef.current === mySeq) {
          clearTempTransitionName();
        }
      });

    vt.finished
      .catch(() => undefined)
      .finally(() => {
        if (seqRef.current === mySeq) {
          animRef.current = null;
          if (transitionRef.current === vt) {
            transitionRef.current = null;
          }
          clearTempTransitionName();
        }
      });
  };

  const lightLabel = labels?.light ?? "浅色主题";
  const darkLabel = labels?.dark ?? "深色主题";
  const visibleText = theme === "dark" ? lightLabel : darkLabel;

  return (
    <>
      <style>{SCOPED_CSS}</style>
      <button
        id={id}
        type="button"
        aria-label={ariaLabel ?? `切换主题（当前：${theme}）`}
        onClick={handleClick}
        className={`relative inline-flex items-center justify-center px-3.5 py-2 rounded-lg text-[13px] font-medium border border-current/20 cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-[#0A84FF] focus-visible:outline-offset-2 ${className}`}
      >
        {visibleText}
      </button>
    </>
  );
};

export default ThemeReveal;
