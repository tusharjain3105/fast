// PRD-99: a page that imports a type without `type` loads and hydrates.
import { expect, test } from "@playwright/test";

test.describe("type-only imports", () => {
  test("a page importing Ctx from @fast/core hydrates without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/type-import");
    await expect(page.getByTestId("type-import-path")).toHaveText("none");
    await page.getByTestId("type-import-click").click();
    await expect(page.getByTestId("type-import-clicks")).toHaveText("1");
    expect(errors).toEqual([]);
  });
});
