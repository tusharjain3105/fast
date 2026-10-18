// PRD-125: a direct load, a refresh and a client navigation show the same title, in
// client and server navigation modes and every render mode; hydration keeps the
// server's title.
import { expect, type Page, test } from "@playwright/test";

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
  const counter = page.getByTestId("titles-counter");
  const before = Number(await counter.textContent());
  await counter.click();
  await expect(counter).toHaveText(String(before + 1));
}

test.describe("page titles", () => {
  test("a direct load and a refresh: the page title wrapped by the layout template", async ({
    page,
  }) => {
    await page.goto("/titles");
    await expect(page).toHaveTitle("Titles home | Titles");
    await page.reload();
    await expect(page).toHaveTitle("Titles home | Titles");
  });

  test("hydration keeps the title the server wrote; a client navigation resolves it in the browser", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto("/titles/hydrate");
    await hydrated(page);
    await expect(page).toHaveTitle("Server side | Titles");

    await page.getByTestId("titles-home").click();
    await expect(page).toHaveTitle("Titles home | Titles");
    await page.getByTestId("titles-hydrate").click();
    await expect(page.getByTestId("titles-page")).toHaveText("hydrate");
    await expect(page).toHaveTitle("Client side | Titles");
    expect(errors).toEqual([]);
  });

  test("client navigation sets the title in every navigation and render mode", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/titles");
    await hydrated(page);

    const steps = [
      ["titles-item", "Item 7", "Item 7 | Titles"],
      ["titles-server", "server", "Server page | Titles"],
      ["titles-static", "static", "Static page | Titles"],
      ["titles-cached", "cached", "Cached page | Titles"],
      ["titles-untitled", "untitled", "Fast App"],
      ["titles-server", "server", "Server page | Titles"],
      ["titles-untitled", "untitled", "Fast App"],
    ] as const;
    for (const [link, text, title] of steps) {
      await page.getByTestId(link).click();
      await expect(page.getByTestId("titles-page")).toHaveText(text);
      await expect(page).toHaveTitle(title);
    }
    // The layout stayed mounted throughout: every navigation was a client one.
    await expect(page.getByTestId("titles-counter")).toHaveText("1");
    expect(errors).toEqual([]);
  });

  test("each page's direct load matches what client navigation showed", async ({ page }) => {
    for (const [path, title] of [
      ["/titles/item/7", "Item 7 | Titles"],
      ["/titles/server", "Server page | Titles"],
      ["/titles/static", "Static page | Titles"],
      ["/titles/cached", "Cached page | Titles"],
      ["/titles/untitled", "Fast App"],
    ] as const) {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
    }
  });
});
