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
