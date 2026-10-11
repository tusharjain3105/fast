import { expect, type Locator, type Page, test } from "@playwright/test";

async function gotoHydrated(page: Page, path: string): Promise<void> {
  const hydrated = page.waitForEvent("console", (msg) => msg.text().includes("Hydrated"));
  await page.goto(path);
  // The scroll observer is attached in onMount, after hydration.
  await hydrated;
}

function sections(page: Page): Locator {
  return page.getByRole("navigation", { name: "Documentation sections" });
}

function sectionLink(page: Page, name: string): Locator {
  return sections(page).getByRole("link", { name, exact: true });
}

test("loading /docs#store marks store() active", async ({ page }) => {
  await gotoHydrated(page, "/docs#store");
  await expect(sectionLink(page, "store()")).toHaveAttribute("aria-current", "true");
  await expect(sectionLink(page, "Overview")).toHaveAttribute("aria-current", "false");
});

test("loading /docs#auth marks Authentication, though the page cannot scroll it to the top", async ({
  page,
}) => {
  await gotoHydrated(page, "/docs#auth");
  await expect(sectionLink(page, "Authentication")).toHaveAttribute("aria-current", "true");
});

test("loading /docs#store leaves its heading below the sticky header", async ({ page }) => {
  await gotoHydrated(page, "/docs#store");
  const headerBottom = await page
    .locator("nav.sticky")
    .first()
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const headingTop = await page.locator("#store").evaluate((el) => el.getBoundingClientRect().top);
  expect(headingTop).toBeGreaterThanOrEqual(headerBottom);
});

test("scrolling a section heading to the top marks it active", async ({ page }) => {
  await gotoHydrated(page, "/docs");
  await expect(sectionLink(page, "Overview")).toHaveAttribute("aria-current", "true");

  await page.locator("#routing").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(sectionLink(page, "Routing")).toHaveAttribute("aria-current", "true");
  await expect(sectionLink(page, "Overview")).toHaveAttribute("aria-current", "false");

  await page.locator("#compute").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(sectionLink(page, "compute()")).toHaveAttribute("aria-current", "true");
});

interface Contrast {
  text: string;
  ratio: number;
}

// WCAG contrast of each element's text against its composited background, walking up through
// translucent layers (the navbar is 90% opaque) until an opaque one.
function contrastRatios(locator: Locator): Promise<Contrast[]> {
  return locator.evaluateAll((elements) => {
    function parse(color: string): number[] {
      const [r = 0, g = 0, b = 0, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
      return [r, g, b, a];
    }
    function luminance([r, g, b]: number[]): number {
      const channel = (c: number): number => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    function background(el: Element): number[] {
      const layers: number[][] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const layer = parse(getComputedStyle(node).backgroundColor);
        if (layer[3] === 0) continue;
        layers.push(layer);
        if (layer[3] === 1) break;
      }
      let base = [255, 255, 255];
      for (const [r, g, b, a] of layers.reverse()) {
        base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
      }
      return base;
    }
    return elements.map((el) => {
      const fg = luminance(parse(getComputedStyle(el).color));
      const bg = luminance(background(el));
      return {
        text: el.textContent ?? "",
        ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      };
    });
  });
}

async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  if (theme === "light") await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(
    page.getByRole("button", { name: theme === "light" ? "Dark" : "Light", exact: true }),
  ).toBeVisible();
}

function expectReadable(ratios: Contrast[]): void {
  for (const { text, ratio } of ratios) {
    expect(ratio, `contrast of "${text}"`).toBeGreaterThanOrEqual(4.5);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`title and section headings are readable in ${theme} mode`, async ({ page }) => {
    await gotoHydrated(page, "/docs");
    await useTheme(page, theme);
    const ratios = await contrastRatios(page.locator("h1, h2[id]"));
    expect(ratios.length).toBeGreaterThan(10);
    expectReadable(ratios);
  });

  test(`the header Search button is readable in ${theme} mode`, async ({ page }) => {
    await gotoHydrated(page, "/docs");
    await useTheme(page, theme);
    const ratios = await contrastRatios(
      page.getByRole("button", { name: /Search/ }).locator("span, kbd"),
    );
    expect(ratios.map((r) => r.text)).toEqual(["Search", "⌘K"]);
    expectReadable(ratios);
  });
}

test("at 375px the sidebar collapses and nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await gotoHydrated(page, "/docs");

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(375);

  const toggle = page.getByRole("button", { name: /On this page/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("Overview");
  await expect(sectionLink(page, "store()")).toBeHidden();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(sectionLink(page, "store()")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await sectionLink(page, "store()").click();
  await expect(sectionLink(page, "store()")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // The click itself does not scroll until PRD-93, so drive the label by scrolling.
  await page.locator("#store").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(toggle).toContainText("store()");
});

// Blocked on PRD-93: the client router handles same-page hash links without scrolling to the
// anchor. Remove fixme once PRD-93 lands.
test.fixme("clicking a sidebar link scrolls its section below the header", async ({ page }) => {
  await gotoHydrated(page, "/docs");
  await sectionLink(page, "Routing").click();
  await expect(sectionLink(page, "Routing")).toHaveAttribute("aria-current", "true");
  await expect(page).toHaveURL(/\/docs#routing$/);
  const top = await page.locator("#routing").evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(64);
  expect(top).toBeLessThan(160);
});
