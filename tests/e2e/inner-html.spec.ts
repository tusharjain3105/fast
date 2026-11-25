// PRD-163: innerHTML paints with the page on SSR and static pages, hydration adopts
// it untouched, and a reactive value replaces it.
import { expect, type Page, test } from "@playwright/test";

type Watch = { removals: Record<string, number>; before: Record<string, Element | null> };

// Before any page script runs: counts removals inside innerHTML elements (the parser
// only adds, so a removal is a write), and keeps the server's nodes from the moment
// parsing ends, which is before hydration starts.
function watchInnerHtml(page: Page): Promise<void> {
  return page.addInitScript(() => {
    const watch: Watch = { removals: {}, before: {} };
    (window as unknown as { __innerHtml: Watch }).__innerHtml = watch;
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.removedNodes.length === 0) continue;
        const owner = (record.target as Element).closest?.("[data-fast-html]");
        const id = owner?.getAttribute("data-testid");
        if (id) watch.removals[id] = (watch.removals[id] ?? 0) + 1;
      }
    }).observe(document, { childList: true, subtree: true });
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      watch.before.em = document.querySelector('[data-testid="post-body"] em');
      watch.before.live = document.querySelector('[data-testid="live-count"]');
    });
  });
}

function watched(page: Page): Promise<{ removals: Record<string, number>; same: boolean[] }> {
  return page.evaluate(() => {
    const watch = (window as unknown as { __innerHtml: Watch }).__innerHtml;
    return {
      removals: watch.removals,
      same: [
        watch.before.em !== null &&
          watch.before.em === document.querySelector('[data-testid="post-body"] em'),
        watch.before.live !== null &&
          watch.before.live === document.querySelector('[data-testid="live-count"]'),
      ],
    };
  });
}

for (const mode of ["ssr", "static"]) {
  const path = mode === "ssr" ? "/inner-html" : "/inner-html/static";

  test.describe(`${mode} page`, () => {
    test("the server HTML carries the inserted markup", async ({ request }) => {
      const html = await (await request.get(path)).text();
      // Dev adds data-fast-src ahead of the page's own attributes.
      expect(html).toMatch(
        /<article[^>]* data-testid="static-html" data-fast-html><h2 data-testid="post-title">Hello<\/h2><p data-testid="post-body">One &amp; <em>two<\/em><\/p><\/article>/,
      );
      expect(html).toMatch(
        /<div[^>]* data-testid="live-html" data-fast-html data-fast-ev="e\d+"><p>count <b data-testid="live-count">1<\/b><\/p><\/div>/,
      );
    });

    test("hydrates without a warning or a re-parse, and a reactive value updates", async ({
      page,
    }) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
          problems.push(message.text());
        }
      });
      page.on("pageerror", (error) => problems.push(error.message));
      await watchInnerHtml(page);
      await page.goto(path);

      await expect(page.getByTestId("inner-html-mode")).toHaveText(mode);
      await expect(page.getByTestId("post-body")).toHaveText("One & two");
      await expect(page.getByTestId("live-count")).toHaveText("1");
      // The layout's counter answers once hydration has run.
      await page.getByTestId("layout-counter").click();
      await expect(page.getByTestId("layout-count")).toHaveText("1");
      // Hydration kept the server's nodes in both elements, and wrote into neither.
      expect(await watched(page)).toEqual({ removals: {}, same: [true, true] });

      await page.getByTestId("bump").click();
      await expect(page.getByTestId("live-count")).toHaveText("2");

      // The update is one write, into the reactive element only.
      expect((await watched(page)).removals).toEqual({ "live-html": 1 });
      expect(problems).toEqual([]);
    });
  });
}
