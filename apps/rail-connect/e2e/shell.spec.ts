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

test.describe("rail-connect identity", () => {
  test("dark theme cookie paints a dark page on first load", async ({ browser }) => {
    const background = async (theme: string): Promise<string> => {
      const context = await browser.newContext();
      await context.addCookies([
        { name: "fast-pref-theme", value: theme, url: test.info().project.use.baseURL ?? "" },
      ]);
      const page = await context.newPage();
      await page.goto("/");
      const color = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      await context.close();
      return color;
    };
    const light = await background("light");
    const dark = await background("dark");
    expect(light).not.toBe(dark);
    expect(dark).toBe("rgb(10, 15, 26)");
  });

  test("fonts are self-hosted", async ({ page }) => {
    const external: string[] = [];
    page.on("request", (req) => {
      if (!req.url().startsWith(test.info().project.use.baseURL ?? "")) external.push(req.url());
    });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    expect(external).toEqual([]);
    const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(family).toContain("Hind");
  });
});

test.describe("rail-connect app shell", () => {
  test("header shows the brand and main navigation", async ({ page }) => {
    await page.goto("/");
    const header = page.getByRole("banner");
    await expect(header.getByRole("link", { name: /rail.connect/i })).toBeVisible();
    await expect(header.getByRole("link", { name: "PNR status" })).toBeVisible();
  });

  test("theme toggle flips the theme and a reload keeps it", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "light" });
    const page = await context.newPage();
    await page.goto("/");
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: /dark theme/i }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { name: /light theme/i })).toBeVisible();
    await context.close();
  });
});
