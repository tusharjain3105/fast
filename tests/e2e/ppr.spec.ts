// PPR in a browser: a cached shell, one <Dynamic> hole patched in per request.
import { expect, test } from "@playwright/test";

test.describe("PPR", () => {
  test("the shell holds the fallback, and the hole's body did not run for it", async ({
    request,
  }) => {
    const html = await (await request.get("/ppr?who=shell")).text();
    expect(html).toMatch(
      /<div data-dynamic-id="d0"><p data-testid="ppr-fallback">Loading greeting<\/p><\/div>/,
    );
    // The sibling after the hole rendered in the shell pass, before any hole render.
    expect(html).toContain("hole ran: false");
  });

  test("after load the hole shows its content and the fallback is gone", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await expect(page.getByTestId("ppr-fallback")).toHaveCount(0);
  });

  // PPR pages boot no client code, so the patched hole's handler never binds.
  // PRD-103 (static, ISR and PPR pages are interactive) turns this on.
  test.fixme("no console errors, and a click handler inside the patched hole works", async ({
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
    expect(errors).toEqual([]);
  });

  test("a second request gets its own hole content", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await page.goto("/ppr?who=grace");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello grace");
  });
});
