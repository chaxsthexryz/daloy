/**
 * HoldToConfirm, adapted from Motion Brew (https://motion-brew.com/components/hold-to-confirm).
 * MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import {
  animate,
  AnimatePresence,
  type AnimationPlaybackControls,
  type HTMLMotionProps,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";

const SWAP = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { type: "spring", stiffness: 500, damping: 32 },
} as const;

const DRAIN = { type: "spring", stiffness: 320, damping: 30 } as const;

function DefaultTrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function DrawnCheck({ still }: { still: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <motion.path
        d="M20 6 9 17l-5-5"
        initial={still ? { pathLength: 1 } : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={still ? { duration: 0 } : { duration: 0.3, ease: "easeOut", delay: 0.08 }}
      />
    </svg>
  );
}

export interface HoldToConfirmProps extends Omit<
  HTMLMotionProps<"button">,
  "children" | "onPointerDown" | "onPointerUp"
> {
  children?: React.ReactNode;
  icon?: React.ReactNode;
  confirmedLabel?: React.ReactNode;
  duration?: number;
  resetAfter?: number;
  onConfirm?: () => void;
}

export const HoldToConfirm = React.forwardRef<HTMLButtonElement, HoldToConfirmProps>(function HoldToConfirm(
  {
    children = "Hold to delete",
    icon = <DefaultTrashIcon />,
    confirmedLabel = "Confirmed",
    duration = 850,
    resetAfter = 1400,
    onConfirm,
    className,
    disabled,
    type = "button",
    onKeyDown,
    onKeyUp,
    onBlur,
    ...props
  },
  ref,
) {
  const still = !!useReducedMotion();
  const progress = useMotionValue(0);
  const clipPath = useTransform(progress, (p) => `inset(0 ${(1 - p) * 100}% 0 0)`);
  const controls = React.useRef<AnimationPlaybackControls | null>(null);
  const resetTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmed, setConfirmed] = React.useState(false);

  const label = (
    <>
      {icon}
      <span>{children}</span>
    </>
  );

  React.useEffect(
    () => () => {
      controls.current?.stop();
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    [],
  );

  const start = () => {
    if (disabled || confirmed) return;
    controls.current?.stop();
    const remaining = (1 - progress.get()) * duration;
    controls.current = animate(progress, 1, {
      duration: Math.max(0.05, remaining / 1000),
      ease: "linear",
      onComplete: () => {
        setConfirmed(true);
        onConfirm?.();
        resetTimer.current = setTimeout(() => {
          setConfirmed(false);
          controls.current = animate(progress, 0, still ? { duration: 0 } : DRAIN);
        }, resetAfter);
      },
    });
  };

  const cancel = () => {
    if (confirmed || progress.get() === 0) return;
    controls.current?.stop();
    controls.current = animate(progress, 0, still ? { duration: 0 } : DRAIN);
  };

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-live="polite"
      whileTap={confirmed || still ? undefined : { scale: 0.98 }}
      onPointerDown={(e) => {
        if (typeof e.currentTarget.setPointerCapture === "function") {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Synthetic pointer events in tests may not map to an active pointer id.
          }
        }
        start();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        onKeyUp?.(e);
        if (e.key === " " || e.key === "Enter") cancel();
      }}
      onBlur={(e) => {
        onBlur?.(e);
        cancel();
      }}
      className={`mb-hold-btn${confirmed ? " is-confirmed" : ""}${className ? ` ${className}` : ""}`}
      {...props}
    >
      <motion.span aria-hidden="true" style={{ scaleX: progress }} className="mb-hold-fill" />
      <span aria-hidden="true" className="mb-hold-sizer">
        {label}
      </span>
      <AnimatePresence initial={false}>
        {confirmed ? (
          <motion.span
            key="done"
            initial={still ? { opacity: 0 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: still ? 0 : 0.16 }}
            className="mb-hold-layer mb-hold-done"
          >
            <DrawnCheck still={still} />
            <span>{confirmedLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            {...(still ? { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0 } } : SWAP)}
            className="mb-hold-layer"
          >
            {label}
            <motion.span aria-hidden="true" style={{ clipPath }} className="mb-hold-layer mb-hold-invert">
              {label}
            </motion.span>
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
});
