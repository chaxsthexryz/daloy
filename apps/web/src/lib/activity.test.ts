import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunSummary } from "../api";
import { LanguageContext } from "../Language";
import { filterWorkflowRuns, isProblemRun, problemCalloutSummary, runCardSubtitle, runCardTitle, stepPillInfo, WorkflowHead } from "../Runs";
import { versionBadge, versionCompareTarget } from "../Versions";
import { clock, longDate, startedAt } from "./activity";
import { translate } from "./locale";
import { activityTranslations } from "./locale-activity";

// Local-time constructors keep these independent of the machine's time zone.
const now = new Date(2026, 10, 20, 15, 0).getTime();

describe("startedAt", () => {
  it("says Today or Yesterday with the time, as the Activity frames do", () => {
    expect(startedAt(new Date(2026, 10, 20, 10, 42).toISOString(), now)).toBe("Today, 10:42 AM");
    expect(startedAt(new Date(2026, 10, 19, 16, 34).toISOString(), now)).toBe("Yesterday, 4:34 PM");
    expect(startedAt(new Date(2026, 10, 20, 0, 5).toISOString(), now)).toBe("Today, 12:05 AM");
  });
  it("gives the short date for anything older, and the year only when it differs", () => {
    expect(startedAt(new Date(2026, 10, 16, 9, 12).toISOString(), now)).toBe("Nov 16, 9:12 AM");
    expect(startedAt(new Date(2025, 11, 31, 23, 59).toISOString(), now)).toBe("Dec 31, 2025, 11:59 PM");
  });
  it("speaks Tagalog for the day words", () => {
    expect(startedAt(new Date(2026, 10, 20, 10, 42).toISOString(), now, "tl")).toBe("Ngayon, 10:42 AM");
    expect(startedAt(new Date(2026, 10, 19, 16, 34).toISOString(), now, "tl")).toBe("Kahapon, 4:34 PM");
  });
  it("treats a time later today (clock skew) as today", () => {
    expect(startedAt(new Date(2026, 10, 20, 15, 1).toISOString(), now)).toBe("Today, 3:01 PM");
  });
});

describe("Activity wording in Tagalog", () => {
  it("keeps every braced value of the English text", () => {
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const [en, tl] of Object.entries(activityTranslations)) expect(names(tl), en).toEqual(names(en));
  });
});

describe("clock and longDate", () => {
  it("formats with plain spaces, so text matches what people type and tests read", () => {
    expect(clock(new Date(2026, 10, 20, 10, 42, 3).toISOString())).toBe("10:42 AM");
    expect(clock(new Date(2026, 10, 20, 10, 42, 3).toISOString(), true)).toBe("10:42:03 AM");
    expect(longDate(now)).toBe("Friday, 20 November 2026");
    expect(longDate(new Date(2026, 10, 17).getTime())).toBe("Tuesday, 17 November 2026");
  });
});

const mkRun = (over: Partial<RunSummary> = {}): RunSummary => ({
  id: "run-1",
  workflowId: "wf-1",
  workflowName: "Spa booking",
  reference: null,
  version: 1,
  state: "succeeded",
  test: false,
  live: true,
  error: null,
  triggerPayload: {},
  needsReview: false,
  createdAt: "2026-11-20T02:00:00Z",
  finishedAt: "2026-11-20T02:00:02Z",
  ...over,
});

