// What docs/reactivity/server-and-shared-state.mdx says about state on the
// server under `fast dev`: state() and store() are constants there (PRD-117),
// compute() and query() are per request. tests/e2e-prod/server-state.spec.ts is
// the same fixture under `fast start`.
import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

async function fields(request: APIRequestContext, path: string): Promise<Record<string, string>> {
  const html = (await (await request.get(path)).text()).replace(/<!--[^>]*-->/g, "");
  const out: Record<string, string> = {};
  for (const match of html.matchAll(/data-testid="(ss-[a-z-]+|sc-[a-z-]+)"[^>]*>([^<]*)</g)) {
    out[match[1]] = match[2];
  }
  return out;
}

// Every text a test id showed from first paint on, so a value the server got
// wrong and hydration corrected (a flicker) is caught, not just the final one.
async function recordFrames(page: Page, testIds: string[]): Promise<void> {
  await page.addInitScript((ids: string[]) => {
    const frames: Record<string, string[]> = {};
    (window as Window & { __frames?: Record<string, string[]> }).__frames = frames;
    const take = (): void => {
      for (const id of ids) {
        const el = document.querySelector(`[data-testid="${id}"]`);
        // Absent or empty: the parser has not reached the element's text yet.
        const text = (el?.textContent ?? "").trim();
        if (text === "") continue;
        const seen = (frames[id] ??= []);
        if (seen[seen.length - 1] !== text) seen.push(text);
      }
    };
    new MutationObserver(take).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    document.addEventListener("DOMContentLoaded", take);
  }, testIds);
}

async function frames(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(
    () => (window as Window & { __frames?: Record<string, string[]> }).__frames ?? {},
  );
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
  const state =
    /<script id="fast-state" type="application\/json"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
  expect(state).toContain('"urlInLoader":"/server-state/shipped"');
});

test("a stores/ module runs once, and a render's write to its store is ignored", async ({
  request,
}) => {
  const first = await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-previous"]).toBe("unset");
  expect(second["ss-shared"]).toBe("unset");
  expect(second["ss-store-id"]).toBe(first["ss-store-id"]);
});

test("a module-level compute() over url is the request's own", async ({ request }) => {
  await fields(request, "/server-state/one");
  expect((await fields(request, "/server-state/two"))["ss-compute"]).toBe("/server-state/two");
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

test("a loader's write to module state is ignored, so a concurrent request cannot change it", async ({
  request,
}) => {
  const slowRequest = fields(request, "/server-state/slow?delay=300");
  await new Promise((resolve) => setTimeout(resolve, 100));
  await fields(request, "/server-state/quick");
  expect((await slowRequest)["ss-loader-mode"]).toBe("unset");
});

test("an API handler's write to module state is ignored", async ({ request }) => {
  // A JSON body: an untyped post would need a CSRF token (PRD-78).
  await request.post("/api/server-state?mode=first", { data: {} });
  const reply = await (await request.post("/api/server-state?mode=second", { data: {} })).json();
  expect(reply.previous).toBe("unset");
  expect(reply.mode).toBe("unset");
});

test("an ISR page that renders module state caches its initial value", async ({ request }) => {
  const key = `/server-cache?run=${Date.now()}`;
  await fields(request, "/server-state/first-visitor");
  const fill = await request.get(key);
  expect(fill.headers()["x-fast-cache"]).toBe("MISS");
  await fields(request, "/server-state/second-visitor");
  const hit = await request.get(key);
  expect(hit.headers()["x-fast-cache"]).toBe("HIT");
  const html = (await hit.text()).replace(/<!--[^>]*-->/g, "");
  expect(html).toMatch(/data-testid="sc-shared"[^>]*>unset</);
  expect(html).not.toContain("visitor<");
});

test.describe("the auth pages: server HTML and hydration", () => {
  test("the page's write to the store is ignored on the server; url-derived values are right", async ({
    request,
  }) => {
    await request.get("/server-auth/login");
    const html = (await (await request.get("/server-auth/signup")).text()).replace(
      /<!--[^>]*-->/g,
      "",
    );
    expect(html).toMatch(/data-testid="local-compute-heading"[^>]*>Create a new account</);
    expect(html).toMatch(/data-testid="module-compute-heading"[^>]*>Create a new account</);
    expect(html).toMatch(/data-testid="url-heading"[^>]*>\s*Create a new account/);
    // The store's initial value, null: the page's render-time write did not apply.
    expect(html).toMatch(/data-testid="raw-mode"[^>]*></);
    expect(html).not.toContain('data-testid="unsafe-heading"');
    expect(html).not.toContain('data-testid="login-only"');
  });

  test("the url-derived headings show no wrong frame from first paint", async ({
    page,
    request,
  }) => {
    await request.get("/server-auth/login");
    await recordFrames(page, ["local-compute-heading", "module-compute-heading", "url-heading"]);
    await page.goto("/server-auth/signup");
    await expect(page.getByTestId("unsafe-heading")).toHaveText("Create a new account");
    const seen = await frames(page);
    expect(seen["local-compute-heading"]).toEqual(["Create a new account"]);
    expect(seen["module-compute-heading"]).toEqual(["Create a new account"]);
    expect(seen["url-heading"]).toEqual(["Create a new account"]);
  });

  test("the browser shows the branch the page's browser-side write selects", async ({
    page,
    request,
  }) => {
    await request.get("/server-auth/login");
    await page.goto("/server-auth/signup");
    await expect(page.getByTestId("unsafe-heading")).toHaveText("Create a new account");
    await expect(page.getByTestId("raw-mode")).toHaveText("signup");
    await expect(page.getByTestId("login-only")).toHaveCount(0);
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
});
