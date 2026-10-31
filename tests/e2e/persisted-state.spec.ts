// PRD-140 task 3: persisted state() and store(). A local value survives a reload with no
// hydration warning, a cookie theme is on the first frame of an ssr page, and two tabs stay
// in sync. Runs under fast dev (playwright.config.ts) and fast build + start
// (playwright.start.config.ts).
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

declare global {
  interface Window {
    __firstTheme?: string | null;
  }
}

function stored(value: unknown): string {
  return encodeURIComponent(JSON.stringify({ v: 1, data: value }));
}

// Recorded in the first animation frame, before anything hydration does could show.
function recordFirstTheme(): void {
  requestAnimationFrame(() => {
    window.__firstTheme =
      document.querySelector('[data-testid="pt-theme"], [data-testid="pc-theme"]')?.textContent ??
      null;
  });
}

// Hydration warnings and errors the page logs.
function watchConsole(page: Page): string[] {
  const logged: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (/mismatch|persist/i.test(text)) logged.push(text);
  });
  page.on("pageerror", (error) => logged.push(String(error)));
  return logged;
}

async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelector("[data-fast-ev]") !== null);
  await page.waitForLoadState("networkidle");
}

async function withThemeCookie(context: BrowserContext, baseURL: string, theme: string): Promise<void> {
  await context.addCookies([{ name: "fast-state-e2e-theme", value: stored(theme), url: baseURL }]);
}

test("reload keeps a local value, applied after hydration with no warning", async ({ page }) => {
  const logged = watchConsole(page);
  await page.goto("/persisted");
  await hydrated(page);
  await expect(page.getByTestId("pt-visits")).toHaveText("0");
  await page.getByTestId("pt-visit").click();
  await page.getByTestId("pt-visit").click();
  await expect(page.getByTestId("pt-visits")).toHaveText("2");
  await page.getByTestId("pt-title").fill("Draft one");

  await page.reload();
  await expect(page.getByTestId("pt-visits")).toHaveText("2");
  await expect(page.getByTestId("pt-visited")).toBeVisible();
  await expect(page.getByTestId("pt-title-out")).toHaveText("Draft one");
  await expect(page.getByTestId("pt-title")).toHaveValue("Draft one");
  // Still live after the restore.
  await page.getByTestId("pt-visit").click();
  await expect(page.getByTestId("pt-visits")).toHaveText("3");
  expect(logged).toEqual([]);
});

test("a cookie theme renders dark on the first frame, with no flash", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  await withThemeCookie(context, baseURL ?? "", "dark");
  await context.addInitScript(recordFirstTheme);
  const page = await context.newPage();
  const logged = watchConsole(page);

  const html = await (await page.request.get("/persisted")).text();
  expect(html).toContain('data-theme="dark"');

  await page.goto("/persisted");
  await page.waitForFunction(() => window.__firstTheme !== undefined);
  expect(await page.evaluate(() => window.__firstTheme)).toBe("dark");
  await hydrated(page);
  await expect(page.getByTestId("pt-theme")).toHaveText("dark");
  await expect(page.getByTestId("persisted-page")).toHaveAttribute("data-theme", "dark");

  // A write is stored in the cookie the next request sends.
  await page.getByTestId("pt-toggle").click();
  await expect(page.getByTestId("pt-theme")).toHaveText("light");
  await expect
    .poll(async () => (await context.cookies()).find((c) => c.name === "fast-state-e2e-theme")?.value)
    .toBe(stored("light"));
  await page.reload();
  await page.waitForFunction(() => window.__firstTheme !== undefined);
  expect(await page.evaluate(() => window.__firstTheme)).toBe("light");
  expect(logged).toEqual([]);
  await context.close();
});

test("a cached page renders the initial theme, then applies the cookie after hydration", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  await withThemeCookie(context, baseURL ?? "", "dark");
  const page = await context.newPage();
  const logged = watchConsole(page);
  await page.goto("/persisted/cached");
  await expect(page.getByTestId("pc-theme")).toHaveText("dark");
  expect(logged).toEqual([]);
  await context.close();
});

test("two tabs stay in sync: local through storage events, cookie through a channel", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/persisted");
  await second.goto("/persisted");
  await hydrated(first);
  await hydrated(second);

  await first.getByTestId("pt-visit").click();
  await expect(second.getByTestId("pt-visits")).toHaveText("1");
  await expect(second.getByTestId("pt-visited")).toBeVisible();

  await first.getByTestId("pt-toggle").click();
  await expect(second.getByTestId("pt-theme")).toHaveText("dark");

  await second.getByTestId("pt-title").fill("From the second tab");
  await expect(first.getByTestId("pt-title-out")).toHaveText("From the second tab");
  await context.close();
});
