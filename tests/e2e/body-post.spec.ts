// PRD-88 FR4: a form POST from the browser, to a handler that reads body and to one that
// reads the request itself.
import { expect, test } from "@playwright/test";

test.describe("form POST bodies", () => {
  test("a handler that reads body gets the form as an object", async ({ page }) => {
    await page.goto("/body-post");
    await page.getByTestId("parsed-title").fill("Hello");
    await page.getByTestId("parsed-submit").click();
    await expect(page.locator("body")).toContainText('"title":"Hello"');
    await expect(page.locator("body")).toContainText('"tag":["a","b"]');
  });

  test("a handler that never reads body reads request.formData() itself", async ({ page }) => {
    await page.goto("/body-post");
    await page.getByTestId("raw-title").fill("Raw");
    await page.getByTestId("raw-submit").click();
    await expect(page.locator("body")).toContainText('{"title":"Raw"}');
  });
});
