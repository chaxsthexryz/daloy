/**
 * ToastHost, upgraded with ToastStack behavior adapted from Motion Brew
 * (https://motion-brew.com/components/toast-stack). MIT License, Copyright (c) 2026 Md Eftakher.
 */
import { useCallback, useEffect, useState } from "react";
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useLanguage } from "./Language";
import "./toast.css";

export type ToastTone = "info" | "success" | "warn" | "error";

export type ToastPayload = {
  id?: string;
  message: string;
  tone?: ToastTone;
  undoLabel?: string;
  onUndo?: () => void;
  actionHref?: string;
  actionLabel?: string;
  durationMs?: number;
};

type ToastItem = Required<Pick<ToastPayload, "id" | "message" | "tone" | "durationMs">> &
  Pick<ToastPayload, "undoLabel" | "onUndo" | "actionHref" | "actionLabel">;

const EVENT_NAME = "kymavo:toast";
const SPRING = { type: "spring", stiffness: 380, damping: 32, mass: 0.9 } as const;
const SWIPE_PX = 96;

/** Trigger a global RareUI upper-screen toast from any console page. */
export function pushToast(payload: ToastPayload) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ToastPayload>(EVENT_NAME, { detail: payload }));
}

function ToastTile({ tone, still }: { tone: ToastTone; still: boolean }) {
  return (
    <span className="rare-toast-tile" data-tone={tone} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
        {tone === "success" && (
          <motion.path
            className="rare-toast-glyph"
            d="M6 12.5l4 4 8-9"
            initial={still ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={still ? { duration: 0 } : { duration: 0.3, ease: "easeOut", delay: 0.08 }}
          />
        )}
        {tone === "error" && (
          <>
            <path className="rare-toast-glyph" d="M7.5 7.5l9 9" />
            <path className="rare-toast-glyph" d="M16.5 7.5l-9 9" />
          </>
        )}
        {tone === "warn" && (
          <>
            <path className="rare-toast-glyph" d="M12 6v7" />
            <circle cx="12" cy="18" r="1.5" fill="currentColor" stroke="none" />
          </>
        )}
        {tone === "info" && (
          <>
            <circle cx="12" cy="6.5" r="1.5" fill="currentColor" stroke="none" />
            <path className="rare-toast-glyph" d="M12 11v7" />
          </>
        )}
      </svg>
    </span>
  );
}

function ToastCard({
  item,
  index,
  count,
  open,
  paused,
  still,
  onDismiss,
  onDragState,
}: {
  item: ToastItem;
  index: number;
  count: number;
  open: boolean;
  paused: boolean;
  still: boolean;
  onDismiss: (id: string) => void;
  onDragState: (dragging: boolean) => void;
}) {
  const { t } = useLanguage();
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-240, 0, 240], [-4, 0, 4]);
  const fade = useTransform(x, [-240, -140, 0, 140, 240], [0, 0.72, 1, 0.72, 0]);
  const left = useMotionValue(1);
  const [swipedOut, setSwipedOut] = useState(false);

  // Countdown runs continuously on rAF unless stack is fanned open or a toast is being dragged.
  useEffect(() => {
    if (!item.durationMs || paused || swipedOut) return;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const next = left.get() - (now - last) / item.durationMs;
      last = now;
      if (next <= 0) {
        left.set(0);
        onDismiss(item.id);
        return;
      }
      left.set(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [item.durationMs, item.id, paused, swipedOut, left, onDismiss]);

  const front = index === 0;
  const stackedScale = open ? 1 : 1 - index * 0.04;
  const stackedMargin = open ? 0 : index === 0 ? 0 : -46;

  return (
    <motion.div
      layout={!still}
      role="status"
      data-tone={item.tone}
      data-slot="toast"
      className="rare-toast ops-toast"
      initial={still ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.96 }}
      animate={{
        opacity: open || front ? 1 : 0.86 - index * 0.14,
        y: 0,
        scale: stackedScale,
        marginTop: stackedMargin,
      }}
      exit={swipedOut || still ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.95, transition: { duration: 0.16 } }}
      transition={still ? { duration: 0 } : SPRING}
      drag={front || open ? "x" : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.85}
      dragSnapToOrigin={false}
      onDragStart={() => onDragState(true)}
      onDragEnd={(_, info) => {
        onDragState(false);
        const far = Math.abs(info.offset.x) > SWIPE_PX || Math.abs(info.velocity.x) > 550;
        if (far) {
          const dir = Math.sign(info.offset.x || info.velocity.x) || 1;
          void animate(x, dir * 420, still ? { duration: 0 } : { type: "spring", stiffness: 280, damping: 28 }).then(() => {
            setSwipedOut(true);
            onDismiss(item.id);
          });
        } else {
          void animate(x, 0, still ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 28 });
        }
      }}
      style={{
        x,
        rotate: still ? 0 : rotate,
        opacity: fade,
        zIndex: count - index,
      }}
    >
      <ToastTile tone={item.tone} still={still} />
      <span className="rare-toast-msg" data-slot="toast-title">{item.message}</span>
      {item.actionHref && item.actionLabel && (
        <a
          className="ops-toast-undo ops-toast-link"
          href={item.actionHref}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onDismiss(item.id)}
        >
          {item.actionLabel}
        </a>
      )}
      {item.onUndo && (
        <button
          type="button"
          className="ops-toast-undo"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            const fn = item.onUndo;
            onDismiss(item.id);
            fn?.();
          }}
        >
          {item.undoLabel ?? t("Undo")}
        </button>
      )}
      <button
        type="button"
        className="ops-toast-close"
        aria-label={t("Dismiss")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onDismiss(item.id)}
      >
        ×
      </button>
      <motion.i
        className="rare-toast-bar"
        aria-hidden="true"
        style={{ scaleX: left }}
      />
    </motion.div>
  );
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [dragging, setDragging] = useState(false);
  const still = !!useReducedMotion();

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastPayload>).detail;
      if (!detail?.message) return;
      const id = detail.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const durationMs = detail.durationMs ?? 5000;
      const next: ToastItem = {
        id,
        message: detail.message,
        tone: detail.tone ?? "info",
        undoLabel: detail.undoLabel,
        onUndo: detail.onUndo,
        actionHref: detail.actionHref,
        actionLabel: detail.actionLabel,
        durationMs,
      };
      setItems((prev) => [...prev.filter((p) => p.id !== id).slice(-2), next]);
    };

    window.addEventListener(EVENT_NAME, onToast);
    return () => window.removeEventListener(EVENT_NAME, onToast);
  }, []);

  const dismiss = useCallback((id: string) => setItems((prev) => prev.filter((p) => p.id !== id)), []);

  if (items.length === 0) return null;

  const order = [...items].reverse();
  const open = (hover || focus) && order.length > 1;
  const paused = hover || focus || dragging;

  return (
    <div
      className="rare-toast-stack"
      aria-live="polite"
      data-slot="toaster"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocus(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setHover(false);
          setFocus(false);
        }
      }}
    >
      <AnimatePresence initial={false}>
        {order.map((item, index) => (
          <ToastCard
            key={item.id}
            item={item}
            index={index}
            count={order.length}
            open={open}
            paused={paused}
            still={still}
            onDismiss={dismiss}
            onDragState={setDragging}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}
