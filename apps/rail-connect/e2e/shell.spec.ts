import { expect, test } from "@playwright/test";

test.describe("rail-connect shell", () => {
  test("home: 200, app title, strict CSP", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(/rail-connect/);
    const csp = response?.headers()["content-security-policy"] ?? "";
    const scriptSrc = csp.split(";").find((part) => part.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toContain("unsafe-inline");
  });

  test("theme cookie: dark is on <html> in the server HTML", async ({ request }) => {
    const response = await request.get("/", { headers: { cookie: "fast-pref-theme=dark" } });
    const html = await response.text();
    expect(html).toMatch(/<html[^>]*data-theme="dark"/);
  });
});
