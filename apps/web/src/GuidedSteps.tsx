import { useState, type FormEvent, type ReactNode } from "react";
import {
  destination,
  explainFlow,
  markText,
  stepEntry,
  stepLabel,
  triggerEntry,
  type CatalogEntry,
  type ReadinessReport,
  type WorkflowDefinition,
} from "@daloy/engine";
import type { Run } from "./api";
import { AppMark } from "./AppMark";
import { FormEmbed } from "./FormEmbed";
import { Text, useLanguage } from "./Language";
import type { Language } from "./lib/locale";
import { ShimmerText, SpringReveal } from "./motion-brew";

/** What a step's live check says. "idle" shows nothing; "warn" is advice, not a failure. */
export type StepCheck = { state: "idle" | "busy" | "ok" | "warn" | "error"; text?: string };

/** A numbered list of setup steps. Each step has one action and an optional live result under it. */
export function GuidedSteps({ children }: { children: ReactNode }) {
  return <ol className="guided-steps">{children}</ol>;
}

export function GuidedStep({ title, check, children }: { title: string; check?: StepCheck; children?: ReactNode }) {
  const { t } = useLanguage();
  const shown = check && check.state !== "idle" ? check : null;
  return (
    <li className="guided-step">
      <h4>{t(title)}</h4>
      {children}
      {shown && (
        <p role={shown.state === "error" ? "alert" : "status"} className={`step-check ${shown.state}${shown.state === "error" ? " message error" : ""}`}>
          {shown.state === "busy" ? <ShimmerText text={t("Checking…")} as="span" /> : shown.text}
        </p>
      )}
    </li>
  );
}

export type ConnectionInfo = {
  provider: string;
  status: string;
  account?: string;
  destination?: Record<string, string> | null;
};

export type EmailSettingsInfo = {
  sender: { status: string; address?: string } | null;
  installationAllowed?: boolean;
};

export type RequiredApp = {
  key: string;
  provider: string;
  mark: string;
  name: string;
  description: string;
};

export function requiredAppsForDefinition(def: WorkflowDefinition, language: Language): RequiredApp[] {
  const entries = [triggerEntry(def.trigger.type), ...def.steps.map((s) => stepEntry(s.type))];
  const seen = new Set<string>();
  const out: RequiredApp[] = [];
  for (const e of entries) {
    const key = e.provider ?? (e.mark === "lalamove" ? "lalamove" : null);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      provider: key,
      mark: e.mark,
      name: markText(e, language),
      description: e.description[language],
    });
  }
  return out;
}

function headerMarksForDefinition(def: WorkflowDefinition): CatalogEntry[] {
  const trig = triggerEntry(def.trigger.type);
  const stepApps = def.steps.map((s) => stepEntry(s.type)).filter((e) => e.app !== null);
  const raw = trig.app !== null ? [trig, ...stepApps] : def.trigger.type !== "manual" && stepApps.length > 0 ? [trig, ...stepApps] : stepApps.length > 0 ? stepApps : [trig];
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const e of raw) {
    if (seen.has(e.mark)) continue;
    seen.add(e.mark);
    out.push(e);
    if (out.length >= 4) break;
  }
  return out;
}

export function WorkflowAppMarks({ definition }: { definition: WorkflowDefinition }) {
  const { language } = useLanguage();
  const marks = headerMarksForDefinition(definition);
  if (marks.length === 0) return null;
  return (
    <div className="dc-app-row">
      {marks.map((entry, i) => (
        <span key={entry.mark} className="dc-app-item">
          {i > 0 && <span className="dc-app-arrow" aria-hidden="true">→</span>}
          <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={22} />
        </span>
      ))}
    </div>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </svg>
  );
}

export type ChecklistStepDef = {
  id: string;
  title: string;
  upcomingSubtitle: string;
  completedSummary?: string;
  onEdit?: () => void;
  body?: ReactNode;
};

