"use client";

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

export type ToastKind = "info" | "success" | "error";

export interface ToastStackHandle {
  push: (message: string, kind?: ToastKind) => string | null;
  dismiss: (id: string) => void;
  clear: () => void;
}

export interface ToastStackProps {
  enterMs?: number;
  exitMs?: number;
  holdMs?: number;
  offsetPx?: number;
  maxVisible?: number;
  insetPx?: number;
  gapPx?: number;
  className?: string;
}

interface ToastRecord {
  id: string;
  slot: number;
  kind: ToastKind;
  message: string;
  snapshot: string | null;
  exiting: boolean;
  holdTimer: number | null;
  exitTimer: number | null;
}

const SPEC = {
  ENTER_MS: 220,
  EXIT_MS: 190,
  HOLD_MS: 2600,
  OFFSET_PX: 16,
  MAX_VISIBLE: 3,
  INSET_PX: 12,
  GAP_PX: 8,
  WIDTH_PX: 280,
  HEIGHT_PX: 44,
  RADIUS_PX: 12,
  PADDING_X_PX: 12,
  FALLBACK_EXTRA_MS: 400,
} as const;

const SCOPED_CSS = `
@keyframes toast-enter-in {
  0% {
    opacity: 0;
    transform: translateX(calc(var(--ts-offset, 16px) * -1));
  }
  100% {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes toast-exit-out {
  0% {
    opacity: 1;
    transform: translateX(0);
  }
  100% {
    opacity: 0;
    transform: translateX(var(--ts-offset, 16px));
  }
}

[data-toast-item="true"]:not([data-exiting="true"]) {
  animation: toast-enter-in var(--ts-enter-ms, 220ms) cubic-bezier(0.16, 1, 0.3, 1) both;
}

[data-toast-item="true"][data-exiting="true"] {
  animation: toast-exit-out var(--ts-exit-ms, 190ms) cubic-bezier(0.4, 0, 1, 1) both;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  [data-toast-item="true"] {
    animation: none !important;
  }
}
`;

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getKindDotColor(kind: ToastKind): string {
  if (kind === "success") return "#4ade80";
  if (kind === "error") return "#f87171";
  return "#c9f45a";
}

