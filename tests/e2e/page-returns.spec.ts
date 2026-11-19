// PRD-134: a page or layout may return a string, a number, nothing or an array, and
// renders the same on the server, after hydration, on client and server navigation,
// and from a static render.
import { expect, type Page, test } from "@playwright/test";

import { withoutDevTags } from "./dev-markup";

const PAGES: Record<string, string> = {
  text: "Hello <world>",
  count: "42",
  empty: "",
  list: "firstsecond",
  server: "from the server",
  frozen: "7",
};

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** Waits for hydration: the layout's counter answers a click only once it is live. */
async function hydrated(page: Page): Promise<void> {
  const counter = page.getByTestId("returns-counter");
  const before = Number(await counter.textContent());
  await counter.click();
  await expect(counter).toHaveText(String(before + 1));
}

test("the server renders each page's value inside the layout's array", async ({ request }) => {
  const markup: Record<string, string> = {
    text: "Hello &lt;world&gt;",
    count: "42",
    empty: "",
    list: '<p data-testid="returns-first">first</p>second',
    server: "from the server",
    frozen: "7",
  };
  for (const [name, content] of Object.entries(markup)) {
    // Without PRD-85's dev source tags, which fast dev puts on every element.
    const html = withoutDevTags(await (await request.get(`/returns/${name}`)).text());
    // Depth 2: the fixture's root layout is depth 0, this one depth 1.
    expect(html).toContain(
      `<main data-testid="returns-main"><!--outlet-2-start-->${content}<!--outlet-2-end--></main>`,
    );
    expect(html).toContain('data-testid="returns-counter"');
  }
});

test("a direct load hydrates each page with the server's content", async ({ page }) => {
  const errors = collectErrors(page);
  for (const [name, text] of Object.entries(PAGES)) {
    await page.goto(`/returns/${name}`);
    await hydrated(page);
    await expect(page.getByTestId("returns-main")).toHaveText(text);
  }
  expect(errors).toEqual([]);
});

test("client and server navigation render each page and keep the layout", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/returns/text");
  await hydrated(page);
  for (const [name, text] of Object.entries(PAGES)) {
    await page.getByTestId(`returns-${name}`).click();
    await expect(page).toHaveURL(new RegExp(`/returns/${name}$`));
    await expect(page.getByTestId("returns-main")).toHaveText(text);
  }
  // The layout's state survived every navigation: no page reloaded it.
  await expect(page.getByTestId("returns-counter")).toHaveText("1");
  await page.getByTestId("returns-list").click();
  await expect(page.getByTestId("returns-first")).toHaveText("first");
  expect(errors).toEqual([]);
});
