// PRD-93: hash links scroll to their target. The client router used to swallow
// every same-origin click, so #id links changed the URL and never moved the page.
import { expect, type Locator, type Page, test } from "@playwright/test";

// A navigation fetches the page's partial or data at its /__fast/nav or /__fast/data URL.
function isNavigationFetch(url: string): boolean {
  return new URL(url).pathname.startsWith("/__fast/");
}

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

  // The old page has its own #second. A scroll before the new page is in the DOM
  // would land on it, or jump the old page to the top while the fetch is in flight.
  for (const kind of ["server", "loaded"] as const) {
    test(`a ${kind} page's shared-id target scrolls only once it arrives`, async ({ page }) => {
      await openHydrated(page, "/hash");
      await page.evaluate(() => window.scrollTo(0, 400));

      let release: () => void = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**/hash/${kind}`, async (route) => {
        if (isNavigationFetch(route.request().url())) await released;
        await route.continue();
      });

      // Dispatched, not clicked: a real click would first scroll the link into view.
      await page.getByTestId(`hash-link-${kind}`).dispatchEvent("click");
      await expect(page).toHaveURL(new RegExp(`/hash/${kind}#second$`));
      // In flight: the old page stays where the user left it.
      await page.waitForTimeout(300);
      await expect(page.getByTestId("hash-page")).toBeVisible();
      expect(await page.evaluate(() => window.scrollY)).toBe(400);

      release();
      const target = page.getByTestId(`hash-${kind}-target`);
      await expect(target).toBeVisible();
      await expectInViewport(page, target);
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    });
  }

  // Mid-fetch the address bar already shows /hash/server#second over the old page,
  // which has its own #second. The second click must not be left to the browser.
  test("double-clicking a hash link to a loading page scrolls only the new page", async ({
    page,
  }) => {
    await openHydrated(page, "/hash");
    await page.evaluate(() => window.scrollTo(0, 400));

    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/hash/server", async (route) => {
      if (isNavigationFetch(route.request().url())) await released;
      await route.continue();
    });

    const link = page.getByTestId("hash-link-server");
    await link.dispatchEvent("click");
    await expect(page).toHaveURL(/\/hash\/server#second$/);
    await link.dispatchEvent("click");
    await page.waitForTimeout(300);
    await expect(page.getByTestId("hash-page")).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(400);

    release();
    const target = page.getByTestId("hash-server-target");
    await expect(target).toBeVisible();
    await expectInViewport(page, target);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
  });

  test("scrolling while a page loads keeps the user's position when it arrives", async ({
    page,
  }) => {
    await openHydrated(page, "/hash");

    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/hash/server", async (route) => {
      if (isNavigationFetch(route.request().url())) await released;
      await route.continue();
    });

    await page.getByTestId("hash-link-server").click();
    await expect(page).toHaveURL(/\/hash\/server#second$/);
    await page.mouse.move(200, 200);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    const userY = await page.evaluate(() => window.scrollY);

    release();
    await expect(page.getByTestId("hash-server-page")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(userY);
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
