// PRD-114: optional-chain reads and !!signal tests in a built app.
import { expect, test } from "@playwright/test";

test("?. reads and !! tests over local and imported roots update", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/optional-chain");
  await expect(page.getByTestId("imported-shown")).toHaveCount(0);
  await expect(page.getByTestId("local-shown")).toHaveCount(0);

  await page.getByTestId("mode-login").click();
  await expect(page.getByTestId("imported-heading")).toHaveText("Log in to your account");
  await expect(page.getByTestId("imported-link")).toHaveAttribute("href", "/signup");
  await expect(page.getByTestId("mode-is-login")).toHaveText("yes");

  await page.getByTestId("local-a").click();
  await expect(page.getByTestId("local-heading")).toHaveText("Heading a");
  await expect(page.getByTestId("local-shown")).toHaveText("shown");
  await expect(page.getByTestId("local-not")).toHaveText("false");

  await page.getByTestId("store-fill").click();
  await expect(page.getByTestId("store-name")).toHaveText("Ada");
  await expect(page.getByTestId("store-first")).toHaveText("first");
  await expect(page.getByTestId("imported-store-name")).toHaveText("Grace");

  await page.getByTestId("mode-none").click();
  await expect(page.getByTestId("imported-shown")).toHaveCount(0);
  expect(errors).toEqual([]);
});
