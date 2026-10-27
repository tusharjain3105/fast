// PRD-150 task 4 (FR7, U15): urls: true gives each step a path; run.Screen renders the
// step's screen; a step change moves focus to the new heading and announces it.
import { expect, type Page, test } from "@playwright/test";

function streamOpen(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/steps" && r.status() === 200,
  );
}

async function begin(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/flow-steps");
  await expect(page).toHaveURL(/\/flow-steps\/name$/);
  await page.waitForLoadState("networkidle");
  await page.getByTestId("steps-name").fill("Ada");
  const open = streamOpen(page);
  await page.getByTestId("steps-next").click();
  await expect(page.getByTestId("steps-heading")).toHaveText("Confirm Ada");
  await open;
}

test.describe("flow steps with urls, screens and focus", () => {
  test("the bare page and a stale step's path redirect to the current step", async ({ page }) => {
    await page.context().clearCookies();
    const res = await page.goto("/flow-steps");
    expect(new URL(res?.url() ?? "").pathname).toBe("/flow-steps/name");
    await expect(page).toHaveTitle("Your name");
    await expect(page.getByTestId("steps-heading")).toHaveText("What is your name?");
    await begin(page);
    await page.goto("/flow-steps/name");
    await expect(page).toHaveURL(/\/flow-steps\/confirm$/);
  });

  test("a step change updates the URL, moves focus to the new heading and announces it", async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "warning" || msg.type() === "error") problems.push(msg.text());
    });
    await begin(page);
    await expect(page).toHaveURL(/\/flow-steps\/confirm$/);
    await expect(page.getByTestId("steps-heading")).toBeFocused();
    await expect(page.locator("#fast-step-announcer")).toHaveText("Confirm Ada");
    await page.getByTestId("steps-finish").click();
    await expect(page).toHaveURL(/\/flow-steps\/finished$/);
    await expect(page.getByTestId("steps-heading")).toHaveText("Finished");
    await expect(page.getByTestId("steps-heading")).toBeFocused();
    await expect(page).toHaveTitle("All done");
    await expect(page.locator("#fast-step-announcer")).toHaveText("All done");
    expect(problems).toEqual([]);
  });

  test("not on first render: nothing is focused or announced", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/flow-steps");
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("steps-heading")).not.toBeFocused();
    await expect(page.locator("#fast-step-announcer")).toHaveCount(0);
  });

  test("Back onto an earlier step's path shows the current step and fixes the URL", async ({
    page,
  }) => {
    await begin(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/flow-steps\/confirm$/);
    await expect(page.getByTestId("steps-heading")).toHaveText("Confirm Ada");
    await page.goForward().catch(() => undefined);
    await expect(page.getByTestId("steps-heading")).toHaveText("Confirm Ada");
  });

  test("a page whose flow has no urls answers 404 for a step path", async ({ request }) => {
    const res = await request.get("/flow-page/details", { maxRedirects: 0 });
    expect(res.status()).toBe(404);
  });
});
