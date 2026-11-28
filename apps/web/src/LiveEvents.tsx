import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatedCounter } from "./AnimatedCounter";
import { useLanguage } from "./Language";
import { addNotice, ageText, noticeHref, noticeText, noticeToast, parseEvent, unreadCount, type Notice } from "./lib/live-events";
import { pushToast } from "./Toast";
import "./live-events.css";

const REOPEN_MS = 30_000;

/** Opens GET /events while `enabled` and keeps recent events for the sidebar/bottom-bar NotificationBell. */
export function useLiveEvents(enabled: boolean) {
  const { t } = useLanguage();
  const tRef = useRef(t);
  tRef.current = t;
  const [items, setItems] = useState<Notice[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let timer: number | undefined;
    let stopped = false;
    const open = () => {
      source = new EventSource("/events");
      source.onmessage = (message: MessageEvent<string>) => {
        const event = parseEvent(message.data);
        if (!event) return;
        setItems((list) => addNotice(list, event, `${message.lastEventId || "e"}-${++seq.current}`));
        const toast = noticeToast(event, tRef.current);
        if (toast) pushToast(toast);
        if (event.kind === "run_succeeded" || event.kind === "run_failed") window.dispatchEvent(new Event("daloy:usage"));
        window.dispatchEvent(new Event("daloy:inbox"));
      };
      source.onerror = () => {
        if (stopped || source?.readyState !== EventSource.CLOSED) return;
        timer = window.setTimeout(open, REOPEN_MS);
      };
    };
    open();
    return () => {
      stopped = true;
      source?.close();
      window.clearTimeout(timer);
    };
  }, [enabled]);

  const markAllRead = useCallback(() => setItems((list) => list.map((n) => ({ ...n, unread: false }))), []);
  const markRead = useCallback((key: string) => setItems((list) => list.map((n) => (n.key === key ? { ...n, unread: false } : n))), []);
  return { items, markAllRead, markRead };
}

/** RareUI-inspired NotificationBell: swinging top-pivot bell SVG + lagging clapper + rolling count badge. */
export function NotificationBell({ live, className }: { live: ReturnType<typeof useLiveEvents>; className?: string }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const bellRef = useRef<SVGSVGElement>(null);
  const clapperRef = useRef<SVGPathElement>(null);
  const unread = unreadCount(live.items);
  const prevUnread = useRef(unread);
  const label = unread ? t("Notifications, {count} unread", { count: unread }) : t("Notifications");

  useEffect(() => {
    const delta = unread - prevUnread.current;
    prevUnread.current = unread;
    if (delta <= 0) return;
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const bell = bellRef.current;
    const clapper = clapperRef.current;
    if (bell && typeof bell.animate === "function") {
      bell.animate(
        [
          { transform: "rotate(0deg)" },
          { transform: "rotate(14deg)" },
          { transform: "rotate(-11deg)" },
          { transform: "rotate(7deg)" },
          { transform: "rotate(-4deg)" },
          { transform: "rotate(0deg)" },
        ],
        { duration: 680, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    if (clapper && typeof clapper.animate === "function") {
      clapper.animate(
        [
          { transform: "rotate(0deg)" },
          { transform: "rotate(-12deg)" },
          { transform: "rotate(10deg)" },
          { transform: "rotate(-6deg)" },
          { transform: "rotate(0deg)" },
        ],
        { duration: 720, delay: 40, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  }, [unread]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={className ? `notif ${className}` : "notif"} ref={wrap} data-slot="notification-bell">
      <button
        ref={button}
        type="button"
        className="notif-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="notif-panel"
        aria-label={label}
        title={label}
        onClick={() => setOpen((was) => !was)}
      >
        <svg ref={bellRef} viewBox="0 0 18 18" fill="currentColor" aria-hidden="true" className="notif-bell-svg">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            fillOpacity="0.62"
            d="M3.5 6.5C3.5 3.46279 5.96279 1 9 1C12.0372 1 14.5 3.46279 14.5 6.5V10.75C14.5 11.4408 15.0592 12 15.75 12C16.1642 12 16.5 12.3358 16.5 12.75C16.5 13.1642 16.1642 13.5 15.75 13.5H2.25C1.83579 13.5 1.5 13.1642 1.5 12.75C1.5 12.3358 1.83579 12 2.25 12C2.94079 12 3.5 11.4408 3.5 10.75V6.5Z"
          />
          <path
            ref={clapperRef}
            className="notif-clapper"
            d="M10.2 15H7.80099C7.64999 15 7.50799 15.068 7.41299 15.185C7.31799 15.302 7.28099 15.456 7.31199 15.603C7.48499 16.425 8.17999 17 9.00099 17C9.82199 17 10.517 16.425 10.69 15.603C10.721 15.456 10.684 15.302 10.589 15.185C10.494 15.068 10.351 15 10.2 15Z"
          />
        </svg>
        {unread > 0 && (
          <span className="notif-dot" aria-hidden="true">
            {unread > 99 ? "99+" : <AnimatedCounter value={unread} separator="" animateOnMount={false} />}
          </span>
        )}
      </button>
      {open && (
        <div id="notif-panel" className="notif-panel" role="dialog" aria-label={t("Notifications")}>
          <div className="notif-head">
            <span>{t("Notifications")}</span>
            <button type="button" className="quiet" onClick={live.markAllRead} disabled={unread === 0}>
              {t("Mark all read")}
            </button>
          </div>
          <ul className="notif-list" aria-live="polite">
            {live.items.map((n) => (
              <li key={n.key}>
                <a
                  className="notif-item"
                  href={noticeHref(n)}
                  data-unread={n.unread}
                  data-kind={n.kind}
                  onClick={() => {
                    live.markRead(n.key);
                    setOpen(false);
                  }}
                >
                  <i aria-hidden="true" />
                  <strong>{noticeText(n, t).title}</strong>
                  <small>{ageText(n.at, Date.now(), t)}</small>
                </a>
              </li>
            ))}
          </ul>
          {live.items.length === 0 && (
            <p className="notif-empty">{t("No notifications yet. New chats, handoffs and runs show here as they happen.")}</p>
          )}
          <p className="notif-foot">{t("Live while the console is open. Change what shows here in Settings.")}</p>
        </div>
      )}
    </div>
  );
}
