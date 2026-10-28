// PRD-103: static and ISR pages boot the client and hydrate; `hydrate = false` opts out.
// The PPR page is covered in ppr.spec.ts.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

for (const mode of ["static", "isr"]) {
  test.describe(`${mode} page`, () => {
    const path = `/interactive/${mode}`;

    test("hydrates without replacing the server HTML", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(path);
      await expect(page.getByTestId("interactive-click")).toHaveText("0");
      await page.getByTestId("interactive-click").click();
      await expect(page.getByTestId("interactive-click")).toHaveText("1");
      // A page rendered again in the browser would say "browser".
      await expect(page.getByTestId("rendered-on")).toHaveText("server");
      expect(errors).toEqual([]);
    });

    test("bind: and synthetic events work", async ({ page }) => {
      await page.goto(path);
      await expect(page.getByTestId("interactive-click")).toHaveText("0");
      await page.getByTestId("interactive-click").click();
      await expect(page.getByTestId("interactive-click")).toHaveText("1");
      await page.getByTestId("interactive-input").fill("typed");
      await expect(page.getByTestId("interactive-echo")).toHaveText("typed");
      await page.getByTestId("rendered-on").click();
      await expect(page.getByTestId("interactive-menu")).toBeHidden();
    });

    test("joins client navigation: the layout stays mounted", async ({ page }) => {
      await page.goto(path);
      await page.getByTestId("layout-counter").click();
      await expect(page.getByTestId("layout-count")).toHaveText("1");
      await page.getByTestId("link-home").click();
      await expect(page).toHaveURL(/\/$/);
      // A full page load would have reset the layout's state.
      await expect(page.getByTestId("layout-count")).toHaveText("1");
    });
  });
}

test.describe("hydrate = false", () => {
  test("sends no module script, and the page is not interactive", async ({ page, request }) => {
    const html = await (await request.get("/interactive/quiet")).text();
    expect(html).not.toContain('<script type="module"');
    await page.goto("/interactive/quiet");
    await page.getByTestId("quiet-click").click();
    await expect(page.getByTestId("quiet-click")).toHaveText("0");
  });
});