export function renderChecklistRail(
  steps: ChecklistStepDef[],
  activeIndex: number,
  t: (s: string, vars?: Record<string, string | number>) => string,
) {
  return (
    <ol className="dc-rail">
      {steps.map((s, i) => {
        const state = i < activeIndex ? "complete" : i === activeIndex ? "current" : "upcoming";
        return (
          <li key={s.id} className="dc-step" data-state={state} aria-current={state === "current" ? "step" : undefined}>
            <div className="dc-marker-col" aria-hidden="true">
              <span className="dc-marker">{state === "complete" ? <CheckIcon /> : i + 1}</span>
              <span className="dc-line" />
            </div>
            <div className="dc-step-content">
              {state === "complete" ? (
                <div className="dc-step-row">
                  <div className="dc-step-meta" onClick={s.onEdit}>
                    <strong className="dc-step-title">{t(s.title)}</strong>
                    {s.completedSummary && <span className="dc-step-summary">{s.completedSummary}</span>}
                  </div>
                  {s.onEdit && (
                    <button type="button" className="dc-edit-btn" onClick={s.onEdit}>
                      {t("Edit")}
                    </button>
                  )}
                </div>
              ) : state === "current" ? (
                <SpringReveal open={true} className="dc-step-active">
                  <h2 className="dc-step-heading">{t(s.title)}</h2>
                  {s.body}
                </SpringReveal>
              ) : (
                <div className="dc-step-upcoming">
                  <strong className="dc-step-title">{t(s.title)}</strong>
                  <span className="dc-step-summary">{t(s.upcomingSubtitle)}</span>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Centered 4-step vertical setup checklist shell (Doop frames 01 to 05). */
export function SetupChecklistShell({
  workflowId,
  title,
  subtitle,
  definition,
  saveStatus,
  onCancelEdit,
  steps,
  activeIndex,
  onSubmit,
}: {
  workflowId: string;
  title: string;
  subtitle: string;
  definition: WorkflowDefinition;
  saveStatus: string;
  onCancelEdit?: () => void;
  steps: ChecklistStepDef[];
  activeIndex: number;
  onSubmit: (e: FormEvent) => void;
}) {
  const { t } = useLanguage();
  return (
    <main className="page ops gp gp-checklist motion-page">
      <header className="dc-topbar">
        <div className="dc-topbar-right">
          <span className="dc-save-status" role="status">{saveStatus}</span>
          {onCancelEdit && (
            <button type="button" className="ops-button" onClick={onCancelEdit}>
              {t("Back to status")}
            </button>
          )}
          <a className="ops-button dc-edit-steps" href={`#/w/${workflowId}`}>
            {t("Edit steps")}
          </a>
        </div>
      </header>
      <div className="dc-container">
        <div className="dc-hero">
          <WorkflowAppMarks definition={definition} />
          <h1>{title}</h1>
          <p className="dc-subtitle">{subtitle}</p>
        </div>
        <form className="dc-form" onSubmit={onSubmit}>
          {renderChecklistRail(steps, activeIndex, t)}
        </form>
      </div>
    </main>
  );
}

function resolveAppStatus(
  app: RequiredApp,
  readiness: ReadinessReport | null,
  connections: ConnectionInfo[] | null,
  emailInfo: EmailSettingsInfo | null,
  t: (s: string, vars?: Record<string, string | number>) => string,
) {
  const blocker = readiness?.blockers.find((b) => b.kind === "connect" && b.app === app.provider);
  const conn = connections?.find((c) => c.provider === app.provider);
  const dest = conn?.destination;
  const destLabel = dest?.title || dest?.channelName || dest?.chatTitle || dest?.tableName || dest?.listName || dest?.databaseTitle;
  const defaultHref = blocker?.fix ?? `#/apps?app=${app.provider}`;

  if (app.provider === "gmail") {
    if (emailInfo?.sender?.status === "active") {
      return {
        connected: true,
        needsReconnect: false,
        detailText: emailInfo.sender.address ? t("Connected as {account}", { account: emailInfo.sender.address }) : t("Connected"),
        statusText: t("Connected"),
        actionLabel: t("Change"),
        actionHref: defaultHref,
      };
    }
    if (emailInfo?.installationAllowed && !blocker) {
      return {
        connected: true,
        needsReconnect: false,
        detailText: t("Using installation mail server"),
        statusText: t("Ready"),
        actionLabel: t("Setup"),
        actionHref: defaultHref,
      };
    }
    const needsReconnect = emailInfo?.sender?.status === "failed";
    return {
      connected: false,
      needsReconnect,
      detailText: blocker?.text ?? app.description,
      statusText: t(needsReconnect ? "Needs reconnecting" : "Not connected"),
      actionLabel: t("Connect"),
      actionHref: defaultHref,
    };
  }

  if (conn?.status === "active" && !blocker) {
    return {
      connected: true,
      needsReconnect: false,
      detailText: destLabel || (conn.account ? t("Connected as {account}", { account: conn.account }) : t("Connected")),
      statusText: t("Connected"),
      actionLabel: t("Change"),
      actionHref: defaultHref,
    };
  }

  if (app.provider === "unisms") {
    if (readiness && !blocker) {
      return {
        connected: true,
        needsReconnect: false,
        detailText: t("Ready"),
        statusText: t("Connected"),
        actionLabel: t("Setup"),
        actionHref: "#/settings",
      };
    }
    return {
      connected: false,
      needsReconnect: false,
      detailText: blocker?.text ?? app.description,
      statusText: t("Not connected"),
      actionLabel: t("Setup"),
      actionHref: blocker?.fix ?? "#/settings",
    };
  }

  const needsReconnect = conn?.status === "failed";
  return {
    connected: false,
    needsReconnect,
    detailText: blocker?.text ?? app.description,
    statusText: t(needsReconnect ? "Needs reconnecting" : "Not connected"),
    actionLabel: t("Connect"),
    actionHref: defaultHref,
  };
}

/** Step 2 body: bordered app connection rows, readiness checks, and inline resource creation. */
export function ConnectStepPanel({
  definition,
  readiness,
  connections,
  emailInfo,
  resourceName,
  onResourceNameChange,
  addingResource,
  onAddResource,
  onRefresh,
  busy,
  error,
  onFinishLater,
  extraContent,
}: {
  definition: WorkflowDefinition;
  readiness: ReadinessReport | null;
  connections: ConnectionInfo[] | null;
  emailInfo: EmailSettingsInfo | null;
  resourceName?: string;
  onResourceNameChange?: (value: string) => void;
  addingResource?: boolean;
  onAddResource?: () => void;
  onRefresh: () => void;
  busy: boolean;
  error: string;
  onFinishLater: () => void;
  extraContent?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const apps = requiredAppsForDefinition(definition, language);
  const nonConnectIssues = readiness ? [...readiness.blockers.filter((b) => b.kind !== "connect"), ...readiness.warnings] : [];
  const needsResource = readiness?.blockers.some((b) => b.kind === "resource") ?? false;

  return (
    <>
      <p className="gp-lead"><Text>kymavo checks your connected apps, rooms, and Knowledge before turning this on.</Text></p>
      {apps.length > 0 && (
        <div className="dc-conn-list">
          {apps.map((app) => {
            const { connected, needsReconnect, detailText, statusText, actionLabel, actionHref } = resolveAppStatus(
              app,
              readiness,
              connections,
              emailInfo,
              t,
            );

            return (
              <div key={app.key} className="dc-conn-row" data-connected={connected ? "true" : "false"}>
                <AppMark decorative mark={app.mark} name={app.name} size={32} />
                <div className="dc-conn-info">
                  <strong className="dc-conn-name">{app.name}</strong>
                  <span className={`dc-conn-detail${connected ? " ok" : ""}`}>{detailText}</span>
                </div>
                <div className="dc-conn-right">
                  <span className={`gp-tag ${connected ? "ok" : needsReconnect ? "bad" : ""}`}>{statusText}</span>
                  <a className={`ops-button ${connected ? "" : "blue"}`} href={actionHref}>
                    {actionLabel}
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!readiness && <p className="gp-hint" role="status"><ShimmerText text={t("Checking readiness…")} as="span" /></p>}

      {readiness && apps.length === 0 && readiness.ready && readiness.warnings.length === 0 && (
        <p className="gp-callout"><Text>Everything required is ready.</Text></p>
      )}

      {nonConnectIssues.length > 0 && (
        <ul className="r2b-problems">
          {nonConnectIssues.map((b) => (
            <li key={b.id}>
              <span>{b.text}</span>
              {b.fix && (
                <>
                  {" "}
                  <a href={b.fix}>
                    {t(b.kind === "resource" ? "Manage rooms and resources" : b.kind === "knowledge" ? "Open Knowledge" : b.kind === "operator" ? "See plan and usage" : "Open setup")}
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {needsResource && onResourceNameChange && onAddResource && (
        <div className="r2b-inline-resource">
          <label htmlFor="wiz-resource">{t("Add a room or resource")}</label>
          <div className="r2b-inline-resource-row">
            <input
              id="wiz-resource"
              value={resourceName ?? ""}
              onChange={(e) => onResourceNameChange(e.target.value)}
              placeholder={t("e.g. Deluxe Room")}
              maxLength={100}
            />
            <button type="button" disabled={addingResource || !(resourceName ?? "").trim()} onClick={onAddResource}>
              {addingResource ? t("Adding...") : t("Add")}
            </button>
          </div>
        </div>
      )}

      {extraContent}

      <div className="gp-actions">
        <button type="button" className="ops-button" onClick={onRefresh}>
          <Text>Refresh checks</Text>
        </button>
      </div>

      <p role="alert" className="gp-error" hidden={!error}>{error}</p>

      <div className="dc-step-actions">
        <button type="submit" className="ops-button blue" disabled={busy}>
          {busy ? t("Saving…") : t("Continue")}
        </button>
        <button type="button" className="dc-quiet-btn" disabled={busy} onClick={onFinishLater}>
          {t("Finish later")}
        </button>
      </div>
    </>
  );
}

/** Step 3 body: sample trigger data card, Run test button, step-by-step pass preview, Continue and Skip test. */
export function TestStepPanel({
  definition,
  samplePayload,
  testRun,
  onRunTest,
  onSkipTest,
  onFinishLater,
  busy,
  error,
  extraContent,
}: {
  definition: WorkflowDefinition;
  samplePayload: Record<string, unknown>;
  testRun: Run | null;
  onRunTest: () => void;
  onSkipTest: () => void;
  onFinishLater: () => void;
  busy: boolean;
  error: string;
  extraContent?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const entries = Object.entries(samplePayload).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0));

  return (
    <>
      <p className="gp-lead"><Text>Run a safe sample test. No real emails, messages, or payments go out.</Text></p>

      <div className="dc-sample-card">
        <p className="dc-summary-eyebrow">{t("Sample trigger data")}</p>
        {entries.length === 0 ? (
          <p className="gp-hint">{t("No sample trigger fields needed.")}</p>
        ) : (
          <dl className="dc-sample-dl">
            {entries.map(([k, v]) => (
              <div key={k} className="dc-sample-row">
                <dt>{k}</dt>
                <dd>{typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {definition.steps.length === 0 ? (
        <p className="gp-hint"><Text>Add steps in Edit steps first to run a sample test.</Text></p>
      ) : (
        <div className="gp-actions">
          <button type="button" className="ops-button" disabled={busy} onClick={onRunTest}>
            {testRun ? t("Run the test again") : t("Run test")}
          </button>
        </div>
      )}

      {testRun && (
        <div className="dc-test-results">
          <p
            role="status"
            className={`dc-test-status ${testRun.state === "succeeded" ? "ok" : testRun.state === "failed" || testRun.state === "cancelled" ? "bad" : ""}`}
          >
            {testRun.state === "succeeded"
              ? t("Test passed with sample data. Nothing real was sent or saved.")
              : testRun.state === "failed" || testRun.state === "cancelled"
                ? testRun.error || t("Sample test stopped with an error.")
                : t("Running sample test…")}
          </p>
          <ul className="dc-test-list">
            {definition.steps.map((s) => {
              const stepRun = testRun.steps.find((sr) => sr.stepId === s.id);
              const entry = stepEntry(s.type);
              const state = stepRun?.state ?? "pending";
              const detail = destination(s, { language, trigger: definition.trigger, steps: definition.steps });
              return (
                <li key={s.id} className="dc-test-item">
                  <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={24} />
                  <div className="dc-test-item-body">
                    <strong>{stepLabel(s.type, language)}</strong>
                    {detail && <span>{detail}</span>}
                  </div>
                  <span className={`gp-tag ${state === "succeeded" ? "ok" : state === "failed" ? "bad" : ""}`}>
                    {t(state)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {extraContent}

      <p role="alert" className="gp-error" hidden={!error}>{error}</p>

      <div className="dc-step-actions">
        <button type="submit" className="ops-button blue" disabled={busy}>
          {busy ? t("Saving…") : t("Continue")}
        </button>
        <button type="button" className="ops-button" disabled={busy} onClick={onSkipTest}>
          {t("Skip test")}
        </button>
        <button type="button" className="dc-quiet-btn" disabled={busy} onClick={onFinishLater}>
          {t("Finish later")}
        </button>
      </div>
    </>
  );
}

/** Step 4 body: WHAT HAPPENS ONCE IT IS ON summary card, shareable link/embed info, blockers, and Turn on button. */
export function TurnOnStepPanel({
  definition,
  readiness,
  testPassed,
  testSkipped,
  formLink,
  webhookLink,
  turnOnBlocked,
  busy,
  error,
  onFinishLater,
  extraContent,
}: {
  definition: WorkflowDefinition;
  readiness: ReadinessReport | null;
  testPassed: boolean;
  testSkipped: boolean;
  formLink: string | null;
  webhookLink: string | null;
  turnOnBlocked: boolean;
  busy: boolean;
  error: string;
  onFinishLater: () => void;
  extraContent?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const [copied, setCopied] = useState("");
  const flowLines = explainFlow(definition, language);

  const copyLink = (link: string, message: string) => {
    void navigator.clipboard.writeText(link).then(
      () => setCopied(message),
      () => setCopied(link),
    );
  };

  return (
    <>
      <div className="dc-summary-card">
        <p className="dc-summary-eyebrow">{t("What happens once it is on")}</p>
        <ul className="dc-flow-list">
          {flowLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>

      <ul className="dc-checks">
        <li data-ok={readiness?.ready ? "true" : "false"}>
          <span className={`dc-check-dot ${readiness?.ready ? "ok" : ""}`} aria-hidden="true">
            <CheckIcon />
          </span>
          <span>
            {readiness?.ready ? t("All required apps and settings are ready") : t("Check required connections before turning on")}
          </span>
        </li>
        <li data-ok={testPassed ? "true" : "false"}>
          <span className={`dc-check-dot ${testPassed ? "ok" : ""}`} aria-hidden="true">
            <CheckIcon />
          </span>
          <span>
            {testPassed ? t("The sample test passed") : testSkipped ? t("Sample test skipped") : t("Sample test not run yet")}
          </span>
        </li>
        <li data-ok="true">
          <span className="dc-check-dot ok" aria-hidden="true">
            <CheckIcon />
          </span>
          <span>{t("You can pause it anytime from Automations")}</span>
        </li>
      </ul>

      {formLink && (
        <section className="dc-share-card" aria-label={t("Share link")}>
          <p className="dc-summary-eyebrow">{t("Share link")}</p>
          <p className="gp-hint"><code>{formLink}</code></p>
          {copied && <p role="status" className="gp-hint">{copied}</p>}
          <div className="gp-actions">
            <button type="button" className="ops-button" onClick={() => copyLink(formLink, t("Form link copied."))}>
              {t("Copy form link")}
            </button>
            <FormEmbed link={formLink} />
            <a className="ops-button" href={formLink} target="_blank" rel="noreferrer">
              {t("Open form")}
            </a>
          </div>
        </section>
      )}

      {!formLink && webhookLink && (
        <section className="dc-share-card" aria-label={t("Webhook URL")}>
          <p className="dc-summary-eyebrow">{t("Webhook URL")}</p>
          <p className="gp-hint"><code>{webhookLink}</code></p>
          {copied && <p role="status" className="gp-hint">{copied}</p>}
          <div className="gp-actions">
            <button type="button" className="ops-button" onClick={() => copyLink(webhookLink, t("Webhook link copied."))}>
              {t("Copy webhook link")}
            </button>
          </div>
        </section>
      )}

      {extraContent}

      {readiness && !readiness.ready && (
        <section className="dc-blockers" role="alert">
          <div className="dc-blockers-head">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 8v4M12 16h.01" />
            </svg>
            <span>{t("Fix these before turning on:")}</span>
          </div>
          <ul className="dc-blockers-list">
            {readiness.blockers.map((b) => (
              <li key={b.id} className="dc-blocker-row">
                <span className="dc-blocker-dot" aria-hidden="true" />
                <span className="dc-blocker-text">{b.text}</span>
                {b.fix && <a className="dc-blocker-fix" href={b.fix}>{t("Fix")}</a>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p role="alert" className="gp-error" hidden={!error}>{error}</p>

      <div className="dc-step-actions">
        <button type="submit" className="ops-button blue" disabled={busy || turnOnBlocked}>
          {busy ? t("Saving…") : t("Turn on")}
        </button>
        <button type="button" className="dc-quiet-btn" disabled={busy} onClick={onFinishLater}>
          {t("Finish later")}
        </button>
      </div>
    </>
  );
}
