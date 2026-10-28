// PRD-104: a built app must render with the Fast compiler, as `fast dev` does.
// Before it, `fast start` and `fast build`'s static pre-render used Bun's plain
// JSX: no compute markers, and thunked children (Show, Match, ErrorBoundary,
// Dynamic) were built eagerly.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

const STATIC_HTML = resolve(
  __dirname,
  "../e2e/fixture-app/.fast/dist/static/compiled/static/index.html",
);

const pages = [
  { mode: "ssr", path: "/compiled" },
  { mode: "static", path: "/compiled/static" },
  { mode: "isr", path: "/compiled/isr" },
];

test("the static page was pre-rendered by fast build", () => {
  expect(existsSync(STATIC_HTML)).toBe(true);
});

for (const { mode, path } of pages) {
  test.describe(`${mode} server output is compiled`, () => {
    test("reactive text carries compute markers", async ({ request }) => {
      const html = await (await request.get(path)).text();
      expect(html).toMatch(
        /<p data-testid="compiled-count"[^>]*>count <!--fast:c\d+-->3<!--\/fast--><\/p>/,
      );
    });

    test("a hidden <Show> branch's body never runs on the server", async ({ request }) => {
      const html = await (await request.get(path)).text();
      expect(html).toContain('data-testid="compiled-fallback"');
      expect(html).not.toContain('data-testid="compiled-hidden"');
      expect(html).toContain("hidden ran: false");
    });
  });
}
