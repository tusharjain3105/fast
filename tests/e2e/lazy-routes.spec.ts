// PRD-69: the browser imports only the visited route's modules. Another route's code loads
// when it is visited, or is fetched without running on `<a prefetch>` hover, and a
// module-level query() in it runs only once it is visited. Under the default CSP, in
// fast dev (playwright.config.ts) and fast build + start (playwright.start.config.ts).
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
