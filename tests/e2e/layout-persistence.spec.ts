// Verifies layout STATE persists across client-side navigation (the real
// requirement behind PRD-33.4): a stateful widget in the layout must not reset
// when navigating between pages in the same layout group.
import { expect, test } from "@playwright/test";

test.describe("layout state persistence across SPA navigation", () => {
  test("layout-counter keeps its value after navigating", async ({ page }) => {
    await page.goto("/");

    // Increment the layout-owned counter 3 times.
    await page.getByTestId("layout-counter").click();
    await page.getByTestId("layout-counter").click();
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("3");

    // Navigate to another page in the same layout group.
    await page.getByTestId("link-user").click();
    await expect(page).toHaveURL(/\/user\/2$/);
    await expect(page.getByTestId("user-heading")).toBeVisible();

    // The layout was NOT re-rendered → its counter state survived.
    await expect(page.getByTestId("layout-count")).toHaveText("3");

    // And it is still live (increments from where it left off).
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("4");
  });
});
