// The page must be styled by the HTML alone. With JavaScript off, the only way
// the layout's stylesheet can apply is if the server put it in <head>; a
// stylesheet that only arrives through client JS paints the page unstyled first.
import { expect, test } from "@playwright/test";

const PROBE = "rgb(10, 20, 30)";

test.describe("css arrives with the HTML", () => {
  test.describe("with JavaScript disabled", () => {
    test.use({ javaScriptEnabled: false });

    test("the layout stylesheet applies on the first request", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByTestId("nav")).toHaveCSS("border-bottom-color", PROBE);
    });

    test("and on every request after it", async ({ page }) => {
      for (const path of ["/", "/user/2", "/"]) {
        await page.goto(path);
        await expect(page.getByTestId("nav")).toHaveCSS("border-bottom-color", PROBE);
      }
    });
  });

  test("hydration adopts the server's style tag instead of adding a second", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => document.querySelectorAll("script[type=module]").length > 0);
    await page.waitForLoadState("networkidle");
    const tags = await page.locator('style[id="/routes/global.css"]').count();
    expect(tags).toBe(1);
    await expect(page.getByTestId("nav")).toHaveCSS("border-bottom-color", PROBE);
  });
});
