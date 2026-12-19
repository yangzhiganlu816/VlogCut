"use client";

import React from "react";

export type SkeletonTone = "dark" | "light";

export interface SkeletonShimmerProps {
  duration?: number;
  stagger?: number;
  sheen?: number;
  radius?: number;
  tone?: SkeletonTone;
  label?: string;
  className?: string;
}

export const SKELETON_CONSTANTS = {
  DEFAULT_DURATION: 1400,
  DEFAULT_STAGGER: 90,
  DEFAULT_SHEEN: 0.08,
  DEFAULT_RADIUS: 6,
  DEFAULT_TONE: "dark" as SkeletonTone,
  DEFAULT_LABEL: "加载中",
  MEDIA_RADIUS: 10,
  CARD_RADIUS: 16,
  CARD_PADDING: 12,
  ROW_GAP: 12,
  BODY_LINE_GAP: 8,
  FOOTER_LINE_GAP: 4,
  MEDIA_HEIGHT: 96,
  TITLE_HEIGHT: 16,
  BODY_LINE_HEIGHT: 14,
  AVATAR_SIZE: 28,
  FOOTER_PRIMARY_HEIGHT: 12,
  FOOTER_SECONDARY_HEIGHT: 10,
} as const;

const SCOPED_CSS = `
@keyframes vc-sk-sweep {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.vc-sk-card {
  box-sizing: border-box;
  border-radius: ${SKELETON_CONSTANTS.CARD_RADIUS}px;
  padding: ${SKELETON_CONSTANTS.CARD_PADDING}px;
  border-width: 1px;
  border-style: solid;
  display: flex;
  flex-direction: column;
  gap: ${SKELETON_CONSTANTS.ROW_GAP}px;
}

.vc-sk-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.vc-sk-body {
  display: flex;
  flex-direction: column;
  gap: ${SKELETON_CONSTANTS.BODY_LINE_GAP}px;
}

.vc-sk-footer {
  height: ${SKELETON_CONSTANTS.AVATAR_SIZE}px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.vc-sk-footer-lines {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: ${SKELETON_CONSTANTS.FOOTER_LINE_GAP}px;
}

.vc-sk-block {
  position: relative;
  overflow: hidden;
  background-color: var(--sk-base);
}

.vc-sk-block::after {
  content: "";
  position: absolute;
  inset: 0;
  background-image: linear-gradient(
    90deg,
    transparent 0%,
    rgba(255, 255, 255, var(--sk-sheen-alpha)) 50%,
    transparent 100%
  );
  background-size: 200% 100%;
  background-repeat: no-repeat;
  animation: vc-sk-sweep var(--sk-duration) linear var(--sk-delay, 0ms) infinite both;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .vc-sk-block::after {
    animation: none !important;
    opacity: 0 !important;
  }
}
`;

export const SkeletonShimmer: React.FC<SkeletonShimmerProps> = ({
  duration = SKELETON_CONSTANTS.DEFAULT_DURATION,
  stagger = SKELETON_CONSTANTS.DEFAULT_STAGGER,
  sheen = SKELETON_CONSTANTS.DEFAULT_SHEEN,
  radius = SKELETON_CONSTANTS.DEFAULT_RADIUS,
  tone = SKELETON_CONSTANTS.DEFAULT_TONE,
  label = SKELETON_CONSTANTS.DEFAULT_LABEL,
  className = "",
}) => {
  const isLight = tone === "light";
  const baseColor = isLight
    ? "rgba(9, 11, 16, 0.09)"
    : "rgba(255, 255, 255, 0.06)";
  const sheenAlpha = isLight ? sheen * 2 : sheen;
  const cardBg = isLight ? "#ffffff" : "rgba(255, 255, 255, 0.02)";
  const cardBorder = isLight
    ? "rgba(9, 11, 16, 0.08)"
    : "rgba(255, 255, 255, 0.08)";

  const delayStyle = (index: number): React.CSSProperties =>
    ({ "--sk-delay": `${index * stagger}ms` } as React.CSSProperties);

  const rootStyle: React.CSSProperties = {
    backgroundColor: cardBg,
    borderColor: cardBorder,
    ...({
      "--sk-duration": `${duration}ms`,
      "--sk-radius": `${radius}px`,
      "--sk-base": baseColor,
      "--sk-sheen-alpha": String(sheenAlpha),
    } as React.CSSProperties),
  };

  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      style={rootStyle}
      className={`vc-sk-card w-full ${className}`}
    >
      <style>{SCOPED_CSS}</style>
      <span className="vc-sk-sr sr-only">{label}</span>

      {/* Block 0: Media (96px high, full width, 10px radius) */}
      <div
        aria-hidden="true"
        className="vc-sk-block w-full"
        style={{
          ...delayStyle(0),
          width: "100%",
          height: SKELETON_CONSTANTS.MEDIA_HEIGHT,
          borderRadius: SKELETON_CONSTANTS.MEDIA_RADIUS,
        }}
      />

      {/* Block 1: Title (16px high, 62% width) */}
      <div
        aria-hidden="true"
        className="vc-sk-block"
        style={{
          ...delayStyle(1),
          height: SKELETON_CONSTANTS.TITLE_HEIGHT,
          width: "62%",
          borderRadius: radius,
        }}
      />

      {/* Blocks 2-4: Body 3 lines (14px high each, 8px gap, 100% / 92% / 68%) */}
      <div aria-hidden="true" className="vc-sk-body">
        <div
          className="vc-sk-block"
          style={{
            ...delayStyle(2),
            height: SKELETON_CONSTANTS.BODY_LINE_HEIGHT,
            width: "100%",
            borderRadius: radius,
          }}
        />
        <div
          className="vc-sk-block"
          style={{
            ...delayStyle(3),
            height: SKELETON_CONSTANTS.BODY_LINE_HEIGHT,
            width: "92%",
            borderRadius: radius,
          }}
        />
        <div
          className="vc-sk-block"
          style={{
            ...delayStyle(4),
            height: SKELETON_CONSTANTS.BODY_LINE_HEIGHT,
            width: "68%",
            borderRadius: radius,
          }}
        />
      </div>

      {/* Blocks 5-7: Footer (28px height = 28px circle avatar + 12px/10px lines, 4px gap) */}
      <div aria-hidden="true" className="vc-sk-footer">
        <div
          className="vc-sk-block shrink-0"
          style={{
            ...delayStyle(5),
            flexShrink: 0,
            width: SKELETON_CONSTANTS.AVATAR_SIZE,
            height: SKELETON_CONSTANTS.AVATAR_SIZE,
            borderRadius: "9999px",
          }}
        />
        <div className="vc-sk-footer-lines">
          <div
            className="vc-sk-block"
            style={{
              ...delayStyle(6),
              height: SKELETON_CONSTANTS.FOOTER_PRIMARY_HEIGHT,
              width: "44%",
              borderRadius: radius,
            }}
          />
          <div
            className="vc-sk-block"
            style={{
              ...delayStyle(7),
              height: SKELETON_CONSTANTS.FOOTER_SECONDARY_HEIGHT,
              width: "28%",
              borderRadius: radius,
            }}
          />
        </div>
      </div>
    </div>
  );
};

export default SkeletonShimmer;
