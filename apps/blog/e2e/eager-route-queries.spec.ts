import { expect, test } from "@playwright/test";

// KNOWN BUG, recorded rather than fixed. Marked test.fail() so it runs, stays
// green while broken, and turns red the moment someone fixes it.
//
// The client boot script eagerly imports every route module so SPA navigation
// works:
//   import * as Route0 from "/pages/index.tsx";
//   import * as Route1 from "/pages/drafts/index.tsx";
//   import * as Route4 from "/pages/articles/[slug]/index.tsx";
//
// Each of those modules declares a top-level query(), which the framework docs
// encourage because the SSR pipeline awaits its _ssrPromise to serialize data
// for hydration. A top-level query() runs at import time, so every route's query
// fires on every page load, for routes the visitor is not on.
//
// Loading the blog home currently issues:
//   GET /api/auth/me                      (expected, layout auth nav)
//   GET /api/articles?status=published    (redundant, SSR already serialized it)
//   GET /api/articles?status=draft        (the /drafts route's query)
//   GET /api/articles/                    (the [slug] route, with an empty slug)
//   GET /api/articles/                    (again)
//
// This scales with route count: a 30-route app fires 30 queries per page load.
test.describe("route module side effects", () => {
  test.fail();
  test("loading one route does not run other routes' queries", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith("/api/")) calls.push(u.pathname + u.search);
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(500);

    const foreign = calls.filter(
      (c) => c.includes("status=draft") || /^\/api\/articles\/$/.test(c),
    );
    expect(
      foreign,
      `home page fired queries belonging to other routes: ${calls.join(", ")}`,
    ).toEqual([]);
  });
});
