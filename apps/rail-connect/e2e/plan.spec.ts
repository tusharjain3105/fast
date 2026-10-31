import { expect, test } from "@playwright/test";

import { inDays } from "./helpers";

test.describe("trip planner", () => {
  test("when a train is full end to end, it offers the same train split at a halt", async ({ page, request }) => {
    const date = inDays(40);
    const filled = await request.post("/api/dev/fill-run", { data: { train: "12952", date, cls: "3A", leave: 0, split: true } });
    expect(filled.status()).toBe(200);
    await page.goto(`/plan?from=NDLS&to=BCT&date=${date}&cls=3A`);
    const split = page.getByTestId("batch-split").getByTestId("itinerary").first();
    await expect(split).toContainText("12952");
    await expect(split).toContainText(/change seats at [A-Z]+/i);
  });

  test("for a pair with no direct train, it finds a connection", async ({ page }) => {
    await page.goto(`/plan?from=BCT&to=HWH&date=${inDays(12)}&cls=3A`);
    await expect(page.getByTestId("batch-direct")).toContainText("No direct train");
    const option = page.getByTestId("batch-connections").getByTestId("itinerary").first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    await expect(option).toContainText(/then/);
  });

  test("a batch that fails shows its own error; the others still show", async ({ page }) => {
    await page.goto(`/plan?from=NDLS&to=BCT&date=${inDays(12)}&cls=3A&fail=split`);
    await expect(page.getByTestId("batch-split")).toContainText("could not");
    await expect(page.getByTestId("batch-direct").getByTestId("itinerary").first()).toBeVisible();
  });

  test("search's empty state leads to the planner with the same journey", async ({ page }) => {
    const date = inDays(12);
    await page.goto(`/search?from=BCT&to=HWH&date=${date}`);
    await page.getByRole("link", { name: "Plan a trip with a change" }).click();
    await expect(page).toHaveURL(new RegExp(`/plan\\?from=BCT&to=HWH&date=${date}`));
  });
});
