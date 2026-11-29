import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskAi } from "./AiDraft";
import { SettingsPage } from "./AppSettings";
import { FeedbackPage } from "./Feedback";
import { LanguageContext } from "./Language";
import { WorkflowHead } from "./Runs";
import type { Draft } from "./lib/graph";
import type { User } from "./Team";

const owner: User = { id: "u1", workspaceId: "w1", email: "maria@resort.ph", role: "owner", displayName: "Maria" };

const render = (node: React.ReactElement) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>
      {node}
    </LanguageContext.Provider>,
  );

describe("Console Blocks flow parity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders AskAi header, form, and controls", () => {
    const draft: Draft = { trigger: { type: "manual", config: {} }, steps: [], edges: [] };
    const html = render(<AskAi workflowId="wf-test" draft={draft} onApply={() => undefined} />);
    expect(html).toContain('id="ask-ai-heading"');
    expect(html).toContain("Ask the AI");
    expect(html).toContain("What should this workflow do?");
    expect(html).toContain(">Send<");
  });

  it("renders Support hub with FAQ, Send feedback form, and Patch notes & updates", () => {
    const html = render(<FeedbackPage />);
    expect(html).toContain("<h1>Support</h1>");
    expect(html).toContain("All systems operational");
    expect(html).toContain("Frequently asked questions");
    expect(html).toContain("How do GCash receipt checks work?");
    expect(html).toContain("Send feedback");
    expect(html).toContain("Patch notes &amp; updates");
    expect(html).toContain(">v2.4<");
  });

  it("renders Settings account quick links alongside required regions", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    // Name and password sit on Settings itself (decision 0164); Support is in the sidebar.
    const html = render(<SettingsPage user={owner} onName={() => undefined} />);
    expect(html).toContain("Account &amp; Security");
    expect(html).toContain('id="display-name"');
    expect(html).toContain('id="current-password"');
  });

  it("renders unified WorkflowHead with status badge and Steps/Activity/Versions segmented tabs", () => {
    const wf = { id: "wf-1", name: "Log receipts", slug: "log-receipts", createdAt: "2026-11-29T00:00:00Z", live: { version: 1, definition: {}, createdAt: "2026-11-29T00:00:00Z" } } as unknown as Parameters<typeof WorkflowHead>[0]["wf"];
    const html = render(<WorkflowHead workflowId="wf-1" wf={wf} here="activity" />);
    expect(html).toContain("act-wf-head");
    expect(html).toContain("act-wf-tabs");
    expect(html).toContain(">Live<");
    expect(html).toContain(">Steps<");
    expect(html).toContain(">Activity<");
    expect(html).toContain(">Versions<");
  });
});
