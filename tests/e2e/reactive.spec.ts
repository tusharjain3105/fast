// PRD-36.3 — full reactive cycle post-hydration (fine-grained updates).
import { expect, test } from "@playwright/test";

test.describe("reactive cycle post-hydration", () => {
  test("incrementing count updates count + doubled, and nothing else", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("increment").click(); // ensure hydrated/interactive

    // Record which data-testid elements have text mutations from here on.
    await page.evaluate(() => {
      const w = window as Window & { __touched?: Set<string>; __obs?: MutationObserver };
      w.__touched = new Set<string>();
      const record = (node: Node | null) => {
        const el = node?.nodeType === 3 ? node.parentElement : (node as Element | null);
        const id = el?.getAttribute?.("data-testid");
        if (id) w.__touched!.add(id);
      };
      const obs = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === "characterData") record(m.target);
          for (const n of m.addedNodes) record(n);
        }
      });
      const root = document.getElementById("root");
      if (root) obs.observe(root, { subtree: true, characterData: true, childList: true });
      w.__obs = obs;
    });

    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("2");
    await expect(page.getByTestId("doubled")).toHaveText("4");

    const touched = await page.evaluate(() => {
      const w = window as Window & { __touched?: Set<string> };
      return [...(w.__touched ?? [])].sort();
    });
    // Only the count and doubled text nodes were mutated — username/echo untouched.
    expect(touched).toEqual(["count", "doubled"]);
  });

  test("store property mutation updates only the name node", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("rename").click();
    await expect(page.getByTestId("username")).toHaveText("Grace");
    // Unrelated nodes unchanged.
    await expect(page.getByTestId("count")).toHaveText("0");
  });

  // BLOCKED on Outlet hydration adoption (PRD-32.5): a direct load of /user/:id
  // hydrates the query fine, but switching :id requires SPA route-swapping,
  // which needs a live Outlet (not mounted by hydrateApp). See memory:
  // event-hydration-gap.
  test.fixme("query re-fetches when the :id URL param changes", async ({ page }) => {
    await page.goto("/user/1");
    await expect(page.getByTestId("user-name")).toHaveText("Alice");

    await page.getByTestId("to-user-3").click();
    await expect(page).toHaveURL(/\/user\/3$/);
    await expect(page.getByTestId("user-name")).toHaveText("Carol");
  });
});
