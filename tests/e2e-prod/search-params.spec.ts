// tests/e2e/search-params.spec.ts against the built app (PRD-132): the production
// compile keeps searchParam() a signal, bind: debounces its URL, and no write fetches.
import { expect, type Page, test } from "@playwright/test";

async function interactive(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("sp-bump").click();
    await expect(page.getByTestId("sp-bump")).not.toHaveText("0", { timeout: 500 });
  }).toPass();
}

test("searchParam() renders the request's query, writes without a fetch and reloads on demand", async ({
  page,
}) => {
  const fetches: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (target.pathname.startsWith("/__fast/")) fetches.push(target.pathname + target.search);
  });

  await page.goto("/search-params?page=2");
  await expect(page.getByTestId("sp-shown")).toHaveText("belt,gloves,socks");
  await interactive(page);
  // Assets the first load fetched are not writes.
  fetches.length = 0;

  // PRD-135: readers follow each keystroke; the URL waits for typing to stop.
  await page.getByTestId("sp-q").press("s");
  await page.getByTestId("sp-q").press("h");
  await expect(page.getByTestId("sp-q-out")).toHaveText("q=sh");
  expect(await page.evaluate(() => location.search)).toBe("?page=2");
  await expect(page).toHaveURL(/\?page=2&q=sh$/);

  await page.getByTestId("sp-next").click();
  await expect(page).toHaveURL(/\?page=3&q=sh$/);
  await page.goBack();
  await expect(page.getByTestId("sp-page-out")).toHaveText("page=2");
  expect(fetches).toEqual([]);

  await page.getByTestId("sp-cat").selectOption("feet");
  await expect(page.getByTestId("sp-cat-data")).toHaveText("cat=feet");
  expect(fetches).toContain("/__fast/data/search-params?page=2&q=sh&cat=feet");
  expect(errors).toEqual([]);
});

test("a slider writing 100 values makes few history calls in the built app", async ({ page }) => {
  await page.goto("/search-params");
  await interactive(page);
  const historyLength = await page.evaluate(() => history.length);
  const historyCalls = await page.evaluate(async () => {
    let count = 0;
    for (const method of ["replaceState", "pushState"] as const) {
      const original = history[method].bind(history);
      history[method] = (...args: Parameters<History["replaceState"]>) => {
        count++;
        original(...args);
      };
    }
    const slider = document.querySelector('[data-testid="sp-vol"]') as HTMLInputElement;
    for (let i = 1; i <= 100; i++) {
      slider.value = String(i);
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 4));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    return count;
  });
  await expect(page.getByTestId("sp-vol-out")).toHaveText("vol=100");
  await expect(page).toHaveURL(/\?vol=100$/);
  expect(historyCalls).toBeGreaterThan(0);
  expect(historyCalls).toBeLessThanOrEqual(20);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
});

// PRD-135 Task 3: page.href(n) renders a real link the built server answers without JavaScript.
test("a pagination link works with JavaScript disabled in the built app", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/search-params?q=s");
  await expect(page.getByTestId("sp-link-next")).toHaveAttribute(
    "href",
    "/search-params?q=s&page=2",
  );
  await page.getByTestId("sp-link-next").click();
  await expect(page).toHaveURL(/\/search-params\?q=s&page=2$/);
  await expect(page.getByTestId("sp-shown")).toHaveText("socks,shirt,shorts");
  await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=2");
  await context.close();
});

test("a pagination link follows writes in the built app", async ({ page }) => {
  await page.goto("/search-params");
  await interactive(page);
  await page.getByTestId("sp-next").click();
  await expect(page.getByTestId("sp-link-next")).toHaveAttribute("href", "/search-params?page=3");
  await page.getByTestId("sp-link-next").click();
  await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=3");
  await expect(page.getByTestId("sp-shown")).toHaveText("shirt,shorts");
});

// PRD-135: a link clicked while the URL waits writes the typed query into the entry it leaves.
test("a link clicked while the URL waits: Back returns to the typed query in the built app", async ({
  page,
}) => {
  await page.goto("/search-params");
  await interactive(page);
  await page.getByTestId("sp-q").pressSequentially("bo", { delay: 10 });
  // A dispatched click leaves the focus in the box, so no blur writes the URL first.
  await page.getByTestId("sp-link-away").dispatchEvent("click");
  await expect(page.getByTestId("links-page")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/search-params\?q=bo$/);
  await expect(page.getByTestId("sp-q")).toHaveValue("bo");
  await expect(page.getByTestId("sp-shown")).toHaveText("boots");
});
