import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiPromptBox } from "./AiPromptBox";
import { AnimatedCounter } from "./AnimatedCounter";
import { buildActivityCalendar, GitHubActivity } from "./GitHubActivity";
import { LanguageContext } from "./Language";
import { StreamingResponse } from "./StreamingResponse";
import { ThemeSelector } from "./ThemeSelector";

function wrap(node: React.ReactNode) {
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: "en", setLanguage: () => undefined }}>{node}</LanguageContext.Provider>,
  );
}

describe("RareUI components integration", () => {
  it("renders AnimatedCounter with sr-only value and 0..9 digit wheels", () => {
    const html = wrap(<AnimatedCounter value={42} suffix="%" />);
    expect(html).toContain('data-slot="animated-counter"');
    expect(html).toContain("42%");
    expect(html).toContain('class="rare-counter-stack"');
  });

  it("builds Sunday-aligned GitHubActivity calendar and renders tray", () => {
    const now = new Date(2026, 10, 28, 12, 0, 0).getTime();
    const runs = [
      {
        id: "r1",
        workflowId: "w1",
        workflowName: "Receipt sync",
        version: 1,
        state: "succeeded",
        test: false,
        live: true,
        reference: "REQ-1",
        createdAt: new Date(2026, 10, 28, 10, 0, 0).toISOString(),
        finishedAt: new Date(2026, 10, 28, 10, 0, 1).toISOString(),
        needsReview: false,
        deliveryFailed: false,
        superseded: false,
        error: null,
        triggerPayload: {},
      },
    ];
    const days = buildActivityCalendar(runs, 12, now);
    expect(days).toHaveLength(12 * 7);
    expect(days[days.length - 1]!.count).toBe(1);
    expect(days[days.length - 1]!.level).toBe(4);

    const html = wrap(
      <GitHubActivity
        runs={runs}
        running={[{ id: "w1", name: "Receipt sync", runsToday: 3 }]}
        owner
        weeks={12}
      />,
    );
    expect(html).toContain('data-slot="github-activity"');
    expect(html).toContain("Running automations (1)");
  });

  it("renders ThemeSelector with accessible System, Light, and Dark radio inputs", () => {
    const html = wrap(<ThemeSelector value="dark" onChange={() => undefined} />);
    expect(html).toContain('data-slot="theme-selector"');
    expect(html).toContain('value="system"');
    expect(html).toContain('value="light"');
    expect(html).toContain('checked="" value="dark"');
  });

  it("renders AiPromptBox with Library button and omits hold-to-think-harder / attachments", () => {
    const html = wrap(
      <AiPromptBox
        value=""
        onChange={() => undefined}
        onSubmit={() => undefined}
        starters={[{ role: "Salon", text: "Send booking reminder." }]}
        placeholders={["When someone fills my form..."]}
      />,
    );
    expect(html).toContain('data-slot="prompt-box"');
    expect(html).toContain(">Library<");
    expect(html).not.toMatch(/think harder|attach|web search/i);
  });

  it("renders StreamingResponse markdown and action bar cleanly", () => {
    const html = wrap(<StreamingResponse text={"Here is a **draft** with `email`.\n- Step 1"} animateOnMount={false} />);
    expect(html).toContain('data-slot="streaming-response"');
    expect(html).toContain("<strong>");
    expect(html).toContain('class="rare-stream-inline-code"');
    expect(html).toContain('aria-label="Copy response"');
  });

  it("enforces >= 13px floor and reduced-motion rules in rare-ui.css", () => {
    const css = readFileSync(resolve(__dirname, "rare-ui.css"), "utf8");
    expect(css).toContain("prefers-reduced-motion: reduce");
    const smallPx = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
      .map((m) => Number(m[1]))
      .filter((px) => px < 13);
    expect(smallPx).toEqual([]);
  });
});
