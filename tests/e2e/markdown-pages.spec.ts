// PRD-164 task 2: a .md file under routes/ is a page in its layouts, with its title and
// description, and `components` overrides render and hydrate. Run by the dev config and by
// the start config (fast build + fast start).
import { expect, type Page, test } from "@playwright/test";

import { withoutDevTags } from "./dev-markup";

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

// "interactive" fires before the deferred client entry runs: these are the server's nodes.
async function tagServerNodes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      for (const el of document.querySelectorAll("main h1, main a, main p")) {
        (el as unknown as { __fromServer?: boolean }).__fromServer = true;
      }
    });
  });
}

// The layout's counter survives a hot update and resets on a reload.
async function bumpLayoutCounter(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1", { timeout: 1_000 });
  }).toPass();
}

test.describe("a .md page", () => {
  test("the server renders it in its layout with its title and description", async ({
    request,
  }) => {
    const html = withoutDevTags(await (await request.get("/markdown/about")).text());
    expect(html).toContain("<title>Markdown Page</title>");
    expect(html).toContain('<meta name="description" content="A page written in Markdown.">');
    expect(html).toContain('data-testid="layout"');
    expect(html).toContain('<h1 id="a-markdown-page">A Markdown page</h1>');
  });

  test("it hydrates with no warning, and a link in it navigates on the client", async ({
    page,
  }) => {
    const problems = collectProblems(page);
    await tagServerNodes(page);
    await page.goto("/markdown/about");
    await bumpLayoutCounter(page);
    const heading = page.locator("main h1");
    expect(await heading.evaluate((el) => "__fromServer" in el)).toBe(true);
    await expect(page).toHaveTitle("Markdown Page");

    await page.locator("main").getByText("Back to the import").click();
    await expect(page.getByTestId("markdown-page")).toBeVisible();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    expect(problems).toEqual([]);
  });

  test("a client navigation to it renders it, with its title", async ({ page }) => {
    const problems = collectProblems(page);
    await page.goto("/markdown");
    await bumpLayoutCounter(page);
    await page.getByTestId("markdown-body").locator(".raw-link a").click();
    await expect(page.locator("main h1#a-markdown-page")).toHaveText("A Markdown page");
    await expect(page).toHaveTitle("Markdown Page");
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    expect(problems).toEqual([]);
  });
});

test.describe("components overrides", () => {
  test("an a and an h1 override render on the server, raw HTML links included", async ({
    request,
  }) => {
    const html = withoutDevTags(await (await request.get("/markdown/overrides")).text());
    expect(html).toMatch(/<h1 id="designing-quiet-interfaces" data-testid="md-title">/);
    expect(html).toContain(
      '<a href="https://example.com" title="Example" class="md-link" data-testid="md-link">link</a>',
    );
    // The raw HTML <a> in the document goes through the override too.
    expect(html).toContain(
      '<p class="raw-link">See <a href="/markdown/about" class="md-link" data-testid="md-link">',
    );
  });

  test("the overrides hydrate: an override's own state works", async ({ page }) => {
    const problems = collectProblems(page);
    await tagServerNodes(page);
    await page.goto("/markdown/overrides");
    const title = page.getByTestId("md-title");
    expect(await title.evaluate((el) => "__fromServer" in el)).toBe(true);
    await expect(async () => {
      await page.getByTestId("md-title-button").click();
      await expect(page.getByTestId("md-title-button")).toHaveText("1", { timeout: 1_000 });
    }).toPass();
    await expect(page.getByTestId("md-link")).toHaveCount(3);
    expect(problems).toEqual([]);
  });
});
