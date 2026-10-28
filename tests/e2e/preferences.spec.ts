// PRD-144 task 3: preferences are right on the first frame in every render mode, under
// the strict CSP, with JavaScript off too; a write reaches another tab; .applied toggles
// from "system" on the first click. Runs under fast dev (playwright.config.ts) and
// fast build + start (playwright.start.config.ts).
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

const MODES = ["static", "isr", "ppr", "ssr"] as const;

interface FirstFrame {
  theme: string | null;
  accent: string | null;
  density: string;
  scale: string;
  rowHeight: string;
  scheme: string;
}

declare global {
  interface Window {
    __firstFrame?: FirstFrame;
    __violations?: string[];
  }
}

// Recorded in the first animation frame, before anything hydration does could show.
function recordFirstFrame(): void {
  window.__violations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    window.__violations?.push(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
  });
  requestAnimationFrame(() => {
    const html = document.documentElement;
    window.__firstFrame = {
      theme: html.getAttribute("data-theme"),
      accent: html.getAttribute("data-accent"),
      density: [...html.classList].filter((name) => name.startsWith("density-")).join(" "),
      scale: html.style.getPropertyValue("--font-scale"),
      rowHeight: html.style.getPropertyValue("--row-h"),
      scheme: html.style.getPropertyValue("color-scheme"),
    };
  });
}

async function newContext(
  browser: Browser,
  baseURL: string,
  options: { scheme?: "light" | "dark"; cookies?: Record<string, string>; javaScript?: boolean } = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL,
    colorScheme: options.scheme ?? "light",
    javaScriptEnabled: options.javaScript ?? true,
  });
  await context.addInitScript(recordFirstFrame);
  const cookies = Object.entries(options.cookies ?? {}).map(([name, value]) => ({
    name: `fast-pref-${name}`,
    value: encodeURIComponent(value),
    url: baseURL,
  }));
  if (cookies.length > 0) await context.addCookies(cookies);
  return context;
}

async function firstFrame(page: Page, mode: string): Promise<FirstFrame> {
  await page.goto(`/preferences/${mode}`);
  await expect(page.getByTestId("prefs-mode")).toHaveText(mode);
  await page.waitForFunction(() => window.__firstFrame !== undefined);
  return (await page.evaluate(() => window.__firstFrame)) as FirstFrame;
}

async function expectNoViolations(page: Page): Promise<void> {
  // Reports are queued as tasks; give them a beat to arrive before checking none did.
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__violations)).toEqual([]);
}

const DEFAULTS_LIGHT: FirstFrame = {
  theme: "light",
  accent: "#336699",
  density: "density-comfortable",
  scale: "1",
  rowHeight: "40px",
  scheme: "light",
};

const CASES: { name: string; scheme?: "light" | "dark"; cookies: Record<string, string>; frame: FirstFrame }[] = [
  { name: "no cookie, a light OS", cookies: {}, frame: DEFAULTS_LIGHT },
  {
    name: "no cookie, a dark OS",
    scheme: "dark",
    cookies: {},
    frame: { ...DEFAULTS_LIGHT, theme: "dark", scheme: "dark" },
  },
  {
    name: "each value stored",
    cookies: { theme: "dark", fontScale: "1.25", accent: "#aabbcc", density: "compact" },
    frame: {
      theme: "dark",
      accent: "#aabbcc",
      density: "density-compact",
      scale: "1.25",
      rowHeight: "28px",
      scheme: "dark",
    },
  },
  {
    name: "light stored on a dark OS",
    scheme: "dark",
    cookies: { theme: "light" },
    frame: DEFAULTS_LIGHT,
  },
  {
    name: "system stored on a dark OS",
    scheme: "dark",
    cookies: { theme: "system" },
    frame: { ...DEFAULTS_LIGHT, theme: "dark", scheme: "dark" },
  },
  {
    name: "tampered: unknown value, out of range, off step, failing pattern",
    cookies: { theme: "blue", fontScale: "2", accent: "#12345z", density: "cramped" },
    frame: DEFAULTS_LIGHT,
  },
  {
    name: "tampered: markup and a CSS break-out",
    cookies: {
      theme: '"><script>window.__injected=1;alert(1)</script>',
      fontScale: "1.23",
      accent: '#336699" onmouseover="window.__injected=1',
      density: "compact x",
    },
    frame: DEFAULTS_LIGHT,
  },
];

