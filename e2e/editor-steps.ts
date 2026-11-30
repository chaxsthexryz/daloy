import { expect, type Page } from "@playwright/test";

/**
 * U2: adds a step through the add menu, as a person would. With nothing in the flow it uses "+ Add a step at the end"; with `after`
 * it uses "Add a step after this one" in the panel of that step, which must be selected (a newly added step is). `branch` picks the
 * branch in the menu.
 */
export async function addStep(page: Page, type: string, { after, branch }: { after?: string; branch?: string } = {}) {
  await page.getByRole("button", { name: after ? "Add a step after this one" : "Add a step at the end" }).click();
  const menu = page.getByRole("dialog", { name: after ? `Add a step after ${after}` : /^Add a step / });
  if (branch) await menu.getByLabel("Branch").selectOption(branch);
  await menu.locator(`[data-type="${type}"]`).click();
  await expect(menu).toHaveCount(0);
}

/** Opens the right-hand Test run drawer via the header button (or More sheet on a phone). */
export async function openTestSettings(page: Page) {
  const heading = page.locator(".e5-drawer").getByRole("heading", { name: "Test run" });
  if (!(await heading.isVisible().catch(() => false))) {
    const direct = page.getByRole("button", { name: "Test run", exact: true });
    if (await direct.isVisible().catch(() => false)) {
      await direct.click();
    } else {
      await page.getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Test run", exact: true }).click();
    }
    await expect(heading).toBeVisible();
  }
}
