import "./rare-ui.css";
import { TEMPLATE_CATEGORIES, templatesForLanguage, type TemplateCategory } from "@daloy/engine";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useLanguage } from "./Language";

export type StarterPrompt = {
  role: string;
  text: string;
};

type GhostFlight = {
  id: number;
  text: string;
  scroll: number;
  width: number;
  height: number;
};

const LINE_HEIGHT = 24;
const MAX_HEIGHT = 192;
const PLACEHOLDER_INTERVAL_MS = 3200;
const RISE_PX = 28;
const MAX_WORDS = 80;

export type AiPromptBoxProps = {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  busy?: boolean;
  hasDraft?: boolean;
  empty?: boolean;
  starters: StarterPrompt[];
  placeholders: string[];
  extraActions?: ReactNode;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
};

/**
 * RareUI AI Prompt Box: rounded container, auto-growing textarea, rotating placeholders,
 * word-lift send animation, spinning ring on busy, and compact Library suggestions popover.
 * Deliberately omits attachment/web icons and press-and-hold "think harder" controls.
 */
export function AiPromptBox({
  value,
  onChange,
  onSubmit,
  onStop,
  busy = false,
  hasDraft = false,
  empty = true,
  starters,
  placeholders,
  extraActions,
  inputRef,
}: AiPromptBoxProps) {
  const { t, language } = useLanguage();
  const localRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? localRef;
  const fieldRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const popWrapRef = useRef<HTMLDivElement>(null);
  const ghostSeq = useRef(0);

  const [phIndex, setPhIndex] = useState(0);
  const [ghost, setGhost] = useState<GhostFlight | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [libCat, setLibCat] = useState<"Suggested" | TemplateCategory>("Suggested");

  const templates = templatesForLanguage(language);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    const wrap = fieldRef.current;
    if (!el || !wrap || ghost) return;
    el.style.height = "0px";
    const minH = empty ? LINE_HEIGHT * 2 : LINE_HEIGHT;
    const nextH = Math.min(Math.max(el.scrollHeight, minH), MAX_HEIGHT);
    el.style.height = `${nextH}px`;
    wrap.style.height = `${nextH}px`;
  }, [value, ghost, empty, textareaRef]);

  useEffect(() => {
    if (value || placeholders.length <= 1) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setPhIndex((n) => (n + 1) % placeholders.length), PLACEHOLDER_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [value, placeholders.length]);

  useLayoutEffect(() => {
    const layer = ghostRef.current;
    if (!ghost || !layer) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setGhost(null);
      return;
    }
    const words = Array.from(layer.querySelectorAll<HTMLElement>("[data-word]"));
    const step = Math.min(26, 260 / Math.max(words.length, 1));
    const anims = words.length
      ? words.map((w, i) =>
          w.animate(
            [
              { transform: "translateY(0)", opacity: 1, filter: "blur(0px)" },
              { transform: `translateY(${-RISE_PX}px)`, opacity: 0, filter: "blur(4px)" },
            ],
            { duration: 360, delay: i * step, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" },
          ),
        )
      : [
          layer.animate(
            [
              { transform: "translateY(0)", opacity: 1 },
              { transform: "translateY(-10px)", opacity: 0 },
            ],
            { duration: 300, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" },
          ),
        ];

    let cancelled = false;
    Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => {
      if (!cancelled) setGhost(null);
    });
    return () => {
      cancelled = true;
      anims.forEach((a) => a.cancel());
    };
  }, [ghost]);

  useEffect(() => {
    if (!libOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!popWrapRef.current?.contains(e.target as Node)) setLibOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLibOpen(false);
        textareaRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [libOpen, textareaRef]);

  function handleSubmit(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!reduced && typeof HTMLElement !== "undefined" && textareaRef.current) {
      const el = textareaRef.current;
      if (typeof el.animate === "function") {
        ghostSeq.current += 1;
        setGhost({
          id: ghostSeq.current,
          text: value,
          scroll: el.scrollTop,
          width: el.clientWidth,
          height: fieldRef.current?.offsetHeight ?? LINE_HEIGHT,
        });
      }
    }
    setLibOpen(false);
    onSubmit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  }

  function pickSuggestion(promptText: string) {
    onChange(promptText);
    setLibOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  const labelText = hasDraft ? t("What should change?") : t("What should happen?");
  const activePlaceholder = placeholders[phIndex % Math.max(1, placeholders.length)] ?? "";
  const canSend = !busy && value.trim().length > 0;
  const ghostTokens = ghost?.text.split(/(\s+)/) ?? [];
  const flyWords = ghostTokens.filter((tok) => tok.trim()).length <= MAX_WORDS;
  const shownTemplates =
    libCat === "Suggested"
      ? []
      : templates.filter((item) => item.category === libCat).slice(0, 8);

  return (
    <form className="composer rare-prompt" onSubmit={handleSubmit} data-slot="prompt-box">
      <div className="rare-prompt-field-wrap">
        <label htmlFor="chat-text" className={empty ? "visually-hidden" : "composer-label"}>
          {labelText}
        </label>
        <div ref={fieldRef} className="rare-prompt-box-height">
          {!value && activePlaceholder && (
            <span key={phIndex} className="rare-prompt-ph" aria-hidden="true">
              {activePlaceholder}
            </span>
          )}
          <textarea
            id="chat-text"
            ref={textareaRef}
            className="rare-prompt-input"
            rows={empty ? 2 : 1}
            maxLength={2000}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>

        {ghost && (
          <div
            key={ghost.id}
            ref={ghostRef}
            aria-hidden="true"
            className="rare-prompt-ghost"
            style={{ width: ghost.width || undefined, marginTop: -ghost.scroll }}
          >
            {flyWords
              ? ghostTokens.map((tok, i) =>
                  tok.trim() ? (
                    <span key={i} data-word="" className="rare-prompt-ghost-word">
                      {tok}
                    </span>
                  ) : (
                    tok
                  ),
                )
              : ghost.text}
          </div>
        )}
      </div>

      <div className="rare-prompt-foot">
        <div className="rare-prompt-actions" ref={popWrapRef}>
          <button
            type="button"
            className="rare-prompt-lib-btn"
            aria-haspopup="dialog"
            aria-expanded={libOpen}
            disabled={busy}
            onClick={() => setLibOpen((was) => !was)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />
            </svg>
            <span>{t("Library")}</span>
          </button>
          {extraActions}

          {libOpen && (
            <div className="rare-prompt-lib-pop" role="dialog" aria-label={t("Suggested from library")}>
              <div className="rare-prompt-lib-head">
                <strong>{t("Suggested from library")}</strong>
                <button
                  type="button"
                  className="quiet"
                  aria-label={t("Close")}
                  onClick={() => setLibOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="rare-prompt-lib-tabs" role="group" aria-label={t("Category")}>
                <button
                  type="button"
                  className="rare-prompt-lib-tab"
                  aria-pressed={libCat === "Suggested"}
                  onClick={() => setLibCat("Suggested")}
                >
                  {t("Suggested")}
                </button>
                {TEMPLATE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="rare-prompt-lib-tab"
                    aria-pressed={libCat === cat}
                    onClick={() => setLibCat(cat)}
                  >
                    {t(cat)}
                  </button>
                ))}
              </div>
              <ul className="rare-prompt-lib-list">
                {libCat === "Suggested"
                  ? starters.map((item) => {
                      const prompt = t(item.text);
                      return (
                        <li key={item.role}>
                          <button type="button" className="rare-prompt-lib-item" onClick={() => pickSuggestion(prompt)}>
                            <strong>{t(item.role)}</strong>
                            <span>{prompt}</span>
                          </button>
                        </li>
                      );
                    })
                  : shownTemplates.map((item) => {
                      const title = t(item.name);
                      const desc = t(item.description);
                      return (
                        <li key={item.slug}>
                          <button type="button" className="rare-prompt-lib-item" onClick={() => pickSuggestion(`${title}: ${desc}`)}>
                            <strong>{title}</strong>
                            <span>{desc}</span>
                          </button>
                        </li>
                      );
                    })}
              </ul>
              <div className="rare-prompt-lib-foot">
                <span className="muted">{t("Pick one to fill the box")}</span>
                <a href="#/new" onClick={() => setLibOpen(false)}>
                  {t("Browse all templates")}
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="rare-prompt-send-wrap">
          {busy && <span className="rare-prompt-ring" aria-hidden="true" />}
          <button
            type={busy && onStop ? "button" : "submit"}
            className="rare-prompt-send"
            disabled={busy ? !onStop : !canSend}
            aria-label={busy ? t("Working...") : t("Send")}
            title={busy ? t("Working...") : t("Send")}
            onClick={busy && onStop ? onStop : undefined}
          >
            {busy ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="7" y="7" width="10" height="10" rx="2.5" />
              </svg>
            ) : (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5" />
                <path d="M5.5 11.5L12 5l6.5 6.5" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
