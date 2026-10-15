// PRD-110: every _layout.tsx from routes/ down to a page's directory wraps the
// page, outermost first; the page hydrates through all of them, and client
// navigation keeps the layouts the old and new page share.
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

for (const [path, pageId] of [
  ["/nested/deep", "deep-page"],
  ["/nested/deep/static", "deep-static-page"],
  ["/nested/deep/isr", "deep-isr-page"],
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

    test("hydrates every layout without replacing the server HTML", async ({ page }) => {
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

      // A layout built again in the browser would say "browser".
      await expect(page.getByTestId("nested-rendered-on")).toHaveText("server");
      await expect(page.getByTestId("deep-rendered-on")).toHaveText("server");
      expect(errors).toEqual([]);
    });
  });
}

test.describe("client navigation through nested layouts", () => {
  test("a shared layout keeps its state; a layout below it comes and goes", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/nested");
    await page.getByTestId("nested-layout-counter").click();
    await page.getByTestId("nested-layout-counter").click();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");

    await page.getByTestId("link-nested-other").click();
    await expect(page.getByTestId("nested-other-page")).toBeVisible();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");

    // Down a level: the deep layout appears inside the kept one.
    await page.getByTestId("link-nested-deep").click();
    await expect(page.locator(`${CHAIN} [data-testid="deep-page"]`)).toBeVisible();
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");
    await page.getByTestId("deep-layout-counter").click();
    await expect(page.getByTestId("deep-layout-counter")).toHaveText("1");

    // Back up: the deep layout goes, the nested one stays.
    await page.getByTestId("link-nested").click();
    await expect(page.getByTestId("nested-page")).toBeVisible();
    await expect(page.getByTestId("deep-layout")).toHaveCount(0);
    await expect(page.getByTestId("nested-layout-counter")).toHaveText("2");
    await expect(page.getByTestId("nested-page")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  for (const start of ["/nested/deep", "/nested/deep/static"]) {
    test(`leaving nested/ from ${start} removes its layout and keeps the root one`, async ({
      page,
    }) => {
      await page.goto(start);
      await page.getByTestId("layout-counter").click();
      await expect(page.getByTestId("layout-count")).toHaveText("1");

      await page.getByTestId("link-nested-sibling").click();
      await expect(page.getByTestId("nested-sibling-page")).toBeVisible();
      await expect(page.getByTestId("nested-layout")).toHaveCount(0);
      await expect(page.getByTestId("deep-layout")).toHaveCount(0);
      await expect(page.getByTestId("layout-count")).toHaveText("1");
    });
  }
});
