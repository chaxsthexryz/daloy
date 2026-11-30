import "./automations-ops.css";
import "./guided-pages.css";
import {
  answersFromDefinition,
  applyAskAnswers,
  askLabel,
  asksForTemplate,
  stepLabel,
  templatesForLanguage,
  type AskAnswers,
  type GeneratedSetup,
  type ReadinessReport,
  type TemplateAsk,
  type WorkflowDefinition,
} from "@daloy/engine";
import { useEffect, useState, type FormEvent } from "react";
import { api, checkWorkflowReadiness, type Run, type Version, type Workflow } from "./api";
import { ChatTest } from "./ChatTest";
import {
  ConnectStepPanel,
  requiredAppsForDefinition,
  SetupChecklistShell,
  TestStepPanel,
  TurnOnStepPanel,
  type ChecklistStepDef,
  type ConnectionInfo,
  type EmailSettingsInfo,
} from "./GuidedSteps";
import { Text, useLanguage } from "./Language";
import { insertables } from "./lib/editor";
import type { Draft } from "./lib/graph";
import { variableGroups } from "./lib/variables";
import { TemplateField } from "./TemplateField";
import { pushToast } from "./Toast";

type Detail = Omit<Workflow, "live"> & {
  trigger: { id: string; type: string; webhookPath: string | null } | null;
  live: Version | null;
  latest: Version | null;
};

type Member = { userId: string; email: string; role: string };

const WIZARD_STEPS = ["questions", "connect", "test", "turnon"] as const;
type WizardStep = (typeof WIZARD_STEPS)[number];

