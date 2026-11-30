import "./ai-drawer.css";
import { markText, stepEntry } from "@daloy/engine";
import { useLanguage } from "./Language";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AppMark } from "./AppMark";
import { api, ApiError, type Workflow } from "./api";
import { diffDraftSteps, type AiBadgeKind, type DiffSummaryRow } from "./lib/ai-diff";
import type { Draft } from "./lib/graph";
import { ShimmerText } from "./motion-brew";

type DraftReply = { name: string; summary: string; definition: Draft };
type Line = { who: "you" | "ai" | "error"; text: string; changes?: DiffSummaryRow[]; applied?: boolean; undone?: boolean };

const noteKey = (id: string) => `daloy:ai-note:${id}`;
const chatKey = (id: string) => `kymavo.editor.ai.${id}`;
const MAX_LINES = 40;

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "workflow";

function loadLines(workflowId: string): Line[] {
  const initial: Line[] = [];
  try {
    const saved = localStorage.getItem(chatKey(workflowId));
    if (saved) {
      const parsed = JSON.parse(saved) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (
            item &&
            typeof item === "object" &&
            "who" in item &&
            "text" in item &&
            (item.who === "you" || item.who === "ai" || item.who === "error") &&
            typeof item.text === "string"
          ) {
            const rawChanges = "changes" in item && Array.isArray(item.changes) ? (item.changes as unknown[]) : undefined;
            const changes = rawChanges?.filter(
              (c): c is DiffSummaryRow => {
                if (!c || typeof c !== "object") return false;
                const row = c as Record<string, unknown>;
                return (
                  typeof row.stepId === "string" &&
                  typeof row.stepType === "string" &&
                  typeof row.title === "string" &&
                  (row.kind === "added" || row.kind === "changed") &&
                  typeof row.detail === "string"
                );
              },
            );
            initial.push({
              who: item.who,
              text: item.text,
              ...(changes && changes.length > 0 ? { changes } : {}),
            });
          }
        }
      }
    }
  } catch {
    // storage unavailable
  }
  try {
    const note = sessionStorage.getItem(noteKey(workflowId));
    sessionStorage.removeItem(noteKey(workflowId));
    if (note) {
      initial.push({ who: "ai", text: note });
    }
  } catch {
    // storage unavailable
  }
  return initial.slice(-MAX_LINES);
}

const appendLine = (lines: Line[], entry: Line): Line[] => [...lines, entry].slice(-MAX_LINES);

function saveLines(workflowId: string, lines: Line[]): void {
  try {
    if (lines.length === 0) localStorage.removeItem(chatKey(workflowId));
    else {
      const persisted = lines.slice(-MAX_LINES).map(({ who, text, changes }) => ({
        who,
        text,
        ...(changes && changes.length > 0 ? { changes } : {}),
      }));
      localStorage.setItem(chatKey(workflowId), JSON.stringify(persisted));
    }
  } catch {
    // ignore storage failures
  }
}

/**
 * Creates the workflow and its first version from a draft. Nothing is saved before this is called. `publish` turns it
 * on in the same step, which Build with AI does for a draft the checker found nothing to fix in.
 */
export async function saveDraft(name: string, definition: Draft, summary: string, publish = false): Promise<Workflow> {
  // A slug that is taken gets -2, -3 and on.
  let wf: Workflow | undefined;
  for (let n = 1; !wf; n++) {
    try {
      wf = await api<Workflow>("POST", "/workflows", { name, slug: n === 1 ? slugify(name) : `${slugify(name)}-${n}` });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409) || n >= 20) throw err;
    }
  }
  await api("POST", `/workflows/${wf.id}/versions`, { definition, publish });
  try {
    sessionStorage.setItem(noteKey(wf.id), summary);
  } catch {
    // Only the note in the editor's chat is lost.
  }
  return wf;
}

