import { expect, type Locator, type Page, test } from "@playwright/test";

function overlay(page: Page): Locator {
  return page.getByTestId("search-overlay");
}

function dialog(page: Page): Locator {
  return page.getByRole("dialog");
}

function searchInput(page: Page): Locator {
  return page.getByPlaceholder("Search docs, primitives, examples...");
}

async function openViaButton(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Search/ }).click();
  await expect(overlay(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  const hydrated = page.waitForEvent("console", (msg) => msg.text().includes("Hydrated"));
  await page.goto("/");
  // Handlers are attached at hydration; acting before it tests nothing.
  await hydrated;
  await expect(overlay(page)).toBeHidden();
});

test("Ctrl+K opens the modal with the input focused", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await expect(overlay(page)).toBeVisible();
  await expect(searchInput(page)).toBeFocused();
});

test("Cmd+K opens the modal with the input focused", async ({ page }) => {
  await page.keyboard.press("Meta+k");
  await expect(overlay(page)).toBeVisible();
  await expect(searchInput(page)).toBeFocused();
});

test("the Search button opens the modal with the input focused", async ({ page }) => {
  await openViaButton(page);
  await expect(searchInput(page)).toBeFocused();
});

test("Escape closes the modal", async ({ page }) => {
  await openViaButton(page);
  await page.keyboard.press("Escape");
  await expect(overlay(page)).toBeHidden();
});

test("clicking the overlay closes the modal", async ({ page }) => {
  await openViaButton(page);
  // The top-left corner is backdrop, outside the centered dialog.
  await overlay(page).click({ position: { x: 5, y: 5 } });
  await expect(overlay(page)).toBeHidden();
});

test("clicking inside the dialog does not close the modal", async ({ page }) => {
  await openViaButton(page);
  await searchInput(page).click();
  await dialog(page).click({ position: { x: 5, y: 5 } });
  await expect(overlay(page)).toBeVisible();
});

test("choosing a result closes the modal and navigates", async ({ page }) => {
  await openViaButton(page);
  await searchInput(page).fill("counter");
  await dialog(page)
    .getByRole("link", { name: /Counter/ })
    .click();
  await expect(page).toHaveURL(/\/examples\/counter$/);
  await expect(overlay(page)).toBeHidden();
});

test("arrow keys move the selection and Enter navigates to it", async ({ page }) => {
  await openViaButton(page);
  await searchInput(page).fill("for");
  const results = dialog(page).getByRole("link");
  await expect(results.nth(1)).toBeVisible();
  await expect(results.first()).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("ArrowDown");
  await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(results.first()).toHaveAttribute("aria-selected", "false");

  await page.keyboard.press("ArrowUp");
  await expect(results.first()).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("ArrowDown");
  const href = (await results.nth(1).getAttribute("href")) ?? "";
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => `${url.pathname}${url.hash}` === href);
  await expect(overlay(page)).toBeHidden();
});
