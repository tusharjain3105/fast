// What docs/reactivity/server-and-shared-state.mdx says about state on the
// server under `fast start`, where every module, route modules included, runs
// once per process: state() and store() are constants there (PRD-117),
// compute() and query() are per request. tests/e2e/server-state.spec.ts is the
// dev side.
import { expect, type APIRequestContext, test } from "@playwright/test";

async function fields(request: APIRequestContext, path: string): Promise<Record<string, string>> {
  const html = (await (await request.get(path)).text()).replace(/<!--[^>]*-->/g, "");
  const out: Record<string, string> = {};
  for (const match of html.matchAll(/data-testid="((?:ss|sq|sc)-[a-z-]+)"[^>]*>([^<]*)</g)) {
    out[match[1]] = match[2];
  }
  return out;
}

test("a route module runs once, and a render's write to its module-level state() is ignored", async ({
  request,
}) => {
  const first = await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-route-previous"]).toBe("unset");
  expect(second["ss-page-id"]).toBe(first["ss-page-id"]);
});

test("a layout module runs once per process", async ({ request }) => {
  const id = async (): Promise<string> =>
    /data-testid="layout-id"[^>]*>([^<]*)</.exec(
      await (await request.get("/server-auth/login")).text(),
    )?.[1] ?? "";
  expect(await id()).toBe(await id());
});

test("a render's write to a module store is not read by the next render", async ({ request }) => {
  await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-previous"]).toBe("unset");
  expect(second["ss-shared"]).toBe("unset");
});

test("module-level compute()s over url are the request's own", async ({ request }) => {
  await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-compute"]).toBe("/server-state/two");
  expect(second["ss-route-compute"]).toBe("/server-state/two");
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
  expect(slow["ss-loader-mode"]).toBe("unset");
});

test("a module-level query() in a route runs per request, with that request's url", async ({
  request,
  page,
}) => {
  const ann = await fields(request, "/server-query?who=ann");
  const bob = await fields(request, "/server-query?who=bob");
  expect(ann["sq-url"]).toBe("ann");
  expect(ann["sq-module"]).toBe("ann");
  expect(bob["sq-module"]).toBe("bob");
  expect(Number(bob["sq-module-fetch"])).toBe(Number(ann["sq-module-fetch"]) + 1);
  expect(ann["sq-module-id"]).toBe(bob["sq-module-id"]);
  // Each page's hydration state carries its own result, and the browser adopts it.
  await page.goto("/server-query?who=carl");
  await expect(page.getByTestId("sq-local")).toHaveText("carl");
  await expect(page.getByTestId("sq-module")).toHaveText("carl");
});

test("an ISR page that renders module state caches its initial value", async ({ request }) => {
  const key = `/server-cache?run=${Date.now()}`;
  await fields(request, "/server-state/first-visitor");
  expect((await request.get(key)).headers()["x-fast-cache"]).toBe("MISS");
  await fields(request, "/server-state/second-visitor");
  const hit = await request.get(key);
  expect(hit.headers()["x-fast-cache"]).toBe("HIT");
  const html = (await hit.text()).replace(/<!--[^>]*-->/g, "");
  expect(html).toMatch(/data-testid="sc-shared"[^>]*>unset</);
  expect(html).not.toContain("visitor<");
});

test("the auth pages: the page's write is ignored and the url-derived headings are right", async ({
  request,
  page,
}) => {
  await request.get("/server-auth/login");
  const html = (await (await request.get("/server-auth/signup")).text()).replace(
    /<!--[^>]*-->/g,
    "",
  );
  expect(html).toMatch(/data-testid="module-compute-heading"[^>]*>Create a new account</);
  expect(html).toMatch(/data-testid="raw-mode"[^>]*></);
  expect(html).not.toContain('data-testid="login-only"');
  await page.goto("/server-auth/signup");
  await expect(page.getByTestId("unsafe-heading")).toHaveText("Create a new account");
  await expect(page.getByTestId("login-only")).toHaveCount(0);
});
