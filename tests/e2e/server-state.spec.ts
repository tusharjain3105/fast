// What docs/reactivity/server-and-shared-state.mdx says about state on the
// server under `fast dev`. tests/e2e-prod/server-state.spec.ts is the same
// fixture under `fast start`, where some of these answers differ.
import { expect, type APIRequestContext, test } from "@playwright/test";

async function fields(request: APIRequestContext, path: string): Promise<Record<string, string>> {
  const html = (await (await request.get(path)).text()).replace(/<!--[^>]*-->/g, "");
  const out: Record<string, string> = {};
  for (const match of html.matchAll(/data-testid="(ss-[a-z-]+|sc-[a-z-]+)"[^>]*>([^<]*)</g)) {
    out[match[1]] = match[2];
  }
  return out;
}

test("a route module runs per request in dev: its module-level state() starts fresh", async ({
  request,
}) => {
  await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-route-previous"]).toBe("unset");
  expect(second["ss-page-id"]).not.toBe((await fields(request, "/server-state/two"))["ss-page-id"]);
});

test("a layout module runs per request in dev", async ({ request }) => {
  const id = async (): Promise<string> =>
    /data-testid="layout-id"[^>]*>([^<]*)</.exec(
      await (await request.get("/server-auth/login")).text(),
    )?.[1] ?? "";
  expect(await id()).not.toBe(await id());
});

test("loader data is shipped to the browser in the page's hydration state", async ({ request }) => {
  const html = await (await request.get("/server-state/shipped")).text();
  const state = /<script id="fast-state" type="application\/json">([^<]*)</.exec(html)?.[1] ?? "";
  expect(state).toContain('"urlInLoader":"/server-state/shipped"');
});

test("a stores/ module runs once: a store written in one render is read by the next", async ({
  request,
}) => {
  const first = await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-previous"]).toBe("one");
  expect(second["ss-shared"]).toBe("two");
  expect(second["ss-store-id"]).toBe(first["ss-store-id"]);
});

test("url is the request's own under concurrency, in the loader after an await and in the render", async ({
  request,
}) => {
  const [slow, quick] = await Promise.all([
    fields(request, "/server-state/slow?delay=300"),
    fields(request, "/server-state/quick"),
  ]);
  expect(slow["ss-url"]).toBe("/server-state/slow");
  expect(slow["ss-url-loader"]).toBe("/server-state/slow");
  expect(quick["ss-url"]).toBe("/server-state/quick");
  expect(quick["ss-url-loader"]).toBe("/server-state/quick");
});

test("a loader's write to module state before an await is overwritten by a concurrent request", async ({
  request,
}) => {
  const slowRequest = fields(request, "/server-state/slow?delay=300");
  await new Promise((resolve) => setTimeout(resolve, 100));
  await fields(request, "/server-state/quick");
  expect((await slowRequest)["ss-loader-mode"]).toBe("quick");
});

test("an API handler's write to module state is seen by the next caller", async ({ request }) => {
  await request.post("/api/server-state?mode=first");
  const reply = await (await request.post("/api/server-state?mode=second")).json();
  expect(reply.previous).toBe("first");
});

test("an ISR page caches module state another request wrote and serves it to everyone", async ({
  request,
}) => {
  const key = `/server-cache?run=${Date.now()}`;
  await fields(request, "/server-state/first-visitor");
  const fill = await request.get(key);
  expect(fill.headers()["x-fast-cache"]).toBe("MISS");
  await fields(request, "/server-state/second-visitor");
  const hit = await request.get(key);
  // Module state is not a request read, so PRD-105's BYPASS rule does not see it.
  expect(hit.headers()["x-fast-cache"]).toBe("HIT");
  expect((await hit.text()).replace(/<!--[^>]*-->/g, "")).toContain(">first-visitor<");
});

test.describe("the auth pages: server HTML and hydration", () => {
  test("a compute() made in the layout and url read directly are right on the server", async ({
    request,
  }) => {
    await request.get("/server-auth/login");
    const html = (await (await request.get("/server-auth/signup")).text()).replace(
      /<!--[^>]*-->/g,
      "",
    );
    expect(html).toMatch(/data-testid="local-compute-heading"[^>]*>Create a new account</);
    expect(html).toMatch(/data-testid="url-heading"[^>]*>\s*Create a new account/);
    // The page renders before its layout, so a store the page writes is the page's own here.
    expect(html).toMatch(/data-testid="raw-mode"[^>]*>signup</);
  });

  test("the browser replaces a wrong server heading after hydration", async ({ page, request }) => {
    await request.get("/server-auth/login");
    await page.goto("/server-auth/signup");
    await expect(page.getByTestId("unsafe-heading")).toHaveText("Create a new account");
    await expect(page.getByTestId("module-compute-heading")).toHaveText("Create a new account");
  });

  test("the safe headings follow client navigation", async ({ page }) => {
    await page.goto("/server-auth/signup");
    await page.getByTestId("to-login").click();
    await expect(page.getByTestId("auth-page")).toHaveText("login page");
    await expect(page.getByTestId("local-compute-heading")).toHaveText("Log in to your account");
    await expect(page.getByTestId("url-heading")).toHaveText("Log in to your account");
    await expect(page.getByTestId("local-compute-switch")).toHaveAttribute(
      "href",
      "/server-auth/signup",
    );
    await page.getByTestId("to-signup").click();
    await expect(page.getByTestId("local-compute-heading")).toHaveText("Create a new account");
    await expect(page.getByTestId("local-compute-switch")).toHaveText("Log in");
  });

  // FRAMEWORK BUG: see packages/core/tests/ssr/hydrate-server-mismatch.test.ts.
  // The server renders the login-only branch from a frozen module-level compute;
  // hydration keeps it although the browser's condition is false.
  test.fixme("a <Show> branch the server rendered by mistake is removed at hydration", async ({
    page,
    request,
  }) => {
    await request.get("/server-auth/login");
    await page.goto("/server-auth/signup");
    await expect(page.getByTestId("unsafe-heading")).toHaveText("Create a new account");
    await expect(page.getByTestId("login-only")).toHaveCount(0);
  });
});
