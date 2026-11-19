// PPR in a browser: a cached shell, one <Dynamic> hole patched in per request.
import { expect, test } from "@playwright/test";

import { withoutDevTags } from "./dev-markup";

test.describe("PPR", () => {
  test("the shell holds the fallback, and the hole's body did not run for it", async ({
    request,
  }) => {
    // Without PRD-85's dev source tags, which fast dev puts on every element.
    const html = withoutDevTags(await (await request.get("/ppr?who=shell")).text());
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
    // The shell around the hole hydrated too, and kept its server text.
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    await expect(page.getByTestId("ppr-hole-ran")).toHaveText("hole ran: false");
    expect(errors).toEqual([]);
  });

  test("a second request gets its own hole content", async ({ page }) => {
    await page.goto("/ppr?who=ada");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello ada");
    await page.goto("/ppr?who=grace");
    await expect(page.getByTestId("ppr-who")).toHaveText("hello grace");
  });
});
