// PRD-132: searchParam() writes the query without a navigation; reload: true re-runs the loader.
import { expect, type Page, test } from "@playwright/test";

/** Clicks until the page answers, which is when hydration is done. Leaves the counter at 1 or more. */
async function interactive(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("sp-bump").click();
    await expect(page.getByTestId("sp-bump")).not.toHaveText("0", { timeout: 500 });
  }).toPass();
}

/** Every /__fast/ data or navigation fetch the page makes. */
function trackServerFetches(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (target.pathname.startsWith("/__fast/data/") || target.pathname.startsWith("/__fast/nav/")) {
      calls.push(target.pathname + target.search);
    }
  });
  return calls;
}

test.describe("searchParam()", () => {
  test("the server renders from the request's query", async ({ request }) => {
    const html = await (await request.get("/search-params?q=s&page=2")).text();
    expect(html).toContain('value="s"');
    expect(html).toContain("q=s");
    expect(html).toContain("page=2");
    // boots, scarf and gloves are page 1.
    expect(html).toContain("socks,shirt,shorts");
  });

  test("a search box updates results per keystroke while the URL waits for typing to stop", async ({
    page,
  }) => {
    const calls = trackServerFetches(page);
    await page.goto("/search-params");
    await interactive(page);
    const bumps = await page.getByTestId("sp-bump").textContent();
    const historyLength = await page.evaluate(() => history.length);

    // PRD-135: every reader follows each keystroke; only the history call waits.
    await page.getByTestId("sp-q").press("b");
    await expect(page.getByTestId("sp-shown")).toHaveText("boots,belt");
    await page.getByTestId("sp-q").press("o");
    await expect(page.getByTestId("sp-q-out")).toHaveText("q=bo");
    await expect(page.getByTestId("sp-shown")).toHaveText("boots");
    expect(await page.evaluate(() => location.search)).toBe("");
    await expect(page).toHaveURL(/\?q=bo$/);

    // Replace history, same page instance, no loader or partial fetch.
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    await expect(page.getByTestId("sp-bump")).toHaveText(bumps ?? "");
    expect(calls).toEqual([]);

    // Cleared back to the default: the key leaves the URL.
    await page.getByTestId("sp-q").fill("");
    await expect(page).toHaveURL(/\/search-params$/);
  });

  test("a slider writing 100 values makes few history calls", async ({ page }) => {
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
    // 100 writes over at least 400 ms: one call per 50 ms window, not one per write.
    expect(historyCalls).toBeGreaterThan(0);
    expect(historyCalls).toBeLessThanOrEqual(20);
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
  });

  test("pagination pushes entries, and Back restores the page without a fetch", async ({
    page,
  }) => {
    const calls = trackServerFetches(page);
    await page.goto("/search-params");
    await interactive(page);
    const bumps = await page.getByTestId("sp-bump").textContent();

    await page.getByTestId("sp-next").click();
    await expect(page).toHaveURL(/\?page=2$/);
    await page.getByTestId("sp-next").click();
    await expect(page).toHaveURL(/\?page=3$/);
    await expect(page.getByTestId("sp-shown")).toHaveText("shirt,shorts");

    await page.goBack();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(page.getByTestId("sp-page-out")).toHaveText("page=2");
    await expect(page.getByTestId("sp-shown")).toHaveText("belt,gloves,socks");
    await page.goBack();
    await expect(page.getByTestId("sp-page-out")).toHaveText("page=1");
    await page.goForward();
    await expect(page.getByTestId("sp-page-out")).toHaveText("page=2");

    await expect(page.getByTestId("sp-bump")).toHaveText(bumps ?? "");
    expect(calls).toEqual([]);
  });

  test("a reload: true filter re-runs the loader with the new query", async ({ page }) => {
    const calls = trackServerFetches(page);
    await page.goto("/search-params?q=s");
    await interactive(page);
    await expect(page.getByTestId("sp-cat-data")).toHaveText("cat=all");

    await page.getByTestId("sp-cat").selectOption("feet");
    await expect(page).toHaveURL(/\?q=s&cat=feet$/);
    await expect(page.getByTestId("sp-cat-data")).toHaveText("cat=feet");
    expect(calls).toEqual(["/__fast/data/search-params?q=s&cat=feet"]);
    // The other params survive the reload.
    await expect(page.getByTestId("sp-q")).toHaveValue("s");
  });

  // Review fix: the link's URL is already in the address bar, but the data on screen is page 1's.
  test("a link to the URL a write already shows loads that URL's data", async ({ page }) => {
    const calls = trackServerFetches(page);
    await page.goto("/search-params");
    await interactive(page);

    await page.getByTestId("sp-next").click();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=1");
    expect(calls).toEqual([]);

    await page.getByTestId("sp-link-page-2").click();
    await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=2");
    expect(calls).toEqual(["/__fast/data/search-params?page=2"]);
  });

  // PRD-135: the link writes the waiting query into the entry it leaves first.
  test("a link clicked while the URL waits: Back returns to the typed query", async ({ page }) => {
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

  test("a mouse click on a link after typing: Back returns to the typed query", async ({
    page,
  }) => {
    await page.goto("/search-params");
    await interactive(page);
    await page.getByTestId("sp-q").pressSequentially("bo", { delay: 10 });
    await page.getByTestId("sp-link-away").click();
    await expect(page.getByTestId("links-page")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/search-params\?q=bo$/);
    await expect(page.getByTestId("sp-q")).toHaveValue("bo");
  });

  test("a same-page hash link while the URL waits keeps the typed query", async ({ page }) => {
    await page.goto("/search-params");
    await interactive(page);
    const historyLength = await page.evaluate(() => history.length);
    await page.getByTestId("sp-q").pressSequentially("bo", { delay: 10 });
    await page.getByTestId("sp-link-hash").dispatchEvent("click");
    await expect(page).toHaveURL(/\/search-params\?q=bo#results$/);
    await expect(page.getByTestId("sp-q")).toHaveValue("bo");
    await expect(page.getByTestId("sp-shown")).toHaveText("boots");
    // The hash link's own entry, and no second one for the query.
    expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  });

  test("a bound slider writes the URL without waiting for a debounce", async ({ page }) => {
    await page.goto("/search-params");
    await interactive(page);
    await page.getByTestId("sp-vol").fill("40");
    await expect(page.getByTestId("sp-vol-out")).toHaveText("vol=40");
    // Inside the 300 ms typing wait: only the 50 ms throttle can have written it.
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => location.search)).toBe("?vol=40");
  });

  test("blur writes typed text before the debounce ends", async ({ page }) => {
    await page.goto("/search-params");
    await interactive(page);
    await page.getByTestId("sp-q").pressSequentially("hat", { delay: 10 });
    await page.getByTestId("sp-q").blur();
    // Well inside the 300 ms wait: only the blur can have written it.
    expect(await page.evaluate(() => location.search)).toBe("?q=hat");
  });
});

// PRD-135 Task 3: page.href(n) renders a real link on the server.
test.describe("searchParam() links", () => {
  test("a pagination link works with JavaScript disabled", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/search-params?q=s");
    await expect(page.getByTestId("sp-shown")).toHaveText("boots,scarf,gloves");
    await expect(page.getByTestId("sp-link-next")).toHaveAttribute(
      "href",
      "/search-params?q=s&page=2",
    );
    // At the default page the link leaves the key out.
    await expect(page.getByTestId("sp-link-prev")).toHaveAttribute("href", "/search-params?q=s");

    await page.getByTestId("sp-link-next").click();
    await expect(page).toHaveURL(/\/search-params\?q=s&page=2$/);
    await expect(page.getByTestId("sp-shown")).toHaveText("socks,shirt,shorts");
    await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=2");
    await expect(page.getByTestId("sp-link-prev")).toHaveAttribute("href", "/search-params?q=s");
    await context.close();
  });

  test("a link's href follows writes and leads to that page", async ({ page }) => {
    // The request carries no hash, so the server's link has none; the browser's keeps it.
    await page.goto("/search-params#list");
    await interactive(page);
    await expect(page.getByTestId("sp-link-next")).toHaveAttribute(
      "href",
      "/search-params?page=2#list",
    );
    await page.goto("/search-params");
    await interactive(page);
    await expect(page.getByTestId("sp-link-next")).toHaveAttribute("href", "/search-params?page=2");

    await page.getByTestId("sp-next").click();
    await expect(page.getByTestId("sp-link-next")).toHaveAttribute("href", "/search-params?page=3");
    await page.getByTestId("sp-q").fill("s");
    await expect(page.getByTestId("sp-link-next")).toHaveAttribute(
      "href",
      "/search-params?page=3&q=s",
    );

    await page.getByTestId("sp-link-prev").click();
    await expect(page).toHaveURL(/\/search-params\?q=s$/);
    await expect(page.getByTestId("sp-page-out")).toHaveText("page=1");
    await expect(page.getByTestId("sp-page-data")).toHaveText("page-data=1");
  });
});
