import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ContourLines,
  CopyMorphButton,
  HoldToConfirm,
  PillTabs,
  ShimmerText,
  SpringAccordion,
  SpringReveal,
  UsageRing,
} from "./index";

describe("Motion Brew primitives", () => {
  it("renders PillTabs in tabs, group, and nav modes with ARIA attributes and badges", () => {
    const tabsHtml = renderToStaticMarkup(
      <PillTabs
        mode="tabs"
        label="Thread filter"
        value="needs"
        items={[
          { id: "all", label: "All" },
          { id: "needs", label: "Needs staff", badge: 3 },
        ]}
      />,
    );
    expect(tabsHtml).toContain('role="tablist"');
    expect(tabsHtml).toContain('role="tab"');
    expect(tabsHtml).toContain('aria-selected="true"');
    expect(tabsHtml).toContain(">3</span>");

    const groupHtml = renderToStaticMarkup(
      <PillTabs
        mode="group"
        label="Status filter"
        value="live"
        items={[
          { id: "all", label: "All" },
          { id: "live", label: "Live" },
        ]}
      />,
    );
    expect(groupHtml).toContain('role="group"');
    expect(groupHtml).toContain('aria-pressed="true"');

    const navHtml = renderToStaticMarkup(
      <PillTabs
        mode="nav"
        label="Workflow tabs"
        value="steps"
        items={[
          { id: "steps", label: "Steps", href: "#/w/1" },
          { id: "activity", label: "Activity", href: "#/w/1/runs" },
        ]}
      />,
    );
    expect(navHtml).toContain("<nav");
    expect(navHtml).toContain('aria-current="page"');
  });

  it("renders ShimmerText with configured tag and shimmer class", () => {
    const html = renderToStaticMarkup(<ShimmerText text="Thinking..." as="p" className="extra" />);
    expect(html).toContain("<p");
    expect(html).toContain("mb-shimmer");
    expect(html).toContain("extra");
    expect(html).toContain("Thinking...");
  });

  it("renders HoldToConfirm with label and disabled state", () => {
    const html = renderToStaticMarkup(
      <HoldToConfirm disabled onConfirm={() => undefined}>
        Delete
      </HoldToConfirm>,
    );
    expect(html).toContain("mb-hold-btn");
    expect(html).toContain("disabled");
    expect(html).toContain("Delete");
  });

  it("renders SpringAccordion and SpringReveal with defaultOpen state", () => {
    const html = renderToStaticMarkup(
      <SpringAccordion
        defaultOpen={["a"]}
        items={[
          { id: "a", title: "Question A", content: <p>Answer A</p> },
          { id: "b", title: "Question B", content: <p>Answer B</p> },
        ]}
      />,
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Answer A");

    const revealHtml = renderToStaticMarkup(
      <SpringReveal open={true}>
        <span>Revealed body</span>
      </SpringReveal>,
    );
    expect(revealHtml).toContain("mb-reveal");
    expect(revealHtml).toContain("Revealed body");
  });

  it("renders UsageRing with accessible percentage label and health segments", () => {
    const html = renderToStaticMarkup(
      <UsageRing ok={8} waiting={1} failed={1} pct={80} label="Health" segments={10} />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Health: 80%"');
    expect(html).toContain("Health");
  });

  it("renders CopyMorphButton with label and aria-label", () => {
    const html = renderToStaticMarkup(
      <CopyMorphButton value="https://example.com" label="Copy" ariaLabel="Copy form link" />,
    );
    expect(html).toContain("mb-copy-btn");
    expect(html).toContain('aria-label="Copy form link"');
    expect(html).toContain("Copy");
  });

  it("renders ContourLines canvas wrapper", () => {
    const html = renderToStaticMarkup(<ContourLines className="au-contour" />);
    expect(html).toContain("mb-contour");
    expect(html).toContain("au-contour");
    expect(html).toContain("<canvas");
  });
});
