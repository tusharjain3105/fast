// tests/e2e/nested-layouts.spec.ts against the built app (PRD-110). The static
// page is the file `fast build` pre-rendered. Under `fast start` an SSR page is
// mounted again rather than hydrated (PRD-111), so only static and ISR pages
// are checked for keeping their server HTML.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const CHAIN = '[data-testid="layout"] [data-testid="nested-layout"] [data-testid="deep-layout"]';

for (const [path, pageId, hydrates] of [
  ["/nested/deep", "deep-page", false],
  ["/nested/deep/static", "deep-static-page", true],
  ["/nested/deep/isr", "deep-isr-page", true],
] as const) {
  test.describe(`${path}`, () => {
    test("renders inside every layout above it, outermost first", async ({ request }) => {
      const html = await (await request.get(path)).text();
      const order = ["layout", "nested-layout", "deep-layout", pageId].map((id) =>
        html.indexOf(`data-testid="${id}"`),
      );
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    test("every layout answers clicks after the client boots", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(path);
      await expect(page.locator(`${CHAIN} [data-testid="${pageId}"]`)).toBeVisible();

      await page.getByTestId("layout-counter").click();
      await expect(page.getByTestId("layout-count")).toHaveText("1");
      await page.getByTestId("nested-layout-counter").click();
      await expect(page.getByTestId("nested-layout-counter")).toHaveText("1");
      await page.getByTestId("deep-layout-counter").click();
      await expect(page.getByTestId("deep-layout-counter")).toHaveText("1");
      await page.getByTestId("page-counter").click();
      await expect(page.getByTestId("page-counter")).toHaveText("1");

      if (hydrates) {
        await expect(page.getByTestId("nested-rendered-on")).toHaveText("server");
        await expect(page.getByTestId("deep-rendered-on")).toHaveText("server");
      }
      expect(errors).toEqual([]);
    });
  });
}

test.describe("client navigation through nested layouts", () => {
  test("a shared layout keeps its state; a layout below it comes and goes", async ({ page }) => {
    await page.goto("/nested");
    await page.getByTestId("nested-layout-counter").click();
    await page.getByTestId("nested-layout-counter").click();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");

    await page.getByTestId("link-nested-other").click();
    await expect(page.getByTestId("nested-other-page")).toBeVisible();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");

    await page.getByTestId("link-nested-deep").click();
    await expect(page.locator(`${CHAIN} [data-testid="deep-page"]`)).toBeVisible();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");

    await page.getByTestId("link-nested").click();
    await expect(page.getByTestId("nested-page")).toBeVisible();
    await expect(page.getByTestId("deep-layout")).toHaveCount(0);
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");
  });

  // From the SSR page: a hydrated page's links still load in full under `fast start` (PRD-111).
  test("leaving nested/ removes its layout and keeps the root one", async ({ page }) => {
    await page.goto("/nested/deep");
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");

    await page.getByTestId("link-nested-sibling").click();
    await expect(page.getByTestId("nested-sibling-page")).toBeVisible();
    await expect(page.getByTestId("nested-layout")).toHaveCount(0);
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });
});
