/**
 * UsageRing (radial segmented health ring), adapted from Motion Brew (https://motion-brew.com/components/usage-ring).
 * MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { useCountUp } from "../lib/motion";

export interface UsageRingProps {
  ok: number;
  waiting: number;
  failed: number;
  pct: number;
  label: string;
  segments?: number;
  size?: number;
}

export function UsageRing({
  ok,
  waiting,
  failed,
  pct,
  label,
  segments = 36,
  size = 114,
}: UsageRingProps) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const still = !!useReducedMotion();
  const inView = useInView(wrap, { once: true, amount: 0.2 });
  const shown = still || inView;
  const displayPct = useCountUp(pct, 420);

  const total = ok + waiting + failed;
  let okSegs = 0;
  let waitSegs = 0;

  if (total > 0) {
    okSegs = Math.round((ok / total) * segments);
    waitSegs = Math.round((waiting / total) * segments);
    if (failed > 0 && segments - okSegs - waitSegs <= 0) {
      if (okSegs > 1) okSegs -= 1;
      else if (waitSegs > 1) waitSegs -= 1;
    }
    if (waiting > 0 && waitSegs === 0) {
      waitSegs = 1;
      if (okSegs > 1) okSegs -= 1;
    }
  }

  const box = 140;
  const cx = box / 2;
  const cy = box / 2;
  const rInner = 48;
  const rOuter = 61;

  const colorAt = (index: number) => {
    if (total === 0) {
      return pct === 100 ? "var(--ok)" : "var(--border-soft)";
    }
    if (index < okSegs) return "var(--ok)";
    if (index < okSegs + waitSegs) return "var(--warn-dot)";
    return "var(--bad)";
  };

  return (
    <div ref={wrap} className="mb-ring-wrap" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${box} ${box}`}
        role="img"
        aria-label={`${label}: ${pct}%`}
        className="mb-ring-svg"
      >
        {Array.from({ length: segments }, (_, i) => {
          const deg = (i / segments) * 360 - 90;
          const rad = (deg * Math.PI) / 180;
          const x1 = cx + rInner * Math.cos(rad);
          const y1 = cy + rInner * Math.sin(rad);
          const x2 = cx + rOuter * Math.cos(rad);
          const y2 = cy + rOuter * Math.sin(rad);
          const stroke = colorAt(i);
          return (
            <motion.line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={stroke}
              strokeWidth="4.2"
              strokeLinecap="round"
              initial={still ? false : { opacity: 0.25 }}
              animate={shown ? { opacity: 1 } : undefined}
              transition={still ? { duration: 0 } : { duration: 0.24, delay: i * 0.01 }}
            />
          );
        })}
      </svg>
      <div className="mb-ring-center" aria-hidden="true">
        <span className="mb-ring-pct">{displayPct}%</span>
        <span className="mb-ring-lbl">{label}</span>
      </div>
    </div>
  );
}
