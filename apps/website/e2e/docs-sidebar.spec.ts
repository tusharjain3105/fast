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

// The toggle is labelled with the theme it switches to, so in `theme` mode it reads the other one.
async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  const toggle = page.getByRole("button", { name: /^(Light|Dark)$/ });
  const switchesTo = theme === "light" ? "Dark" : "Light";
  if ((await toggle.textContent())?.trim() !== switchesTo) await toggle.click();
  await expect(toggle).toHaveText(switchesTo);
}

function expectReadable(ratios: Contrast[]): void {
  for (const { text, ratio } of ratios) {
    expect(ratio, `contrast of "${text}"`).toBeGreaterThanOrEqual(4.5);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`title, section headings and bold text are readable in ${theme} mode`, async ({ page }) => {
    await gotoHydrated(page, "/docs");
    await useTheme(page, theme);
    const ratios = await contrastRatios(page.locator("main h1, main h2[id], main strong"));
    expect(ratios.length).toBeGreaterThan(20);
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
  await expect(toggle).toBeFocused();
  await expect(toggle).toContainText("store()");
});

test("at 375px Escape closes the open section menu and focuses its toggle", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await gotoHydrated(page, "/docs");
  const toggle = page.getByRole("button", { name: /On this page/ });

  await toggle.click();
  await sectionLink(page, "query()").focus();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sectionLink(page, "query()")).toBeHidden();
  await expect(toggle).toBeFocused();
});

test("every sidebar link has a matching section heading", async ({ page }) => {
  await gotoHydrated(page, "/docs");
  const hrefs = await sections(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.length).toBe(19);
  for (const href of hrefs) {
    await expect(page.locator(`main h2${href}`), href).toHaveCount(1);
  }
});

test("clicking a sidebar link marks it active at once", async ({ page }) => {
  await gotoHydrated(page, "/docs");
  await sectionLink(page, "form()").click();
  await expect(sectionLink(page, "form()")).toHaveAttribute("aria-current", "true", {
    timeout: 500,
  });
  await expect(sectionLink(page, "Overview")).toHaveAttribute("aria-current", "false");
});

test("scrolling to the bottom marks the last section, though it never reaches the top", async ({
  page,
}) => {
  // Tall enough that the Authentication heading cannot be scrolled up to the active line.
  await page.setViewportSize({ width: 1280, height: 3000 });
  await gotoHydrated(page, "/docs");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const authTop = await page.locator("#auth").evaluate((el) => el.getBoundingClientRect().top);
  expect(authTop).toBeGreaterThan(96);
  await expect(sectionLink(page, "Authentication")).toHaveAttribute("aria-current", "true");

  // And back up: the bottom rule must not stick.
  await page.locator("#routing").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(sectionLink(page, "Routing")).toHaveAttribute("aria-current", "true");
});

async function expectHeadingBelowHeader(page: Page, id: string): Promise<void> {
  const headerBottom = await page
    .locator("nav.sticky")
    .first()
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const heading = page.locator(`#${id}`);
  await expect
    .poll(() => heading.evaluate((el) => el.getBoundingClientRect().top))
    .toBeGreaterThanOrEqual(headerBottom);
  const top = await heading.evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeLessThan(headerBottom + 64);
}

for (const { name, width, height } of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 375, height: 800 },
]) {
  for (const { when, start } of [
    { when: "another section is active", start: "/docs" },
    // Same hash, so no hashchange fires; the browser still jumps to the heading.
    { when: "its section is already active", start: "/docs#routing" },
  ]) {
    test(`on ${name}, when ${when}, clicking a sidebar link scrolls its section just below the header`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await gotoHydrated(page, start);
      const toggle = page.getByRole("button", { name: /On this page/ });
      if (name === "mobile") await toggle.click();
      await sectionLink(page, "Routing").click();
      await expect(page).toHaveURL(/\/docs#routing$/);
      if (name === "mobile") {
        // Focus lands a frame after the click; measure only once it has, so a focus that
        // scrolls back up to the toggle is caught.
        await expect(toggle).toBeFocused();
        await expect(toggle).toContainText("Routing");
      } else {
        await expect(sectionLink(page, "Routing")).toHaveAttribute("aria-current", "true");
      }
      await expectHeadingBelowHeader(page, "routing");
    });
  }
}
