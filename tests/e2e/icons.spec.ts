// PRD-131: Iconify icons and `?component` SVGs render inline on the server,
// hydrate, follow currentColor and class, and render after a client navigation.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test("the server renders each icon as inline SVG with the a11y defaults", async ({ request }) => {
  const html = await (await request.get("/icons")).text();
  const tag = (testId: string): string =>
    html.match(new RegExp(`<svg[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
  expect(tag("icon-house")).toContain('aria-hidden="true"');
  expect(tag("icon-house")).toContain('viewBox="0 0 24 24"');
  expect(tag("icon-house")).toContain('class="small"');
  expect(tag("icon-menu")).toContain('role="img"');
  expect(tag("icon-menu")).toContain('aria-label="Menu"');
  expect(tag("icon-bell")).toContain('width="2em"');
  expect(tag("icon-radix")).toContain('viewBox="0 0 15 15"');
  expect(tag("icon-logo")).toContain('viewBox="0 0 32 32"');
  expect(html).toContain("<title>Notifications</title>");
  // The SVG file's script, event attribute and javascript: link are stripped.
  expect(html).not.toContain("__svgScriptRan");
  expect(html).not.toContain("~icons/");
});

test("icons hydrate, follow currentColor and update a reactive class", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/icons");

  const house = page.getByTestId("icon-house");
  await expect(house).toBeVisible();
  const stroke = await house
    .locator("g")
    .first()
    .evaluate((g) => getComputedStyle(g).stroke);
  expect(stroke).toBe("rgb(200, 30, 40)");
  const logoFill = await page.getByTestId("icon-logo").evaluate((s) => getComputedStyle(s).fill);
  expect(logoFill).toBe("rgb(200, 30, 40)");
  // 1em at the page's font size.
  const box = await house.boundingBox();
  expect(Math.round(box?.height ?? 0)).toBe(16);

  await page.getByTestId("icons-toggle").click();
  await expect(house).toHaveAttribute("class", "big");
  await expect(page.locator('[data-testid="icon-house"]')).toHaveCount(1);
  await expect(page.getByTestId("icon-logo")).toHaveAttribute("class", "logo");
  // The file's script, foreignObject iframe, <set onclick>, data: <use> and link are gone.
  await page.getByTestId("icon-logo").click();
  // What remains: the circle, and a <use> with its data: href dropped.
  await expect(page.locator('[data-testid="icon-logo"] *')).toHaveCount(2);
  await expect(page.locator('[data-testid="icon-logo"] use')).not.toHaveAttribute("href", /.+/);
  expect(await page.evaluate(() => (window as { __svgScriptRan?: boolean }).__svgScriptRan)).toBe(
    undefined,
  );
  expect(errors).toEqual([]);
});

test("a client navigation renders the next page's icon in the browser", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/icons");
  await page.getByTestId("icons-toggle").click();
  await expect(page.getByTestId("icon-house")).toHaveAttribute("class", "big");

  await page.getByTestId("icons-link-other").click();
  const star = page.getByTestId("icon-star");
  await expect(star).toBeVisible();
  await expect(star).toHaveAttribute("class", "star");
  await expect(star).toHaveAttribute("aria-hidden", "true");
  const namespace = await star.evaluate((s) => s.querySelector("*")?.namespaceURI);
  expect(namespace).toBe("http://www.w3.org/2000/svg");

  await page.getByTestId("icons-link-back").click();
  await expect(page.getByTestId("icon-logo")).toBeVisible();
  await expect(page.getByTestId("icon-bell").locator("title")).toHaveText("Notifications");
  expect(errors).toEqual([]);
});
