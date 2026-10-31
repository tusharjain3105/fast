import { expect, test } from "@playwright/test";

import { inDays, signInWithPassword } from "./helpers";

test.describe("trip planner", () => {
  test("when a train is full end to end, it offers the same train split at a halt", async ({
    page,
    request,
  }) => {
    const date = inDays(40);
    const filled = await request.post("/api/dev/fill-run", {
      data: { train: "12952", date, cls: "3A", leave: 0, split: true },
    });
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

test("a split trip is booked with one payment and both legs confirmed", async ({
  page,
  request,
}) => {
  const date = inDays(45);
  await request.post("/api/dev/fill-run", {
    data: { train: "12952", date, cls: "3A", leave: 0, split: true },
  });
  await signInWithPassword(page, "9000000012", "/");
  await page.goto(`/plan?from=NDLS&to=BCT&date=${date}&cls=3A`);
  const split = page.getByTestId("batch-split").getByTestId("itinerary").first();
  await split.getByRole("link", { name: "Book this trip" }).click();
  await expect(page).toHaveURL(/\/trip\/book\?/);
  await page.getByLabel("Name", { exact: true }).first().fill("Meera Shah");
  await page.getByLabel("Age").first().fill("29");
  await page.getByLabel("Gender").first().selectOption("F");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page).toHaveURL(/\/gateway\/pi_/);
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/\/trips\/trip_[a-f0-9]{16}$/, { timeout: 20_000 });
  const legs = page.getByTestId("trip-leg");
  await expect(legs).toHaveCount(2);
  await expect(legs.nth(0)).toContainText("CONFIRMED", { timeout: 15_000 });
  await expect(legs.nth(1)).toContainText("CONFIRMED", { timeout: 15_000 });
});