describe("Activity tab helpers (E4)", () => {
  const t = (source: string, values?: Record<string, string | number>) => translate("en", source, values);

  it("filters runs into All, Problems, and Tests", () => {
    const ok = mkRun({ id: "ok" });
    const failed = mkRun({ id: "fail", state: "failed", error: "step mail: Connect Gmail again" });
    const review = mkRun({ id: "rev", state: "needs_review", needsReview: true });
    const deliveryBad = mkRun({ id: "del", deliveryFailed: true });
    const preview = mkRun({ id: "test", test: true, live: false });
    const all = [ok, failed, review, deliveryBad, preview];

    expect(isProblemRun(ok)).toBe(false);
    expect(isProblemRun(failed)).toBe(true);
    expect(isProblemRun(review)).toBe(true);
    expect(isProblemRun(deliveryBad)).toBe(true);

    expect(filterWorkflowRuns(all, "all").map((r) => r.id)).toEqual(["ok", "fail", "rev", "del", "test"]);
    expect(filterWorkflowRuns(all, "problems").map((r) => r.id)).toEqual(["fail", "rev", "del"]);
    expect(filterWorkflowRuns(all, "tests").map((r) => r.id)).toEqual(["test"]);
  });

  it("summarizes problem callout banner honestly", () => {
    expect(problemCalloutSummary([mkRun()], t)).toBeNull();
    expect(problemCalloutSummary([mkRun({ state: "needs_review", needsReview: true })], t)).toBe("1 run is waiting for your review.");
    expect(problemCalloutSummary([mkRun({ state: "failed" })], t)).toBe("1 run needs attention.");
    expect(
      problemCalloutSummary(
        [
          mkRun({ id: "a", state: "failed", error: "step mail: Gmail rejected token" }),
          mkRun({ id: "b", state: "failed", error: "step mail: Gmail rejected token" }),
        ],
        t,
      ),
    ).toBe("2 runs had the same problem. One fix covers them.");
    expect(
      problemCalloutSummary(
        [
          mkRun({ id: "a", state: "failed", error: "HTTP 500" }),
          mkRun({ id: "b", state: "failed", error: "HTTP 404" }),
        ],
        t,
      ),
    ).toBe("2 runs need attention.");
  });

  it("formats RunRow titles, subtitles, and step pills", () => {
    expect(runCardTitle(mkRun({ reference: "REQ-1001" }), "form", "en", t)).toBe("A form is submitted · REQ-1001");
    expect(runCardTitle(mkRun({ test: true, live: false }), "form", "en", t)).toBe("Preview (nothing sent)");
    expect(runCardSubtitle(mkRun({ state: "failed", error: "step remind: Connect Gmail again" }), t)).toBe("Connect Gmail again");
    expect(runCardSubtitle(mkRun({ state: "succeeded" }), t)).toBe("All steps passed in 2.0 s.");

    expect(stepPillInfo({ state: "failed", outcome: "not_sent" })).toEqual({ key: "bad", label: "Not sent" });
    expect(stepPillInfo({ state: "failed", outcome: null })).toEqual({ key: "bad", label: "Failed" });
    expect(stepPillInfo({ state: "succeeded", outcome: null })).toEqual({ key: "done", label: "Done" });
  });
});

describe("Versions tab helpers and WorkflowHead (E4)", () => {
  it("labels Live, Draft, and Earlier badges and picks live comparison targets", () => {
    expect(versionBadge({ version: 3, published: true }, 3)).toEqual({ key: "live", label: "Live" });
    expect(versionBadge({ version: 4, published: false }, 3)).toEqual({ key: "draft", label: "Draft" });
    expect(versionBadge({ version: 2, published: true }, 3)).toEqual({ key: "earlier", label: "Earlier" });

    expect(versionCompareTarget(2, 3)).toEqual({ target: 3, againstLive: true });
    expect(versionCompareTarget(3, 3)).toEqual({ target: 2, againstLive: false });
    expect(versionCompareTarget(1, undefined)).toEqual({ target: null, againstLive: false });
  });

  it("renders WorkflowHead with 3-column actions and active Versions or Activity tab", () => {
    const wf = {
      id: "wf-1",
      name: "Spa booking",
      slug: "spa-booking",
      createdAt: "2026-11-29T00:00:00Z",
      live: { version: 3 },
      pausedAt: null,
    };
    const html = renderToStaticMarkup(
      createElement(
        LanguageContext.Provider,
        { value: { language: "en", setLanguage: () => undefined } },
        createElement(WorkflowHead, { workflowId: "wf-1", wf, here: "versions" }),
      ),
    );
    expect(html).toContain("act-wf-head");
    expect(html).toContain('aria-label="More actions"');
    expect(html).toContain(">Test run<");
    expect(html).toContain(">Publish<");
    expect(html).toContain('href="#/w/wf-1/versions" aria-current="page"');
  });
});
