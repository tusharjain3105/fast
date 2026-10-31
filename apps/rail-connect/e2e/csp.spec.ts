import { expect, type Page, test } from "@playwright/test";

import { inDays, signInWithPassword } from "./helpers";

async function watch(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction("__reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation: (text: string) => void })
        .__reportViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  return violations;
}

test("the main journey runs under Fast's default CSP with no violation", async ({ page }) => {
  const violations = await watch(page);
  await page.goto("/");
  await page.getByRole("combobox", { name: "From" }).fill("new del");
  await expect(page.getByRole("listbox").getByRole("option").first()).toBeVisible();
  await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(6)}`);
  await page.goto("/trains/12951");
  await page.goto("/stations/NDLS");
  await signInWithPassword(page, "9000000011", "/");
  await page.goto(`/book/12952?date=${inDays(6)}&from=NDLS&to=BCT&cls=3A&quota=GN`);
  await page.getByLabel("Age").first().fill("30");
  await page.waitForTimeout(300);
  expect(violations).toEqual([]);
});
