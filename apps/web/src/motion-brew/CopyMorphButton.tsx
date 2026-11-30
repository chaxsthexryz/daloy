/**
 * CopyMorphButton, adapted from Motion Brew ActionMenu copy micro-interaction
 * (https://motion-brew.com/components/action-menu). MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export interface CopyMorphButtonProps {
  value: string;
  label: string;
  copiedLabel?: string;
  ariaLabel?: string;
  className?: string;
  confirmFor?: number;
  onCopied?: () => void;
  onManual?: () => void;
}

export function CopyMorphButton({
  value,
  label,
  copiedLabel = "Copied",
  ariaLabel,
  className,
  confirmFor = 1800,
  onCopied,
  onManual,
}: CopyMorphButtonProps) {
  const still = !!useReducedMotion();
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const handleClick = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied?.();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), confirmFor);
    } catch {
      onManual?.();
    }
  };

  return (
    <button
      type="button"
      className={className ? `mb-copy-btn ${className}` : "mb-copy-btn"}
      aria-label={ariaLabel}
      onClick={() => void handleClick()}
    >
      <svg
        className="mb-copy-ico"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {copied ? (
          <motion.path
            d="M20 6 9 17l-5-5"
            initial={still ? { pathLength: 1 } : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={still ? { duration: 0 } : { duration: 0.25, ease: "easeOut" }}
          />
        ) : (
          <>
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </>
        )}
      </svg>
      <AnimatePresence initial={false} mode="wait">
        <motion.span
          key={copied ? "done" : "idle"}
          initial={still ? false : { opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? undefined : { opacity: 0, y: -3 }}
          transition={still ? { duration: 0 } : { duration: 0.14 }}
        >
          {copied ? copiedLabel : label}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
