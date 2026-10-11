// PRD-93: hash links scroll to their target. The client router used to swallow
// every same-origin click, so #id links changed the URL and never moved the page.
import { expect, type Locator, type Page, test } from "@playwright/test";

async function expectInViewport(page: Page, target: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      const height = page.viewportSize()?.height ?? 0;
      // Allow a sub-pixel overshoot: scrollIntoView can land a fraction above 0.
      return box !== null && box.y > -1 && box.y < height;
    })
    .toBe(true);
}

// The layout counter only counts once hydrated, so a working click proves the
// router's click handler is live before the hash links are exercised.
async function openHydrated(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.getByTestId("layout-counter").click();
  await expect(page.getByTestId("layout-count")).toHaveText("1");
}

test.describe("hash links", () => {
  test("same-page #id links scroll to the target", async ({ page }) => {
    await openHydrated(page, "/hash");

    await page.getByTestId("hash-link-first").click();
    await expect(page).toHaveURL(/\/hash#first$/);
    await expectInViewport(page, page.getByTestId("hash-first"));

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByTestId("hash-link-second").click();
    await expect(page).toHaveURL(/\/hash#second$/);
    await expectInViewport(page, page.getByTestId("hash-second"));
  });

  test("back and forward between hashes scroll to each target", async ({ page }) => {
    await openHydrated(page, "/hash");

    await page.getByTestId("hash-link-first").click();
    await expectInViewport(page, page.getByTestId("hash-first"));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByTestId("hash-link-second").click();
    await expectInViewport(page, page.getByTestId("hash-second"));

    await page.goBack();
    await expect(page).toHaveURL(/\/hash#first$/);
    await expectInViewport(page, page.getByTestId("hash-first"));

    await page.goForward();
    await expect(page).toHaveURL(/\/hash#second$/);
    await expectInViewport(page, page.getByTestId("hash-second"));
    // The page never remounted, so the layout kept its state throughout.
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });

  test("a link to another page's hash scrolls there after render", async ({ page }) => {
    await openHydrated(page, "/hash");

    await page.getByTestId("hash-link-other").click();
    await expect(page).toHaveURL(/\/hash\/other#deep$/);
    await expect(page.getByTestId("hash-other-page")).toBeVisible();
    await expectInViewport(page, page.getByTestId("hash-deep"));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
    // A client navigation: a full load would have reset the layout counter.
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });
});
