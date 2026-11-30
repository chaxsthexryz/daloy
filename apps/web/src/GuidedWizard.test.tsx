import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { officeRequestDefinition, PURCHASE_REQUEST, purchaseRequestDefinition, type GeneratedSetup, type WorkflowDefinition } from "@daloy/engine";
import { ConnectStepPanel, renderChecklistRail, TestStepPanel, type ChecklistStepDef } from "./GuidedSteps";
import { GeneratedWizard } from "./GuidedWizard";
import { LanguageContext } from "./Language";
import { PurchaseWizard, SetupWizard } from "./OfficeRequests";

const appointmentDef: WorkflowDefinition = {
  trigger: {
    type: "form",
    config: {
      fields: [
        { name: "name", label: "Name", type: "text", required: true },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "service", label: "Service", type: "text", required: true },
        { name: "appointment_at", label: "Time", type: "datetime", timezone: "Asia/Manila", required: true },
      ],
    },
  },
  steps: [
    { id: "wait_for_day_before", type: "delay", config: { until: "{{trigger.appointment_at}}", offsetSeconds: -86400 } },
    { id: "remind", type: "email", config: { to: "{{trigger.email}}", subject: "Reminder", text: "See you soon." } },
  ],
  edges: [{ from: "wait_for_day_before", to: "remind" }],
};

const baseWorkflow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Appointment reminder",
  slug: "appointment-reminder",
  createdAt: "2026-11-26T00:00:00Z",
  trigger: { id: "22222222-2222-4222-8222-222222222222", type: "form", webhookPath: null },
  live: null,
  latest: {
    id: "v1",
    version: 1,
    published: false,
    createdAt: "2026-11-26T00:00:00Z",
    definition: appointmentDef,
  },
};

function renderWizard(step: GeneratedSetup["step"]) {
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
      <GeneratedWizard
        wf={baseWorkflow}
        setup={{ kind: "generated", template: "appointment-reminder", step, answers: { offsetSeconds: "-86400", reminderText: "See you tomorrow!" } }}
        onDone={async () => undefined}
      />
    </LanguageContext.Provider>,
  );
}

function findElements(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child) => findElements(child, match));
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  const own = match(el) ? [el] : [];
  const children = el.props?.children as ReactNode;
  return [...own, ...findElements(children, match)];
}

