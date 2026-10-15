// tests/e2e/cached-pages.spec.ts against the built app: static and ISR pages
// hydrate under `fast start` (PRD-103). The static page is the file `fast build`
// pre-rendered, served natively.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

for (const mode of ["static", "isr"]) {
  test.describe(`${mode} page`, () => {
    const path = `/interactive/${mode}`;

    test("hydrates without replacing the server HTML", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(path);
      await expect(page.getByTestId("interactive-click")).toHaveText("0");
      await page.getByTestId("interactive-click").click();
      await expect(page.getByTestId("interactive-click")).toHaveText("1");
      // A page mounted again in the browser would say "browser".
      await expect(page.getByTestId("rendered-on")).toHaveText("server");
      // The layout around it hydrated as well.
      await page.getByTestId("layout-counter").click();
      await expect(page.getByTestId("layout-count")).toHaveText("1");
      expect(errors).toEqual([]);
    });

    test("bind: and synthetic events work", async ({ page }) => {
      await page.goto(path);
      await page.getByTestId("interactive-click").click();
      await expect(page.getByTestId("interactive-click")).toHaveText("1");
      await page.getByTestId("interactive-input").fill("typed");
      await expect(page.getByTestId("interactive-echo")).toHaveText("typed");
      await page.getByTestId("rendered-on").click();
      await expect(page.getByTestId("interactive-menu")).toBeHidden();
    });
  });
}

test.describe("hydrate = false", () => {
  test("sends no module script", async ({ request }) => {
    const html = await (await request.get("/interactive/quiet")).text();
    expect(html).toContain('data-testid="quiet-click"');
    expect(html).not.toContain('<script type="module"');
  });
});
