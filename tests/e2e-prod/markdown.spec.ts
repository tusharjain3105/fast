// PRD-164: under `fast build` + `fast start`, an imported .md file is in the page's
// HTML, hydrates with no warning, and renders after a client navigation.
import { expect, type Page, test } from "@playwright/test";

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

test("the built page's HTML holds the compiled document, sanitized", async ({ request }) => {
  const html = await (await request.get("/markdown")).text();
  expect(html).toContain('<h2 id="install-1">Install</h2>');
  expect(html).toContain('<code class="language-ts">const quiet = { loud: false } &lt; 2;\n</code>');
  expect(html).toContain('<div class="callout">Raw <kbd>HTML</kbd></div>');
  expect(html).not.toContain("__mdScriptRan");
  expect(html).not.toContain("__mdClicked");
  expect(html).not.toContain("__mdLinkRan");
});

test("the built document hydrates with the page, with no warning", async ({ page }) => {
  const problems = collectProblems(page);
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      const pre = document.querySelector('[data-testid="markdown-body"] pre');
      if (pre !== null) (pre as unknown as { __fromServer?: boolean }).__fromServer = true;
    });
  });
  await page.goto("/markdown");
  await page.getByTestId("markdown-count").click();
  await expect(page.getByTestId("markdown-count")).toHaveText("1");
  const pre = page.getByTestId("markdown-body").locator("pre");
  expect(await pre.evaluate((el) => "__fromServer" in el)).toBe(true);
  await page.getByTestId("markdown-body").locator(".callout").click();
  expect(await page.evaluate(() => (window as { __mdClicked?: boolean }).__mdClicked)).toBe(
    undefined,
  );

  await page.getByTestId("markdown-link-other").click();
  await expect(page.getByTestId("markdown-other").locator("h2#install")).toHaveText("Install");
  expect(problems).toEqual([]);
});