describe("GeneratedWizard (S1 vertical setup checklist)", () => {
  it("renders header icons, no breadcrumbs, Edit steps link, and Step 1 questions", () => {
    const html = renderWizard("questions");
    expect(html).not.toContain("gp-crumb");
    expect(html).not.toContain("Breadcrumb");
    expect(html).toContain('href="#/w/11111111-1111-4111-8111-111111111111"');
    expect(html).toContain("Edit steps");
    expect(html).toContain("Draft, saved just now");
    expect(html).toContain('data-mark="form"');
    expect(html).toContain('data-mark="gmail"');
    expect(html).toContain("Answer a few questions");
    expect(html).toContain("When to send the reminder");
    expect(html).toContain("Reminder email wording");
    expect(html).toContain("Continue");
    expect(html).toContain("Finish later");
    expect(html).toContain('data-state="current"');
    expect(html).toContain('data-state="upcoming"');
  });

  it("renders progression through Step 2, Step 3, and Step 4 with collapsed Edit rows", () => {
    const step2Html = renderWizard("connect");
    expect(step2Html).toContain('data-state="complete"');
    expect(step2Html).toContain("Edit");
    expect(step2Html).toContain("Connect what is required");
    expect(step2Html).toContain("dc-conn-row");
    expect(step2Html).toContain("Not connected");
    expect(step2Html).toContain("Connect");

    const step3Html = renderWizard("test");
    expect(step3Html).toContain("Send yourself a test");
    expect(step3Html).toContain("Sample trigger data");
    expect(step3Html).toContain("Run test");
    expect(step3Html).toContain("Skip test");
    expect(step3Html).toContain("Continue");

    const step4Html = renderWizard("turnon");
    expect(step4Html).toContain("Turn on");
    expect(step4Html).toContain("What happens once it is on");
    expect(step4Html).toContain("Share link");
    expect(step4Html).toContain("/forms/22222222-2222-4222-8222-222222222222");
    expect(step4Html).toContain("Copy form link");
    expect(step4Html).toContain("Copy embed code");
  });

  it("renders connected app rows, inline resource creation, and live test step preview", () => {
    const connectHtml = renderToStaticMarkup(
      <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
        <ConnectStepPanel
          definition={{
            trigger: { type: "telegram_message", config: { from: "anyone", requireFile: false } },
            steps: [{ id: "add_row", type: "sheets", config: {} }],
            edges: [],
          }}
          readiness={{
            ready: false,
            blockers: [
              { id: "r1", kind: "resource", severity: "blocker", text: "Add at least one room or resource", fix: "#/bookings?tab=rooms" },
              { id: "c1", kind: "connect", severity: "blocker", app: "google_sheets", text: "Connect Google Sheets", fix: "#/apps?app=google_sheets" },
            ],
            warnings: [],
          }}
          connections={[{ provider: "telegram", status: "active", account: "@lunaspa_bot", destination: null }]}
          emailInfo={null}
          resourceName=""
          onResourceNameChange={() => undefined}
          addingResource={false}
          onAddResource={() => undefined}
          onRefresh={() => undefined}
          busy={false}
          error=""
          onFinishLater={() => undefined}
        />
      </LanguageContext.Provider>,
    );
    expect(connectHtml).toContain("Telegram");
    expect(connectHtml).toContain("Connected as @lunaspa_bot");
    expect(connectHtml).toContain("Change");
    expect(connectHtml).toContain("Google Sheets");
    expect(connectHtml).toContain("Not connected");
    expect(connectHtml).toContain("Add a room or resource");

    const testHtml = renderToStaticMarkup(
      <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
        <TestStepPanel
          definition={appointmentDef}
          samplePayload={{ name: "Maria Santos", email: "maria@example.com" }}
          testRun={{
            id: "run-1",
            workflowId: baseWorkflow.id,
            workflowName: baseWorkflow.name,
            reference: null,
            version: 1,
            state: "succeeded",
            test: true,
            live: false,
            error: null,
            triggerPayload: {},
            needsReview: false,
            createdAt: "2026-11-30T00:00:00Z",
            finishedAt: "2026-11-30T00:00:02Z",
            steps: [
              { id: "sr1", stepId: "wait_for_day_before", attempt: 1, state: "succeeded", input: null, output: null, error: null, branch: null, inputTokens: null, outputTokens: null, outcome: null, resolvedBy: null, resolvedAt: null, createdAt: "2026-11-30T00:00:00Z", finishedAt: "2026-11-30T00:00:01Z" },
              { id: "sr2", stepId: "remind", attempt: 1, state: "succeeded", input: null, output: null, error: null, branch: null, inputTokens: null, outputTokens: null, outcome: null, resolvedBy: null, resolvedAt: null, createdAt: "2026-11-30T00:00:01Z", finishedAt: "2026-11-30T00:00:02Z" },
            ],
          }}
          onRunTest={() => undefined}
          onSkipTest={() => undefined}
          onFinishLater={() => undefined}
          busy={false}
          error=""
        />
      </LanguageContext.Provider>,
    );
    expect(testHtml).toContain("Test passed with sample data. Nothing real was sent or saved.");
    expect(testHtml).toContain("Run the test again");
    expect(testHtml).toContain("Maria Santos");
    expect(testHtml).toContain("succeeded");
  });

  it("triggers completed-step Edit callback to jump back to an earlier step", () => {
    const jumpToStep1 = vi.fn();
    const jumpToStep2 = vi.fn();
    const steps: ChecklistStepDef[] = [
      { id: "questions", title: "Answer a few questions", upcomingSubtitle: "Sub 1", completedSummary: "Name set", onEdit: jumpToStep1 },
      { id: "connect", title: "Connect what is required", upcomingSubtitle: "Sub 2", completedSummary: "Gmail ready", onEdit: jumpToStep2 },
      { id: "test", title: "Send yourself a test", upcomingSubtitle: "Sub 3", body: <p>Active test</p> },
      { id: "turnon", title: "Turn on", upcomingSubtitle: "Sub 4" },
    ];
    const element = renderChecklistRail(steps, 2, (s) => s);
    const editButtons = findElements(element, (el) => el.type === "button" && el.props.className === "dc-edit-btn");
    expect(editButtons).toHaveLength(2);
    (editButtons[0]!.props.onClick as () => void)();
    (editButtons[1]!.props.onClick as () => void)();
    expect(jumpToStep1).toHaveBeenCalledTimes(1);
    expect(jumpToStep2).toHaveBeenCalledTimes(1);
  });
});

describe("OfficeRequests wizards (S1 vertical setup checklist)", () => {
  it("renders SetupWizard with the 4-step vertical checklist and Office request fields", () => {
    const answers = { name: "Office requests", notifyEmail: "office@example.com", extraFields: ["location" as const], sheets: true, slack: false };
    const html = renderToStaticMarkup(
      <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
        <SetupWizard
          wf={{
            ...baseWorkflow,
            name: "Office requests",
            latest: { id: "v1", version: 1, published: false, createdAt: "2026-11-30T00:00:00Z", definition: officeRequestDefinition(answers, "en") },
          }}
          setup={{ template: "office-request", step: "name", answers }}
          onLive={async () => undefined}
        />
      </LanguageContext.Provider>,
    );
    expect(html).toContain("dc-rail");
    expect(html).toContain("Answer a few questions");
    expect(html).toContain("Send the office notification to");
    expect(html).toContain("A row in your Google Sheet");
    expect(html).toContain("Continue");
    expect(html).toContain("Finish later");
    expect(html).toContain("Edit steps");
    expect(html).not.toContain("gp-crumb");
  });

  it("renders PurchaseWizard at Step 4 with completed Edit buttons and Turn on summary", () => {
    const answers = { name: "Purchase requests", approver: "boss@example.com", purchasingEmail: "buy@example.com", outlook: false, teams: true };
    const html = renderToStaticMarkup(
      <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
        <PurchaseWizard
          wf={{
            ...baseWorkflow,
            name: "Purchase requests",
            latest: { id: "v1", version: 1, published: false, createdAt: "2026-11-30T00:00:00Z", definition: purchaseRequestDefinition(answers, "en") },
          }}
          setup={{ template: PURCHASE_REQUEST, step: "review", answers }}
          onLive={async () => undefined}
        />
      </LanguageContext.Provider>,
    );
    expect(html).toContain("dc-rail");
    expect(html).toContain("What happens once it is on");
    expect(html).toContain("Turn on");
    expect(html).toContain("Edit");
    expect(html).toContain("Approver: boss@example.com");
  });
});
