// PRD-133: data-active is the app's own attribute, rendered on the server and reactive
// across client navigation; the link to the current page gets aria-current="page".
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function hydrated(page: Page): Promise<void> {
  const counter = page.getByTestId("links-counter");
  const before = Number(await counter.textContent());
  await counter.click();
  await expect(counter).toHaveText(String(before + 1));
}

test("the server renders data-active and aria-current, and keeps every class", async ({
  request,
}) => {
  const html = await (await request.get("/links/x")).text();
  const tag = (testId: string): string =>
    html.match(new RegExp(`<a [^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
  expect(tag("links-string")).toContain('class="text-sm data-[active=true]:underline"');
  expect(tag("links-string")).toContain('data-active="true"');
  expect(tag("links-string")).toContain('aria-current="page"');
  expect(tag("links-bool")).toContain('data-active="false"');
  expect(tag("links-bool")).not.toContain("aria-current");
  expect(tag("links-aria")).toContain('aria-current="page"');
  expect(tag("links-class")).toContain('class="text-sm"');
  expect(tag("links-own")).toContain('aria-current="false"');
});

test("data-active, aria-current and activeClass follow client navigation", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/links/x");
  await hydrated(page);
  const string = page.getByTestId("links-string");
  const bool = page.getByTestId("links-bool");
  const aria = page.getByTestId("links-aria");
  const withClass = page.getByTestId("links-class");

  await expect(string).toHaveAttribute("data-active", "true");
  await expect(string).toHaveCSS("text-decoration-line", "underline");
  await expect(bool).toHaveAttribute("data-active", "false");
  await expect(aria).toHaveAttribute("aria-current", "page");
  await expect(aria).toHaveCSS("font-weight", "700");

  await bool.click();
  await expect(page.getByTestId("links-page")).toHaveText("page y");
  await expect(string).toHaveAttribute("data-active", "false");
  await expect(string).toHaveAttribute("class", "text-sm data-[active=true]:underline");
  await expect(string).not.toHaveAttribute("aria-current", /.*/);
  await expect(bool).toHaveAttribute("data-active", "true");
  await expect(bool).toHaveAttribute("aria-current", "page");
  await expect(bool).toHaveCSS("text-decoration-line", "underline");
  await expect(aria).not.toHaveAttribute("aria-current", /.*/);
  await expect(withClass).toHaveAttribute("class", "text-sm underline");
  await expect(page.getByTestId("links-own")).toHaveAttribute("aria-current", "false");

  await string.click();
  await expect(page.getByTestId("links-page")).toHaveText("page x");
  await expect(string).toHaveAttribute("data-active", "true");
  await expect(bool).toHaveAttribute("data-active", "false");
  await expect(withClass).toHaveAttribute("class", "text-sm");
  // The layout's state lived through both navigations.
  await expect(page.getByTestId("links-counter")).toHaveText("1");
  expect(errors).toEqual([]);
});
