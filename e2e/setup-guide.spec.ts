import { expect, test } from "@playwright/test";
import { addStep } from "./editor-steps";

// R2b: the setup guide, a sample test that goes out of date on an edit, the failing example, and the Turn on summary.
test("try a sample, see it go out of date, then turn on from the summary", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Email").fill(`r2b-${Date.now()}@test.local`);
  await page.getByLabel("Password").fill("e2e test password 1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.goto("/#/new");
  await page.getByLabel("Name").fill("Guide check");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Guide check", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "List", exact: true }).click();
  await addStep(page, "approval");
  await page.getByRole("button", { name: "Test run", exact: true }).click();

  const sample = page.locator(".a7-panel");
  await expect(sample).toContainText("Sample data");
  await expect(sample.locator(".message.error")).toHaveCount(0);

  await sample.getByRole("button", { name: "Start test run" }).click();
  await expect(sample).toContainText("The last sample test passed.", { timeout: 30_000 });
  await expect(sample.locator(".badge").first()).toBeVisible();

  // Adding a step changes the draft, so the old result is out of date.
  await page.getByRole("button", { name: /Approval.*approval_1/ }).click();
  await addStep(page, "email", { after: "approval_1", branch: "approved" });
  await page.getByRole("button", { name: "Test run", exact: true }).click();
  await expect(sample).toContainText("Out of date");

  // The failing example removes the email's recipient from a copy; the real draft keeps passing its checks.
  await sample.getByRole("button", { name: "Show a failing example instead" }).click();
  await expect(sample).toContainText("Gmail, Send email has no recipient.");
  await expect(sample.locator(".message.error")).toHaveCount(0);

  // Explain this flow opens the right drawer and reads from the draft.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Explain this flow/ }).click();
  const explain = page.locator(".e5-drawer").filter({ hasText: "In plain words" });
  await expect(explain).toContainText("You run it");
  await expect(explain).toContainText("Send email");
  await explain.getByRole("button", { name: "Close", exact: true }).click();

  // Turn on shows the apps, what changes and sample test status, and waits for the owner.
  await page.getByRole("button", { name: "Publish" }).click();
  const turnOn = page.getByRole("dialog", { name: "Turn on this automation" });
  await expect(turnOn).toContainText("Out of date");
  await turnOn.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".a7-chip")).toHaveText("Draft");
});

test("Booking with a GCash or QR Ph deposit omits PayMongo, adds a resource inline, and flags SMS plan blockers", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Email").fill(`preflight-${Date.now()}@test.local`);
  await page.getByLabel("Password").fill("e2e test password 1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  await page.goto("/#/new");
  await page.getByRole("button", { name: "Use this: Booking with a GCash or QR Ph deposit" }).click();
  await expect(page).toHaveURL(/#\/a\/[^/]+$/);
  await page.getByRole("link", { name: "Edit steps" }).click();
  await expect(page).toHaveURL(/#\/w\/[^/]+$/);
  const explain = page.locator(".e5-drawer").filter({ hasText: "Explain this flow" });
  if (await explain.isVisible().catch(() => false)) {
    await explain.getByRole("button", { name: "Close", exact: true }).click();
  }
  await page.getByRole("button", { name: "Test run", exact: true }).click();

  await expect(page.getByText(/Left: connect PayMongo/)).toHaveCount(0);
  const sample = page.locator(".a7-panel");
  await expect(sample).toContainText("Add at least one room or resource");
  await expect(sample.getByRole("button", { name: "Start test run" })).toBeDisabled();

  // Create a room inline and verify Start test run becomes enabled.
  await sample.getByLabel("Add a room or resource").fill("Deluxe Room");
  await sample.getByRole("button", { name: "Add", exact: true }).click();
  await expect(sample.getByText("Add at least one room or resource")).toHaveCount(0, { timeout: 15_000 });
  await expect(sample.getByRole("button", { name: "Start test run" })).toBeEnabled();
  await sample.getByRole("button", { name: "Start test run" }).click();
  await expect(sample).toContainText("The last sample test passed.", { timeout: 30_000 });

  // Simulate Preview plan (0 SMS) via server readiness + GET /usage and verify Publish > Turn on blocks with a clear reason.
  await page.route("**/usage", async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...json, plan: "preview", label: "Preview", sms: { used: 0, limit: 0, resetsOn: "2026-12-01" } }) });
  });
  await page.route("**/workflows/readiness", async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as { ready: boolean; blockers: { id: string; kind: string; text: string; fix?: string }[]; warnings: unknown[] };
    const blocker = { id: "sms_not_on_plan", kind: "operator", text: "SMS sending is not included on the Preview plan (0 SMS per month). Ask kymavo to move you to a paid plan before turning on.", fix: "#/settings" };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...json, ready: false, blockers: [...json.blockers, blocker] }) });
  });
  await page.reload();
  await page.getByRole("button", { name: "Test run", exact: true }).click();
  await expect(sample).toContainText("SMS sending is not included on the Preview plan");
  await page.getByRole("button", { name: "Publish" }).click();
  const turnOn = page.getByRole("dialog", { name: "Turn on this automation" });
  await expect(turnOn).toContainText("SMS sending is not included on the Preview plan");
  await expect(turnOn.getByRole("button", { name: "Turn on", exact: true })).toBeDisabled();
});
