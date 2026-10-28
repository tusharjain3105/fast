// tests/e2e/cache-headers.spec.ts against the built app, served by `fast start`.
import { expect, test } from "@playwright/test";

test.describe("cache headers", () => {
  test("an ISR page is a MISS, then a HIT", async ({ request }) => {
    const path = `/compiled/isr?run=${Date.now()}`;
    const miss = await request.get(path);
    const hit = await request.get(path);
    expect(miss.headers()["x-fast-cache"]).toBe("MISS");
    expect(hit.headers()["x-fast-cache"]).toBe("HIT");
    expect(hit.headers()["cache-control"]).toBe("public, s-maxage=60, stale-while-revalidate=86400");
    expect(await hit.text()).toBe(await miss.text());
  });

  test("the pre-rendered static page is a HIT with the static Cache-Control", async ({
    request,
  }) => {
    const response = await request.get("/compiled/static");
    expect(response.headers()["x-fast-cache"]).toBe("HIT");
    expect(response.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
  });
});
