import { expect, test } from "@playwright/test";

// ---------------------------------------------------------------------------
// E2E: Dev Server — SSR → Hydration → Interactive
// ---------------------------------------------------------------------------

test.describe("Dev Server — SSR Output", () => {
  test("page returns 200 with HTML content", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-type"]).toContain("text/html");
  });

  test("SSR content renders the heading", async ({ page }) => {
    await page.goto("/");
    const heading = page.locator("h1");
    await expect(heading).toBeVisible();
    await expect(heading).toContainText("Fast");
  });

  test("SSR content renders all three demo sections", async ({ page }) => {
    await page.goto("/");

    // state() section
    await expect(page.locator("text=state() — Counter")).toBeVisible();

    // store() section
    await expect(page.locator("text=store() — User Profile")).toBeVisible();

    // compute() section
    await expect(page.locator("text=compute() — Derived")).toBeVisible();
  });

  test("SSR injects fast-state script with serialized state", async ({ page }) => {
    await page.goto("/");
    const stateScript = page.locator('script#fast-state[type="application/json"]');
    await expect(stateScript).toBeAttached();
    const content = await stateScript.textContent();
    expect(content).toBeTruthy();
    if (!content) throw new Error("state script content is null");
    const data = JSON.parse(content);
    // c0 is the counter state, c1 is the computed greeting
    expect(data).toHaveProperty("c0");
    expect(data.c0.value).toBe(0);
  });

  test("no JavaScript errors on page load", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto("/");
    // Wait for hydration to complete
    await page.waitForTimeout(1000);
    expect(errors).toEqual([]);
  });
});

test.describe("Dev Server — Client Hydration", () => {
  test("hydration script logs success messages", async ({ page }) => {
    const logs: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "log") logs.push(msg.text());
    });
    await page.goto("/");
    await page.waitForTimeout(2000);

    expect(logs.some((l) => l.includes("starting hydration"))).toBe(true);
    expect(logs.some((l) => l.includes("hydrated"))).toBe(true);
  });

  test("counter initial value is 0", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1000);
    const counter = page.locator("span[data-fast-hydratable]").first();
    await expect(counter).toContainText("0");
  });

  test("computed greeting shows initial value", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1000);
    await expect(page.locator("text=Hello, World! Count is 0")).toBeVisible();
  });

  test("SSR output includes data-fast-ev markers on buttons", async ({ page }) => {
    await page.goto("/");
    const evElements = page.locator("[data-fast-ev]");
    // The page has 2 buttons with onClick + 1 input with onInput = 3 elements
    const count = await evElements.count();
    expect(count).toBeGreaterThanOrEqual(2);
  });

  test("clicking + button increments the counter", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1500);

    const counter = page.locator("span[data-fast-hydratable]").first();
    await expect(counter).toContainText("0");

    // Click the + button (second button in the counter section)
    const plusButton = page.locator('button:has-text("+")');
    await plusButton.click();
    await page.waitForTimeout(200);

    await expect(counter).toContainText("1");
  });

  test("clicking − button decrements the counter", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1500);

    const counter = page.locator("span[data-fast-hydratable]").first();
    await expect(counter).toContainText("0");

    const minusButton = page.locator('button:has-text("−")');
    await minusButton.click();
    await page.waitForTimeout(200);

    await expect(counter).toContainText("-1");
  });

  test("multiple clicks update counter correctly", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1500);

    const counter = page.locator("span[data-fast-hydratable]").first();
    const plusButton = page.locator('button:has-text("+")');

    await plusButton.click();
    await plusButton.click();
    await plusButton.click();
    await page.waitForTimeout(200);

    await expect(counter).toContainText("3");
  });
});

test.describe("Dev Server — Client Module Resolution", () => {
  test("client.ts module serves valid JavaScript", async ({ request }) => {
    const res = await request.get("/@fast/core/client.ts");
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("hydrateApp");
    expect(body).not.toContain(": void");
    expect(body).not.toContain(": string");
  });

  test("page module serves transpiled JSX with runtime import", async ({ request }) => {
    const res = await request.get("/pages/page.tsx");
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("jsxDEV");
    expect(body).toContain('from "/@fast/core/');
  });

  test("extensionless imports resolve with .ts fallback", async ({ request }) => {
    const res = await request.get("/@fast/core/reactivity/batch");
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("queueNotification");
    expect(body).not.toContain("Module not found");
  });

  test("jsx-runtime module exports jsxDEV", async ({ request }) => {
    const res = await request.get("/@fast/core/jsx-dev-runtime.ts");
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("jsxDEV");
  });
});
