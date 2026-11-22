// PRD-161: links built with the routes object. The server renders each href from the map,
// the browser builds the same ones after hydration, and following one is a client navigation.
// Runs under fast dev and under fast build + fast start (playwright.start.config.ts).
import { expect, type Page, test } from "@playwright/test";

const HREFS: Record<string, string> = {
  "ro-static": "/routes-object/target",
  "ro-param": "/routes-object/a%20b",
  "ro-query": "/routes-object/x%2Fy?tab=one&tab=two",
};

function serverHref(html: string, testId: string): string | null {
  const tag = html.match(new RegExp(`<a\\b[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
  const href = tag.match(/\bhref="([^"]*)"/)?.[1];
  return href === undefined ? null : href.replace(/&amp;/g, "&");
}

// The button only works once the page is hydrated, so the client links appearing proves it.
async function openHydrated(page: Page): Promise<void> {
  await page.goto("/routes-object");
  await expect(async () => {
    await page.getByTestId("ro-show").click();
    await expect(page.getByTestId("ro-client-static")).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test.describe("routes object", () => {
  test("the server renders each link's href from the map", async ({ request }) => {
    const response = await request.get("/routes-object");
    expect(response.status()).toBe(200);
    const html = await response.text();
    for (const [testId, href] of Object.entries(HREFS)) {
      expect({ testId, href: serverHref(html, testId) }).toEqual({ testId, href });
    }
  });

  test("the browser keeps those hrefs and builds the same ones itself", async ({ page }) => {
    await openHydrated(page);
    for (const [testId, href] of Object.entries(HREFS)) {
      await expect(page.getByTestId(testId)).toHaveAttribute("href", href);
    }
    await expect(page.getByTestId("ro-client-static")).toHaveAttribute("href", HREFS["ro-static"]);
    await expect(page.getByTestId("ro-client-param")).toHaveAttribute("href", HREFS["ro-param"]);
  });

  test("a routes link navigates on the client", async ({ page }) => {
    await openHydrated(page);
    // A full page load would drop this.
    await page.evaluate(() => Object.assign(window, { routesObjectMarker: 1 }));

    await page.getByTestId("ro-static").click();
    await expect(page.getByTestId("ro-target")).toHaveText("target page");
    await expect(page).toHaveURL(/\/routes-object\/target$/);

    await page.getByTestId("ro-back").click();
    await page.getByTestId("ro-param").click();
    await expect(page.getByTestId("ro-item")).toHaveText("item a b");
    await expect(page).toHaveURL(/\/routes-object\/a%20b$/);

    await page.goBack();
    await page.getByTestId("ro-query").click();
    await expect(page.getByTestId("ro-item")).toHaveText("item x/y");
    await expect(page).toHaveURL(/\/routes-object\/x%2Fy\?tab=one&tab=two$/);

    expect(await page.evaluate(() => Reflect.get(window, "routesObjectMarker"))).toBe(1);
  });
});
