import "./editor-overlays.css";
import {
  configProblems,
  explainFlow,
  markText,
  OUTSIDE_STEPS,
  paymentMode,
  stepEntry,
  stepLabel,
  stepLines,
  triggerEntry,
  triggerLabel,
  withoutRecipient,
  type ReadinessBlocker,
  type ReadinessReport,
  type Step,
  type Trigger,
} from "@daloy/engine";
import { useState, type FormEvent } from "react";
import { AppMark } from "./AppMark";
import { useLanguage } from "./Language";
import { RunResult } from "./Runs";
import { Sheet } from "./Sheet";
import type { Run } from "./api";
import { describeChange, jsonDiff } from "./lib/diff";
import type { AppNeed } from "./lib/editor";
import type { Draft } from "./lib/graph";
import { guideSteps, type GuideKey, type TestState } from "./lib/guide";
import { ago } from "./lib/states";

const asRecord = (m: ReadonlyMap<string, string>) => Object.fromEntries(m);

const CloseIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const PlayIcon = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
    <path d="M8 5.5v13l10.5-6.5z" />
  </svg>
);

const LABELS: Record<GuideKey, string> = {
  connect: "Connect the apps",
  message: "Check the messages",
  explain: "Read how it works",
  try: "Try a sample",
  turnon: "Turn on",
};