export const ToastStack = forwardRef<ToastStackHandle, ToastStackProps>(
  (
    {
      enterMs = SPEC.ENTER_MS,
      exitMs = SPEC.EXIT_MS,
      holdMs = SPEC.HOLD_MS,
      offsetPx = SPEC.OFFSET_PX,
      maxVisible = SPEC.MAX_VISIBLE,
      insetPx = SPEC.INSET_PX,
      gapPx = SPEC.GAP_PX,
      className = "",
    },
    ref
  ) => {
    const [toasts, setToasts] = useState<ToastRecord[]>([]);
    const listRef = useRef<ToastRecord[]>([]);
    const seqRef = useRef(0);
    const mountedRef = useRef(true);

    const commit = useCallback(() => {
      if (!mountedRef.current) return;
      setToasts([...listRef.current]);
    }, []);

    const clearItemTimers = (item: ToastRecord) => {
      if (item.holdTimer !== null) {
        window.clearTimeout(item.holdTimer);
        item.holdTimer = null;
      }
      if (item.exitTimer !== null) {
        window.clearTimeout(item.exitTimer);
        item.exitTimer = null;
      }
    };

    const removeToast = useCallback(
      (id: string) => {
        const idx = listRef.current.findIndex((t) => t.id === id);
        if (idx === -1) return;
        clearItemTimers(listRef.current[idx]);
        listRef.current.splice(idx, 1);
        commit();
      },
      [commit]
    );

    const startExit = useCallback(
      (id: string) => {
        const item = listRef.current.find((t) => t.id === id);
        if (!item || item.exiting) return;

        if (item.holdTimer !== null) {
          window.clearTimeout(item.holdTimer);
          item.holdTimer = null;
        }

        if (isReducedMotionActive()) {
          removeToast(id);
          return;
        }

        item.snapshot = item.message;
        item.exiting = true;
        item.exitTimer = window.setTimeout(() => {
          removeToast(id);
        }, exitMs + SPEC.FALLBACK_EXTRA_MS);
        commit();
      },
      [commit, exitMs, removeToast]
    );

    const push = useCallback(
      (message: string, kind: ToastKind = "info"): string | null => {
        const trimmed = message.trim();
        if (!trimmed) return null;
        if (listRef.current.some((t) => t.message === trimmed)) return null;
        if (listRef.current.length >= maxVisible) return null;

        const usedSlots = new Set(listRef.current.map((t) => t.slot));
        let slot = -1;
        for (let i = 0; i < maxVisible; i++) {
          if (!usedSlots.has(i)) {
            slot = i;
            break;
          }
        }
        if (slot === -1) return null;

        const id = `toast-${++seqRef.current}`;
        const delayMs = isReducedMotionActive() ? holdMs : enterMs + holdMs;
        const record: ToastRecord = {
          id,
          slot,
          kind,
          message: trimmed,
          snapshot: null,
          exiting: false,
          holdTimer: window.setTimeout(() => {
            startExit(id);
          }, delayMs),
          exitTimer: null,
        };

        listRef.current.push(record);
        commit();
        return id;
      },
      [commit, enterMs, holdMs, maxVisible, startExit]
    );

    const clear = useCallback(() => {
      for (const item of listRef.current) {
        clearItemTimers(item);
      }
      listRef.current = [];
      commit();
    }, [commit]);

    useImperativeHandle(
      ref,
      () => ({
        push,
        dismiss: startExit,
        clear,
      }),
      [clear, push, startExit]
    );

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        for (const item of listRef.current) {
          clearItemTimers(item);
        }
        listRef.current = [];
      };
    }, []);

    const slotStepPx = SPEC.HEIGHT_PX + gapPx;

    return (
      <div
        className={`pointer-events-none ${className}`}
        style={
          {
            "--ts-enter-ms": `${enterMs}ms`,
            "--ts-exit-ms": `${exitMs}ms`,
            "--ts-offset": `${offsetPx}px`,
          } as React.CSSProperties
        }
      >
        <style>{SCOPED_CSS}</style>
        {toasts.map((item) => {
          const textToShow = item.snapshot ?? item.message;
          const bottomPx = insetPx + item.slot * slotStepPx;
          return (
            <div
              key={item.id}
              data-toast-item="true"
              data-exiting={item.exiting ? "true" : undefined}
              onAnimationEnd={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.animationName === "toast-exit-out") {
                  removeToast(item.id);
                }
              }}
              style={{
                position: "fixed",
                right: insetPx,
                bottom: bottomPx,
                width: SPEC.WIDTH_PX,
                height: SPEC.HEIGHT_PX,
                borderRadius: SPEC.RADIUS_PX,
                paddingLeft: SPEC.PADDING_X_PX,
                paddingRight: SPEC.PADDING_X_PX,
                boxSizing: "border-box",
                zIndex: 60,
                backgroundColor: "#14161b",
                border: "1px solid rgba(237, 238, 240, 0.12)",
                boxShadow: "0 12px 32px rgba(0, 0, 0, 0.45)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                color: "#edeef0",
                pointerEvents: item.exiting ? "none" : "auto",
              }}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "9999px",
                    backgroundColor: getKindDotColor(item.kind),
                    flexShrink: 0,
                  }}
                />
                <span
                  role={item.kind === "error" ? "alert" : "status"}
                  className="text-[12px] font-medium truncate text-[#edeef0]"
                >
                  {textToShow}
                </span>
              </div>
              <button
                type="button"
                aria-label="关闭通知"
                onClick={() => startExit(item.id)}
                className="shrink-0 w-6 h-6 rounded-md inline-flex items-center justify-center text-[#98989d] hover:text-[#edeef0] hover:bg-white/[0.08] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-[3px] transition-colors duration-150"
              >
                <svg
                  width={12}
                  height={12}
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" />
                </svg>
              </button>
            </div>
          );
        })}
      </div>
    );
  }
);

ToastStack.displayName = "ToastStack";

export default ToastStack;
