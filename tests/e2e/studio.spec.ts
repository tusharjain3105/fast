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

  test("reactivity bridge streams the app's signal graph to the server", async ({ page }) => {
    // Loading an app page installs the devtools collector and opens the bridge WS.
    await page.goto("/");
    // Allow the WS to connect and the first rAF-batched snapshot to flush.
    await page.waitForTimeout(1000);

    const res = await page.request.get("/__studio/api/reactivity");
    expect(res.status()).toBe(200);
    const graph = await res.json();
    expect(Array.isArray(graph.nodes)).toBe(true);
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);
    // Compiler-injected naming reached the bridge for at least one user signal.
    expect(graph.nodes.some((n: { name?: string }) => typeof n.name === "string")).toBe(true);
  });

  test("Reactivity Graph panel renders the live graph from a connected app page", async ({
    context,
  }) => {
    // App page streams its signal graph to the server hub.
    const app = await context.newPage();
    await app.goto("/");
    await app.waitForTimeout(800);

    // Studio panel reads the hub and draws the graph on a canvas.
    const studio = await context.newPage();
    await studio.goto("/__studio");
    await studio.getByRole("button", { name: "Reactivity", exact: true }).click();

    await expect(studio.locator(".rg-canvas-wrap canvas")).toBeVisible({ timeout: 15_000 });
    await expect(studio.locator(".rg-legend")).toContainText("nodes");
    // The node count came from the connected app's real graph (> 0).
    await expect(studio.locator(".rg-legend")).not.toContainText("0 nodes");
  });

  test("Database panel renders the schema and runs a query", async ({ page }) => {
    await page.goto("/__studio");
    await page.getByRole("button", { name: "Database", exact: true }).click();

    // Schema tables from the fixture db/index.ts render.
    await expect(page.locator(".db-table")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator(".db-tables")).toContainText("users");
    await expect(page.locator(".db-tables")).toContainText("posts");

    // Migration history shows the fixture migration.
    await expect(page.locator(".db-mig")).toContainText("001_init.sql");

    // Query runner: the default SELECT runs and returns a row.
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.locator(".db-result .pg-status")).toContainText("rows", { timeout: 15_000 });

    // A write is rejected without the dangerous-write toggle.
    await page.locator(".db-section textarea").fill("DELETE FROM users");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.locator(".db-result .snippet.error")).toBeVisible();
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
