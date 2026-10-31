import { expect, test } from "@playwright/test";

import { signInWithPassword } from "./helpers";

test.describe("operations console", () => {
  test("a signed-out visitor is sent to sign in", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
  });

  test("a passenger is refused", async ({ page }) => {
    await signInWithPassword(page, "9000000010", "/");
    const response = await page.goto("/admin");
    expect(response?.status()).toBe(403);
  });

  test("a WR operator sees their zone's dashboard", async ({ page }) => {
    await signInWithPassword(page, "9000000002", "/");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("WR");
    await expect(page.getByTestId("stat-bookings")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Console" }).getByRole("link", { name: "Users" })).toHaveCount(0);
  });

  test("an admin sees every zone and the admin pages", async ({ page }) => {
    await signInWithPassword(page, "9000000001", "/");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("All zones");
    await expect(page.getByRole("navigation", { name: "Console" }).getByRole("link", { name: "Users" })).toBeVisible();
  });
});
