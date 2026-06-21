// PRD-28 — Fast Studio (Tier 1 MVP): shell, Route Explorer, Server Logs, API Playground.
import { expect, test } from "@playwright/test";

test.describe("Fast Studio", () => {
  test("boots the shell and lists routes in the Route Explorer", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/__studio");

    await expect(page.locator(".brand")).toContainText("Fast Studio");
    // Route Explorer is the default panel — its table should populate from /api/routes.
    await expect(page.locator(".tbl tbody tr").first()).toBeVisible();
    // The fixture app has a root route.
    await expect(page.locator(".tbl")).toContainText("/");

    expect(errors).toEqual([]);
  });

  test("Server Logs records an app request", async ({ page }) => {
    await page.goto("/__studio");
    await page.getByRole("button", { name: "Logs", exact: true }).click();

    // Generate traffic against the app (same origin) — it should be logged.
    await page.request.get("/");

    // The entry arrives via the live SSE stream (or the snapshot on panel open).
    await expect(page.locator(".tbl tbody tr").first()).toBeVisible({ timeout: 15_000 });
  });

  test("API Playground sends a request with the NAV toggle", async ({ page }) => {
    await page.goto("/__studio");
    await page.getByRole("button", { name: "Playground", exact: true }).click();

    // Target a route and select the NAV request type (sets X-Fast-Nav: 1).
    await page.locator(".pg-path").fill("/");
    await page.getByRole("button", { name: "NAV", exact: true }).click();

    // The composed curl snippet reflects the NAV header.
    await expect(page.locator(".snippet").first()).toContainText("X-Fast-Nav: 1");

    await page.getByRole("button", { name: "Send", exact: true }).click();

    // A response status line appears.
    await expect(page.locator(".pg-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".pg-status")).toContainText("200");
  });
});
