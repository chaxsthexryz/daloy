/**
 * PillTabs, adapted from Motion Brew (https://motion-brew.com/components/pill-tabs).
 * MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
  useVelocity,
} from "motion/react";

export interface PillTabItem {
  id: string;
  label: React.ReactNode;
  badge?: number;
  href?: string;
  ariaLabel?: string;
  countClassName?: string;
}

export interface PillTabsProps {
  items: PillTabItem[];
  value: string;
  onValueChange?: (id: string) => void;
  mode?: "tabs" | "group" | "nav";
  label: string;
  stretch?: number;
  blur?: number;
  className?: string;
  itemClassName?: string;
  pillClassName?: string;
  pillRadius?: number;
}

export const PillTabs = React.forwardRef<HTMLElement, PillTabsProps>(function PillTabs(
  {
    items,
    value,
    onValueChange,
    mode = "tabs",
    label,
    stretch = 0.2,
    blur = 0,
    className,
    itemClassName,
    pillClassName,
    pillRadius = 8,
  },
  forwardedRef,
) {
  const reduceMotion = !!useReducedMotion();
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const filterId = `pill-blur-${uid}`;
  const track = React.useRef<HTMLElement>(null);
  React.useImperativeHandle(forwardedRef, () => track.current as HTMLElement);
  const itemRefs = React.useRef<(HTMLElement | null)[]>([]);
  const blurNode = React.useRef<SVGFEGaussianBlurElement>(null);

  const index = Math.max(
    0,
    items.findIndex((item) => item.id === value),
  );
  const placed = React.useRef(false);
  const fromWidth = React.useRef(0);
  const toWidth = React.useRef(0);
  const [height, setHeight] = React.useState(0);
  const [ready, setReady] = React.useState(false);

  const left = useMotionValue(0);
  const right = useMotionValue(0);
  const top = useMotionValue(0);
  const capRadius = Math.min(height / 2, pillRadius);
  const capW = Math.max(0, Math.min(height, capRadius * 2));
  const capX = useTransform(right, (r) => Math.max(0, r - capW));
  const midX = useTransform(left, (l) => l + capW / 2);
  const midScale = useTransform([left, right], ([l, r]) => Math.max(0, (r as number) - (l as number) - capW));

  const thin = useTransform([left, right], ([l, r]) => {
    if (reduceMotion) return 1;
    const w = (r as number) - (l as number);
    const rest = Math.max(fromWidth.current, toWidth.current, 1);
    const over = Math.max(0, w - rest) / rest;
    return 1 - Math.min(0.1, over * 0.22);
  });

  const center = useTransform([left, right], ([l, r]) => ((l as number) + (r as number)) / 2);
  const speed = useVelocity(center);
  useMotionValueEvent(speed, "change", (v) => {
    if (!blurNode.current) return;
    const sd = blur > 0 && !reduceMotion ? Math.min(blur, Math.abs(v) / 420) : 0;
    blurNode.current.setAttribute("stdDeviation", `${sd.toFixed(2)} 0`);
  });

  const moveTo = React.useCallback(
    (instant: boolean) => {
      const el = itemRefs.current[index];
      if (!el || el.offsetWidth <= 0 || el.offsetHeight <= 0) return;
      const l = el.offsetLeft;
      const r = l + el.offsetWidth;
      const y = el.offsetTop;
      setHeight(el.offsetHeight);
      setReady(true);
      if (instant || reduceMotion) {
        left.set(l);
        right.set(r);
        top.set(y);
        return;
      }
      const goingRight = l > left.get();
      const amount = Math.min(1, Math.max(0, stretch));
      fromWidth.current = right.get() - left.get();
      toWidth.current = r - l;
      const mass = 0.8;
      const critical = (k: number) => 2 * Math.sqrt(k * mass);
      const leadStiffness = 640;
      const trailStiffness = 700 - 540 * amount;
      const lead = { type: "spring" as const, stiffness: leadStiffness, damping: critical(leadStiffness) * 0.95, mass };
      const trail = {
        type: "spring" as const,
        stiffness: trailStiffness,
        damping: critical(trailStiffness) * 0.92,
        mass,
        delay: 0.1 * amount,
      };
      animate(top, y, { type: "spring", stiffness: 520, damping: 36, mass: 0.7 });
      animate(left, l, goingRight ? trail : lead);
      animate(right, r, goingRight ? lead : trail);
    },
    [index, left, right, top, reduceMotion, stretch],
  );

  React.useLayoutEffect(() => {
    moveTo(!placed.current);
    placed.current = true;
  }, [moveTo]);

  React.useEffect(() => {
    const el = track.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => moveTo(true));
    ro.observe(el);
    return () => ro.disconnect();
  }, [moveTo]);

  const select = (id: string) => {
    onValueChange?.(id);
  };

  const focusItem = (nextIndex: number) => {
    if (items.length === 0) return;
    const wrapped = (nextIndex + items.length) % items.length;
    const target = items[wrapped]!;
    if (mode === "tabs") select(target.id);
    itemRefs.current[wrapped]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusItem(index + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusItem(index - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusItem(items.length - 1);
    }
  };

  const Container = mode === "nav" ? "nav" : "div";

  return (
    <Container
      ref={track as React.Ref<never>}
      role={mode === "tabs" ? "tablist" : mode === "group" ? "group" : undefined}
      aria-label={label}
      data-pill-ready={ready ? "true" : undefined}
      onKeyDown={onKeyDown}
      className={className ? `mb-pill-track ${className}` : "mb-pill-track"}
    >
      {blur > 0 && (
        <svg aria-hidden="true" className="mb-pill-svg">
          <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur ref={blurNode} stdDeviation="0 0" />
          </filter>
        </svg>
      )}

      {ready && height > 0 && (
        <motion.span
          aria-hidden="true"
          className={pillClassName ? `mb-pill-slider-layer ${pillClassName}` : "mb-pill-slider-layer"}
          style={{
            filter: blur > 0 ? `url(#${filterId}) drop-shadow(0 1px 2px rgba(0,0,0,0.06))` : undefined,
            y: top,
            height,
            scaleY: thin,
          }}
        >
          <motion.span
            className="mb-pill-cap"
            style={{ x: left, width: capW, height, borderRadius: capRadius }}
          />
          <motion.span
            className="mb-pill-mid"
            style={{ x: midX, scaleX: midScale, height }}
          />
          <motion.span
            className="mb-pill-cap"
            style={{ x: capX, width: capW, height, borderRadius: capRadius }}
          />
        </motion.span>
      )}

      {items.map((item, i) => {
        const active = i === index;
        const cls = itemClassName ? `mb-pill-item ${itemClassName}` : "mb-pill-item";
        const content = (
          <>
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className={item.countClassName ?? "mb-pill-badge"}>{item.badge}</span>
            )}
          </>
        );
        if (mode === "nav" && item.href) {
          return (
            <a
              key={item.id}
              ref={(el) => void (itemRefs.current[i] = el)}
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-label={item.ariaLabel}
              className={cls}
            >
              {content}
            </a>
          );
        }
        return (
          <motion.button
            key={item.id}
            ref={(el) => void (itemRefs.current[i] = el)}
            type="button"
            role={mode === "tabs" ? "tab" : undefined}
            aria-selected={mode === "tabs" ? active : undefined}
            aria-pressed={mode === "group" ? active : undefined}
            aria-label={item.ariaLabel}
            tabIndex={mode === "tabs" ? (active ? 0 : -1) : 0}
            onClick={() => select(item.id)}
            whileTap={reduceMotion ? undefined : { scale: 0.98 }}
            className={cls}
          >
            {content}
          </motion.button>
        );
      })}
    </Container>
  );
});
