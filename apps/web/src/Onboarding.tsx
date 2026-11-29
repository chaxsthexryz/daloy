import "./workspace.css";
import "./onboarding.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { markText, stepEntry, templatesForLanguage, triggerEntry, type BusinessCategory } from "@daloy/engine";
import { api, ApiError, type Workflow } from "./api";
import { AppMark } from "./AppMark";
import { useLanguage } from "./Language";
import { LiquidBlueCanvas } from "./LiquidBlueCanvas";
import { initials, type OnboardingState } from "./lib/onboarding";
import { pushToast } from "./Toast";
import type { User } from "./Team";
import { VectorMonogram } from "./VectorMonogram";

type TemplateItem = ReturnType<typeof templatesForLanguage>[number];
export type OnboardingRole = "personal" | "freelancer" | "business";
type Step = 1 | 2 | 3;

const ROLE_STORAGE_KEY = "kymavo:onboarding-role";

const ROLE_CARDS: {
  id: OnboardingRole;
  title: string;
  shortTag: string;
  note: string;
  badge: string;
  primary: BusinessCategory;
  icon: string;
}[] = [
  {
    id: "personal",
    title: "Personal user",
    shortTag: "Personal",
    note: "Daily reminders, personal receipts, email summaries, and Telegram helpers.",
    badge: "Personal workspace",
    primary: "other",
    icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0",
  },
  {
    id: "freelancer",
    title: "Freelancer",
    shortTag: "Freelancer",
    note: "Client leads, quotes and deposits, client onboarding, and meeting prep.",
    badge: "Freelancer studio",
    primary: "professional_services",
    icon: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  },
  {
    id: "business",
    title: "Business owner",
    shortTag: "Business",
    note: "Orders, bookings, GCash or QR Ph receipt checks, and customer inquiries.",
    badge: "Business workspace",
    primary: "online_retail",
    icon: "M3 10l2-6h14l2 6M5 10v10h14V10M9 20v-6h6v6",
  },
];

const BUSINESS_FOCUS: { id: BusinessCategory; label: string }[] = [
  { id: "online_retail", label: "Online shop" },
  { id: "food_orders", label: "Food orders" },
  { id: "beauty_wellness", label: "Bookings & salon" },
  { id: "resorts_hotels", label: "Resorts & stays" },
  { id: "professional_services", label: "Services" },
];

const ROLE_TEMPLATE_SLUGS: Record<OnboardingRole, string[]> = {
  personal: ["telegram-assistant", "receipt-expense", "renewal-reminders", "email-ai-triage-draft"],
  freelancer: ["freelancer-lead-crm", "freelancer-client-onboarding", "deposit-first", "quote-deposit"],
  business: ["order-gcash-checkout", "meta-receipt-intake", "lead-to-booking", "whatsapp-inquiry-to-sheets"],
};

const BOOKING_TEMPLATE_SLUGS = [
  "lead-to-booking",
  "booking-deposit-review",
  "appointment-reminder",
  "resort-concierge-dm",
];

function inferRole(primary: BusinessCategory | null): OnboardingRole | null {
  try {
    const saved = localStorage.getItem(ROLE_STORAGE_KEY);
    if (saved === "personal" || saved === "freelancer" || saved === "business") return saved;
  } catch {
    // Ignore storage issues in restricted browsers.
  }
  if (!primary) return null;
  if (primary === "other") return "personal";
  if (primary === "professional_services") return "freelancer";
  return "business";
}

function roleCategoryFor(role: OnboardingRole, focus: BusinessCategory): BusinessCategory {
  if (role === "personal") return "other";
  if (role === "freelancer") return "professional_services";
  return focus;
}

function slugsFor(role: OnboardingRole, focus: BusinessCategory): string[] {
  if (role === "business" && (focus === "beauty_wellness" || focus === "resorts_hotels")) {
    return BOOKING_TEMPLATE_SLUGS;
  }
  return ROLE_TEMPLATE_SLUGS[role];
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56) || "workflow";

function firstAlnum(text: string): string {
  const match = text.trim().match(/[a-zA-Z0-9]/);
  return match ? match[0]!.toUpperCase() : "";
}

