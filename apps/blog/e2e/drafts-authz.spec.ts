import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type APIRequestContext, type BrowserContext, expect, test } from "@playwright/test";

// Asked of the OS rather than fixed: other e2e suites on this machine hold ports
// near 3399, and a hit on one of them would pass this spec against the wrong app.
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

// A second dev server on the same app.db, for checks that need the first request
// a server sees.
async function startFreshServer(): Promise<{ url: string; stop: () => void }> {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const cli = resolve(appDir, "..", "..", "packages", "cli", "src", "index.ts");
  const port = await freePort();
  const child: ChildProcess = spawn("bun", [cli, "dev", ".", "--port", String(port)], {
    cwd: appDir,
    stdio: "ignore",
  });
  const url = `http://localhost:${port}`;
  const stop = (): void => {
    child.kill();
  };
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && child.exitCode === null) {
    // The API, not a page, so the article page's query is not what resolves first.
    // Checking the title proves the server answering is this blog.
    const title = await fetch(`${url}/api/articles/hello-fast`)
      .then((r) => r.json() as Promise<{ article?: { title?: string } }>)
      .then(
        (b) => b.article?.title,
        () => undefined,
      );
    if (title === "Hello, Fast") return { url, stop };
    await new Promise((r) => setTimeout(r, 200));
  }
  stop();
  throw new Error("fresh blog dev server did not start");
}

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

  // Browser contexts, not bare request contexts, so a page opened in one carries
  // the session its API calls signed in with.
  let ownerContext: BrowserContext;
  let otherContext: BrowserContext;
  let ownerApi: APIRequestContext;
  let otherApi: APIRequestContext;
  let anonApi: APIRequestContext;

  test.beforeAll(async ({ browser, playwright, baseURL }) => {
    ownerContext = await browser.newContext({ baseURL });
    otherContext = await browser.newContext({ baseURL });
    ownerApi = ownerContext.request;
    otherApi = otherContext.request;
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
    await Promise.all([ownerContext.close(), otherContext.close(), anonApi.dispose()]);
  });

  test("an anonymous request gets 404 for a draft by slug", async () => {
    expect((await anonApi.get(`/api/articles/${slug}`)).status()).toBe(404);
    expect((await anonApi.get("/api/articles/draft-ideas")).status()).toBe(404);
  });

  test("another signed-in author gets 404 for a draft by slug", async () => {
    expect((await otherApi.get(`/api/articles/${slug}`)).status()).toBe(404);
  });

  // Its own server: the page's module-level query resolves once per server, so on
  // the shared one an earlier spec's article is what renders and this could not fail.
  test("the server-rendered article page leaks no draft", async ({ playwright }) => {
    test.setTimeout(60_000);
    const fresh = await startFreshServer();
    try {
      const api = await playwright.request.newContext({ baseURL: fresh.url });
      const html = await (await api.get(`/articles/${slug}`)).text();
      await api.dispose();
      expect(html).not.toContain(title);
    } finally {
      fresh.stop();
    }
  });

  test("the article page served directly to its author shows the draft", async () => {
    const page = await ownerContext.newPage();
    await page.goto(`/articles/${slug}`);
    await expect(page.getByTestId("article-title")).toHaveText(title);
    await page.close();
  });

  test("an anonymous GET /drafts contains no draft in the HTML", async () => {
    const html = await (await anonApi.get("/drafts")).text();
    expect(html).not.toContain(title);
    expect(html).not.toContain("Draft: things to write about");
  });

  test("another author's /drafts shows none of the owner's drafts", async () => {
    const html = await (await otherApi.get("/drafts")).text();
    expect(html).not.toContain(title);

    const page = await otherContext.newPage();
    await page.goto("/drafts", { waitUntil: "networkidle" });
    await expect(page.getByTestId("empty-drafts")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await page.close();
  });

  test("the author sees their own drafts on /drafts in the browser", async () => {
    const page = await ownerContext.newPage();
    await page.goto("/drafts");
    await expect(page.getByTestId("draft-item").filter({ hasText: title })).toHaveCount(1);
    await page.close();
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