function sampleForTrigger(def: WorkflowDefinition, firstResource?: string): Record<string, unknown> {
  const t = def.trigger;
  if (t.type === "form" || t.type === "sub_workflow") {
    const out: Record<string, unknown> = {};
    for (const f of t.config.fields ?? []) {
      if (f.type === "file") continue;
      if (f.type === "number") out[f.name] = 100;
      else if (f.type === "email") out[f.name] = "sample@example.com";
      else if (f.type === "datetime") out[f.name] = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T10:00`;
      else if (f.type === "resource") out[f.name] = firstResource ?? "sample-resource";
      else if (/(phone|mobile|whatsapp)/i.test(`${f.name} ${f.label}`)) out[f.name] = "+639171234567";
      else out[f.name] = `Sample ${f.label.toLowerCase()}`;
    }
    return out;
  }
  if (t.type === "email") return { from: "guest@example.com", replyTo: "guest@example.com", to: ["inbox@example.com"], subject: "Inquiry", text: "Hello, how much is a room?" };
  if (t.type === "meta_dm") return { channel: "messenger", senderId: "1234567890", messageId: "m_sample", text: "Hi! How much?", timestamp: new Date().toISOString(), image: [] };
  if (t.type === "whatsapp_message") return { channel: "whatsapp", senderId: "639171234567", senderName: "Ana Reyes", messageId: "wamid.sample", text: "Hi!", timestamp: new Date().toISOString(), image: [] };
  if (t.type === "telegram_message") return { chatId: "123456789", chatType: "private", fromId: "123456789", fromName: "Ana", messageId: 1, updateId: 1, date: new Date().toISOString(), text: "Hello", fileRefused: false };
  return {};
}

export function GeneratedWizard({
  wf,
  setup,
  onDone,
  onCancelEdit,
}: {
  wf: Detail;
  setup: GeneratedSetup | null;
  onDone: () => Promise<void>;
  onCancelEdit?: () => void;
}) {
  const { t, language } = useLanguage();
  const baseDef = ((wf.latest?.definition ?? wf.live?.definition) as WorkflowDefinition | undefined) ?? {
    trigger: { type: "manual", config: {} },
    steps: [],
    edges: [],
  };
  const asks = asksForTemplate(setup?.template, baseDef);
  const [step, setStep] = useState<WizardStep>(setup?.step ?? "questions");
  const [name, setName] = useState(wf.name);
  const [answers, setAnswers] = useState<AskAnswers>(() =>
    answersFromDefinition(baseDef, asks, { ownerEmail: "", businessName: "" }, setup?.answers ?? {}),
  );
  const [approvers, setApprovers] = useState<Member[]>([]);
  const [readiness, setReadiness] = useState<ReadinessReport | null>(null);
  const [connections, setConnections] = useState<ConnectionInfo[] | null>(null);
  const [emailInfo, setEmailInfo] = useState<EmailSettingsInfo | null>(null);
  const [resourceName, setResourceName] = useState("");
  const [firstResource, setFirstResource] = useState<string | undefined>();
  const [addingResource, setAddingResource] = useState(false);
  const [testRunId, setTestRunId] = useState<string | null>(null);
  const [testRun, setTestRun] = useState<Run | null>(null);
  const [testSkipped, setTestSkipped] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(setup ? "saved" : "idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<{ signInEmail: string; profile: { businessName: string | null } | null; sender: { status: string; address?: string } | null; installationAllowed?: boolean }>("GET", "/settings/email").then(
      (s) => {
        setEmailInfo({ sender: s.sender ?? null, installationAllowed: s.installationAllowed });
        setAnswers((prev) =>
          answersFromDefinition(baseDef, asks, { ownerEmail: s.signInEmail, businessName: s.profile?.businessName }, { ...setup?.answers, ...prev }),
        );
      },
      () => undefined,
    );
    void api<{ connections: ConnectionInfo[] }>("GET", "/settings/connections").then(
      (c) => setConnections(c.connections),
      () => undefined,
    );
    void api<Member[]>("GET", "/workspace/members").then(
      (m) => setApprovers(m.filter((x) => x.role === "owner" || x.role === "approver")),
      () => undefined,
    );
    void api<{ id: string; active: boolean }[]>("GET", "/resources").then(
      (r) => setFirstResource(r.find((x) => x.active)?.id),
      () => undefined,
    );
  }, [wf.id]);

  const currentDef = (() => {
    try {
      return applyAskAnswers(baseDef, asks, answers);
    } catch {
      return baseDef;
    }
  })();

  const refreshChecks = async (def = currentDef) => {
    try {
      const [r, c, e] = await Promise.all([
        checkWorkflowReadiness(def, wf.id),
        api<{ connections: ConnectionInfo[] }>("GET", "/settings/connections").catch(() => null),
        api<{ sender: { status: string; address?: string } | null; installationAllowed?: boolean }>("GET", "/settings/email").catch(() => null),
      ]);
      setReadiness(r);
      if (c) setConnections(c.connections);
      if (e) setEmailInfo({ sender: e.sender ?? null, installationAllowed: e.installationAllowed });
    } catch {
      setReadiness(null);
    }
  };

  useEffect(() => {
    if (step === "connect" || step === "turnon") void refreshChecks(currentDef);
    const onFocus = () => {
      if (step === "connect" || step === "turnon") void refreshChecks(currentDef);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [step, wf.id]);

  useEffect(() => {
    if (!testRunId) return;
    let stop = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const r = await api<Run>("GET", `/runs/${testRunId}`);
        if (stop) return;
        setTestRun(r);
        if (r.state === "pending" || r.state === "running" || r.state === "waiting") {
          timer = window.setTimeout(() => void poll(), 800);
        }
      } catch {
        // ignore poll glitch
      }
    };
    void poll();
    return () => {
      stop = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [testRunId]);

  const persistProgress = async (nextStep: WizardStep, nextDef: WorkflowDefinition) => {
    setSaveState("saving");
    if (name.trim() && name.trim() !== wf.name) {
      await api("PATCH", `/workflows/${wf.id}`, { name: name.trim() });
    }
    await api("PATCH", `/workflows/${wf.id}/setup`, {
      kind: "generated",
      template: setup?.template ?? "custom",
      step: nextStep,
      answers,
    });
    if (nextDef.steps.length > 0) {
      await api("POST", `/workflows/${wf.id}/versions`, { definition: nextDef, publish: false });
    }
    setSaveState("saved");
  };

  const index = WIZARD_STEPS.indexOf(step);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const nextDef = applyAskAnswers(baseDef, asks, answers);
      if (index < WIZARD_STEPS.length - 1) {
        const nextStep = WIZARD_STEPS[index + 1]!;
        await persistProgress(nextStep, nextDef);
        setStep(nextStep);
        if (nextStep === "connect" || nextStep === "turnon") await refreshChecks(nextDef);
        return;
      }
      await persistProgress("turnon", nextDef);
      await api("POST", `/workflows/${wf.id}/versions`, { definition: nextDef, publish: true });
      pushToast({ message: t("Automation turned on."), tone: "success" });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
      setSaveState("idle");
    } finally {
      setBusy(false);
    }
  };

  const saveLater = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await persistProgress(step, currentDef);
      location.hash = "#/automations";
    } catch (err) {
      setError((err as Error).message);
      setSaveState("idle");
    } finally {
      setBusy(false);
    }
  };

  const skipTest = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const nextDef = applyAskAnswers(baseDef, asks, answers);
      await persistProgress("turnon", nextDef);
      setTestSkipped(true);
      setStep("turnon");
      await refreshChecks(nextDef);
    } catch (err) {
      setError((err as Error).message);
      setSaveState("idle");
    } finally {
      setBusy(false);
    }
  };

  const runSampleTest = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setTestSkipped(false);
      await persistProgress("test", currentDef);
      const r = await api<{ id: string }>("POST", `/workflows/${wf.id}/test-runs`, {
        definition: currentDef,
        payload: sampleForTrigger(currentDef, firstResource),
        mode: "mock",
      });
      setTestRunId(r.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addResource = async () => {
    const clean = resourceName.trim();
    if (!clean || addingResource) return;
    setAddingResource(true);
    try {
      const created = await api<{ id: string }>("POST", "/resources", { name: clean });
      setFirstResource((prev) => prev ?? created.id);
      setResourceName("");
      await refreshChecks(currentDef);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAddingResource(false);
    }
  };

  const isChatTrigger =
    currentDef.trigger.type === "meta_dm" ||
    currentDef.trigger.type === "whatsapp_message" ||
    currentDef.trigger.type === "telegram_message";

  const turnOnBlocked = step === "turnon" && (!readiness || !readiness.ready || currentDef.steps.length === 0);
  const templateDescription = templatesForLanguage(language).find((item) => item.slug === setup?.template)?.description;
  const subtitle = templateDescription ?? t("Four short steps. Nothing goes live until you turn it on.");

  const firstAnswer = asks
    .map((ask) => {
      const raw = answers[ask.key];
      if (raw === undefined || raw === "") return "";
      if (ask.type === "select" && ask.options) {
        return ask.options.find((o) => o.value === String(raw))?.label[language] ?? String(raw);
      }
      return String(raw).replace(/\s+/g, " ").trim();
    })
    .find(Boolean);
  const step1Summary = [name.trim() || wf.name, firstAnswer ? (firstAnswer.length > 56 ? `${firstAnswer.slice(0, 53)}...` : firstAnswer) : ""].filter(Boolean).join(" · ");
  const requiredApps = requiredAppsForDefinition(currentDef, language);
  const step2Summary = requiredApps.length > 0 ? requiredApps.map((a) => a.name).join(", ") : t("Everything required is ready");
  const step3Summary = testRun?.state === "succeeded" ? t("Test passed") : testSkipped ? t("Test skipped") : t("A sample run, nothing real is sent");

  const origin = typeof location !== "undefined" ? location.origin : "";
  const formLink = wf.trigger?.type === "form" ? `${origin}/forms/${wf.trigger.id}` : null;
  const webhookLink = wf.trigger?.type === "webhook" && wf.trigger.webhookPath ? `${origin}/hooks/${wf.trigger.webhookPath}` : null;
  const saveStatus = wf.live
    ? saveState === "saving"
      ? t("Saving…")
      : saveState === "saved"
        ? t("Live, saved just now")
        : t("Live")
    : saveState === "saving"
      ? t("Saving…")
      : saveState === "saved"
        ? t("Draft, saved just now")
        : t("Draft");

  const wizardDraft = currentDef as Draft;
  const wizardTriggerFields =
    currentDef.trigger.type === "form"
      ? currentDef.trigger.config.fields
      : currentDef.trigger.type === "sub_workflow"
        ? (currentDef.trigger.config.fields ?? [])
        : [];
  const wizardStepLabels = new Map(currentDef.steps.map((s) => [s.id, stepLabel(s.type, language)]));
  const wizardStepIds = new Set(currentDef.steps.map((s) => s.id));
  const wizardGroups = variableGroups(
    insertables(wizardDraft, currentDef.steps.at(-1)?.id ?? "trigger"),
    testRun?.steps ?? [],
    testRun?.triggerPayload ?? sampleForTrigger(currentDef, firstResource),
    wizardStepIds,
  );

  const checklistSteps: ChecklistStepDef[] = [
    {
      id: "questions",
      title: "Answer a few questions",
      upcomingSubtitle: "Name and customize your details",
      completedSummary: step1Summary,
      onEdit: () => setStep("questions"),
      body: (
        <>
          <div className="gp-field">
            <label htmlFor="wiz-name"><Text>Automation name</Text></label>
            <input id="wiz-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} />
          </div>
          {asks.map((ask: TemplateAsk) => {
            const val = String(answers[ask.key] ?? "");
            const useTemplate = ask.type === "textarea" || (ask.type === "text" && val.includes("{{"));
            if (useTemplate) {
              return (
                <div className="gp-field" key={ask.key}>
                  <TemplateField
                    id={`wiz-${ask.key}`}
                    label={askLabel(ask, language)}
                    fieldLabel={askLabel(ask, language)}
                    value={val}
                    multiline={ask.type === "textarea"}
                    rows={3}
                    required={ask.required}
                    groups={wizardGroups}
                    triggerType={currentDef.trigger.type}
                    triggerFields={wizardTriggerFields}
                    stepLabels={wizardStepLabels}
                    onChange={(nextVal) => setAnswers({ ...answers, [ask.key]: nextVal })}
                  />
                  {ask.help && <p className="gp-hint">{ask.help[language]}</p>}
                </div>
              );
            }
            return (
              <div className="gp-field" key={ask.key}>
                <label htmlFor={`wiz-${ask.key}`}>{askLabel(ask, language)}</label>
                {ask.type === "approver" && approvers.length > 0 ? (
                  <select
                    id={`wiz-${ask.key}`}
                    value={val}
                    onChange={(e) => setAnswers({ ...answers, [ask.key]: e.target.value })}
                    required={ask.required}
                  >
                    {approvers.map((m) => (
                      <option key={m.userId} value={m.email}>{m.email} ({t(m.role)})</option>
                    ))}
                  </select>
                ) : ask.type === "select" && ask.options ? (
                  <select
                    id={`wiz-${ask.key}`}
                    value={val}
                    onChange={(e) => setAnswers({ ...answers, [ask.key]: e.target.value })}
                  >
                    {ask.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label[language]}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`wiz-${ask.key}`}
                    type={ask.type === "email" || ask.type === "approver" ? "email" : ask.type === "number" ? "number" : "text"}
                    value={val}
                    onChange={(e) => setAnswers({ ...answers, [ask.key]: e.target.value })}
                    required={ask.required}
                  />
                )}
                {ask.help && <p className="gp-hint">{ask.help[language]}</p>}
              </div>
            );
          })}
          <p role="alert" className="gp-error" hidden={!error}>{error}</p>
          <div className="dc-step-actions">
            <button type="submit" className="ops-button blue" disabled={busy}>
              {busy ? t("Saving…") : t("Continue")}
            </button>
            <button type="button" className="dc-quiet-btn" disabled={busy} onClick={() => void saveLater()}>
              {t("Finish later")}
            </button>
          </div>
        </>
      ),
    },
    {
      id: "connect",
      title: "Connect what is required",
      upcomingSubtitle: "Connect apps and check requirements",
      completedSummary: step2Summary,
      onEdit: () => setStep("connect"),
      body: (
        <ConnectStepPanel
          definition={currentDef}
          readiness={readiness}
          connections={connections}
          emailInfo={emailInfo}
          resourceName={resourceName}
          onResourceNameChange={setResourceName}
          addingResource={addingResource}
          onAddResource={() => void addResource()}
          onRefresh={() => void refreshChecks(currentDef)}
          busy={busy}
          error={error}
          onFinishLater={() => void saveLater()}
        />
      ),
    },
    {
      id: "test",
      title: "Send yourself a test",
      upcomingSubtitle: "A sample run, nothing real is sent",
      completedSummary: step3Summary,
      onEdit: () => setStep("test"),
      body: (
        <TestStepPanel
          definition={currentDef}
          samplePayload={sampleForTrigger(currentDef, firstResource)}
          testRun={testRun}
          onRunTest={() => void runSampleTest()}
          onSkipTest={() => void skipTest()}
          onFinishLater={() => void saveLater()}
          busy={busy}
          error={error}
          extraContent={isChatTrigger ? <ChatTest workflowId={wf.id} draft={currentDef} onRun={(id) => setTestRunId(id)} /> : undefined}
        />
      ),
    },
    {
      id: "turnon",
      title: "Turn on",
      upcomingSubtitle: "Need extra steps or branches? You can edit steps after.",
      body: (
        <TurnOnStepPanel
          definition={currentDef}
          readiness={readiness}
          testPassed={testRun?.state === "succeeded"}
          testSkipped={testSkipped}
          formLink={formLink}
          webhookLink={webhookLink}
          turnOnBlocked={turnOnBlocked}
          busy={busy}
          error={error}
          onFinishLater={() => void saveLater()}
        />
      ),
    },
  ];

  return (
    <SetupChecklistShell
      workflowId={wf.id}
      title={name || wf.name}
      subtitle={subtitle}
      definition={currentDef}
      saveStatus={saveStatus}
      onCancelEdit={onCancelEdit}
      steps={checklistSteps}
      activeIndex={index < 0 ? 0 : index}
      onSubmit={(e) => void onSubmit(e)}
    />
  );
}
