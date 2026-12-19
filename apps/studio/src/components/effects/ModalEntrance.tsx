"use client";

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

export interface ModalEntranceProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  overlayMs?: number;
  panelMs?: number;
  closeMs?: number;
  offset?: number;
  scale?: number;
  closeLabel?: string;
  className?: string;
}

const DEFAULTS = {
  overlayMs: 180,
  panelMs: 220,
  closeMs: 150,
  offset: 8,
  scale: 0.98,
  closeLabel: "关闭弹窗",
} as const;

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  );
  return candidates.filter((el) => {
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export const ModalEntrance: React.FC<ModalEntranceProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  overlayMs = DEFAULTS.overlayMs,
  panelMs = DEFAULTS.panelMs,
  closeMs = DEFAULTS.closeMs,
  offset = DEFAULTS.offset,
  scale = DEFAULTS.scale,
  closeLabel = DEFAULTS.closeLabel,
  className = "",
}) => {
  const titleId = useId();
  const descId = useId();

  const [rendered, setRendered] = useState<boolean>(open);
  const [active, setActive] = useState<boolean>(false);
  const [closing, setClosing] = useState<boolean>(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const restoreFocus = useCallback(() => {
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected) {
      prev.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (open) {
      const currentFocused = document.activeElement;
      if (
        currentFocused instanceof HTMLElement &&
        (!panelRef.current || !panelRef.current.contains(currentFocused))
      ) {
        previousFocusRef.current = currentFocused;
      }
      setClosing(false);
      if (isReducedMotionActive()) {
        setRendered(true);
        setActive(true);
      } else if (!rendered) {
        setRendered(true);
        setActive(false);
      } else {
        setActive(true);
      }
      return;
    }

    if (!rendered) return;
    if (isReducedMotionActive()) {
      setActive(false);
      setClosing(false);
      setRendered(false);
      restoreFocus();
      return;
    }

    setClosing(true);
    setActive(false);
  }, [open, rendered, restoreFocus]);

  useLayoutEffect(() => {
    if (!rendered || !open) return;
    const panel = panelRef.current;
    if (!panel) return;

    if (!active) {
      // Force synchronous reflow so the closed initial state commits before transitioning open.
      void panel.offsetWidth;
      setActive(true);
    }

    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  }, [rendered, open, active]);

  useEffect(() => {
    if (!rendered || !open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          e.preventDefault();
          panel.focus({ preventScroll: true });
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl = document.activeElement;

        if (e.shiftKey) {
          if (activeEl === first || !panel.contains(activeEl)) {
            e.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (activeEl === last || !panel.contains(activeEl)) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [rendered, open]);

  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && panelRef.current?.contains(document.activeElement)) {
        prev.focus({ preventScroll: true });
      }
    };
  }, []);

  if (!rendered) return null;

  const reduced = isReducedMotionActive();
  const effectiveOverlayMs = reduced ? 0 : closing ? closeMs : overlayMs;
  const effectivePanelMs = reduced ? 0 : closing ? closeMs : panelMs;

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const handlePanelTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== panelRef.current) return;
    if (e.propertyName !== "opacity" && e.propertyName !== "transform") return;
    if (!open && closing) {
      setClosing(false);
      setRendered(false);
      restoreFocus();
    }
  };

  return (
    <div
      onMouseDown={handleOverlayMouseDown}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 40,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        backgroundColor: "rgba(7, 8, 10, 0.62)",
        opacity: active ? 1 : 0,
        transition: `opacity ${effectiveOverlayMs}ms linear`,
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onTransitionEnd={handlePanelTransitionEnd}
        style={{
          width: "100%",
          maxWidth: 300,
          backgroundColor: "#12151a",
          border: "1px solid rgba(237, 238, 240, 0.1)",
          borderRadius: 18,
          padding: 20,
          boxSizing: "border-box",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.55)",
          color: "#edeef0",
          opacity: active ? 1 : 0,
          transform: active
            ? "translateY(0px) scale(1)"
            : `translateY(${offset}px) scale(${scale})`,
          transition: `opacity ${effectivePanelMs}ms cubic-bezier(0.2, 0.8, 0.2, 1), transform ${effectivePanelMs}ms cubic-bezier(0.2, 0.8, 0.2, 1)`,
        }}
        className={`relative outline-none focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-2 ${className}`}
      >
        <div className="flex items-start justify-between gap-3">
          {title ? (
            <h2
              id={titleId}
              className="text-[14px] font-semibold leading-5 text-[#edeef0]"
            >
              {title}
            </h2>
          ) : (
            <span />
          )}
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className="shrink-0 w-6 h-6 rounded-full inline-flex items-center justify-center text-[#98989d] hover:text-[#edeef0] hover:bg-white/[0.08] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C9F45A] focus-visible:outline-offset-2 transition-colors duration-150"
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

        {description && (
          <p
            id={descId}
            className="mt-1.5 text-[12px] leading-relaxed text-[#98989d]"
          >
            {description}
          </p>
        )}

        {children && <div className="mt-3.5">{children}</div>}
      </div>
    </div>
  );
};

export default ModalEntrance;
