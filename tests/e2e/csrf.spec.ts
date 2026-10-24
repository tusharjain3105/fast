// PRD-78 FR4: a hand-written form posting to a route handler, with JavaScript off,
// carries its CSRF token; the same form without it is refused.
import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test.describe("CSRF tokens, JavaScript off", () => {
  test("a form with its token posts; the __Host- cookie is kept on http://localhost", async ({
    page,
    context,
  }) => {
    await page.goto("/csrf");
    const cookie = (await context.cookies()).find((c) => c.name === "__Host-fast-csrf");
    expect(cookie).toBeDefined();
    expect(cookie?.secure).toBe(true);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe("/");
    await page.fill('input[name="name"]', "ada");
    await page.click('button[type="submit"]');
    await expect(page.locator("#saved")).toHaveText("Saved ada");
  });

  test("the same form without its token is refused with 403", async ({ page }) => {
    await page.goto("/csrf");
    await page.goto("/csrf/bare");
    await page.fill('input[name="name"]', "mallory");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/csrf/submit")),
      page.click('button[type="submit"]'),
    ]);
    expect(response.status()).toBe(403);
    await expect(page.locator("body")).toContainText("Forbidden");
  });
});
