import { expect, test } from "@playwright/test";

// The seed's "draft-ideas" is a draft by Ada, who has no account: nobody may read it.
const SEEDED_DRAFT = "/articles/draft-ideas";
const ANONYMOUS = { headers: { Cookie: "" } };

test.describe("draft articles by slug", () => {
  test("the API hides a draft from an anonymous request", async ({ request }) => {
    const res = await request.get(`/api${SEEDED_DRAFT}`, ANONYMOUS);
    expect(res.status()).toBe(404);
  });

  test("the server-rendered draft page leaks nothing to an anonymous visitor", async ({
    request,
  }) => {
    const html = await (await request.get(SEEDED_DRAFT, ANONYMOUS)).text();
    expect(html).not.toContain("Draft: things to write about");
    expect(html).not.toContain("still a draft");
  });

  test("an anonymous visitor cannot like or comment on a draft", async ({ request }) => {
    const like = await request.post(`/api${SEEDED_DRAFT}/like`, { ...ANONYMOUS, data: {} });
    expect(like.status()).toBe(404);
    const comment = await request.post(`/api${SEEDED_DRAFT}/comments`, {
      ...ANONYMOUS,
      data: { author: "Mallory", body: "found your draft" },
    });
    expect(comment.status()).toBe(404);
  });

  test("the author still sees their own draft, and others do not", async ({ page, request }) => {
    const login = await page.request.post("/api/auth/login", {
      data: { email: "demo@fast.dev", password: "password123" },
    });
    expect(login.ok()).toBe(true);
    const created = await page.request.post("/api/articles", {
      data: { title: "Private Thoughts", body: "Only the author reads this.", status: "draft" },
    });
    const { slug } = (await created.json()) as { slug: string };

    expect((await page.request.get(`/api/articles/${slug}`)).status()).toBe(200);
    await page.goto(`/articles/${slug}`);
    await expect(page.getByTestId("article-title")).toHaveText("Private Thoughts");
    await expect(page.getByTestId("article-body")).toHaveText("Only the author reads this.");

    expect((await request.get(`/api/articles/${slug}`, ANONYMOUS)).status()).toBe(404);
  });
});
