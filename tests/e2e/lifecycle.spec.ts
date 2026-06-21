// PRD-36.1 — SSR → hydration → SPA lifecycle.
import { expect, test } from "@playwright/test";

test.describe("SSR → hydrate → SPA lifecycle", () => {
  test("GET / returns full SSR HTML with embedded fast-state", async ({ request }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-testid="count"');
    expect(html).toContain('id="fast-state"');
    // Server-rendered initial value is present in the HTML (not blank).
    expect(html).toContain(">0<");
  });

  test("hydrates with no console errors and no DOM element churn", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    // Count ELEMENT nodes added/removed under #root during hydration. A clean
    // hydration reuses the server DOM rather than re-rendering it, so structural
    // churn must stay near zero. (Strict node-identity zero-churn is asserted in
    // the core unit test packages/core/tests/ssr/hydrate.test.ts; here we allow a
    // small tolerance for dev-server cold-compile streaming noise.)
    await page.addInitScript(() => {
      (window as Window & { __churn?: number }).__churn = 0;
      document.addEventListener("DOMContentLoaded", () => {
        const root = document.getElementById("root");
        if (!root) return;
        new MutationObserver((muts) => {
          for (const m of muts) {
            const els = [...m.addedNodes, ...m.removedNodes].filter((n) => n.nodeType === 1);
            (window as Window & { __churn?: number }).__churn! += els.length;
          }
        }).observe(root, { childList: true, subtree: true });
      });
    });

    await page.goto("/");
    // Interactivity proves hydration finished.
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("1");

    expect(errors).toEqual([]);
    // No re-render: the fixture has ~15 elements, so a full re-render would churn
    // 15+. Hydration must not come close.
    const churn = await page.evaluate(() => (window as Window & { __churn?: number }).__churn);
    expect(churn).toBeLessThan(5);
    // And the heading must not be duplicated by a stray re-render.
    expect(await page.getByTestId("heading").count()).toBe(1);
  });

  // BLOCKED on Outlet hydration adoption (PRD-32.5): initRouter intercepts the
  // click and the URL updates without a reload, but hydrateApp discards the
  // Outlet (collects handlers/text-subs only), so no live Outlet is mounted to
  // swap the route content on navigation. See memory: event-hydration-gap.
  test.fixme("clicking a link does SPA navigation (no reload, URL updates, layout persists)", async ({
    page,
  }) => {
    await page.goto("/");
    // This flag is wiped by a full page reload but survives SPA navigation.
    await page.evaluate(() => {
      (window as Window & { __spa?: boolean }).__spa = true;
    });

    await page.getByTestId("link-user").click();

    await expect(page).toHaveURL(/\/user\/2$/);
    await expect(page.getByTestId("user-heading")).toBeVisible();
    // Layout (nav) stayed mounted across the navigation.
    await expect(page.getByTestId("nav")).toBeVisible();

    const survived = await page.evaluate(
      () => (window as Window & { __spa?: boolean }).__spa === true,
    );
    expect(survived).toBe(true);
  });
});
