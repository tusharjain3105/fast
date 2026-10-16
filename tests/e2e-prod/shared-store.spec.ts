// PRD-112: bind: on reactives imported from a stores/ module, in a built app.
import { expect, test } from "@playwright/test";

test("an input bound to an imported store updates the page and the layout", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/shared-store");
  await page.getByTestId("nickname").fill("hydrated");
  await expect(page.getByTestId("nickname-out")).toHaveText("hydrated");

  await page.getByTestId("page-search").fill("shoes");
  await expect(page.getByTestId("page-search-out")).toHaveText("shoes");
  await expect(page.getByTestId("layout-search-out")).toHaveText("shoes");
  await expect(page.getByTestId("echo-search")).toHaveText("shoes");

  await page.getByTestId("layout-search").fill("hats");
  await expect(page.getByTestId("page-search")).toHaveValue("hats");

  await expect(page.getByTestId("title")).toHaveText("Shared store");
  await expect(page.getByTestId("shout-out")).toHaveText("HYDRATED");

  await expect(page.getByTestId("tags").locator("li")).toHaveText(["alpha", "beta", "gamma"]);
  await expect(page.getByTestId("tags-same")).toHaveText("true");
  await expect(page.getByTestId("echo-search")).toHaveText("hats");

  await page.getByTestId("terms").check();
  await expect(page.getByTestId("terms-out")).toHaveText("true");
  expect(errors).toEqual([]);
});
