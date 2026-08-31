import { expect, test } from "@playwright/test";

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

  test("a signed-in author sees only their own drafts", async ({ request }) => {
    const login = await request.post("/api/auth/login", {
      data: { email: "demo@fast.dev", password: "password123" },
    });
    expect(login.ok()).toBe(true);

    const res = await request.get("/api/articles?status=draft");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { articles: { status: string; author: string }[] };
    expect(body.articles.every((a) => a.status === "draft")).toBe(true);
    expect(body.articles.every((a) => a.author === "demo@fast.dev")).toBe(true);
  });
});
