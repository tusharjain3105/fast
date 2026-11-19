import { expect, type Page, test } from "@playwright/test";

// PRD-69: the browser loads only the visited route's modules, so a route's module-level
// query() runs on that route's pages and no other. Before, the boot script imported every
// route module, and loading /login fired the home page's articles query.
//
// The home page's `articlesQuery` is the module-level query here: it fetches
// /api/articles?status=published in the browser.

const HOME_QUERY = "/api/articles?status=published";

interface Seen {
  api: string[];
  pages: string[];
}

/** The API calls and route page modules the browser asks for. */
function watch(page: Page): Seen {
  const seen: Seen = { api: [], pages: [] };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) seen.api.push(url.pathname + url.search);
    // Dev serves each module at its source path; a page module is a routes/ file not under _ui.
    if (/^\/routes\/(?!_)[^?]*\.tsx$/.test(url.pathname) && !url.pathname.endsWith("_layout.tsx")) {
      seen.pages.push(decodeURIComponent(url.pathname));
    }
  });
  return seen;
}

test.describe("route modules load when their route is visited", () => {
  const PAGES: [string, string][] = [
    ["/login", "/routes/login/index.tsx"],
    ["/new", "/routes/new/index.tsx"],
    ["/drafts", "/routes/drafts/index.tsx"],
    ["/articles/hello-fast", "/routes/articles/[slug]/index.tsx"],
  ];

  for (const [path, module] of PAGES) {
    test(`${path}: imports its own page module only, and runs no other route's query`, async ({
      page,
    }) => {
      const seen = watch(page);
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("#root")).not.toBeEmpty();

      expect(seen.pages).toEqual([module]);
      expect(seen.api, `${path} fired: ${seen.api.join(", ")}`).not.toContain(HOME_QUERY);
    });
  }

  test("/: runs its own query", async ({ page }) => {
    const seen = watch(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByText("Hello, Fast")).toBeVisible();
    expect(seen.pages).toEqual(["/routes/index.tsx"]);
  });

  test("a client navigation loads the next route and runs its query then", async ({ page }) => {
    const seen = watch(page);
    await page.goto("/login", { waitUntil: "networkidle" });
    expect(seen.api).not.toContain(HOME_QUERY);
    await page.evaluate(() => ((window as { kept?: boolean }).kept = true));

    await page.getByTestId("nav-home").click();
    await expect(page.getByText("Hello, Fast")).toBeVisible();
    await expect(page).toHaveTitle("Articles | Blog");
    expect(seen.pages).toEqual(["/routes/login/index.tsx", "/routes/index.tsx"]);
    expect(seen.api).toContain(HOME_QUERY);
    // Still the same document: the navigation was client-side.
    expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(true);
  });
});
