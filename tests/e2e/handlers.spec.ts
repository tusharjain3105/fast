// PRD-96: event handlers know their element, after hydration.
import { expect, test } from "@playwright/test";

test.describe("handlers know their element", () => {
  test("onClickOutside closes a menu through el", async ({ page }) => {
    await page.goto("/handlers");
    const menu = page.getByTestId("menu");
    await page.getByTestId("menu-item").click();
    await expect(menu).toBeVisible();
    await page.getByTestId("outside").click();
    await expect(menu).toBeHidden();
  });

  test("a delegated onClick gets this, el and currentTarget as its element", async ({ page }) => {
    await page.goto("/handlers");
    await page.getByTestId("self").click();
    await expect(page.getByTestId("self")).toHaveAttribute("data-same", "true");
  });

  test("nested onClick handlers both fire, innermost first", async ({ page }) => {
    await page.goto("/handlers");
    await page.getByTestId("nested").click();
    await expect(page.getByTestId("log")).toHaveText("button,card");
  });

  test("stopPropagation keeps the outer onClick from firing", async ({ page }) => {
    await page.goto("/handlers");
    await page.getByTestId("stopped").click();
    await expect(page.getByTestId("log")).toHaveText("stopped");
  });
});
