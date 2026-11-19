import { expect, test } from "@playwright/test";

test.describe("home search", () => {
  test("typing a few letters suggests stations, exact code first, then names", async ({ page }) => {
    await page.goto("/");
    const from = page.getByRole("combobox", { name: "From" });
    await from.fill("new del");
    const first = page.getByRole("listbox").getByRole("option").first();
    await expect(first).toContainText("NDLS");
    await expect(first).toContainText("New Delhi");
  });

  test("keyboard: arrow down and Enter picks a station", async ({ page }) => {
    await page.goto("/");
    const from = page.getByRole("combobox", { name: "From" });
    await from.fill("new del");
    await expect(page.getByRole("listbox").getByRole("option").first()).toBeVisible();
    await from.press("ArrowDown");
    await from.press("Enter");
    await expect(from).toHaveValue(/^NDLS/);
    await expect(page.getByRole("listbox")).toBeHidden();
  });

  test("swap exchanges from and to", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("combobox", { name: "From" }).fill("NDLS");
    await page.getByRole("combobox", { name: "To" }).fill("BCT");
    await page.getByRole("button", { name: "Swap stations" }).click();
    await expect(page.getByRole("combobox", { name: "From" })).toHaveValue("BCT");
    await expect(page.getByRole("combobox", { name: "To" })).toHaveValue("NDLS");
  });

  test("submitting goes to /search with the stations and date", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("combobox", { name: "From" }).fill("NDLS");
    await page.getByRole("combobox", { name: "To" }).fill("BCT");
    await page.getByRole("button", { name: "Search trains" }).click();
    await expect(page).toHaveURL(/\/search\?from=NDLS&to=BCT&date=\d{4}-\d{2}-\d{2}/);
  });

  test("the form works with JavaScript off", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("combobox", { name: "From" }).fill("NDLS");
    await page.getByRole("combobox", { name: "To" }).fill("BCT");
    await page.getByRole("button", { name: "Search trains" }).click();
    await expect(page).toHaveURL(/\/search\?from=NDLS&to=BCT/);
    await context.close();
  });
});

test("class select keeps 'All classes' after the page hydrates", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("[data-fast-hydrate]") !== null);
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Class")).toHaveValue("");
});

function inDays(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
}

test.describe("search results", () => {
  test("NDLS to BCT lists the Rajdhani with times and duration", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(3)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("NDLS");
    const card = page.getByTestId("train-12952");
    await expect(card).toBeVisible();
    await expect(card).toContainText("16:30");
    await expect(card).toContainText("+1 day");
    await expect(card.getByTestId("dep-time")).toHaveCSS("font-variant-numeric", "tabular-nums");
  });

  test("picker text 'NDLS · New Delhi' and lower-case codes resolve", async ({ page }) => {
    await page.goto(
      `/search?from=${encodeURIComponent("NDLS · New Delhi")}&to=bct&date=${inDays(3)}`,
    );
    await expect(page.getByTestId("train-12952")).toBeVisible();
  });

  test("sorting by duration reorders in place and writes the URL", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=HWH&date=${inDays(3)}`);
    const numbers = (): Promise<string[]> =>
      page
        .locator("[data-testid^='train-']")
        .evaluateAll((cards) => cards.map((c) => c.getAttribute("data-testid") ?? ""));
    const before = await numbers();
    expect(before.length).toBeGreaterThan(2);
    await page.getByLabel("Sort by").selectOption("dur");
    await expect(page).toHaveURL(/sort=dur/);
    const durations = await page
      .locator("[data-testid='duration']")
      .evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-minutes"))));
    expect(durations).toEqual([...durations].sort((a, b) => a - b));
  });

  test("class filter hides trains without that class", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(3)}&cls=SL`);
    await expect(page.getByTestId("train-12952")).toBeHidden();
  });

  test("a past date asks for a date from today", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(-2)}`);
    await expect(page.getByRole("alert")).toContainText("from today");
  });

  test("a date beyond 120 days explains the booking window", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(130)}`);
    await expect(page.getByRole("alert")).toContainText("120 days");
  });

  test("an unknown station says so", async ({ page }) => {
    await page.goto(`/search?from=ZZZZQ&to=BCT&date=${inDays(3)}`);
    await expect(page.getByRole("alert")).toContainText("ZZZZQ");
  });

  test("no direct train: an empty state, not a blank page", async ({ page }) => {
    await page.goto(`/search?from=BCT&to=HWH&date=${inDays(3)}`);
    await expect(page.getByTestId("no-trains")).toBeVisible();
  });
});

test.describe("availability and fares", () => {
  test("each class shows live availability and a rupee fare", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(5)}`);
    const tile = page.getByTestId("train-12952").getByTestId("class-3A");
    await expect(tile).toContainText(/AVL \d+/);
    await expect(tile).toContainText(/₹[\d,]+/);
    await expect(tile).toHaveAttribute("href", /\/book\/12952\?/);
  });

  test("changing the quota reloads availability for that quota", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(5)}`);
    const tile = page.getByTestId("train-12952").getByTestId("class-3A");
    const general = await tile.textContent();
    await page.getByLabel("Quota").selectOption("TQ");
    await expect(page).toHaveURL(/quota=TQ/);
    await expect(tile).not.toHaveText(general ?? "");
  });

  test("search is rendered per request, never cached", async ({ request }) => {
    const url = `/search?from=NDLS&to=BCT&date=${inDays(5)}`;
    await request.get(url);
    const again = await request.get(url);
    expect(again.headers()["x-fast-cache"] ?? "none").not.toBe("HIT");
  });
});

test("results never scroll the page sideways on a phone", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(`/search?from=NDLS&to=HWH&date=${inDays(5)}`);
  await expect(page.getByTestId("train-12302")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.close();
});

test("class tiles link to booking with plain station codes", async ({ page }) => {
  await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(5)}`);
  const href = await page.getByTestId("train-12952").getByTestId("class-3A").getAttribute("href");
  expect(href).toContain("from=NDLS&to=BCT");
});
