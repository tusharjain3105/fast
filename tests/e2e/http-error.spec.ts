// PRD-74 FR7: error(status) answers with its status from loaders and handlers,
// and every context carries url.
import { expect, test } from "@playwright/test";

// A client navigation's loader fetch: the page's path under /__fast/data.
const LOADER_FETCH = "/__fast/data";

test.describe("error(status) and url", () => {
  test("a loader's error(404) answers a full load with a 404 page", async ({ request }) => {
    const res = await request.get("/http-error/missing");
    expect(res.status()).toBe(404);
    expect(res.headers()["content-type"]).toContain("text/html");
    expect(await res.text()).toContain("404 No such thing");
  });

  test("a loader's error(403) answers a loader fetch with 403 JSON", async ({ request }) => {
    const res = await request.get(`${LOADER_FETCH}/http-error/forbidden`);
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
  });

  test("a loader reads url on a full load and on a fetch", async ({ request }) => {
    const html = await (await request.get("/http-error/ok?tab=x")).text();
    expect(html).toContain("path-/http-error/ok");
    expect(html).toContain("tab-x");
    const res = await request.get(`${LOADER_FETCH}/http-error/ok?tab=y`);
    expect(await res.json()).toEqual({ data: { path: "/http-error/ok", tab: "y" } });
  });

  test("a GET handler's error(404) and error(403) answer with their status", async ({
    request,
  }) => {
    const missing = await request.get("/api/answer?kind=missing");
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toEqual({ error: "No such answer" });
    const forbidden = await request.get("/api/answer?kind=forbidden");
    expect(forbidden.status()).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "Forbidden" });
  });

  test("a GET handler reads url", async ({ request }) => {
    const res = await request.get("/api/answer?tab=z");
    expect(await res.json()).toEqual({ path: "/api/answer", tab: "z" });
  });
});
