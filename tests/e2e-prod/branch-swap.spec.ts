// PRD-118 under `fast start`: tests/e2e/branch-swap.spec.ts is the dev side.
import { expect, test } from "@playwright/test";

test("a full load shows the page inside the layout's swapped <Show>, with working events", async ({
  page,
}) => {
  await page.goto("/server-auth-show/login");
  await expect(page.getByTestId("show-heading")).toHaveText("Log in to your account");
  await expect(page.getByTestId("show-page")).toHaveText("Login page");
  await page.getByTestId("show-page-button").click();
  await expect(page.getByTestId("show-page-button")).toHaveText("clicked 1");
});

test("a nested layout inside the swapped branch shows its page", async ({ page }) => {
  await page.goto("/server-auth-show/inner/login");
  await expect(page.getByTestId("show-inner-page")).toHaveText("Inner login page");
  await expect(page.getByTestId("show-inner-page")).toHaveCount(1);
  await page.getByTestId("show-inner-button").click();
  await expect(page.getByTestId("show-inner-button")).toHaveText("clicked 1");
});
