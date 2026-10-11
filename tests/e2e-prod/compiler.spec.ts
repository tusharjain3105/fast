// PRD-104: `fast start` must render with the Fast compiler, as `fast dev` does.
// Before it, a built server used Bun's plain JSX: no compute markers, and thunked
// children (Show, Match, ErrorBoundary, Dynamic) were built eagerly.
import { expect, test } from "@playwright/test";

test.describe("server output is compiled", () => {
  test("reactive text carries compute markers", async ({ request }) => {
    const html = await (await request.get("/compiled")).text();
    expect(html).toMatch(
      /<p data-testid="compiled-count"[^>]*>count <!--fast:c\d+-->3<!--\/fast--><\/p>/,
    );
  });

  test("a hidden <Show> branch's body never runs on the server", async ({ request }) => {
    const html = await (await request.get("/compiled")).text();
    expect(html).toContain('data-testid="compiled-fallback"');
    expect(html).not.toContain('data-testid="compiled-hidden"');
    expect(html).toContain("hidden ran: false");
  });
});
