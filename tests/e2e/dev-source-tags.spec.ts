// PRD-85 FR1: dev source tags reach the page from SSR, and hydration adopts
// the tagged server DOM as it is.
import { expect, test } from "@playwright/test";

test.describe("dev source tags", () => {
  test("SSR emits data-fast-src and data-fast-c for the page component", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain(
      `<section data-fast-src="routes/index.tsx:12" data-fast-c="routes/index.tsx#Home"`,
    );
    expect(html).toContain(`<h1 data-fast-src="routes/index.tsx:13" data-testid="heading">`);
  });

  test("hydration adopts the tagged nodes without replacing or retagging them", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const changes: string[] = [];
      (window as Window & { __tagChanges?: string[] }).__tagChanges = changes;
      new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "attributes") changes.push(`attr ${m.attributeName}`);
          for (const node of m.removedNodes) {
            if (!(node instanceof Element)) continue;
            if (node.matches("[data-fast-src]") || node.querySelector("[data-fast-src]") !== null) {
              changes.push(`removed ${node.tagName}`);
            }
          }
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-fast-src", "data-fast-c"],
      });
    });

    await page.goto("/");
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("1");

    const section = page.locator("section[data-fast-c='routes/index.tsx#Home']");
    await expect(section).toHaveAttribute("data-fast-src", "routes/index.tsx:12");
    const changes = await page.evaluate(
      () => (window as Window & { __tagChanges?: string[] }).__tagChanges,
    );
    expect(changes).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("nodes built in the browser carry the same tags as server ones", async ({ page }) => {
    await page.goto("/control-flow");
    const file = "routes/control-flow/index.tsx";
    await expect(page.getByTestId("li-1")).toHaveAttribute("data-fast-src", `${file}:49`);

    await page.getByTestId("add-item").click();
    await expect(page.getByTestId("li-3")).toHaveAttribute("data-fast-src", `${file}:49`);
    await page.getByTestId("toggle-show").click();
    await expect(page.getByTestId("cf-closed")).toHaveAttribute("data-fast-src", `${file}:21`);
  });
});