// What an injected value would leave behind: <html>'s attribute names, <head>'s elements,
// and a flag the injected script would set.
async function documentShape(page: Page): Promise<{ html: string[]; head: string[]; injected: boolean }> {
  return page.evaluate(() => ({
    html: document.documentElement.getAttributeNames().sort(),
    head: [...document.head.children].map((element) => element.tagName),
    injected: "__injected" in window,
  }));
}

// The cookies as the browser holds them, by name, to check nothing rewrote one.
async function storedCookies(context: BrowserContext): Promise<Record<string, string>> {
  const cookies = await context.cookies();
  return Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie.value]));
}

// ---------------------------------------------------------------------------
// Task 3: the first frame in every render mode
// ---------------------------------------------------------------------------

test.describe("preferences: the first frame in every render mode", () => {
  for (const mode of MODES) {
    test(`${mode}: every case is applied before the first frame, with no violation`, async ({
      browser,
      baseURL,
    }) => {
      let clean: Awaited<ReturnType<typeof documentShape>> | undefined;
      for (const entry of CASES) {
        const context = await newContext(browser, baseURL ?? "", {
          scheme: entry.scheme,
          cookies: entry.cookies,
        });
        try {
          const page = await context.newPage();
          const dialogs: string[] = [];
          page.on("dialog", (dialog) => {
            dialogs.push(dialog.message());
            void dialog.dismiss();
          });
          const before = await storedCookies(context);
          expect([entry.name, await firstFrame(page, mode)]).toEqual([entry.name, entry.frame]);
          // Nothing a value carries reaches the document, runs, or rewrites the cookie.
          const shape = await documentShape(page);
          clean ??= shape;
          expect([entry.name, shape]).toEqual([entry.name, { ...clean, injected: false }]);
          expect(shape.html).toEqual(["class", "data-accent", "data-theme", "lang", "style"]);
          expect(dialogs).toEqual([]);
          expect(await storedCookies(context)).toEqual(before);
          // Hydration keeps it, and the text shows the visitor's own choice.
          await expect(page.getByTestId("prefs-applied")).toHaveText(entry.frame.theme ?? "");
          expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe(
            entry.frame.theme,
          );
          await expectNoViolations(page);
        } finally {
          await context.close();
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Task 3: JavaScript off, a toggle from system, another tab, the cost
// ---------------------------------------------------------------------------

test.describe("preferences: without JavaScript", () => {
  for (const mode of MODES) {
    test(`${mode}: the page follows the OS through CSS`, async ({ browser, baseURL }) => {
      for (const scheme of ["light", "dark"] as const) {
        const context = await newContext(browser, baseURL ?? "", { scheme, javaScript: false });
        try {
          const page = await context.newPage();
          await page.goto(`/preferences/${mode}`);
          const background = await page
            .locator("main.prefs")
            .evaluate((element) => getComputedStyle(element).backgroundColor);
          expect([scheme, background]).toEqual([
            scheme,
            scheme === "dark" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)",
          ]);
        } finally {
          await context.close();
        }
      }
    });
  }

  test("ssr: the server writes the stored choice, so it holds with JavaScript off", async ({
    browser,
    baseURL,
  }) => {
    const context = await newContext(browser, baseURL ?? "", {
      javaScript: false,
      cookies: { theme: "dark", fontScale: "1.5" },
    });
    try {
      const page = await context.newPage();
      await page.goto("/preferences/ssr");
      const html = page.locator("html");
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect(html).toHaveAttribute("style", /--font-scale:\s*1\.5/);
      const background = await page
        .locator("main.prefs")
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(background).toBe("rgb(0, 0, 0)");
    } finally {
      await context.close();
    }
  });
});

test.describe("preferences: writing", () => {
  for (const mode of MODES) {
    test(`${mode}: .applied toggles from system on the first click, and another tab follows`, async ({
      browser,
      baseURL,
    }) => {
      const context = await newContext(browser, baseURL ?? "", { scheme: "dark" });
      try {
        const page = await context.newPage();
        const other = await context.newPage();
        await firstFrame(page, mode);
        await firstFrame(other, mode);
        await expect(page.getByTestId("prefs-theme")).toHaveText("system");
        await expect(page.getByTestId("prefs-applied")).toHaveText("dark");

        await page.getByTestId("prefs-toggle").click();
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
        await expect(page.getByTestId("prefs-theme")).toHaveText("light");
        const cookies = await context.cookies();
        const stored = cookies.find((cookie) => cookie.name === "fast-pref-theme");
        expect(stored?.value).toBe("light");
        expect(stored?.httpOnly).toBe(false);
        expect(stored?.sameSite).toBe("Lax");
        expect(stored?.path).toBe("/");

        await expect(other.locator("html")).toHaveAttribute("data-theme", "light");
        await expect(other.getByTestId("prefs-applied")).toHaveText("light");

        await other.getByTestId("prefs-toggle").click();
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        await expect(page.getByTestId("prefs-theme")).toHaveText("dark");
        await expectNoViolations(page);
        await expectNoViolations(other);
      } finally {
        await context.close();
      }
    });
  }
});

test.describe("preferences: FR4 cost", () => {
  test("the script is within its size budget and runs in under 1 ms", async ({ page }) => {
    const response = await page.request.get("/preferences/static");
    const html = await response.text();
    expect(response.headers().vary ?? "").not.toMatch(/cookie/i);
    // A cached page whose components read a preference stays cached for a visitor with one.
    for (const mode of ["static", "isr", "ppr"]) {
      const cached = await page.request.get(`/preferences/${mode}`, {
        headers: { cookie: "fast-pref-theme=dark" },
      });
      expect([mode, cached.headers()["x-fast-cache"]]).not.toEqual([mode, "BYPASS"]);
    }
    const script = /<script[^>]*>(\(function\(\)\{var h=document[\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(script).toBeDefined();
    const bytes = Buffer.byteLength(script ?? "");
    // 1 KB for a theme, about 250 bytes for each of the three further preferences.
    expect(bytes).toBeLessThanOrEqual(1024 + 3 * 250);
    // Timed on a page of this origin that has no policy, so running it from a string is allowed.
    await page.route("**/__fr4", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>fr4</title>" }),
    );
    await page.goto("/__fr4");
    const timing = await page.evaluate((source) => {
      const run = (): number => {
        const start = performance.now();
        (0, eval)(source);
        return performance.now() - start;
      };
      const first = run();
      const runs = Array.from({ length: 50 }, run).sort((a, b) => a - b);
      return { first, median: runs[25] ?? 0 };
    }, script ?? "");
    test.info().annotations.push({
      type: "FR4",
      description: `${bytes} bytes; first run ${timing.first.toFixed(3)} ms, median ${timing.median.toFixed(3)} ms`,
    });
    console.log(`[FR4] ${bytes} bytes; first run ${timing.first.toFixed(3)} ms, median ${timing.median.toFixed(3)} ms`);
    expect(timing.median).toBeLessThan(1);
  });
});

// ---------------------------------------------------------------------------
// Task 3: a flow page (PRD-150) under the same head script and policy
// ---------------------------------------------------------------------------

test.describe("preferences: a flow page", () => {
  test("the stored choice holds through a flow's steps and a reload, with no violation", async ({
    browser,
    baseURL,
  }) => {
    const context = await newContext(browser, baseURL ?? "", { cookies: { theme: "dark" } });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const response = await page.goto("/flow-page");
      expect(await response?.text()).toContain('data-theme="dark"');
      await page.waitForFunction(() => window.__firstFrame !== undefined);
      expect((await page.evaluate(() => window.__firstFrame))?.theme).toBe("dark");
      await page.waitForLoadState("networkidle");

      await page.getByTestId("flow-name").fill("Ada");
      await page.getByTestId("flow-begin").click();
      await expect(page.getByTestId("flow-step")).toHaveText("Details for Ada");
      await page.getByTestId("flow-next").click();
      await expect(page.getByTestId("flow-step")).toHaveText("Review Ada");

      await page.reload();
      await expect(page.getByTestId("flow-step")).toHaveText("Review Ada");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      expect((await page.evaluate(() => window.__firstFrame))?.theme).toBe("dark");
      await expectNoViolations(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
