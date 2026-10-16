// PRD-112: bind: on reactives imported from a stores/ module, in a layout and a
// page, server rendered and after client navigation.
import { expect, type Page, test } from "@playwright/test";

async function serverRendered(page: Page): Promise<void> {
  await page.goto("/shared-store");
  // Hydration is done once a bound event writes back.
  await page.getByTestId("nickname").fill("hydrated");
  await expect(page.getByTestId("nickname-out")).toHaveText("hydrated");
}

async function clientNavigated(page: Page): Promise<void> {
  await page.goto("/shared-store-start");
  await page.getByTestId("to-shared-store").click();
  await expect(page).toHaveURL(/\/shared-store$/);
  await expect(page.getByTestId("shared-store-page")).toBeVisible();
}

test("the server renders imported reads in the HTML", async ({ request }) => {
  const html = await (await request.get("/shared-store")).text();
  expect(html).toContain("Shared store");
  expect(html).toMatch(/data-testid="terms-out"[^>]*>(<!--[^>]*-->)*false/);
});

for (const [label, open] of [
  ["server rendered", serverRendered],
  ["after client navigation", clientNavigated],
] as const) {
  test.describe(`bind: on imported reactives (${label})`, () => {
    test("typing in the page updates the page and the layout", async ({ page }) => {
      await open(page);
      await page.getByTestId("page-search").fill("shoes");
      await expect(page.getByTestId("page-search-out")).toHaveText("shoes");
      await expect(page.getByTestId("layout-search-out")).toHaveText("shoes");
      await expect(page.getByTestId("layout-search")).toHaveValue("shoes");
    });

    test("typing in the layout input updates the page", async ({ page }) => {
      await open(page);
      await page.getByTestId("layout-search").fill("hats");
      await expect(page.getByTestId("layout-search-out")).toHaveText("hats");
      await expect(page.getByTestId("page-search")).toHaveValue("hats");
      await expect(page.getByTestId("page-search-out")).toHaveText("hats");
    });

    test("an imported state() and form() field bind two way", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("title")).toHaveText("Shared store");
      await page.getByTestId("nickname").fill("ada");
      await expect(page.getByTestId("nickname-out")).toHaveText("ada");
      await expect(page.getByTestId("shout-out")).toHaveText("ADA");
      await expect(page.getByTestId("terms")).not.toBeChecked();
      await page.getByTestId("terms").check();
      await expect(page.getByTestId("terms-out")).toHaveText("true");
    });
  });
}
