/**
 * ShimmerText, adapted from Motion Brew (https://motion-brew.com/components/shimmer-text).
 * MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import { motion, useReducedMotion } from "motion/react";

export interface ShimmerTextProps {
  text: string;
  as?: "p" | "span" | "h3";
  duration?: number;
  spread?: number;
  className?: string;
}

export const ShimmerText = React.forwardRef<HTMLElement, ShimmerTextProps>(function ShimmerText(
  { text, as = "span", duration = 1.8, spread = 18, className },
  ref,
) {
  const still = !!useReducedMotion();
  const Tag = motion[as];
  const a = 50 - spread / 2;
  const b = 50 + spread / 2;
  return (
    <Tag
      ref={ref as React.Ref<never>}
      className={`mb-shimmer${still ? " is-still" : ""}${className ? ` ${className}` : ""}`}
      style={
        still
          ? undefined
          : {
              backgroundImage: `linear-gradient(90deg, var(--shimmer-base) 0%, var(--shimmer-base) ${a}%, var(--shimmer-shine) 50%, var(--shimmer-base) ${b}%, var(--shimmer-base) 100%)`,
              backgroundSize: "250% 100%",
            }
      }
      animate={still ? undefined : { backgroundPosition: ["100% 0%", "-50% 0%"] }}
      transition={still ? undefined : { duration, ease: "linear", repeat: Infinity }}
    >
      {text}
    </Tag>
  );
});