/** The five setup steps with a word for each state, and a way to do the step. */
export function SetupGuide({
  facts,
  onCheckMessages,
  onExplain,
  onTry,
  onTurnOn,
}: {
  facts: Parameters<typeof guideSteps>[0];
  onCheckMessages?: () => void;
  onExplain: () => void;
  onTry: () => void;
  onTurnOn: () => void;
}) {
  const { t } = useLanguage();
  const act = (key: GuideKey) => {
    if (key === "connect") location.hash = "#/apps";
    else if (key === "message") {
      if (onCheckMessages) onCheckMessages();
      else document.getElementById("sample-checks")?.scrollIntoView({ block: "start" });
    } else if (key === "explain") onExplain();
    else if (key === "try") onTry();
    else onTurnOn();
  };
  return (
    <section className="r2b-guide" aria-labelledby="r2b-guide-title">
      <h2 id="r2b-guide-title">{t("Setup guide")}</h2>
      <ol>
        {guideSteps(facts).map((s) => (
          <li key={s.key} data-done={s.done || undefined}>
            <span>{t(LABELS[s.key])}</span>
            <span className="r2b-state">{t(s.done ? "Done" : "To do")}</span>
            <button type="button" onClick={() => act(s.key)}>
              {t(s.done ? "Open" : "Go")}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Explain this flow": legacy sheet kept for non-editor callers. */
export function ExplainSheet({ draft, chosen, onClose }: { draft: Draft; chosen: ReadonlyMap<string, string>; onClose: () => void }) {
  const { t, language } = useLanguage();
  return (
    <Sheet title={t("Explain this flow")} onClose={onClose}>
      <p className="wk-sheet-text">{t("This is what the draft will do, in the order it happens. Nothing is sent from this page.")}</p>
      <div className="r2b-lines">
        {explainFlow(draft, language, asRecord(chosen)).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      <div className="wk-sheet-actions">
        <button type="button" className="wk-button blue" onClick={onClose}>
          {t("Got it")}
        </button>
      </div>
    </Sheet>
  );
}

/** Frame 22: Right-hand Explain this flow drawer with numbered step cards, Worth knowing callout, and Ask a follow up footer. */
export function ExplainDrawer({
  draft,
  chosen,
  readiness,
  liveVersion,
  isLive,
  onSelectStep,
  onAskFollowUp,
  onClose,
}: {
  draft: Draft;
  chosen: ReadonlyMap<string, string>;
  readiness: ReadinessReport | null;
  liveVersion?: number | null;
  isLive?: boolean;
  onSelectStep?: (stepId: string) => void;
  onAskFollowUp?: () => void;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const lines = stepLines(draft, language, asRecord(chosen));
  const tLabel = triggerLabel(draft.trigger.type, language);

  const blocker = readiness?.blockers[0];
  const delayStep = draft.steps.find((s) => s.type === "delay");
  const disabledStep = draft.steps.find((s) => s.disabled);

  const policyText = (id: string) => {
    const s = draft.steps.find((x) => x.id === id);
    const p = s && "onError" in s ? s.onError : undefined;
    if (p === "skip") return t("If it fails, the automation skips it and carries on.");
    if (p === "failed_edge") return t("If it fails, the automation takes the failed path.");
    return null;
  };

  return (
    <div className="e5-drawer">
      <div className="a7-drawer-head">
        <div className="a7-drawer-title">
          <p className="a7-drawer-kicker">{t("In plain words")}</p>
          <h2>{t("What this automation does")}</h2>
        </div>
        <button type="button" className="a7-icon-btn" aria-label={t("Close")} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      <div className="e5-drawer-body">
        <p className="e5-explain-lead">
          {lines.length > 0
            ? t("When {trigger}, kymavo runs {count} steps in order:", { trigger: tLabel, count: lines.length })
            : t("Starts when: {trigger}. Add a step to see what happens next.", { trigger: tLabel })}
        </p>

        {lines.length > 0 && (
          <ol className="e5-explain-list">
            {lines.map((l, i) => {
              const policy = policyText(l.id);
              const prefix =
                l.after === "failed"
                  ? `${t("If the step before fails")}: `
                  : l.after
                    ? `${t("After {branch}", { branch: t(l.after) })}: `
                    : "";
              return (
                <li key={l.id} className="e5-explain-item">
                  <span className="e5-explain-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="e5-explain-copy">
                    <span>
                      {prefix}
                      <strong>{l.label}</strong>
                      {l.where ? `. ${l.where}` : ""}
                    </span>
                    {policy && <span className="e5-explain-meta">{policy}</span>}
                    {l.note && (
                      <span className="e5-explain-meta">
                        {t("Note")}: &ldquo;{l.note}&rdquo;
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <div className="e5-callout" role="note">
          <h3 className="e5-callout-title">{t("Worth knowing")}</h3>
          {blocker ? (
            <>
              <p>{blocker.text}</p>
              {blocker.fix && (
                <a className="e5-share-link" href={blocker.fix}>
                  {t(blockerLinkLabel(blocker) ?? "Open Apps")}
                </a>
              )}
            </>
          ) : delayStep ? (
            <>
              <p>{t("A Delay step pauses the run until its wait finishes. Nothing is sent during the wait.")}</p>
              {onSelectStep && (
                <button type="button" className="e5-callout-link" onClick={() => onSelectStep(delayStep.id)}>
                  {t("Open the {step} step", { step: stepLabel(delayStep.type, language) })}
                </button>
              )}
            </>
          ) : disabledStep ? (
            <>
              <p>{t("Turned-off steps are skipped during runs until you turn them back on.")}</p>
              {onSelectStep && (
                <button type="button" className="e5-callout-link" onClick={() => onSelectStep(disabledStep.id)}>
                  {t("Open the {step} step", { step: stepLabel(disabledStep.type, language) })}
                </button>
              )}
            </>
          ) : (
            <p>{t("This is what the draft will do, in the order it happens. Nothing is sent from this page.")}</p>
          )}
        </div>
      </div>

      <div className="a7-drawer-foot">
        <p className="e5-drawer-foot-note">
          {isLive && liveVersion
            ? t("Explained from version {version}, the live one", { version: liveVersion })
            : t("Explained from your draft")}
        </p>
        {onAskFollowUp ? (
          <button type="button" onClick={onAskFollowUp}>
            {t("Ask a follow up")}
          </button>
        ) : (
          <button type="button" className="primary" onClick={onClose}>
            {t("Got it")}
          </button>
        )}
      </div>
    </div>
  );
}

const TEST_TEXT: Record<TestState, string> = {
  none: "No sample test yet.",
  stale: "Out of date: you changed the draft after the last sample test. Run it again.",
  running: "The sample test is running.",
  passed: "The last sample test passed.",
  failed: "The last sample test failed. Open the run to see why.",
};

function blockerLinkLabel(b: ReadinessBlocker): string | null {
  if (!b.fix) return null;
  if (b.kind === "knowledge") return "Open Knowledge";
  if (b.kind === "resource") return "Manage rooms and resources";
  if (b.kind === "operator") return "See plan and usage";
  if (b.kind === "connect") return "Open Apps";
  if (b.kind === "secret") return "Open Secrets";
  if (b.kind === "approver") return "Open Team";
  return null;
}

/** Sample test results in three separate groups: configuration checks, simulated steps and live connections. */
export function SampleTest({
  draft,
  apps,
  readiness,
  test,
  run,
  busy,
  onTry,
  onAddResource,
}: {
  draft: Draft;
  apps: AppNeed[];
  readiness: ReadinessReport | null;
  test: TestState;
  run: Run | null;
  busy: boolean;
  onTry: () => void;
  onAddResource?: (name: string) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const [example, setExample] = useState(false);
  const [resourceName, setResourceName] = useState("");
  const [addingResource, setAddingResource] = useState(false);
  const [resourceError, setResourceError] = useState("");
  const failing = example ? configProblems(withoutRecipient(draft), language) : [];
  const items = readiness ? [...readiness.blockers, ...readiness.warnings] : [];
  const needsResource = items.some((b) => b.kind === "resource");
  const createResource = async (e: FormEvent) => {
    e.preventDefault();
    const clean = resourceName.trim();
    if (!clean || !onAddResource || addingResource) return;
    setAddingResource(true);
    setResourceError("");
    try {
      await onAddResource(clean);
      setResourceName("");
    } catch (err) {
      setResourceError((err as Error).message);
    } finally {
      setAddingResource(false);
    }
  };
  return (
    <section className="r2b-sample" id="sample-checks" aria-labelledby="r2b-sample-title">
      <h2 id="r2b-sample-title">{t("Try a sample")}</h2>
      <p>{t(TEST_TEXT[test])}</p>
      <h3>{t("Configuration checks")}</h3>
      {!readiness ? (
        <p>{t("Checking readiness…")}</p>
      ) : items.length === 0 ? (
        <p>{t("Every step has what it needs.")}</p>
      ) : (
        <ul className="r2b-problems">
          {items.map((b) => {
            const linkLabel = blockerLinkLabel(b);
            return (
              <li key={b.id}>
                <span>{b.text}</span>
                {b.fix && linkLabel && (
                  <>
                    {" "}
                    <a href={b.fix}>{t(linkLabel)}</a>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {needsResource && onAddResource && (
        <form className="r2b-inline-resource" onSubmit={(e) => void createResource(e)}>
          <label htmlFor="r2b-resource-name">{t("Add a room or resource")}</label>
          <div className="r2b-inline-resource-row">
            <input
              id="r2b-resource-name"
              value={resourceName}
              onChange={(e) => setResourceName(e.target.value)}
              placeholder={t("e.g. Deluxe Room")}
              maxLength={100}
            />
            <button type="submit" disabled={addingResource || !resourceName.trim()}>
              {addingResource ? t("Adding...") : t("Add")}
            </button>
          </div>
          {resourceError && (
            <p role="alert" className="message error">
              {resourceError}
            </p>
          )}
        </form>
      )}
      <h3>{t("Simulated steps")}</h3>
      {test === "none" || !run ? (
        <p>{t("Nothing is sent. Run the sample to see each step's outcome.")}</p>
      ) : (
        <ul>
          {run.steps.map((s) => (
            <li key={s.id}>
              <span className={`badge ${s.state}`}>{s.state}</span> {s.stepId}
            </li>
          ))}
        </ul>
      )}
      <h3>{t("Live connections")}</h3>
      {apps.length === 0 ? (
        <p>{t("This draft needs no connected app.")}</p>
      ) : (
        <ul>
          {apps.map((a) => (
            <li key={a.provider}>
              {t(a.label)}: {t(a.connected ? "Connected" : "Not connected")}
            </li>
          ))}
        </ul>
      )}
      <div className="actions">
        <button type="button" onClick={onTry} disabled={busy || draft.steps.length === 0 || needsResource}>
          {t("Try a sample")}
        </button>
        <button type="button" aria-pressed={example} onClick={() => setExample(!example)}>
          {t("Show a failing example")}
        </button>
      </div>
      {example && (
        <div className="r2b-example">
          <p>{t("Example only: your draft with its first recipient removed. Your draft is not changed.")}</p>
          {failing.length === 0 ? (
            <p>{t("This draft has no recipient to remove.")}</p>
          ) : (
            <ul>
              {failing.map((p) => (
                <li key={p.message}>{p.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

type Primitive = string | number | boolean;

function flatSampleObject(raw: string): Record<string, Primitive> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0 || entries.length > 12) return null;
    if (!entries.every(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")) return null;
    return parsed as Record<string, Primitive>;
  } catch {
    return null;
  }
}

function formatSampleKey(k: string): string {
  const spaced = k.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Frame 21: Right-hand Test run drawer with version switch, editable sample data, Apps & Each step settings, live RunResult, and pinned footer. */
export function TestRunDrawer({
  draft,
  liveDraft,
  liveVersion,
  apps,
  readiness,
  payload,
  onPayloadChange,
  onResetSample,
  fromRun,
  mode,
  onModeChange,
  choices,
  onChoicesChange,
  run,
  lastProblemRun,
  test,
  busy,
  onStartTest,
  onAddResource,
  onClose,
}: {
  draft: Draft;
  liveDraft?: Draft | null;
  liveVersion?: number | null;
  apps: AppNeed[];
  readiness: ReadinessReport | null;
  payload: string;
  onPayloadChange: (next: string) => void;
  onResetSample: (trigger: Trigger) => void;
  fromRun?: string | null;
  mode: "mock" | "ai" | "live";
  onModeChange: (next: "mock" | "ai" | "live") => void;
  choices: Record<string, string>;
  onChoicesChange: (next: Record<string, string>) => void;
  run: Run | null;
  lastProblemRun?: { id: string; createdAt: string } | null;
  test: TestState;
  busy: boolean;
  onStartTest: (targetDraft: Draft) => void;
  onAddResource?: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const [versionTab, setVersionTab] = useState<"draft" | "live">("draft");
  const [rawJson, setRawJson] = useState(() => Boolean(fromRun));
  const [example, setExample] = useState(false);
  const [customOutcomes, setCustomOutcomes] = useState(() => Object.values(choices).some(Boolean));
  const [resourceName, setResourceName] = useState("");
  const [addingResource, setAddingResource] = useState(false);
  const [resourceError, setResourceError] = useState("");

  const hasLive = liveVersion != null && liveDraft != null;
  const activeTab = hasLive && versionTab === "live" ? "live" : "draft";
  const activeDraft = activeTab === "live" && liveDraft ? liveDraft : draft;

  const flatObj = flatSampleObject(payload);
  const showTable = !rawJson && flatObj !== null;
  const items = readiness ? [...readiness.blockers, ...readiness.warnings] : [];
  const needsResource = items.some((b) => b.kind === "resource");
  const failing = example ? configProblems(withoutRecipient(activeDraft), language) : [];

  const stepOptions = (s: Step): [string, string][] => [
    ...(s.type === "ai" && s.config.task === "classify"
      ? Object.keys(s.config.labels ?? {}).map((l): [string, string] => [JSON.stringify({ label: l }), t("label {label}", { label: l })])
      : []),
    ...(s.type === "approval"
      ? ["approved", "rejected", "timeout"].map((d): [string, string] => [JSON.stringify({ decision: d }), t(d)])
      : []),
    ...(OUTSIDE_STEPS.has(s.type)
      ? (["retryable", "permanent"] as const).map((f): [string, string] => [JSON.stringify({ fail: f }), t("fail ({kind})", { kind: t(f) })])
      : []),
  ];
  const choosable = activeDraft.steps.filter((s) => stepOptions(s).length > 0);
  const showCustomRows = mode !== "live" && choosable.length > 0 && (customOutcomes || Object.values(choices).some(Boolean));

  const updateField = (key: string, nextVal: string) => {
    if (!flatObj) return;
    const prev = flatObj[key];
    let parsedVal: Primitive = nextVal;
    if (typeof prev === "number" && nextVal.trim() !== "" && Number.isFinite(Number(nextVal))) {
      parsedVal = Number(nextVal);
    } else if (typeof prev === "boolean" && (nextVal === "true" || nextVal === "false")) {
      parsedVal = nextVal === "true";
    }
    onPayloadChange(JSON.stringify({ ...flatObj, [key]: parsedVal }, null, 2));
  };

  const createResource = async (e: FormEvent) => {
    e.preventDefault();
    const clean = resourceName.trim();
    if (!clean || !onAddResource || addingResource) return;
    setAddingResource(true);
    setResourceError("");
    try {
      await onAddResource(clean);
      setResourceName("");
    } catch (err) {
      setResourceError((err as Error).message);
    } finally {
      setAddingResource(false);
    }
  };

  return (
    <div className="e5-drawer">
      <div className="a7-drawer-head">
        <div className="a7-drawer-title">
          <p className="a7-drawer-kicker">{t("Try the whole automation")}</p>
          <h2>{t("Test run")}</h2>
        </div>
        <button type="button" className="a7-icon-btn" aria-label={t("Close")} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      <div className="e5-drawer-body">
        {hasLive && (
          <div>
            <p className="e5-section-title" id="e5-version-switch">
              {t("Which version")}
            </p>
            <div className="e5-seg" role="group" aria-labelledby="e5-version-switch">
              <button type="button" aria-pressed={activeTab === "draft"} onClick={() => setVersionTab("draft")}>
                {t("Your draft")}
              </button>
              <button type="button" aria-pressed={activeTab === "live"} onClick={() => setVersionTab("live")}>
                {t("Live version {version}", { version: liveVersion })}
              </button>
            </div>
          </div>
        )}

        <div className="e5-section-head">
          <span className="e5-section-title">{t("Sample data")}</span>
          <div className="e5-sample-actions">
            {flatObj && (
              <button type="button" className="a7-sm" onClick={() => setRawJson((v) => !v)}>
                {t(showTable ? "Edit JSON" : "Show fields")}
              </button>
            )}
            <button type="button" className="a7-sm" onClick={() => onResetSample(activeDraft.trigger)}>
              {t("Try another sample")}
            </button>
          </div>
        </div>

        {fromRun && (
          <p className="e5-from-pill" role="status">
            {t("Sample data from request {reference}. Values hidden as [secret] stay hidden.", { reference: fromRun })}
          </p>
        )}

        <div className="e5-sample-card">
          {showTable ? (
            <div className="e5-sample-rows">
              {Object.entries(flatObj).map(([k, v]) => (
                <div key={k} className="e5-sample-row">
                  <label className="e5-sample-key" htmlFor={`e5-sample-${k}`}>
                    {formatSampleKey(k)}
                  </label>
                  <input
                    id={`e5-sample-${k}`}
                    className="e5-sample-input"
                    value={String(v)}
                    onChange={(e) => updateField(k, e.target.value)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="e5-sample-json">
              <label className="e5-sr-only" htmlFor="payload">
                {t("Sample trigger data (JSON)")}
              </label>
              <textarea
                id="payload"
                rows={5}
                value={payload}
                onChange={(e) => onPayloadChange(e.target.value)}
                spellCheck={false}
              />
            </div>
          )}
        </div>

        <div>
          <button
            type="button"
            className="a7-sm"
            aria-pressed={example}
            onClick={() => setExample(!example)}
          >
            {t("Show a failing example instead")}
          </button>
          {example && (
            <div className="r2b-example" style={{ marginTop: 8 }}>
              <p>{t("Example only: your draft with its first recipient removed. Your draft is not changed.")}</p>
              {failing.length === 0 ? (
                <p>{t("This draft has no recipient to remove.")}</p>
              ) : (
                <ul>
                  {failing.map((p) => (
                    <li key={p.message}>{p.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="e5-apps-card">
          <div className="a7-row">
            <label htmlFor="test-mode">{t("Apps")}</label>
            <select
              id="test-mode"
              aria-label={t("Test calls")}
              className="a7-pill"
              value={mode}
              onChange={(e) => onModeChange(e.target.value as "mock" | "ai" | "live")}
            >
              <option value="mock">{t("Faked, nothing is sent")}</option>
              <option value="ai">{t("Real AI only")}</option>
              <option value="live">{t("Send for real")}</option>
            </select>
          </div>
          {apps.length > 0 ? (
            <div className="e5-apps-sub" aria-label={t("Live connections")}>
              {apps.map((a) => (
                <span key={a.provider} className="e5-app-chip" data-missing={!a.connected || undefined}>
                  {t(a.label)}: {t(a.connected ? "Connected" : "Not connected")}
                </span>
              ))}
              {apps.some((a) => !a.connected) && <a href="#/apps">{t("Open Apps")}</a>}
            </div>
          ) : (
            <div className="e5-apps-sub">
              <span className="muted">{t("This draft needs no connected app.")}</span>
            </div>
          )}
          <div className="a7-row" style={{ borderTop: "1px solid var(--border-soft)" }}>
            <label htmlFor="each-step-mode">{t("Each step")}</label>
            <select
              id="each-step-mode"
              className="a7-pill"
              disabled={mode === "live" || choosable.length === 0}
              value={showCustomRows ? "custom" : "succeeds"}
              onChange={(e) => {
                if (e.target.value === "succeeds") {
                  setCustomOutcomes(false);
                  onChoicesChange({});
                } else {
                  setCustomOutcomes(true);
                }
              }}
            >
              <option value="succeeds">{t("Succeeds")}</option>
              {choosable.length > 0 && <option value="custom">{t("Choose per step")}</option>}
            </select>
          </div>
          {showCustomRows && (
            <div className="e5-choices-wrap">
              {choosable.map((s) => (
                <div className="e5-choice-row" key={s.id}>
                  <label htmlFor={`choice-${s.id}`}>{stepLabel(s.type, language)} ({s.id})</label>
                  <select
                    id={`choice-${s.id}`}
                    className="a7-pill"
                    value={choices[s.id] ?? ""}
                    onChange={(e) => onChoicesChange({ ...choices, [s.id]: e.target.value })}
                  >
                    <option value="">
                      {t(s.type === "approval" ? "approved (default)" : s.type === "ai" ? "model or mock (default)" : "succeeds (default)")}
                    </option>
                    {stepOptions(s).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="message error" role="alert">
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {items.map((b) => {
                const linkLabel = blockerLinkLabel(b);
                return (
                  <li key={b.id}>
                    {b.text}
                    {b.fix && linkLabel && (
                      <>
                        {" "}
                        <a href={b.fix}>{t(linkLabel)}</a>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {needsResource && onAddResource && (
          <form className="r2b-inline-resource" onSubmit={(e) => void createResource(e)}>
            <label htmlFor="r2b-resource-name">{t("Add a room or resource")}</label>
            <div className="r2b-inline-resource-row">
              <input
                id="r2b-resource-name"
                value={resourceName}
                onChange={(e) => setResourceName(e.target.value)}
                placeholder={t("e.g. Deluxe Room")}
                maxLength={100}
              />
              <button type="submit" disabled={addingResource || !resourceName.trim()}>
                {addingResource ? t("Adding...") : t("Add")}
              </button>
            </div>
            {resourceError && (
              <p role="alert" className="message error">
                {resourceError}
              </p>
            )}
          </form>
        )}

        {lastProblemRun && !run && (
          <div className="e5-problem-card">
            <i className="e5-problem-dot" aria-hidden="true" />
            <span>
              {t("Last real run had a problem, {when}", {
                when: ago(lastProblemRun.createdAt, Date.now(), language),
              })}
            </span>
            <a className="e5-problem-link" href={`#/runs/${lastProblemRun.id}`}>
              {t("Full log")}
            </a>
          </div>
        )}

        {run && (
          <section className="a7-test" aria-labelledby="run-heading">
            <h3 id="run-heading">{t("Run")}</h3>
            <p className="muted" style={{ margin: "4px 0 8px" }}>
              {t(TEST_TEXT[test])}
            </p>
            <RunResult run={run} />
            <p style={{ marginTop: 8 }}>
              <a href={`#/runs/${run.id}`}>{t("Open this run in the run history")}</a>
            </p>
          </section>
        )}
      </div>

      <div className="a7-drawer-foot">
        <p className="e5-drawer-foot-note">{t("Results show on each step as it runs.")}</p>
        <button
          type="button"
          className="primary a7-play"
          onClick={() => onStartTest(activeDraft)}
          disabled={busy || activeDraft.steps.length === 0 || needsResource}
        >
          <PlayIcon />
          {t("Start test run")}
        </button>
      </div>
    </div>
  );
}

const PAYMENT: Record<NonNullable<ReturnType<typeof paymentMode>>, string> = {
  manual: "Manual QR Ph transfer, checked by a reviewer",
  checkout: "GCash checkout through PayMongo",
  later: "Pay later, with the balance outstanding",
};

/** O4: The Turn on / Publish confirmation dialog with WHAT CHANGES card, test-run badge, readiness issues, and Confirm / Cancel buttons. */
export function TurnOnSheet({
  draft,
  liveDraft,
  liveVersion,
  latestVersion,
  apps,
  chosen,
  test,
  readiness,
  onConfirm,
  onClose,
}: {
  draft: Draft;
  liveDraft?: Draft | null;
  liveVersion?: number | null;
  latestVersion?: number | null;
  apps: AppNeed[];
  chosen: ReadonlyMap<string, string>;
  test: TestState;
  readiness: ReadinessReport | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const mode = paymentMode(draft);
  const items = readiness ? [...readiness.blockers, ...readiness.warnings] : [];
  const blocked = !readiness || !readiness.ready;
  const lines = stepLines(draft, language, asRecord(chosen));
  const changes = liveDraft ? jsonDiff(liveDraft, draft) : [];
  const nextVersion = (latestVersion ?? liveVersion ?? 0) + 1;

  const stepForPath = (path: string): Step | undefined => {
    const m = /^steps\[([^\]]+)\]/.exec(path);
    if (!m) return undefined;
    return draft.steps.find((s) => s.id === m[1]) ?? liveDraft?.steps.find((s) => s.id === m[1]);
  };

  return (
    <Sheet title={t("Turn on this automation")} className="e5-turnon-sheet" onClose={onClose}>
      <p className="e5-turnon-sub">
        {blocked
          ? t("Fix the blocking checks above before turning this automation on.")
          : liveVersion
            ? t("New runs will use these steps (version {next}). Version {live} stays in Versions, so you can go back to it.", {
                next: nextVersion,
                live: liveVersion,
              })
            : t("Turning on replaces the live version at once.")}
      </p>

      <div className="e5-changes-card">
        <div className="e5-changes-head">{t("WHAT CHANGES")}</div>
        {liveDraft && changes.length > 0 ? (
          <ul className="e5-changes-list">
            {changes.map((c, idx) => {
              const d = describeChange(c, liveDraft, draft, language);
              const matchedStep = stepForPath(c.path);
              const mark = matchedStep ? stepEntry(matchedStep.type).mark : triggerEntry(draft.trigger.type).mark;
              const name = matchedStep
                ? markText(stepEntry(matchedStep.type), language)
                : markText(triggerEntry(draft.trigger.type), language);
              const detail =
                c.kind === "added"
                  ? d.afterText || t("Added")
                  : c.kind === "removed"
                    ? d.beforeText || t("Removed")
                    : d.beforeText && d.afterText
                      ? `${d.beforeText} -> ${d.afterText}`
                      : t("Changed");
              return (
                <li key={`${c.path}-${idx}`} className="e5-changes-row">
                  <span className="e5-changes-icon" aria-hidden="true">
                    <AppMark decorative mark={mark} name={name} size={20} />
                  </span>
                  <div className="e5-changes-copy">
                    <span className="e5-changes-title">{d.headline}</span>
                    <span className="e5-changes-detail">{detail}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <>
            <h3 className="e5-sr-only">{t("Who gets what")}</h3>
            <ul className="e5-changes-list">
              {lines.map((l) => {
                const s = draft.steps.find((x) => x.id === l.id);
                const entry = s ? stepEntry(s.type) : null;
                return (
                  <li key={l.id} className="e5-changes-row">
                    {entry && (
                      <span className="e5-changes-icon" aria-hidden="true">
                        <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={20} />
                      </span>
                    )}
                    <div className="e5-changes-copy">
                      <span className="e5-changes-title">{l.label}</span>
                      <span className="e5-changes-detail">{l.where}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      <div className="e5-test-badge" data-state={test}>
        <span aria-hidden="true">{test === "passed" ? "✓" : test === "failed" ? "!" : "•"}</span>
        <span>{test === "passed" ? t("Tested") : test === "none" ? t("Not tested yet") : t(TEST_TEXT[test])}</span>
      </div>

      {(mode || apps.some((a) => !a.connected)) && (
        <div className="e5-turnon-meta">
          {mode && <p>{t(PAYMENT[mode])}</p>}
          {apps
            .filter((a) => !a.connected)
            .map((a) => (
              <p key={a.provider}>
                {t(a.label)}: {t("Not connected")}
              </p>
            ))}
        </div>
      )}

      {items.length > 0 && (
        <div className="message error" role="alert" style={{ marginTop: 12 }}>
          <p>{t("{count} configuration checks still fail.", { count: items.length })}</p>
          <ul>
            {items.map((b) => {
              const linkLabel = blockerLinkLabel(b);
              return (
                <li key={b.id}>
                  {b.text}
                  {b.fix && linkLabel && (
                    <>
                      {" "}
                      <a href={b.fix}>{t(linkLabel)}</a>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="e5-turnon-actions">
        <button type="button" className="wk-button" onClick={onClose}>
          {t("Cancel")}
        </button>
        <button type="button" className="wk-button blue" disabled={blocked} onClick={onConfirm}>
          {t("Turn on")}
        </button>
      </div>
    </Sheet>
  );
}
