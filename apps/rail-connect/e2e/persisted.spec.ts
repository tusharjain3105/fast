import { expect, test } from "@playwright/test";

import { inDays, signInWithPassword, untilHydrated } from "./helpers";

test("a search is remembered under Recent searches, across reloads", async ({ page }) => {
  await untilHydrated(page, () => page.goto(`/search?from=NDLS&to=BCT&date=${inDays(9)}`));
  await untilHydrated(page, () => page.goto("/"));
  const recent = page.getByTestId("recent-search");
  await expect(recent.first()).toContainText("NDLS");
  await expect(recent.first()).toContainText("BCT");
  await untilHydrated(page, () => page.reload());
  await expect(recent.first()).toContainText("BCT");
  await recent.first().click();
  await expect(page).toHaveURL(/\/search\?from=NDLS&to=BCT&date=/);
});

test("several searches: the latest comes first and none is lost", async ({ page }) => {
  for (const [from, to] of [
    ["MAS", "SBC"],
    ["HWH", "NDLS"],
    ["ADI", "BCT"],
  ]) {
    await untilHydrated(page, () => page.goto(`/search?from=${from}&to=${to}&date=${inDays(9)}`));
  }
  await untilHydrated(page, () => page.goto("/"));
  const recent = page.getByTestId("recent-search");
  await expect(recent).toHaveCount(3);
  await expect(recent.first()).toContainText("ADI");
  await expect(recent.last()).toContainText("MAS");
});

test("a half-filled passenger form survives a reload, and a finished booking clears it", async ({
  page,
}) => {
  await signInWithPassword(page, "9000000010", "/");
  const url = `/book/12952?date=${inDays(43)}&from=NDLS&to=BCT&cls=3A&quota=GN`;
  await untilHydrated(page, () => page.goto(url));
  await page.getByLabel("Name", { exact: true }).first().fill("Draft Keeper");
  await page.getByLabel("Age").first().fill("52");
  await untilHydrated(page, () => page.reload());
  await expect(page.getByLabel("Name", { exact: true }).first()).toHaveValue("Draft Keeper");
  await expect(page.getByLabel("Age").first()).toHaveValue("52");

  await page.getByLabel("Gender").first().selectOption("M");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
  await untilHydrated(page, () => page.goto(url));
  await expect(page.getByLabel("Age").first()).toHaveValue("");
});
