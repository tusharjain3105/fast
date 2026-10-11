// tests/e2e/ppr.spec.ts against the built app: the same fixture page, served by `fast start`.
// The click-handler check stays in the dev spec as a fixme until PRD-103.
import { expect, test } from "@playwright/test";

test.describe("PPR", () => {
  // `fast start` loads route modules through the manifest without the Fast
  // compiler, so Dynamic's children are not thunked and run for the shell.
  // PRD-104 (fast start renders with the Fast compiler) turns this on.
  test.fixme("the shell holds the fallback, and the hole's body did not run for it", async ({
    request,
  }) => {
    const html = await (await request.get("/ppr?who=shell")).text();
    expect(html).toMatch(
      /<div data-dynamic-id="d0"><p data-testid="ppr-fallback">Loading greeting<\/p><\/div>/,
    );
    expect(html).toContain("hole ran: false");
  });

  test("after load the hole shows its content and the fallback is gone", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await expect(page.getByTestId("ppr-fallback")).toHaveCount(0);
  });

  test("a second request gets its own hole content", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await page.goto("/ppr?who=grace");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello grace");
  });
});
