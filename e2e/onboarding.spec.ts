import { expect, test, type Page } from "@playwright/test";

// Navigate to Home without dismissing onboarding so the Personalize banner stays visible until dismissed/completed.
async function registerToHomeWithBanner(page: Page, tag: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Email").fill(`${tag}-${Date.now()}-${Math.floor(Math.random() * 1e5)}@test.local`);
  await page.getByLabel("Password").fill("e2e test password 1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/#\/onboarding$/);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start setup" })).toBeVisible();
}

test("new user flows signup -> 50/50 onboarding (monogram -> 3 roles -> templates) -> draft and console", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();
  await page.getByLabel("Email").fill(`signup-${Date.now()}@test.local`);
  await page.getByLabel("Password").fill("e2e test password 1");
  await page.getByRole("button", { name: "Create account" }).click();

  // New user routes directly from Sign up to full-screen #/onboarding outside sidebar shell.
  await expect(page).toHaveURL(/#\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Personalize your workspace" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await expect(page.locator("svg.vm-svg")).toHaveCount(0);

  await page.getByLabel("Workspace or display name").fill("Studio Manila");
  await expect(page.locator("svg.vm-svg")).toBeVisible();
  await expect(page.locator(".vm-node").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Step 2: 3 roles + Moving Sky Identity Card on the right stage.
  await expect(page.getByRole("heading", { name: "How will you use kymavo?" })).toBeVisible();
  for (const r of ["Personal user", "Freelancer", "Business owner"]) {
    await expect(page.getByRole("radio", { name: new RegExp(r) })).toBeVisible();
  }
  await expect(page.locator(".ob-identity-card")).toContainText("Studio Manila");
  await page.getByRole("radio", { name: /Freelancer/ }).check();
  await expect(page.locator(".ob-identity-card")).toContainText("Freelancer studio");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Step 3: Freelancer-matched templates.
  await expect(page.getByRole("heading", { name: "Templates for you" })).toBeVisible();
  await expect(page.locator(".ob-tpl-list").getByText("Qualify client leads into Airtable")).toBeVisible();
  await page.getByRole("button", { name: "Use template" }).first().click();

  await expect(page).toHaveURL(/#\/a\/[0-9a-f-]{36}$/);
  await page.goto("/#/");
  await expect(page.getByRole("link", { name: "Start setup" })).toHaveCount(0);
});

test("Not now dismisses the Personalize your workspace prompt while #/onboarding stays reachable and keeps saved name", async ({ page }) => {
  await registerToHomeWithBanner(page, "onb-dismiss");
  await expect(page.getByText("Personalize your workspace")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Set up your business");
  await page.getByRole("link", { name: "Start setup" }).click();

  await page.getByLabel("Workspace or display name").fill("Lim Studio");
  await expect(page.getByRole("button", { name: /Back to dashboard/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How will you use kymavo?" })).toBeVisible();
  await page.getByRole("radio", { name: /Personal user/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Templates for you" })).toBeVisible();
  await page.getByRole("button", { name: "Explore dashboard first" }).click();

  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole("link", { name: "Start setup" })).toHaveCount(0);

  await page.goto("/#/settings/business");
  await expect(page.getByLabel("Business name")).toHaveValue("Lim Studio");
});

test("onboarding works cleanly on mobile (390x844) and in Tagalog with no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerToHomeWithBanner(page, "onb-tl");
  await page.request.put("/settings/language", { data: { language: "tl" } });
  await page.reload();

  await page.getByRole("link", { name: "Simulan ang setup" }).click();
  await expect(page.getByRole("heading", { name: "I-personalize ang workspace mo" })).toBeVisible();
  await page.getByLabel("Pangalan ng workspace o pangalan mo").fill("Kape ni Mara");
  await page.getByRole("button", { name: "Magpatuloy" }).click();

  await expect(page.getByRole("heading", { name: "Paano mo gagamitin ang kymavo?" })).toBeVisible();
  await page.getByRole("radio", { name: /Personal na gamit/ }).check();
  await page.getByRole("button", { name: "Magpatuloy" }).click();

  await expect(page.getByRole("heading", { name: "Mga template para sa iyo" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
