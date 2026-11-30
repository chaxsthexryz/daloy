/**
 * SpringAccordion & SpringReveal, adapted from Motion Brew (https://motion-brew.com/components/blur-accordion).
 * MIT License, Copyright (c) 2026 Md Eftakher.
 */
import * as React from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";

export interface SpringAccordionItem {
  id: string;
  title: string;
  content: React.ReactNode;
}

export interface SpringAccordionProps {
  items: SpringAccordionItem[];
  multiple?: boolean;
  defaultOpen?: string[];
  stiffness?: number;
  onOpenChange?: (open: string[]) => void;
  className?: string;
}

const MASS = 1;
const critical = (k: number) => 2 * Math.sqrt(k * MASS);

export function SpringReveal({
  open,
  stiffness = 380,
  className,
  children,
}: {
  open: boolean;
  stiffness?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const still = !!useReducedMotion();
  const inner = React.useRef<HTMLDivElement>(null);
  const placed = React.useRef(false);
  const height = useMotionValue<number | "auto">(open ? "auto" : 0);

  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const target = open ? el.offsetHeight : 0;
    if (!placed.current || still) {
      height.set(open ? "auto" : 0);
      placed.current = true;
      return;
    }
    const controls = animate(height, target, {
      type: "spring",
      stiffness,
      damping: critical(stiffness) * 0.94,
      mass: MASS,
      onComplete: () => {
        if (open) height.set("auto");
      },
    });
    return () => controls.stop();
  }, [open, still, stiffness, height]);

  React.useEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (open && typeof height.get() === "number") {
        height.set(el.offsetHeight);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, height]);

  return (
    <motion.div
      aria-hidden={!open}
      style={{ height }}
      className={className ? `mb-reveal-panel ${className}` : "mb-reveal-panel"}
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

function AccordionRow({
  item,
  open,
  onToggle,
  stiffness,
  still,
  uid,
  headerRef,
}: {
  item: SpringAccordionItem;
  open: boolean;
  onToggle: () => void;
  stiffness: number;
  still: boolean;
  uid: string;
  headerRef: (el: HTMLButtonElement | null) => void;
}) {
  const headerId = `${uid}-h-${item.id}`;
  const panelId = `${uid}-p-${item.id}`;

  return (
    <motion.div
      initial={false}
      animate={open ? "open" : "closed"}
      data-open={open ? "true" : "false"}
      className="mb-acc-row"
    >
      <h3 className="mb-acc-heading">
        <button
          ref={headerRef}
          type="button"
          id={headerId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="mb-acc-trigger"
        >
          <span>{item.title}</span>
          <span aria-hidden="true" className="mb-acc-plus">
            <span className="mb-acc-bar-h" />
            <motion.span
              className="mb-acc-bar-v"
              variants={{ closed: { rotate: 0, scaleY: 1 }, open: { rotate: 90, scaleY: 0 } }}
              transition={still ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            />
          </span>
        </button>
      </h3>
      <SpringReveal open={open} stiffness={stiffness}>
        <div id={panelId} role="region" aria-labelledby={headerId} className="mb-acc-inner">
          {item.content}
        </div>
      </SpringReveal>
    </motion.div>
  );
}

export const SpringAccordion = React.forwardRef<HTMLDivElement, SpringAccordionProps>(function SpringAccordion(
  { items, multiple = false, defaultOpen, stiffness = 380, onOpenChange, className },
  ref,
) {
  const still = !!useReducedMotion();
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const [openIds, setOpenIds] = React.useState<string[]>(defaultOpen ?? (items[0] ? [items[0].id] : []));
  const headers = React.useRef<(HTMLButtonElement | null)[]>([]);

  const toggle = (id: string) => {
    setOpenIds((prev) => {
      const isOpen = prev.includes(id);
      const next = isOpen ? prev.filter((x) => x !== id) : multiple ? [...prev, id] : [id];
      onOpenChange?.(next);
      return next;
    });
  };

  const focusAt = (i: number) => headers.current[(i + items.length) % items.length]?.focus();

  return (
    <div
      ref={ref}
      onKeyDown={(e) => {
        const at = headers.current.indexOf(document.activeElement as HTMLButtonElement);
        if (at < 0) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          focusAt(at + 1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          focusAt(at - 1);
        } else if (e.key === "Home") {
          e.preventDefault();
          focusAt(0);
        } else if (e.key === "End") {
          e.preventDefault();
          focusAt(items.length - 1);
        }
      }}
      className={className ? `mb-accordion ${className}` : "mb-accordion"}
    >
      {items.map((item, i) => (
        <AccordionRow
          key={item.id}
          item={item}
          open={openIds.includes(item.id)}
          onToggle={() => toggle(item.id)}
          stiffness={stiffness}
          still={still}
          uid={uid}
          headerRef={(el) => void (headers.current[i] = el)}
        />
      ))}
    </div>
  );
});
