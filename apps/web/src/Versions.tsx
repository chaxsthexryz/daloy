import { useLanguage } from "./Language";
import { useEffect, useState } from "react";
import { api, type Version, type VersionSummary, type Workflow } from "./api";
import { AppMark } from "./AppMark";
import { WorkflowHead, useWideDrawer } from "./Runs";
import { markText, STEP_CATALOG, stepEntry, stepLabel, TRIGGER_CATALOG, triggerEntry, triggerLabel, type Step, type Trigger } from "@daloy/engine";
import "./activity.css";
import { startedAt } from "./lib/activity";
import { canRollbackVersion, describeChange, jsonDiff, type Change } from "./lib/diff";
import type { Draft } from "./lib/graph";
import { motion, useReducedMotion } from "motion/react";
import { ShimmerText, SpringReveal } from "./motion-brew";

/** Clock icon adapted from Motion Brew EventCard whose hands sweep to the version timestamp on mount. */
function VersionClockGlyph({ iso, still }: { iso: string; still: boolean }) {
  const d = new Date(iso);
  const h = Number.isNaN(d.getTime()) ? 9 : d.getHours();
  const m = Number.isNaN(d.getTime()) ? 0 : d.getMinutes();
  const hourAngle = ((h % 12) + m / 60) * 30;
  const minuteAngle = m * 6;
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <motion.line
        x1="12"
        y1="12"
        x2="12"
        y2="7.5"
        initial={still ? { rotate: hourAngle } : { rotate: 0 }}
        animate={{ rotate: hourAngle }}
        transition={still ? { duration: 0 } : { duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: "12px 12px" }}
      />
      <motion.line
        x1="12"
        y1="12"
        x2="12"
        y2="5.5"
        initial={still ? { rotate: minuteAngle } : { rotate: 0 }}
        animate={{ rotate: still ? minuteAngle : minuteAngle + 360 }}
        transition={still ? { duration: 0 } : { duration: 1.0, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: "12px 12px" }}
      />
    </svg>
  );
}

type Opened = Omit<Workflow, "live"> & { live: Version | null };

