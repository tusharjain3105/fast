import { expect, test } from "@playwright/test";

import { signUp } from "./mailbox";

// GET /api/articles?status=draft had no session check at all, while POST on the
// same route correctly 401s. An unauthenticated request got back every author's
// unpublished drafts, bodies and author emails included.
test.describe("draft visibility", () => {
  test("an anonymous request cannot list drafts", async ({ request }) => {
    const res = await request.get("/api/articles?status=draft", {
      headers: { Cookie: "" },
    });
    expect(res.status()).toBe(401);
  });

  test("published articles stay public", async ({ request }) => {
    const res = await request.get("/api/articles?status=published", {
      headers: { Cookie: "" },
    });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { articles: { status: string }[] };
    expect(body.articles.length).toBeGreaterThan(0);
    expect(body.articles.every((a) => a.status === "published")).toBe(true);
  });

  test("a signed-in author sees only their own drafts", async ({ page }) => {
    const author = await signUp(page);
    const drafted = await page.request.post("/api/articles", {
      data: { title: "Mine", body: "A draft of my own.", status: "draft" },
    });
    expect(drafted.ok()).toBe(true);

    const res = await page.request.get("/api/articles?status=draft");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { articles: { status: string; author: string }[] };
    expect(body.articles.every((a) => a.status === "draft")).toBe(true);
    expect(body.articles.length).toBe(1);
    expect(body.articles.every((a) => a.author === author)).toBe(true);
  });

  // The page renders on the server without the session, so it must not read drafts there.
  test("the server-rendered /drafts page leaks no drafts to an anonymous visitor", async ({
    request,
  }) => {
    const res = await request.get("/drafts", { headers: { Cookie: "" } });
    const html = await res.text();
    expect(html).not.toContain("Draft: things to write about");
    expect(html).not.toContain("demo@fast.dev");
  });

  test("an anonymous visit to home makes no drafts request", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("status=draft")) calls.push(r.url());
    });
    await page.goto("/", { waitUntil: "networkidle" });
    expect(calls).toEqual([]);
  });
});
