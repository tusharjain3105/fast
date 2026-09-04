import { expect, test } from "@playwright/test";

/**
 * PRD-38: one file, one URL, both audiences.
 *
 * `pages/hashtags.tsx` exports a default page plus GET and POST. A browser
 * navigation renders the page, a fetch() gets JSON from the same URL, and the
 * handlers never reach the browser.
 */

test.describe("request discrimination", () => {
  test("a browser navigation renders the page", async ({ page }) => {
    await page.goto("/hashtags");
    await expect(page.getByRole("heading", { name: "Hashtags" })).toBeVisible();
    await expect(page.getByTestId("hashtags-table")).toBeVisible();
  });

  test("a fetch with no Accept header gets JSON from the same URL", async ({ page }) => {
    // The case an Accept-only rule gets wrong: a bare fetch() sends `*/*`,
    // which reads as a document request. Sec-Fetch-Dest says otherwise.
    await page.goto("/hashtags");
    const body = await page.evaluate(async () => {
      const res = await fetch("/hashtags");
      return { type: res.headers.get("content-type"), text: (await res.text()).slice(0, 40) };
    });
    expect(body.type).toContain("application/json");
    expect(body.text).toContain('"tags"');
  });

  test("a client without Sec-Fetch headers still gets the page", async ({ request }) => {
    // curl and server-to-server callers send no Fetch Metadata, so the Accept
    // fallback decides, and its default is the page.
    const res = await request.get("/hashtags", { headers: { Accept: "*/*" } });
    expect(res.headers()["content-type"]).toContain("text/html");
  });

  test("a client without Sec-Fetch headers can still ask for JSON", async ({ request }) => {
    const res = await request.get("/hashtags", { headers: { Accept: "application/json" } });
    expect(res.headers()["content-type"]).toContain("application/json");
  });

  test("POST reaches the handler rather than the page", async ({ request }) => {
    // Only GET is ambiguous; there is no HTML rendering path for a POST.
    const res = await request.post("/hashtags", { data: { tag: "rust" } });
    expect(res.headers()["content-type"]).toContain("application/json");
    // Signed out, so the handler refuses. What matters is that it answered.
    expect(res.status()).toBe(401);
  });

  test("an unhandled method returns 405 with Allow", async ({ request }) => {
    const res = await request.fetch("/hashtags", { method: "PUT" });
    expect(res.status()).toBe(405);
    expect(res.headers().allow).toBe("GET, HEAD, POST");
  });

  test("OPTIONS answers with the methods that exist", async ({ request }) => {
    const res = await request.fetch("/hashtags", { method: "OPTIONS" });
    expect(res.status()).toBe(204);
    expect(res.headers().allow).toBe("GET, HEAD, POST");
  });
});

test.describe("the page works after hydration", () => {
  test("lists hashtags fetched from its own URL", async ({ page }) => {
    await page.goto("/hashtags");
    await expect(page.getByTestId("hashtag-row").first()).toBeVisible();
    const rows = await page.getByTestId("hashtag-row").count();
    expect(rows).toBeGreaterThan(0);
  });

  test("hydrates with no console errors", async ({ page }) => {
    // A server module leaking into the bundle shows up here first: the stub
    // throws the moment anything touches it.
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/hashtags");
    await expect(page.getByTestId("hashtag-row").first()).toBeVisible();
    await page.waitForTimeout(600);
    expect(errors).toEqual([]);
  });
});

test.describe("the bundle split", () => {
  /**
   * The assertion that proves PRD-38.
   *
   * Every other test in this file passes perfectly well while the page is still
   * shipping the database to the browser. Only this one catches that.
   */
  test("the client module carries no server code", async ({ request }) => {
    const source = await (await request.get("/pages/hashtags.tsx")).text();

    for (const forbidden of [
      "trendingHashtags(", // the query function's body
      "SELECT", // its SQL
      "requireUser", // auth, reached only from the handler
      "followHashtag",
      "lib/db",
      "lib/auth",
      "domain/rbac",
    ]) {
      expect(source, `client module leaked ${forbidden}`).not.toContain(forbidden);
    }
  });

  test("the client module carries no handler exports", async ({ request }) => {
    const source = await (await request.get("/pages/hashtags.tsx")).text();
    expect(source).not.toMatch(/\bexport\s+(async\s+)?function\s+(GET|POST)\b/);
    expect(source).not.toMatch(/\bGET\s*(,|\})/);
  });

  test("the client module keeps its page code", async ({ request }) => {
    // The strip must remove the handlers without touching the page.
    const source = await (await request.get("/pages/hashtags.tsx")).text();
    expect(source).toContain("HashtagsPage");
    expect(source).toContain("hashtags-table");
  });

  test("the server module is replaced by throwing stand-ins", async ({ request }) => {
    const stub = await (await request.get("/lib/hashtags.server.ts")).text();
    expect(stub).toContain("serverOnly");
    expect(stub).toContain("trendingHashtags");
    // The real implementation is gone, names and all.
    expect(stub).not.toContain("SELECT");
    expect(stub).not.toContain("db.query");
  });
});
