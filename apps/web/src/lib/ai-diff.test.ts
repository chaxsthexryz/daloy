import { describe, expect, it } from "vitest";
import { diffDraftSteps } from "./ai-diff";
import type { Draft } from "./graph";

const baseDraft = (): Draft => ({
  trigger: {
    type: "form",
    config: {
      fields: [
        { name: "name", label: "Name", type: "text", required: true },
        { name: "email", label: "Email", type: "email", required: true },
      ],
    },
  },
  steps: [
    {
      id: "confirm",
      type: "email",
      config: { to: "{{trigger.email}}", subject: "Booked", text: "Thanks {{trigger.name}}" },
    },
    {
      id: "wait_1",
      type: "delay",
      config: { seconds: 86_400 },
    },
    {
      id: "remind",
      type: "email",
      config: { to: "{{trigger.email}}", subject: "Reminder", text: "See you soon" },
    },
  ],
  edges: [
    { from: "confirm", to: "wait_1" },
    { from: "wait_1", to: "remind" },
  ],
});

describe("diffDraftSteps", () => {
  it("returns empty badges and rows when drafts are equivalent", () => {
    const before = baseDraft();
    const after: Draft = {
      ...baseDraft(),
      steps: [
        {
          id: "confirm",
          type: "email",
          // Reordered keys should not count as a change.
          config: { text: "Thanks {{trigger.name}}", subject: "Booked", to: "{{trigger.email}}" },
        },
        ...baseDraft().steps.slice(1),
      ],
    };

    const diff = diffDraftSteps(before, after);
    expect(diff.badges).toEqual({});
    expect(diff.rows).toEqual([]);
  });

  it("detects added and changed steps with plain-language summary rows", () => {
    const before = baseDraft();
    const after: Draft = {
      ...before,
      steps: [
        before.steps[0]!,
        {
          id: "email_owner",
          type: "email",
          config: { to: "owner@shop.ph", subject: "New booking", text: "Booking from {{trigger.name}}" },
        },
        {
          id: "wait_1",
          type: "delay",
          config: { seconds: 172_800 },
        },
        before.steps[2]!,
      ],
      edges: [
        { from: "confirm", to: "email_owner" },
        { from: "email_owner", to: "wait_1" },
        { from: "wait_1", to: "remind" },
      ],
    };

    const diff = diffDraftSteps(before, after);
    expect(diff.badges).toEqual({
      email_owner: "new",
      wait_1: "changed",
    });
    expect(diff.rows).toEqual([
      {
        stepId: "email_owner",
        stepType: "email",
        title: "New step: Gmail, Send email",
        kind: "added",
        detail: "To: owner@shop.ph",
      },
      {
        stepId: "wait_1",
        stepType: "delay",
        title: "Delay changed",
        kind: "changed",
        detail: "1 day is now 2 days",
      },
    ]);
  });

  it("reports updated config fields when destination text stays the same", () => {
    const before = baseDraft();
    const after: Draft = {
      ...before,
      steps: [
        {
          id: "confirm",
          type: "email",
          config: { to: "{{trigger.email}}", subject: "Confirmed", text: "See you tomorrow!" },
        },
        ...before.steps.slice(1),
      ],
    };

    const diff = diffDraftSteps(before, after);
    expect(diff.badges).toEqual({ confirm: "changed" });
    expect(diff.rows).toEqual([
      {
        stepId: "confirm",
        stepType: "email",
        title: "Gmail, Send email changed",
        kind: "changed",
        detail: "Updated subject, text",
      },
    ]);
  });

  it("detects disabled toggles, notes, error policies, and type replacements", () => {
    const before = baseDraft();
    const after: Draft = {
      ...before,
      steps: [
        { ...before.steps[0]!, disabled: true },
        { ...before.steps[1]!, note: "Give guests notice" },
        { id: "remind", type: "sms", config: { to: "+639171234567", message: "Reminder" } },
      ],
    };

    const diff = diffDraftSteps(before, after);
    expect(diff.badges).toEqual({
      confirm: "changed",
      wait_1: "changed",
      remind: "changed",
    });
    expect(diff.rows.map((r) => r.detail)).toEqual([
      "Turned off",
      "Updated note",
      "Replaced Gmail, Send email with UniSMS, Send an SMS",
    ]);
  });

  it("handles removed steps gracefully without polluting badges", () => {
    const before = baseDraft();
    const after: Draft = {
      ...before,
      steps: [before.steps[0]!, before.steps[2]!],
      edges: [{ from: "confirm", to: "remind" }],
    };

    const diff = diffDraftSteps(before, after);
    expect(diff.badges).toEqual({ confirm: "changed" });
    expect(diff.rows).toHaveLength(1);
    expect(diff.rows[0]?.stepId).toBe("confirm");
  });

  it("formats Tagalog labels and details when language is tl", () => {
    const before = baseDraft();
    const after: Draft = {
      ...before,
      steps: [
        before.steps[0]!,
        { id: "wait_1", type: "delay", config: { seconds: 172_800 } },
        before.steps[2]!,
      ],
    };

    const diff = diffDraftSteps(before, after, "tl");
    expect(diff.rows).toEqual([
      {
        stepId: "wait_1",
        stepType: "delay",
        title: "Nabago ang Paghihintay",
        kind: "changed",
        detail: "Ang 1 araw ay 2 araw na ngayon",
      },
    ]);
  });
});