const CloseIcon = () => (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/** Badge key and label for one saved version card. */
export function versionBadge(v: Pick<VersionSummary, "version" | "published">, liveVersion?: number): { key: "live" | "draft" | "earlier"; label: string } {
  if (v.version === liveVersion) return { key: "live", label: "Live" };
  if (!v.published) return { key: "draft", label: "Draft" };
  return { key: "earlier", label: "Earlier" };
}

/** Which version to compare `selected` against: the Live version if viewing another version, otherwise the preceding version. */
export function versionCompareTarget(selected: number, liveVersion?: number): { target: number | null; againstLive: boolean } {
  if (liveVersion && selected !== liveVersion) return { target: liveVersion, againstLive: true };
  if (selected > 1) return { target: selected - 1, againstLive: false };
  return { target: null, againstLive: false };
}

function ChangeLine({ c, before, after }: { c: Change; before: unknown; after: unknown }) {
  const { t, language } = useLanguage();
  const d = describeChange(c, before, after, language);
  return (
    <li className={`change ${c.kind}`} title={d.detailPath}>
      <strong>{d.headline}</strong> {t(c.kind)}
      {c.kind !== "added" && d.beforeText && <span className="before"> {d.beforeText}</span>}
      {c.kind === "changed" && " →"}
      {c.kind !== "removed" && d.afterText && <span className="after"> {d.afterText}</span>}
    </li>
  );
}

/**
 * #/w/<id>/versions (A9, Doop frame 19): version cards (Live, Draft, Earlier), collapsible unpublished draft snapshots,
 * and a detail drawer comparing against the live or earlier version with "Restore as a draft" and "Open in Steps".
 */
export function VersionsPage({ workflowId }: { workflowId: string }) {
  const { t, language } = useLanguage();
  const still = !!useReducedMotion();
  const wide = useWideDrawer();
  const [wf, setWf] = useState<Opened | null>(null);
  const [list, setList] = useState<VersionSummary[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [closed, setClosed] = useState(false);
  const [draftsToggle, setDraftsToggle] = useState<boolean | null>(null);
  const [diff, setDiff] = useState<{ version: Version; base: Version | null; againstLive: boolean; changes: Change[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: "", error: false });

  const load = async () => {
    const [w, l] = await Promise.all([api<Opened>("GET", `/workflows/${workflowId}`), api<VersionSummary[]>("GET", `/workflows/${workflowId}/versions`)]);
    setWf(w);
    setList(l);
    setSelected((s) => s ?? w.live?.version ?? l[0]?.version ?? null);
  };
  useEffect(() => {
    load().catch((e: Error) => setMessage({ text: e.message, error: true }));
  }, [workflowId]);

  const liveVersion = wf?.live?.version;
  const activeVersion = closed ? null : wide ? (selected ?? liveVersion ?? list?.[0]?.version ?? null) : selected;
  const drawerOpen = activeVersion !== null;

  useEffect(() => {
    if (activeVersion === null) return;
    setDiff(null);
    let current = true;
    const get = (v: number) => api<Version>("GET", `/workflows/${workflowId}/versions/${v}`);
    const { target, againstLive } = versionCompareTarget(activeVersion, liveVersion);
    void (async () => {
      const version = await get(activeVersion);
      const base = target === null
        ? null
        : againstLive && wf?.live?.version === target && wf.live.definition
          ? wf.live
          : await get(target).catch(() => null);
      if (!current) return;
      setDiff({
        version,
        base,
        againstLive: Boolean(againstLive && base),
        changes: base ? jsonDiff(base.definition, version.definition) : [],
      });
    })().catch((e: Error) => current && setMessage({ text: e.message, error: true }));
    return () => {
      current = false;
    };
  }, [workflowId, activeVersion, liveVersion]);

  useEffect(() => {
    if (wide || !drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelected(null);
        setClosed(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wide, drawerOpen]);

  const restoreAsDraft = async () => {
    if (!diff || busy) return;
    setBusy(true);
    try {
      const v = await api<VersionSummary>("POST", `/workflows/${workflowId}/versions`, { definition: diff.version.definition, publish: false });
      setMessage({ text: t("Draft version {version} saved from version {previous}.", { version: v.version, previous: diff.version.version }), error: false });
      setSelected(v.version);
      setClosed(false);
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const rollback = async () => {
    if (!diff || busy) return;
    setBusy(true);
    try {
      const v = await api<VersionSummary>("POST", `/workflows/${workflowId}/versions`, { definition: diff.version.definition, publish: true });
      setMessage({ text: t("Version {version} is live, with the definition of version {previous}.", { version: v.version, previous: diff.version.version }), error: false });
      setSelected(v.version);
      setClosed(false);
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const closeDrawer = () => {
    setSelected(null);
    setClosed(true);
  };

  const published = list?.filter((v) => v.published) ?? [];
  const drafts = list?.filter((v) => !v.published) ?? [];
  const latestVersion = list?.[0]?.version;

  const renderCards = (rows: VersionSummary[]) => (
    <ul className="act-ver-list">
      {rows.map((v) => {
        const badge = versionBadge(v, liveVersion);
        const isSelected = v.version === activeVersion;
        const when = startedAt(v.createdAt, Date.now(), language);
        const rightNote = v.version === 1
          ? t("First version")
          : diff && diff.version.version === v.version && diff.againstLive && diff.base && diff.changes.length === 0
            ? t("Same steps as version {version}", { version: diff.base.version })
            : "";
        return (
          <li key={v.id}>
            <button
              type="button"
              className="act-ver-card"
              aria-pressed={isSelected}
              onClick={() => {
                setSelected(v.version);
                setClosed(false);
              }}
            >
              <span className={`act-ver-glyph${badge.key === "live" ? " done" : ""}`} aria-hidden="true">
                <VersionClockGlyph iso={v.createdAt} still={still} />
              </span>
              <span className="act-ver-main">
                <span className="act-ver-top">
                  <span className="act-ver-title">{t("Version {version}", { version: v.version })}</span>
                  <span className={`act-pill ${badge.key === "live" ? "done" : "neutral"}`}>
                    {badge.key === "live" && <i className="act-chip-dot" aria-hidden="true" />}
                    {t(badge.label)}
                  </span>
                </span>
                <span className="act-ver-sub">
                  <time dateTime={v.createdAt}>{v.published ? t("Published {date}", { date: when }) : t("Saved {date}", { date: when })}</time>
                </span>
              </span>
              {rightNote && <span className="act-ver-note">{rightNote}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );

  const def = (diff?.version.definition ?? null) as Partial<Draft> | null;
  const triggerType = def?.trigger?.type;
  const hasTrigger = Boolean(triggerType && triggerType in TRIGGER_CATALOG);
  const steps = Array.isArray(def?.steps) ? (def.steps as Step[]) : [];
  const selectedBadge = diff ? versionBadge(diff.version, liveVersion) : null;
  const isAlreadyLatestDraft = Boolean(diff && activeVersion === latestVersion && !diff.version.published);
  const isAlreadyLiveOnly = Boolean(diff && activeVersion === liveVersion && activeVersion === latestVersion);
  const canRestoreDraft = Boolean(diff && !isAlreadyLatestDraft && !isAlreadyLiveOnly);
  const allowRollback = Boolean(
    diff &&
      activeVersion !== null &&
      activeVersion !== liveVersion &&
      canRollbackVersion({ version: activeVersion, latestVersion, liveVersion, published: diff.version.published }),
  );

  return (
    <main className="page act">
      <WorkflowHead workflowId={workflowId} wf={wf} here="versions" />
      <div className={drawerOpen && wide ? "act-split has-drawer" : "act-split"}>
        <section className="act-list motion-page" aria-labelledby="versions-h">
          <div className="act-col">
            <div className="act-list-head">
              <div>
                <h2 id="versions-h">{t("Versions")}</h2>
                <p>{t("Every publish is kept. Restoring never changes what is live until you publish.")}</p>
              </div>
            </div>
            <p role="status" className={`act-alert ${message.error ? "error" : "ok"}`} hidden={!message.text}>
              {message.text}
            </p>
            {list === null ? (
              <p className="act-empty" role="status"><ShimmerText text={t("Loading…")} as="span" /></p>
            ) : list.length === 0 ? (
              <p className="act-empty">{t("Nothing saved yet.")}</p>
            ) : (
              <>
                {published.length === 0 ? <p className="act-muted">{t("No published versions yet.")}</p> : renderCards(published)}
                {drafts.length > 0 && (() => {
                  const draftsOpen = draftsToggle ?? (published.length === 0);
                  return (
                    <div className="act-drafts">
                      <button
                        type="button"
                        className="act-drafts-toggle"
                        aria-expanded={draftsOpen}
                        onClick={() => setDraftsToggle(!draftsOpen)}
                      >
                        <span className="mb-acc-plus act-drafts-plus" data-open={draftsOpen ? "true" : "false"} aria-hidden="true">
                          <span className="mb-acc-bar-h" />
                          <motion.span
                            className="mb-acc-bar-v"
                            initial={false}
                            animate={draftsOpen ? { rotate: 90, scaleY: 0 } : { rotate: 0, scaleY: 1 }}
                            transition={still ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                          />
                        </span>
                        <span>
                          {drafts.length === 1
                            ? t("1 draft that was never published")
                            : t("{count} drafts that were never published", { count: drafts.length })}
                        </span>
                      </button>
                      <SpringReveal open={draftsOpen}>
                        {renderCards(drafts)}
                      </SpringReveal>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </section>

        {drawerOpen && !wide && <div className="act-drawer-backdrop" aria-hidden="true" onClick={closeDrawer} />}
        {drawerOpen && (
          <aside
            className={!wide ? "act-panel act-diff act-drawer-open motion-drawer" : "act-panel act-diff motion-drawer"}
            aria-labelledby="diff-heading"
            role={!wide ? "dialog" : undefined}
            aria-modal={!wide || undefined}
          >
            <div className="act-drawer-body" key={activeVersion}>
              <div className="act-drawer-top">
                <div className="act-drawer-meta">
                  {diff && (
                    <p className="act-drawer-kicker">
                      {diff.version.published
                        ? t("Published {date}", { date: startedAt(diff.version.createdAt, Date.now(), language) })
                        : t("Saved {date}", { date: startedAt(diff.version.createdAt, Date.now(), language) })}
                    </p>
                  )}
                  <div className="act-drawer-title-row">
                    <h2 id="diff-heading">{t("Version {version}", { version: activeVersion! })}</h2>
                    {selectedBadge && (
                      <span className={`act-pill ${selectedBadge.key === "live" ? "done" : "neutral"}`}>
                        {selectedBadge.key === "live" && <i className="act-chip-dot" aria-hidden="true" />}
                        {t(selectedBadge.label)}
                      </span>
                    )}
                  </div>
                </div>
                <button type="button" className="act-close-btn" aria-label={t("Close")} onClick={closeDrawer}>
                  <CloseIcon />
                </button>
              </div>

              {!diff ? (
                <p className="act-muted" role="status"><ShimmerText text={t("Loading…")} as="span" /></p>
              ) : (
                <>
                  <section className="act-ver-compare" aria-label={t("Version details")}>
                    <p className="act-eyebrow">
                      {diff.againstLive && diff.base
                        ? t("Compared with live version {version}", { version: diff.base.version })
                        : diff.base
                          ? t("Version {version} compared with version {previous}", { version: activeVersion!, previous: diff.base.version })
                          : t("The first version")}
                    </p>
                    {!diff.base ? (
                      <p className="act-muted">{t("Nothing to compare: this is where the automation started.")}</p>
                    ) : diff.changes.length === 0 ? (
                      <p className="act-muted">
                        {t(
                          diff.againstLive
                            ? "Same steps, same settings. Restoring it would not change how this automation runs."
                            : "No differences found.",
                        )}
                      </p>
                    ) : (
                      <>
                        {!diff.againstLive && (
                          <p className="act-muted">
                            {t(diff.changes.length === 1 ? "{count} change against version {version}." : "{count} changes against version {version}.", {
                              count: diff.changes.length,
                              version: diff.base.version,
                            })}
                          </p>
                        )}
                        <ul className="act-changes" aria-label={t("Changes")}>
                          {diff.changes.map((c) => (
                            <ChangeLine key={`${c.kind}:${c.path}`} c={c} before={diff.base?.definition} after={diff.version.definition} />
                          ))}
                        </ul>
                      </>
                    )}
                  </section>

                  {(hasTrigger || steps.length > 0) && (
                    <section className="act-ver-steps-wrap" aria-labelledby="ver-steps-h">
                      <h3 id="ver-steps-h" className="act-ver-steps-head">{t("Steps in this version")}</h3>
                      <ul className="act-ver-steps">
                        {hasTrigger && (
                          <li>
                            <span className="act-ver-step-ico" data-tint aria-hidden="true">
                              <AppMark
                                decorative
                                mark={triggerEntry(triggerType as Trigger["type"]).mark}
                                name={markText(triggerEntry(triggerType as Trigger["type"]), language)}
                                size={18}
                              />
                            </span>
                            <span className="act-ver-step-label">{triggerLabel(triggerType as Trigger["type"], language)}</span>
                          </li>
                        )}
                        {steps.map((s) => {
                          const known = s.type in STEP_CATALOG;
                          const entry = known ? stepEntry(s.type) : null;
                          const label = known ? stepLabel(s.type, language) : s.id;
                          return (
                            <li key={s.id}>
                              <span className="act-ver-step-ico" aria-hidden="true">
                                <AppMark decorative mark={entry?.mark ?? "play"} name={entry ? markText(entry, language) : label} size={18} />
                              </span>
                              <span className="act-ver-step-label">{label}</span>
                              {s.disabled && <span className="act-pill neutral">{t("Turned off")}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}

                  <div className="act-ver-foot">
                    <div className="act-ver-foot-actions">
                      <button type="button" className="act-button blue" disabled={!canRestoreDraft || busy} onClick={() => void restoreAsDraft()}>
                        {t("Restore as a draft")}
                      </button>
                      <a className="act-button" href={`#/w/${workflowId}`}>{t("Open in Steps")}</a>
                      {allowRollback && (
                        <button type="button" className="act-button" disabled={busy} onClick={() => void rollback()}>
                          {t("Roll back to v{version}", { version: activeVersion! })}
                        </button>
                      )}
                    </div>
                    <p className="act-muted act-ver-foot-note">
                      {isAlreadyLatestDraft
                        ? t("This is already the latest draft.")
                        : isAlreadyLiveOnly
                          ? t("This is already the live version.")
                          : liveVersion && activeVersion !== liveVersion
                            ? t("Restoring makes a new draft from version {version}. Version {live} keeps running until you publish.", {
                                version: activeVersion!,
                                live: liveVersion,
                              })
                            : t("Restoring makes a new draft from version {version}.", { version: activeVersion! })}
                    </p>
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
