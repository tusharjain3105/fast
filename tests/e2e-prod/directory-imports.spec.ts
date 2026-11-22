// A built app: a hydrated page whose components import a folder's index as ".", "..", "../"
// and "./ui".
import { expect, test } from "@playwright/test";

test("directory imports load in the browser and their handlers work", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/directory-imports");
  await expect(page.getByTestId("dir-badge")).toHaveText(["featured", "deep"]);
  for (const id of ["dir-dot", "dir-dotdot", "dir-folder"]) {
    await page.getByTestId(id).click();
    await expect(page.getByTestId(id)).toHaveText("1");
  }
  expect(errors).toEqual([]);
});