/** #/onboarding: Full 50/50 Quiver-style onboarding with cropped node-drawn vector monogram and 3 roles. */
export function OnboardingPage({ user }: { user?: User }) {
  const { language, t } = useLanguage();
  const [state, setState] = useState<OnboardingState | null>(null);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [role, setRole] = useState<OnboardingRole | null>(null);
  const [focus, setFocus] = useState<BusinessCategory>("online_retail");
  const [step, setStep] = useState<Step>(1);
  const [busy, setBusy] = useState(false);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = () =>
    api<OnboardingState>("GET", "/onboarding").then(
      (s) => {
        setState(s);
        setName(s.identity.businessName ?? user?.displayName ?? "");
        const inferred = inferRole(s.primary);
        setRole(inferred);
        if (s.primary && s.primary !== "other") setFocus(s.primary);
        if (s.workflowId) {
          setStep(3);
        } else if (s.completed >= 2 && inferred) {
          setStep(3);
        } else if (s.completed >= 1 && (s.identity.businessName ?? "").trim()) {
          setStep(2);
        } else {
          setStep(1);
        }
      },
      () => setLoadError(true),
    );

  useEffect(() => void load(), []);
  useEffect(() => {
    headingRef.current?.focus();
  }, [step, !!state]);

  if (loadError) {
    return (
      <main className="page wk ob-load">
        <p role="alert" className="wk-bad">
          {t("Couldn't load your setup.")}{" "}
          <button type="button" className="wk-button" onClick={() => { setLoadError(false); void load(); }}>
            {t("Retry")}
          </button>
        </p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="page wk ob-load">
        <p className="wk-muted">{t("Loading…")}</p>
      </main>
    );
  }

  const trimmedName = name.trim();
  const validName = trimmedName.length > 0;
  const monogramChar = firstAlnum(name);
  const selectedRoleCard = ROLE_CARDS.find((r) => r.id === role) ?? ROLE_CARDS[2]!;
  const effectiveRole: OnboardingRole = role ?? "business";
  const allTemplates = templatesForLanguage(language);
  const bySlug = new Map<string, TemplateItem>(allTemplates.map((item) => [item.slug, item]));
  const recommended = slugsFor(effectiveRole, focus)
    .map((slug) => bySlug.get(slug))
    .filter((item): item is TemplateItem => Boolean(item));

  const dismiss = async () => {
    try {
      await api("POST", "/onboarding/dismiss");
    } catch {
      // Ignore dismiss error during navigation
    }
  };

  const handleStep1 = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!validName || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("PUT", "/onboarding/identity", {
        businessName: trimmedName,
        website: state.identity.website ?? "",
      });
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStep2 = async (e: FormEvent) => {
    e.preventDefault();
    if (!role || busy) return;
    setBusy(true);
    setError("");
    try {
      const primary = roleCategoryFor(role, focus);
      await api("PUT", "/onboarding/type", { primary, related: [] });
      try {
        localStorage.setItem(ROLE_STORAGE_KEY, role);
      } catch {
        // Ignore storage errors
      }
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const useTemplate = async (item: TemplateItem) => {
    if (busy) return;
    setBusy(true);
    setBusySlug(item.slug);
    setError("");
    try {
      const baseSlug = slugify(item.name);
      let wf: Workflow | null = null;
      for (let i = 0; i < 4; i++) {
        const tryName = i === 0 ? item.name : `${item.name} (${i + 1})`;
        const trySlug = i === 0 ? baseSlug : `${baseSlug}-${i + 1}`;
        try {
          wf = await api<Workflow>("POST", "/workflows", { name: tryName, slug: trySlug });
          break;
        } catch (err) {
          if (err instanceof ApiError && err.status === 409 && i < 3) continue;
          throw err;
        }
      }
      if (!wf) throw new Error(t("Could not create workflow draft."));
      const ownerEmail = (user?.email ?? "").trim();
      const definition = ownerEmail
        ? {
            ...item.definition,
            steps: item.definition.steps.map((s) => {
              const cfg = { ...(s.config as Record<string, unknown>) };
              if (cfg.to === "owner@example.com") cfg.to = ownerEmail;
              if (cfg.approver === "owner@example.com") cfg.approver = ownerEmail;
              return { ...s, config: cfg };
            }),
          }
        : item.definition;
      await api("POST", `/workflows/${wf.id}/versions`, { definition, publish: false });
      await api("PATCH", `/workflows/${wf.id}/setup`, {
        kind: "generated",
        template: item.slug,
        step: "questions",
        answers: {},
      });
      await dismiss();
      pushToast({ message: t("Created draft from template."), tone: "success" });
      location.hash = `#/a/${wf.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      setBusySlug(null);
    }
  };

  const skipAll = async () => {
    if (busy) return;
    setBusy(true);
    await dismiss();
    location.hash = "#/";
  };

  const openAi = async () => {
    if (busy) return;
    setBusy(true);
    await dismiss();
    location.hash = "#/ai";
  };

  return (
    <div className="ob-split motion-page">
      {/* LEFT 50%: Clean Quiver-style Onboarding Form */}
      <section className="ob-left">
        <header className="ob-topbar">
          <span className="ob-top-brand">
            <svg className="ob-top-mark" role="img" aria-label="kymavo Cloud">
              <use href="/navigation.svg#mark" />
            </svg>
            <span>kymavo Cloud</span>
          </span>
        </header>

        <div className="ob-center">
          {step === 1 && (
            <form className="ob-step-view" onSubmit={handleStep1} noValidate>
              <div className="ob-header">
                <h1 ref={headingRef} tabIndex={-1}>{t("Personalize your workspace")}</h1>
                <p>{t("What should we call your workspace or account?")}</p>
              </div>

              <div className="ob-field-group">
                <label className="ob-field-lbl" htmlFor="ob-name">{t("Workspace or display name")}</label>
                <div className="ob-input-shell">
                  <input
                    id="ob-name"
                    className={`ob-text-in${touched && !validName ? " is-invalid" : validName ? " is-valid" : ""}`}
                    type="text"
                    value={name}
                    maxLength={120}
                    autoComplete="organization"
                    placeholder={t("Enter a workspace or your name...")}
                    onChange={(e) => { setName(e.target.value); setTouched(true); setError(""); }}
                  />
                  {validName && (
                    <span className="ob-valid-icon" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="#16a34a">
                        <circle cx="10" cy="10" r="9" />
                        <path d="M6.5 10.2l2.3 2.3 4.8-5" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                </div>
                {touched && !validName && (
                  <p className="ob-field-err" role="alert">{t("Enter a name to continue.")}</p>
                )}
              </div>

              {error && <p className="ob-field-err" role="alert">{error}</p>}

              <button type="submit" className="ob-cta" disabled={busy || !validName}>
                {t("Continue")}
              </button>
              <button type="button" className="ob-skip" disabled={busy} onClick={() => void skipAll()}>
                {t("Skip for now")}
              </button>
            </form>
          )}

          {step === 2 && (
            <form className="ob-step-view" onSubmit={handleStep2} noValidate>
              <div className="ob-header">
                <button
                  type="button"
                  className="ob-back-chevron"
                  aria-label={t("Back")}
                  disabled={busy}
                  onClick={() => { setError(""); setStep(1); }}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M10 3L5 8l5 5" />
                  </svg>
                </button>
                <h1 ref={headingRef} tabIndex={-1}>{t("How will you use kymavo?")}</h1>
                <p>{t("Pick your role so we can show templates that fit right away.")}</p>
              </div>

              <div className="ob-role-list" role="radiogroup" aria-label={t("How will you use kymavo?")}>
                {ROLE_CARDS.map((card) => (
                  <label key={card.id} className="ob-role-card" data-checked={role === card.id || undefined}>
                    <input
                      type="radio"
                      name="onboarding-role"
                      checked={role === card.id}
                      onChange={() => {
                        setRole(card.id);
                        setError("");
                      }}
                    />
                    <svg className="ob-role-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={card.icon} />
                    </svg>
                    <span className="ob-role-copy">
                      <strong>{t(card.title)}</strong>
                      <small>{t(card.note)}</small>
                    </span>
                  </label>
                ))}
              </div>

              {role === "business" && (
                <div className="ob-focus-block">
                  <p className="ob-focus-lbl">{t("Main focus (optional)")}</p>
                  <div className="ob-chip-row" role="group" aria-label={t("Main focus")}>
                    {BUSINESS_FOCUS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="ob-focus-chip"
                        aria-pressed={focus === item.id}
                        onClick={() => setFocus(item.id)}
                      >
                        {t(item.label)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {error && <p className="ob-field-err" role="alert">{error}</p>}

              <button type="submit" className="ob-cta" disabled={busy || !role}>
                {t("Continue")}
              </button>
            </form>
          )}

          {step === 3 && (
            <div className="ob-step-view">
              <div className="ob-header">
                <button
                  type="button"
                  className="ob-back-chevron"
                  aria-label={t("Back")}
                  disabled={busy}
                  onClick={() => { setError(""); setStep(2); }}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M10 3L5 8l5 5" />
                  </svg>
                </button>
                <h1 ref={headingRef} tabIndex={-1}>{t("Templates for you")}</h1>
                <p>{t("Start with a safe draft you can edit and test before anything goes live.")}</p>
              </div>

              <div className="ob-tpl-list">
                {recommended.map((item) => {
                  const entries = [triggerEntry(item.definition.trigger.type), ...item.definition.steps.map((s) => stepEntry(s.type))].filter((e) => e.app);
                  const apps = [...new Map(entries.map((e) => [e.mark, markText(e, language)])).entries()].slice(0, 3);
                  return (
                    <div key={item.slug} className="ob-tpl-card">
                      <div className="ob-tpl-meta">
                        <div className="ob-tpl-head">
                          <strong>{t(item.name)}</strong>
                        </div>
                        <p>{t(item.description)}</p>
                      </div>
                      <div className="ob-tpl-side">
                        {apps.length > 0 && (
                          <span className="ob-tpl-apps" aria-hidden="true">
                            {apps.map(([mark, appName]) => (
                              <span key={mark} className="ob-tpl-app-pill">
                                <AppMark mark={mark} name={appName} size={16} decorative />
                              </span>
                            ))}
                          </span>
                        )}
                        <button
                          type="button"
                          className="ob-tpl-btn"
                          disabled={busy}
                          onClick={() => void useTemplate(item)}
                        >
                          {busySlug === item.slug ? t("Creating…") : t("Use template")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {error && <p className="ob-field-err" role="alert">{error}</p>}

              <div className="ob-step3-links">
                <button type="button" className="ob-skip" disabled={busy} onClick={() => void openAi()}>
                  {t("Or describe your own with AI")}
                </button>
                <button type="button" className="ob-skip" disabled={busy} onClick={() => void skipAll()}>
                  {t("Explore dashboard first")}
                </button>
              </div>
            </div>
          )}

          <div className="ob-dots" aria-label={t("Step {n} of 3", { n: step })}>
            {[1, 2, 3].map((n) => (
              <span key={n} className={`ob-dot${n === step ? " is-on" : ""}`} />
            ))}
          </div>
        </div>
      </section>

      {/* RIGHT 50%: Grayish Cropped Monogram Nodes (Step 1) -> Moving Cobalt Sky (Step 2) -> Liquid Silk Blue Waves (Step 3) */}
      <section className="ob-right" aria-label={t("Workspace visual preview")}>
        <div className="ob-stage">
          <div className="ob-stage-layer ob-stage-monogram" data-active={step === 1 || undefined}>
            <VectorMonogram letter={monogramChar} />
          </div>
          <div className="ob-stage-layer ob-stage-sky is-sky" data-active={step === 2 || undefined} />
          <div className="ob-stage-layer ob-stage-liquid" data-active={step === 3 || undefined}>
            {step === 3 && <LiquidBlueCanvas />}
          </div>
          <div className="ob-stage-layer ob-identity-layer" data-active={step >= 2 || undefined}>
            <div className="ob-identity-preview">
              <div className="ob-identity-card">
                <div className="ob-id-row">
                  <div className="ob-id-badge">
                    <span className="ob-id-letter">{initials(trimmedName || "K")}</span>
                  </div>
                  <div className="ob-id-text">
                    <div className="ob-id-name">{trimmedName || "kymavo Studio"}</div>
                    <div className="ob-id-sub">{t(selectedRoleCard.badge)}</div>
                  </div>
                </div>
                {(role !== null || step === 3) && (
                  <div className="ob-id-tags">
                    <span className="ob-id-tag">{t(selectedRoleCard.shortTag)}</span>
                  </div>
                )}
                <div className="ob-id-actions" aria-hidden="true">
                  <span className="ob-id-btn is-primary">{t("New automation")}</span>
                  <span className="ob-id-btn">{t("Build with AI")}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** The banner on Home / Automations replacing "Set up your business". */
export function OnboardingPrompt() {
  const { t } = useLanguage();
  const [state, setState] = useState<OnboardingState | null>(null);
  useEffect(() => void api<OnboardingState>("GET", "/onboarding").then(setState, () => undefined), []);
  if (!state || (state.status !== "not_started" && state.status !== "in_progress")) return null;
  const resuming = state.status === "in_progress";
  const dismiss = () => api("POST", "/onboarding/dismiss").then(() => setState({ ...state, status: "dismissed" }), () => undefined);
  return (
    <aside className="ob-prompt" aria-label={t("Setup")}>
      <div>
        <b>{resuming ? t("Finish personalizing your workspace") : t("Personalize your workspace")}</b>
        <p>{t("Tell us your name and role, and kymavo will match you with ready-to-run templates.")}</p>
      </div>
      <a className="wk-button blue" href="#/onboarding">{resuming ? t("Resume setup") : t("Start setup")}</a>
      <button type="button" className="wk-button" onClick={() => void dismiss()}>{t("Not now")}</button>
    </aside>
  );
}
