import { type APIRequestContext, expect, test } from "@playwright/test";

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

// GET /api/articles/:slug and the like and comment routes looked an article up by
// slug alone, so anyone holding a draft's slug could read it, like it, or comment.
test.describe("draft visibility by slug", () => {
  const stamp = Date.now().toString(36);
  const owner = { email: `owner-${stamp}@fast.dev`, password: "password123" };
  const other = { email: `other-${stamp}@fast.dev`, password: "password123" };
  const title = `Private draft ${stamp}`;
  let slug = "";

  let ownerApi: APIRequestContext;
  let otherApi: APIRequestContext;
  let anonApi: APIRequestContext;

  test.beforeAll(async ({ playwright, baseURL }) => {
    ownerApi = await playwright.request.newContext({ baseURL });
    otherApi = await playwright.request.newContext({ baseURL });
    anonApi = await playwright.request.newContext({ baseURL });
    expect((await ownerApi.post("/api/auth/signup", { data: owner })).ok()).toBe(true);
    expect((await otherApi.post("/api/auth/signup", { data: other })).ok()).toBe(true);

    const created = await ownerApi.post("/api/articles", {
      data: { title, body: "Not ready for anyone else.", status: "draft" },
    });
    expect(created.ok()).toBe(true);
    slug = ((await created.json()) as { slug: string }).slug;
  });

  test.afterAll(async () => {
    await Promise.all([ownerApi.dispose(), otherApi.dispose(), anonApi.dispose()]);
  });

  test("an anonymous request gets 404 for a draft by slug", async () => {
    expect((await anonApi.get(`/api/articles/${slug}`)).status()).toBe(404);
    expect((await anonApi.get("/api/articles/draft-ideas")).status()).toBe(404);
  });

  test("another signed-in author gets 404 for a draft by slug", async () => {
    expect((await otherApi.get(`/api/articles/${slug}`)).status()).toBe(404);
  });

  // Weak until the page moves to per-request route data: the module-level query
  // resolves once per server, so after an earlier spec loads an article this
  // renders that one and passes either way. On a fresh server it catches the leak.
  test("the server-rendered article page leaks no draft", async () => {
    const html = await (await anonApi.get(`/articles/${slug}`)).text();
    expect(html).not.toContain(title);
  });

  test("nobody but the author can like or comment on a draft", async () => {
    for (const api of [anonApi, otherApi]) {
      expect((await api.post(`/api/articles/${slug}/like`)).status()).toBe(404);
      const comment = await api.post(`/api/articles/${slug}/comments`, {
        data: { body: "sneaky" },
      });
      expect(comment.status()).toBe(404);
    }

    const res = await ownerApi.get(`/api/articles/${slug}`);
    const body = (await res.json()) as {
      article: { likes: number };
      comments: { body: string }[];
    };
    expect(body.article.likes).toBe(0);
    expect(body.comments).toEqual([]);
  });

  test("the author still reads, likes and comments on their own draft", async () => {
    const before = (await (await ownerApi.get(`/api/articles/${slug}`)).json()) as {
      article: { title: string; likes: number };
    };
    expect(before.article.title).toBe(title);

    const like = await ownerApi.post(`/api/articles/${slug}/like`);
    expect(like.status()).toBe(200);
    expect(((await like.json()) as { likes: number }).likes).toBe(before.article.likes + 1);

    const comment = await ownerApi.post(`/api/articles/${slug}/comments`, {
      data: { body: "note to self" },
    });
    expect(comment.status()).toBe(200);
  });

  test("published articles stay readable and likeable by anyone", async () => {
    expect((await anonApi.get("/api/articles/hello-fast")).status()).toBe(200);
    expect((await anonApi.post("/api/articles/hello-fast/like")).status()).toBe(200);
  });
});
