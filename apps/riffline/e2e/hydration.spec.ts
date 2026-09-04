import { expect, test, type Page } from "@playwright/test";

/**
 * Hydration and layout reactivity.
 *
 * The layout is the interesting case: the user reported that a theme toggle in
 * the nav did nothing, and the blog app carries a comment saying depth-0 layout
 * bindings never rebind after hydration and works around it by mutating the DOM
 * by hand. These tests state what the layout is supposed to do, so the gap is
 * recorded rather than worked around a second time.
 */

async function consoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test.describe("first paint", () => {
  test("server-renders the feed rather than a spinner", async ({ page }) => {
    // JavaScript off: whatever is left is what the server actually sent.
    await page.context().addInitScript(() => {});
    const response = await page.goto("/discover");
    const html = (await response?.text()) ?? "";
    expect(html).toContain('data-testid="riff"');
    expect(html.match(/data-testid="riff"/g)?.length ?? 0).toBeGreaterThan(3);
  });

  test("hydrates without console errors", async ({ page }) => {
    const errors = await consoleErrors(page);
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.waitForTimeout(700);
    expect(errors).toEqual([]);
  });

  test("does not duplicate the server-rendered rows on hydration", async ({ page }) => {
    // The classic hydration failure: the client rebuilds the list instead of
    // adopting it and every riff appears twice.
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.waitForTimeout(800);
    const ids = await page
      .locator("[data-riff-id]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-riff-id")));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a reload renders the same page as the first load", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    const first = await page.getByTestId("riff").count();
    await page.reload();
    await expect(page.getByTestId("riff").first()).toBeVisible();
    expect(await page.getByTestId("riff").count()).toBe(first);
  });

  test("serves the stylesheet", async ({ page }) => {
    // A page that renders but is unstyled looks like a hang to a reader.
    await page.goto("/discover");
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
  });
});

test.describe("layout reactivity", () => {
  test("the theme toggle in the nav changes the theme", async ({ page }) => {
    await page.goto("/discover");
    const toggle = page.getByTestId("theme-toggle");
    await expect(toggle).toBeVisible();

    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await toggle.click();
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(after).not.toBe(before);
  });

  test("the toggle's own label updates when it is clicked", async ({ page }) => {
    // This is the binding the user reported as broken: the click handler fires
    // and the document attribute flips, but the button's text is a reactive
    // binding inside the layout and has to re-render with it.
    await page.goto("/discover");
    const toggle = page.getByTestId("theme-toggle");
    const before = (await toggle.textContent())?.trim();
    await toggle.click();
    await page.waitForTimeout(200);
    const after = (await toggle.textContent())?.trim();
    expect(after).not.toBe(before);
  });

  test("the theme survives a reload", async ({ page }) => {
    await page.goto("/discover");
    await page.getByTestId("theme-toggle").click();
    const chosen = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.reload();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(chosen);
  });

  test("the nav shows a sign-in link to a signed-out reader", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("nav-login")).toBeVisible();
  });
});

test.describe("navigation", () => {
  test("client-side navigation keeps the layout mounted", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.getByTestId("nav-home").click();
    await page.waitForTimeout(600);
    await expect(page.getByTestId("theme-toggle")).toBeVisible();
  });

  test("a hashtag link opens that tag's feed", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.locator("a.tag").first().click();
    await expect(page.getByTestId("tag-title")).toBeVisible();
    await expect(page.getByTestId("tag-title")).toContainText("#");
  });

  test("opening a thread shows the riff and its replies", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.getByTestId("open-thread").first().click();
    await expect(page.getByTestId("thread-root")).toBeVisible();
  });
});
