import { expect, test } from "@playwright/test";

// A module-level query() is evaluated once per process, so a route query that reads
// url.params cannot see each request's slug. Direct loads of /articles/:slug must
// carry their own article in the server HTML, not "Loading".
test.describe("article pages render on the server", () => {
  // PRD-69: per-request route data on the server is not built yet.
  test.fail();
  test("two direct loads of different articles each SSR their own article", async ({ request }) => {
    const first = await (await request.get("/articles/hello-fast")).text();
    const second = await (await request.get("/articles/why-no-vdom")).text();

    expect(first).toContain("Hello, Fast");
    expect(first).not.toContain("Why no virtual DOM?");
    expect(second).toContain("Why no virtual DOM?");
    expect(second).not.toContain("Hello, Fast");
  });
});
