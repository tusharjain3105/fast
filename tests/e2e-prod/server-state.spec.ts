// What docs/reactivity/server-and-shared-state.mdx says about state on the
// server under `fast start`, where every module, route modules included, runs
// once per process. tests/e2e/server-state.spec.ts is the dev side.
import { expect, type APIRequestContext, test } from "@playwright/test";

async function fields(request: APIRequestContext, path: string): Promise<Record<string, string>> {
  const html = (await (await request.get(path)).text()).replace(/<!--[^>]*-->/g, "");
  const out: Record<string, string> = {};
  for (const match of html.matchAll(/data-testid="((?:ss|sq|sc)-[a-z-]+)"[^>]*>([^<]*)</g)) {
    out[match[1]] = match[2];
  }
  return out;
}

test("a route module runs once: its module-level state() is shared by every request", async ({
  request,
}) => {
  const first = await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-route-previous"]).toBe("one");
  expect(second["ss-page-id"]).toBe(first["ss-page-id"]);
});

test("a layout module runs once per process", async ({ request }) => {
  const id = async (): Promise<string> =>
    /data-testid="layout-id"[^>]*>([^<]*)</.exec(
      await (await request.get("/server-auth/login")).text(),
    )?.[1] ?? "";
  expect(await id()).toBe(await id());
});

test("a store written in one render is read by the next", async ({ request }) => {
  await fields(request, "/server-state/one");
  const second = await fields(request, "/server-state/two");
  expect(second["ss-previous"]).toBe("one");
  expect(second["ss-shared"]).toBe("two");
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
});

test("a module-level query() in a route runs once at startup, outside any request", async ({
  request,
  page,
}) => {
  const ann = await fields(request, "/server-query?who=ann");
  const bob = await fields(request, "/server-query?who=bob");
  expect(ann["sq-url"]).toBe("ann");
  expect(ann["sq-module"]).toBe("nobody");
  expect(bob["sq-module"]).toBe("nobody");
  expect(bob["sq-module-fetch"]).toBe("1");
  // Its result is in every page's hydration state, and the browser adopts it.
  await page.goto("/server-query?who=carl");
  await expect(page.getByTestId("sq-local")).toHaveText("carl");
  await expect(page.getByTestId("sq-module")).toHaveText("nobody");
});

test("an ISR page caches module state another request wrote and serves it to everyone", async ({
  request,
}) => {
  const key = `/server-cache?run=${Date.now()}`;
  await fields(request, "/server-state/first-visitor");
  expect((await request.get(key)).headers()["x-fast-cache"]).toBe("MISS");
  await fields(request, "/server-state/second-visitor");
  const hit = await request.get(key);
  expect(hit.headers()["x-fast-cache"]).toBe("HIT");
  expect((await hit.text()).replace(/<!--[^>]*-->/g, "")).toContain(">first-visitor<");
});