/** Editor: auto-saved Ask the AI chat that rewrites the current draft without needing a Save chat button. */
export function AskAi({ workflowId, draft, onApply }: { workflowId: string; draft: Draft; onApply: (d: Draft) => void }) {
  const { t } = useLanguage();
  const [lines, setLines] = useState<Line[]>(() => loadLines(workflowId));
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    saveLines(workflowId, lines);
  }, [workflowId, lines]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = request.trim();
    if (!text) return;
    setLines((l) => appendLine(l, { who: "you", text }));
    setRequest("");
    setBusy(true);
    try {
      const reply = await api<DraftReply>("POST", "/ai/draft", { request: text, current: draft.steps.length ? draft : undefined });
      onApply(reply.definition);
      setLines((l) => appendLine(l, { who: "ai", text: `${reply.summary} ${t("Not saved yet.")}` }));
    } catch (err) {
      setLines((l) => appendLine(l, { who: "error", text: (err as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const clearChat = () => {
    setLines([]);
    saveLines(workflowId, []);
  };

  return (
    <section aria-labelledby="ask-ai-heading">
      <div className="ed-ai-head">
        <h2 id="ask-ai-heading">{t("Ask the AI")}</h2>
        {lines.length > 0 && <span className="ed-ai-saved">{t("Auto-saved")}</span>}
      </div>
      {lines.length > 0 && (
        <ol className="chat ed-ai-log" aria-label={t("Conversation with the AI")}>
          {lines.map((l, i) => (
            <li key={i} className={`chat-${l.who} ed-ai-msg ${l.who}`}>
              <div className="ed-ai-msg-meta">
                <strong>{l.who === "you" ? t("You") : l.who === "error" ? t("Error") : "kymavo AI"}</strong>
              </div>
              <div>{l.text}</div>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={send}>
        <div className="field">
          <label htmlFor="ask-ai">{t(draft.steps.length ? "What should change?" : "What should this workflow do?")}</label>
          <textarea id="ask-ai" rows={2} value={request} onChange={(e) => setRequest(e.target.value)} maxLength={2000} placeholder={t("Wait one day before the email, and send me a summary.")} />
        </div>
        <div className="ed-ai-actions">
          <button disabled={busy || !request.trim()}>{busy ? <ShimmerText text={t("Thinking…")} as="span" /> : t("Send")}</button>
          {lines.length > 0 && (
            <button type="button" className="quiet ed-ai-clear" onClick={clearChat} disabled={busy}>
              {t("Clear chat")}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

/** Floating bottom-right pill button that toggles the Ask kymavo drawer on the editor canvas. */
export function AskKymavoPill({ open, onClick }: { open: boolean; onClick: () => void }) {
  const { t } = useLanguage();
  return (
    <button type="button" className="a7-ask-pill" aria-expanded={open} aria-controls="a7-ai-drawer" onClick={onClick}>
      <ChatBubbleIcon />
      <span>{t("Ask kymavo")}</span>
    </button>
  );
}

/** Right-hand AI drawer for editing the active workflow in plain language (Doop frame 17). */
export function AskKymavoDrawer({
  workflowId,
  draft,
  canUndo,
  testBusy = false,
  onApply,
  onUndo,
  onTestRun,
  onClearBadges,
  onClose,
}: {
  workflowId: string;
  draft: Draft;
  canUndo: boolean;
  testBusy?: boolean;
  onApply: (next: Draft, badges: Record<string, AiBadgeKind>) => void;
  onUndo: () => void;
  onTestRun: () => void;
  onClearBadges?: () => void;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const headingId = useId();
  const logRef = useRef<HTMLOListElement>(null);
  const [lines, setLines] = useState<Line[]>(() => loadLines(workflowId));
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLines(loadLines(workflowId));
    setRequest("");
  }, [workflowId]);

  useEffect(() => {
    saveLines(workflowId, lines);
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [workflowId, lines]);

  const submitRequest = async () => {
    const text = request.trim();
    if (!text || busy) return;
    const before = draft;
    setLines((prev) => appendLine(prev, { who: "you", text }));
    setRequest("");
    setBusy(true);
    try {
      const current = before.steps.length > 0 || before.trigger.type !== "manual" ? before : undefined;
      const reply = await api<DraftReply>("POST", "/ai/draft", { request: text, current });
      const diff = diffDraftSteps(before, reply.definition, language);
      onApply(reply.definition, diff.badges);
      setLines((prev) =>
        appendLine(
          prev.map((entry) => (entry.applied ? { ...entry, applied: false } : entry)),
          {
            who: "ai",
            text: reply.summary,
            ...(diff.rows.length > 0 ? { changes: diff.rows } : {}),
            applied: true,
          },
        ),
      );
    } catch (err) {
      setLines((prev) => appendLine(prev, { who: "error", text: (err as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    void submitRequest();
  };

  const clearChat = () => {
    setLines([]);
    saveLines(workflowId, []);
    onClearBadges?.();
  };

  const handleUndo = (index: number) => {
    onUndo();
    setLines((prev) => prev.map((entry, idx) => (idx === index ? { ...entry, applied: false, undone: true } : entry)));
  };

  return (
    <section className="a7-ai-drawer" id="a7-ai-drawer" aria-labelledby={headingId}>
      <header className="a7-ai-head">
        <div className="a7-ai-head-title">
          <p className="a7-ai-kicker">{t("Changes this automation for you")}</p>
          <h2 id={headingId}>{t("Ask kymavo")}</h2>
        </div>
        {lines.length > 0 && (
          <button type="button" className="a7-ai-clear" onClick={clearChat} disabled={busy}>
            {t("Clear chat")}
          </button>
        )}
        <button
          type="button"
          className="a7-icon-btn"
          aria-label={t("Close")}
          onClick={(e) => {
            const sheet = e.currentTarget.closest("dialog");
            if (sheet) sheet.close();
            else onClose();
          }}
        >
          <CrossIcon />
        </button>
      </header>
      <ol ref={logRef} className="a7-ai-log" aria-label={t("Conversation with the AI")}>
        {lines.length === 0 && (
          <li className="a7-ai-empty">{t("Describe what to add, change, or remove in this automation.")}</li>
        )}
        {lines.map((l, i) => {
          if (l.who === "you") {
            return (
              <li key={i} className="a7-ai-bubble-you">
                {l.text}
              </li>
            );
          }
          if (l.who === "error") {
            return (
              <li key={i} className="a7-ai-bubble-error" role="alert">
                {l.text}
              </li>
            );
          }
          return (
            <li key={i} className="a7-ai-turn">
              <p className="a7-ai-summary">{l.text}</p>
              {l.changes && l.changes.length > 0 && (
                <ul className="a7-ai-diff-card" aria-label={t("Changes made")}>
                  {l.changes.map((c) => {
                    const entry = stepEntry(c.stepType);
                    return (
                      <li key={`${c.stepId}-${c.kind}`} className="a7-ai-diff-row">
                        <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={24} />
                        <div className="a7-ai-diff-body">
                          <div className="a7-ai-diff-title">{c.title}</div>
                          <div className="a7-ai-diff-detail">{c.detail}</div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {l.applied && !l.undone && (
                <p className="a7-ai-status">
                  <span className="a7-ai-status-dot" aria-hidden="true" />
                  <span>{t("Draft updated. Not live until you publish.")}</span>
                </p>
              )}
              {l.undone && (
                <p className="a7-ai-status">
                  <span>{t("Undid the last AI change.")}</span>
                </p>
              )}
              {l.applied && !l.undone && (
                <div className="a7-ai-turn-actions">
                  <button type="button" className="a7-ai-undo" disabled={busy || !canUndo} onClick={() => handleUndo(i)}>
                    {t("Undo")}
                  </button>
                  <button
                    type="button"
                    className="a7-ai-test-btn"
                    disabled={busy || testBusy || draft.steps.length === 0}
                    onClick={onTestRun}
                  >
                    {t("Test run with these changes")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <form className="a7-ai-composer" onSubmit={send}>
        <div className="a7-ai-input-wrap">
          <label className="visually-hidden" htmlFor="a7-ai-input">
            {t("Ask for a change, or ask how it works")}
          </label>
          <textarea
            id="a7-ai-input"
            rows={2}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submitRequest();
              }
            }}
            maxLength={2000}
            placeholder={t("Ask for a change, or ask how it works")}
          />
          <button
            type="submit"
            className="a7-ai-send"
            aria-label={busy ? t("Thinking…") : t("Send")}
            title={busy ? t("Thinking…") : t("Send")}
            disabled={busy || !request.trim()}
          >
            <ArrowUpIcon />
          </button>
        </div>
        <p className="a7-ai-helper">{t("Each change uses 1 AI action. You can undo anything kymavo changes.")}</p>
      </form>
    </section>
  );
}

const ChatBubbleIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
  </svg>
);

const ArrowUpIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);

const CrossIcon = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
