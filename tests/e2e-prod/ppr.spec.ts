// tests/e2e/ppr.spec.ts against the built app: the same fixture page, served by `fast start`.
// PRD-103 added the click-handler check, as in the dev spec.
import { expect, test } from "@playwright/test";

test.describe("PPR", () => {
  // Dynamic's children are a compiler thunk, so this fails if `fast start`
  // loads route modules without the Fast compiler (PRD-104).
  test("the shell holds the fallback, and the hole's body did not run for it", async ({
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

  // PRD-103: the page hydrates, then the hole hydrates in place once patched in.
  test("no console errors, and a click handler inside the patched hole works", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-click")).toHaveText("0");
    await page.getByTestId("ppr-click").click();
    await expect(page.getByTestId("ppr-click")).toHaveText("1");
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    expect(errors).toEqual([]);
  });

  test("a second request gets its own hole content", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await page.goto("/ppr?who=grace");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello grace");
  });
});
