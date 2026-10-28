import { expect, test } from "@playwright/test";

// PRD-74: the article page's loader runs per request, so direct loads of two
// different articles each render their own article on the server.
test.describe("article pages render on the server", () => {
  test("two direct loads of different articles each SSR their own article", async ({ request }) => {
    const first = await (await request.get("/articles/hello-fast")).text();
    const second = await (await request.get("/articles/why-no-vdom")).text();

    expect(first).toContain("Hello, Fast");
    expect(first).not.toContain("Why no virtual DOM?");
    expect(second).toContain("Why no virtual DOM?");
    expect(second).not.toContain("Hello, Fast");
  });
});
