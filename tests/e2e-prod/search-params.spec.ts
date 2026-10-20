// tests/e2e/search-params.spec.ts against the built app (PRD-132): the production
// compile keeps searchParam() a signal, bind: debounces it, and no write fetches.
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

  await page.getByTestId("sp-q").pressSequentially("sh", { delay: 30 });
  await expect(page).toHaveURL(/\?page=2&q=sh$/);
  await expect(page.getByTestId("sp-q-out")).toHaveText("q=sh");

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
