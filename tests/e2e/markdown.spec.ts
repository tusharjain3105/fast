// PRD-164: an imported .md file renders in the server HTML, hydrates with no
// warning, renders after a client navigation, and its raw HTML is sanitized.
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
      for (const el of document.querySelectorAll("[data-testid] h2, [data-testid] pre")) {
        (el as unknown as { __fromServer?: boolean }).__fromServer = true;
      }
    });
  });
}

test("the server HTML holds the compiled document, with raw HTML sanitized", async ({
  request,
}) => {
  const html = withoutDevTags(await (await request.get("/markdown")).text());
  expect(html).toContain('<h1 id="designing-quiet-interfaces">Designing Quiet Interfaces</h1>');
  expect(html).toContain('<h2 id="install">Install</h2>');
  expect(html).toContain('<h2 id="install-1">Install</h2>');
  expect(html).toContain('<code class="language-ts">const quiet = { loud: false } &lt; 2;\n</code>');
  expect(html).toContain('<div class="callout">Raw <kbd>HTML</kbd></div>');
  expect(html).toContain('<p data-testid="markdown-meta">Designing Quiet Interfaces</p>');
  expect(html).not.toContain("__mdScriptRan");
  expect(html).not.toContain("__mdClicked");
  expect(html).not.toContain("__mdLinkRan");
  expect(html).not.toContain("**restraint**");
});

test("the document hydrates with the page, with no warning", async ({ page }) => {
  const problems = collectProblems(page);
  await tagServerNodes(page);
  await page.goto("/markdown");

  await page.getByTestId("markdown-count").click();
  await expect(page.getByTestId("markdown-count")).toHaveText("1");
  const body = page.getByTestId("markdown-body");
  await expect(body.locator("h2")).toHaveCount(2);
  expect(await body.locator("h2").first().evaluate((el) => "__fromServer" in el)).toBe(true);
  expect(await body.locator("pre").evaluate((el) => "__fromServer" in el)).toBe(true);
  await expect(body.locator("li.task-list-item input[checked]")).toHaveCount(1);
  await expect(body.locator('th[align="right"]')).toHaveText("Noise");
  await expect(page.getByTestId("markdown-toc").locator("a")).toHaveCount(3);

  await body.locator(".callout").click();
  await body.getByText("unsafe").click();
  const ran = await page.evaluate(() => {
    const w = window as { __mdScriptRan?: boolean; __mdClicked?: boolean; __mdLinkRan?: boolean };
    return [w.__mdScriptRan, w.__mdClicked, w.__mdLinkRan];
  });
  expect(ran).toEqual([undefined, undefined, undefined]);
  expect(problems).toEqual([]);
});

test("a client navigation renders the document in the browser", async ({ page }) => {
  const problems = collectProblems(page);
  await page.goto("/markdown");
  await page.getByTestId("markdown-count").click();
  await expect(page.getByTestId("markdown-count")).toHaveText("1");
  await page.getByTestId("markdown-link-other").click();

  const other = page.getByTestId("markdown-other");
  await expect(other.locator("h2#install-1")).toHaveText("Install");
  await expect(other.locator("code.language-ts")).toHaveText("const quiet = { loud: false } < 2;");
  await expect(other.locator(".callout kbd")).toHaveText("HTML");
  await expect(other.locator("script")).toHaveCount(0);
  expect(problems).toEqual([]);
});
