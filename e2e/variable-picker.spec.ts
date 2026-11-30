import { expect, test } from "@playwright/test";

// E3: the variable picker puts a reference at the cursor of the focused text field, offers only upstream data, and shows sample output from the last test.
test("click a variable to insert it at the cursor, upstream only, with a preview from the last test, on desktop and phone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Email").fill(`e3-${Date.now()}@test.local`);
  await page.getByLabel("Password").fill("e2e test password 1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const wf = await (await page.request.post("/workflows", { data: { name: "Picker", slug: `picker-${Date.now()}` } })).json();
  const definition = {
    trigger: { type: "form", config: { fields: [{ name: "email", label: "Email", type: "email", required: true }, { name: "note", label: "Note", type: "text", required: true }] } },
    steps: [
      { id: "read", type: "ai", config: { task: "extract", input: "{{trigger.note}}", fields: { amount: "Total", store: "Store name" } } },
      { id: "check", type: "condition", config: { condition: { left: "{{steps.read.output.amount}}", op: "gt", right: 100 } } },
      { id: "mail", type: "email", config: { to: "{{trigger.email}}", subject: "Hello !", text: "Hi" } },
      { id: "other", type: "email", config: { to: "x@example.com", subject: "Other", text: "Hi" } },
    ],
    edges: [
      { from: "read", to: "check" },
      { from: "check", to: "mail", on: "true" },
      { from: "check", to: "other", on: "false" },
    ],
  };
  const saved = await page.request.post(`/workflows/${wf.id}/versions`, { data: { definition, publish: false } });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/w/${wf.id}`);
  const explain = page.locator(".e5-drawer").filter({ hasText: "Explain this flow" });
  if (await explain.isVisible().catch(() => false)) await explain.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Diagram", exact: true }).click();
  await page.locator('.react-flow__node[data-id="mail"]').click();

  const picker = page.getByRole("region", { name: "Insert data from earlier steps" });
  // Only data that can exist before this step: the trigger and "read" (and "check"), not the sibling "other" or this step.
  await expect(picker.getByRole("group", { name: "From the trigger" })).toBeVisible();
  await expect(picker.getByRole("group", { name: "From read" })).toBeVisible();
  await expect(picker.getByRole("group", { name: "From other" })).toHaveCount(0);
  await expect(picker.getByRole("group", { name: "From mail" })).toHaveCount(0);
  await expect(picker).toContainText("{{secrets.name}}");

  // At the cursor in TemplateField: between "Hello " and "!".
  const subject = page.locator('.a7-template-input[data-field-label="Subject"]');
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await picker.getByRole("button", { name: "Insert {{steps.read.output.amount}}" }).click();
  await expect(subject).toHaveAttribute("data-value", "Hello {{steps.read.output.amount}}!");
  await expect(picker.getByRole("status")).toContainText("Inserted {{steps.read.output.amount}} into Subject");

  // + Insert data popover on Message inserts a chip as well.
  const messageWrap = page.locator(".a7-template-wrap").filter({ hasText: "Message" }).first();
  await messageWrap.getByRole("button", { name: "+ Insert data" }).click();
  const pop = page.getByRole("dialog", { name: "Insert data" });
  await pop.getByRole("button").filter({ hasText: /Email/ }).first().click();
  await expect(messageWrap.locator(".a7-template-input")).toHaveAttribute("data-value", /\{\{trigger\.email\}\}/);

  // The last test's sample output shows next to each earlier step's fields.
  await page.getByRole("button", { name: "Test this step", exact: true }).click();
  await expect(picker.getByRole("group", { name: "From read" }).locator(".a7-var-preview").first()).toBeVisible({ timeout: 30_000 });

  // The phone sheet works the same way.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await page.getByRole("button", { name: /Send email.*mail/ }).click();
  const sheet = page.getByRole("dialog", { name: "Edit step" });
  await sheet.locator('.a7-template-input[data-field-label="Subject"]').click();
  await sheet.getByRole("button", { name: "Insert {{trigger.note}}" }).click();
  await expect(sheet.locator('.a7-template-input[data-field-label="Subject"]')).toHaveAttribute("data-value", /\{\{trigger\.note\}\}/);
});
