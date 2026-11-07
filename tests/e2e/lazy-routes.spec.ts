// PRD-69: the browser imports only the visited route's modules. Another route's code loads
// when it is visited, or is fetched without running on `<a prefetch>` hover, and a
// module-level query() in it runs only once it is visited. Under the default CSP, in
// fast dev (playwright.config.ts) and fast build + start (playwright.start.config.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

// Dev serves the source module, a build its content-hashed chunk at the same path.
const OTHER_MODULE = /\/routes\/lazy\/other(-[a-z0-9]{8})?\.(tsx|js)$/;
const OTHER_QUERY = "/lazy/hits?from=other";

interface Seen {
  requests: string[];
  violations: string[];
}

async function watch(page: Page): Promise<Seen> {
  const seen: Seen = { requests: [], violations: [] };
  page.on("request", (request) => {
    const url = new URL(request.url());
    seen.requests.push(url.pathname + url.search);
  });
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) seen.violations.push(message.text());
  });
  await page.exposeFunction("__reportViolation", (text: string) => seen.violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation: (text: string) => void })
        .__reportViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  return seen;
}

function loadedOther(seen: Seen): boolean {
  return seen.requests.some((request) => OTHER_MODULE.test(decodeURIComponent(request)));
}

test.describe("lazy route modules", () => {
  test("a page loads without another route's module or query", async ({ page }) => {
    const seen = await watch(page);
    const response = await page.goto("/lazy", { waitUntil: "networkidle" });
    expect(response?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
    await expect(page.getByTestId("lazy-index")).toBeVisible();

    expect(loadedOther(seen)).toBe(false);
    expect(seen.requests).not.toContain(OTHER_QUERY);
    expect(seen.violations).toEqual([]);
  });

  test("prefetch fetches the route's code without running it; the visit runs it", async ({
    page,
  }) => {
    const seen = await watch(page);
    await page.goto("/lazy", { waitUntil: "networkidle" });
    await page.evaluate(() => ((window as { kept?: boolean }).kept = true));

    const link = page.getByTestId("lazy-to-other");
    const preloaded = page.waitForRequest((request) =>
      OTHER_MODULE.test(decodeURIComponent(new URL(request.url()).pathname)),
    );
    await link.hover();
    await preloaded;
    await page.waitForLoadState("networkidle");
    expect(seen.requests).not.toContain(OTHER_QUERY);

    await link.click();
    await expect(page.getByTestId("lazy-other")).toHaveText("other");
    await expect(page).toHaveTitle(/Lazy other/);
    expect(seen.requests).toContain(OTHER_QUERY);
    expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(true);

    await page.waitForTimeout(300);
    expect(seen.violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRD-69 review: a built page preloads its chunks under the strict CSP
// ---------------------------------------------------------------------------

/**
 * The modules the page asked for before its client entry had even arrived: what its
 * preload links fetched. Without them a route's chunk is requested only once the entry runs.
 */
function preloadedAhead(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const entry = entries.find((e) => new URL(e.name).pathname.includes("/client-entry-"));
    if (entry === undefined) return [];
    return entries
      .filter((e) => e.name.endsWith(".js") && e.startTime < entry.responseEnd)
      .map((e) => decodeURIComponent(new URL(e.name).pathname));
  });
}

test.describe("built pages preload their route chunks", () => {
  for (const mode of ["ssr", "static", "isr", "ppr"]) {
    test(`${mode}: the route's and layouts' chunks are preloaded, with no violation`, async ({
      page,
    }) => {
      const seen = await watch(page);
      const response = await page.goto(`/csp/sweep/${mode}`, { waitUntil: "networkidle" });
      const html = (await response?.text()) ?? "";
      test.skip(!html.includes("/.fast/dist/client-entry-"), "fast dev serves source modules");
      await expect(page.getByTestId("sweep-mode")).toHaveText(mode);

      const preloaded = await preloadedAhead(page);
      expect(preloaded).toContainEqual(
        expect.stringMatching(new RegExp(`^/routes/csp/sweep/${mode}-[a-z0-9]{8}\\.js$`)),
      );
      expect(preloaded).toContainEqual(
        expect.stringMatching(/^\/routes\/csp\/sweep\/_layout-[a-z0-9]{8}\.js$/),
      );
      await page.waitForTimeout(300);
      expect(seen.violations).toEqual([]);
    });
  }

  test("a server-nav route's chunk loads under the policy after its partial", async ({ page }) => {
    const seen = await watch(page);
    await page.goto("/lazy", { waitUntil: "networkidle" });
    await page.evaluate(() => ((window as { kept?: boolean }).kept = true));
    await page.getByTestId("lazy-to-served").click();
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();
    expect(seen.requests.some((request) => request.startsWith("/__fast/nav/server-nav"))).toBe(
      true,
    );
    expect(
      seen.requests.some((request) =>
        /\/routes\/server-nav\/index(-[a-z0-9]{8})?\.(tsx|js)$/.test(request),
      ),
    ).toBe(true);
    expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(true);
    await page.waitForTimeout(300);
    expect(seen.violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRD-69 review: navigation edge cases and hot updates on a lazy route
// ---------------------------------------------------------------------------

async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => ((window as { kept?: boolean }).kept = true));
}

function sameDocument(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => (window as { kept?: boolean }).kept);
}

test.describe("lazy routes: navigation", () => {
  test("two quick navigations: the second wins, whenever the first's code arrives", async ({
    page,
  }) => {
    let releaseOther: () => void = () => {};
    const held = new Promise<void>((resolve) => (releaseOther = resolve));
    await page.route(
      (url) => OTHER_MODULE.test(decodeURIComponent(url.pathname)),
      async (route) => {
        await held;
        await route.continue();
      },
    );
    await page.goto("/lazy", { waitUntil: "networkidle" });
    await markDocument(page);

    await page.getByTestId("lazy-to-other").click();
    await expect(page).toHaveURL(/\/lazy\/other$/);
    // The page on screen stays while the other route's code is held back.
    await page.getByTestId("lazy-to-served").click();
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();

    releaseOther();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/server-nav$/);
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();
    await expect(page.getByTestId("lazy-other")).toHaveCount(0);
    expect(await sameDocument(page)).toBe(true);
  });

  test("back and forward across a lazily loaded route stay client-side", async ({ page }) => {
    await page.goto("/lazy", { waitUntil: "networkidle" });
    await markDocument(page);
    await page.getByTestId("lazy-to-other").click();
    await expect(page.getByTestId("lazy-other-label")).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId("lazy-index")).toBeVisible();
    await page.goForward();
    await expect(page.getByTestId("lazy-other-label")).toBeVisible();
    await expect(page).toHaveTitle(/Lazy other/);
    expect(await sameDocument(page)).toBe(true);
  });

  test("a route whose code 404s is loaded in full, once, with no loop", async ({ page }) => {
    await page.route(
      (url) => OTHER_MODULE.test(decodeURIComponent(url.pathname)),
      (route) => route.fulfill({ status: 404, body: "gone" }),
    );
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) documents.push(new URL(request.url()).pathname);
    });
    await page.goto("/lazy", { waitUntil: "networkidle" });
    await markDocument(page);

    await page.getByTestId("lazy-to-other").click();
    await expect(page).toHaveURL(/\/lazy\/other$/);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    // The server's page is on screen; only the full load reached it.
    await expect(page.getByTestId("lazy-other-label")).toBeVisible();
    expect(await sameDocument(page)).toBeUndefined();
    expect(documents).toEqual(["/lazy", "/lazy/other"]);
  });
});

test.describe("lazy routes: hot updates", () => {
  const FILE = join(__dirname, "fixture-app", "routes", "lazy", "other.tsx");

  test("an edit to a route loaded on navigation swaps it in place", async ({ page }) => {
    const response = await page.goto("/lazy", { waitUntil: "networkidle" });
    const html = (await response?.text()) ?? "";
    test.skip(html.includes("/.fast/dist/client-entry-"), "a built app has no hot updates");
    await markDocument(page);
    await page.getByTestId("lazy-to-other").click();
    await expect(page.getByTestId("lazy-other-label")).toHaveText("other page");

    const original = readFileSync(FILE, "utf8");
    try {
      writeFileSync(FILE, original.replace(">other page<", ">other page, edited<"));
      await expect(page.getByTestId("lazy-other-label")).toHaveText("other page, edited", {
        timeout: 10_000,
      });
      expect(await sameDocument(page)).toBe(true);
    } finally {
      writeFileSync(FILE, original);
    }
    await expect(page.getByTestId("lazy-other-label")).toHaveText("other page", {
      timeout: 10_000,
    });
  });
});
