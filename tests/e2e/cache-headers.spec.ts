// PRD-105: a cached page says how it was served.
import { expect, test } from "@playwright/test";

import { withoutTraceId } from "./dev-markup";

test.describe("cache headers", () => {
  test("an ISR page is a MISS, then a HIT", async ({ request }) => {
    // A query of its own: the server outlives one run, and the key includes the query.
    const path = `/compiled/isr?run=${Date.now()}`;
    const miss = await request.get(path);
    const hit = await request.get(path);
    expect(miss.headers()["x-fast-cache"]).toBe("MISS");
    expect(hit.headers()["x-fast-cache"]).toBe("HIT");
    expect(hit.headers()["cache-control"]).toBe("public, s-maxage=60, stale-while-revalidate=86400");
    // fast dev lends each response of a hashed page its own nonce (PRD-77 task 4), and names
    // the trace that served it (PRD-85): the cached body is otherwise byte for byte the same.
    const unnonced = (text: string): string =>
      withoutTraceId(text.replace(/ nonce="[^"]*"/g, ""));
    expect(unnonced(await hit.text())).toBe(unnonced(await miss.text()));
  });

  test("a static page carries the static Cache-Control", async ({ request }) => {
    const response = await request.get("/compiled/static");
    expect(["MISS", "HIT"]).toContain(response.headers()["x-fast-cache"]);
    expect(response.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
  });
});
