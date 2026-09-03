import { test } from "@playwright/test";
for (const path of ["/", "/discover", "/login", "/hashtags"]) {
  test(`errors on ${path}`, async ({ page }) => {
    const errs: string[] = [];
    page.on("pageerror", (e) => errs.push(e.message.slice(0, 90)));
    await page.goto(`http://localhost:3007${path}`);
    await page.waitForTimeout(1200);
    console.log(`RESULT ${path}: ${errs.length === 0 ? "clean" : JSON.stringify(errs)}`);
  });
}
