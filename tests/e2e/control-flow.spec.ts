// PRD-32.5 — control-flow (<Show>/<Switch>/<For>) hydration adoption.
import { expect, test } from "@playwright/test";

test.describe("control-flow hydration adoption", () => {
  test("server renders the active branches with adoption markers", async ({ request }) => {
    const res = await request.get("/control-flow");
    expect(res.status()).toBe(200);
    const html = await res.text();
    // Active branches are server-rendered…
    expect(html).toContain('data-testid="cf-shown"');
    expect(html).toContain('data-testid="cf-a"');
    expect(html).toContain('data-testid="li-1"');
    // …wrapped in control-flow adoption markers.
    expect(html).toContain("<!--show:");
    expect(html).toContain("<!--switch:");
    expect(html).toContain("<!--for:");
    // <For> items carry data-fast-key for hydration.
    expect(html).toContain('data-fast-key="1"');
  });

  test("<Show> toggles between children and fallback after hydration", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/control-flow");
    await expect(page.getByTestId("cf-shown")).toBeVisible();
    await expect(page.getByTestId("cf-closed")).toHaveCount(0);

    await page.getByTestId("toggle-show").click();
    await expect(page.getByTestId("cf-closed")).toBeVisible();
    await expect(page.getByTestId("cf-shown")).toHaveCount(0);

    await page.getByTestId("toggle-show").click();
    await expect(page.getByTestId("cf-shown")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("<Switch> swaps the active <Match> case after hydration", async ({ page }) => {
    await page.goto("/control-flow");
    await expect(page.getByTestId("cf-a")).toBeVisible();
    await expect(page.getByTestId("cf-b")).toHaveCount(0);

    await page.getByTestId("to-b").click();
    await expect(page.getByTestId("cf-b")).toBeVisible();
    await expect(page.getByTestId("cf-a")).toHaveCount(0);
  });

  test("<For> appends an item surgically, preserving adopted nodes", async ({ page }) => {
    await page.goto("/control-flow");
    await expect(page.getByTestId("li-1")).toHaveText("Alice");
    await expect(page.getByTestId("li-2")).toHaveText("Bob");

    await page.getByTestId("add-item").click();
    await expect(page.getByTestId("li-3")).toHaveText("New3");
    // Existing adopted items are still present (not wiped by a full re-render).
    await expect(page.getByTestId("li-1")).toHaveText("Alice");
    await expect(page.getByTestId("li-2")).toHaveText("Bob");
  });
});
