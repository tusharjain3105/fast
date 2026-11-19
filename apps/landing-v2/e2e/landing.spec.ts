// PRD-142: the landing page runs under the default strict CSP with no violation, its demo
// writes only the node that changed, every link in the comparison resolves, and a phone
// never scrolls sideways. Runs under fast dev (playwright.config.ts) and fast start
// (playwright.start.config.ts).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { expect, type Page, test } from "@playwright/test";

import { REPO_BASE } from "../data/brand";
import { CHECKED, COMPETITORS, GROUPS } from "../data/comparison";
import { FEATURES } from "../data/features";
import { NUMBERS, PAGE_JS } from "../data/numbers";
import { SOON } from "../data/soon";

// The app's package.json says "type": "module", so Playwright loads this spec as ESM.
const REPO = fileURLToPath(new URL("../../..", import.meta.url));

async function watchViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  await page.exposeFunction("__reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation: (text: string) => void })
        .__reportViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  return violations;
}

// Handlers are live once a click changes something. The theme switch is the cheapest
// handler to prove that with, and it is put back afterwards.
async function waitForHydration(page: Page): Promise<void> {
  const themed = page.locator("html");
  const start = (await themed.getAttribute("data-theme")) ?? "light";
  const other = start === "light" ? "dark" : "light";
  await expect(async () => {
    await page.getByTestId("theme-toggle").click();
    await expect(themed).toHaveAttribute("data-theme", other, { timeout: 500 });
  }).toPass({ timeout: 20_000 });
  await page.getByTestId("theme-toggle").click();
  await expect(themed).toHaveAttribute("data-theme", start);
}

/** `<html data-theme>` in the first animation frame, recorded by an init script. */
async function firstFrameTheme(page: Page): Promise<string | null> {
  await page.waitForFunction(() => "__firstTheme" in window);
  return page.evaluate(() => (window as unknown as { __firstTheme: string | null }).__firstTheme);
}

function recordFirstTheme(): void {
  requestAnimationFrame(() => {
    (window as unknown as { __firstTheme: string | null }).__firstTheme =
      document.documentElement.getAttribute("data-theme");
  });
}

const LIGHT_BG = "rgb(255, 255, 255)";
const DARK_BG = "rgb(16, 18, 20)";

/** A repo path exists in this checkout, or on some ref (a PRD written on its own branch). */
function existsInRepo(path: string): boolean {
  const clean = path.replace(/#.*$/, "").replace(/\/$/, "");
  if (existsSync(join(REPO, clean))) return true;
  try {
    const out = execFileSync("git", ["log", "--all", "-1", "--format=%h", "--", clean], {
      cwd: REPO,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.toString().trim().length > 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Data: every cell is sourced, every Fast claim is linked
// ---------------------------------------------------------------------------

test.describe("landing-v2 data", () => {
  test("every competitor cell names an https source and the check date is set", () => {
    expect(CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const group of GROUPS) {
      for (const row of group.rows) {
        for (const competitor of COMPETITORS) {
          const cell = row.others[competitor.id];
          expect(cell, `${row.id} / ${competitor.id}`).toBeDefined();
          expect(cell.href, `${row.id} / ${competitor.id}`).toMatch(/^https:\/\//);
        }
      }
    }
  });

  test("every Fast yes links a doc page and every soon links a PRD, both in the repo", () => {
    for (const group of GROUPS) {
      for (const row of group.rows) {
        const { fast } = row;
        if (fast.value === "yes" || fast.value === "partial") {
          expect(fast.href, row.id).toMatch(/^docs\/.+\.mdx(#.*)?$/);
        }
        if (fast.value === "soon") expect(fast.href, row.id).toMatch(/^prds\/prd-\d+-/);
        expect(existsInRepo(fast.href), `${row.id}: ${fast.href}`).toBe(true);
      }
    }
    for (const item of SOON) expect(existsInRepo(item.href), item.href).toBe(true);
    for (const feature of FEATURES) expect(existsInRepo(feature.doc), feature.doc).toBe(true);
  });

  test("no em dash or section sign in any data", () => {
    const text = JSON.stringify({ GROUPS, COMPETITORS, SOON, NUMBERS, FEATURES });
    expect(text).not.toMatch(/[—§]/);
  });
});

// ---------------------------------------------------------------------------
// The page under the default CSP
// ---------------------------------------------------------------------------

test.describe("landing-v2 page", () => {
  test("loads under the strict default CSP with no violation", async ({ page }) => {
    const violations = await watchViolations(page);
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-inline' ;");
    await waitForHydration(page);
    await page.getByTestId("demo-row-2").getByRole("button").click();
    // Reports are queued as tasks; give them a beat to arrive before checking none did.
    await page.waitForTimeout(500);
    expect(violations).toEqual([]);
  });

  test("light by default; the switch turns it dark", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await waitForHydration(page);
    await page.getByTestId("theme-toggle").click();
    const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(dark).not.toBe(light);
  });

  test("demo: one click writes one text node; every other node is the same object", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    const pane = page.getByTestId("demo-fast");
    await page.evaluate(() => {
      const root = document.querySelector('[data-testid="demo-fast"]');
      if (!root) throw new Error("no demo pane");
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
      const nodes: Node[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
      const texts = nodes.map((node) => node.nodeValue);
      Object.assign(window, { __demoBefore: { nodes, texts } });
    });

    const score = page.getByTestId("demo-row-2").getByTestId("score");
    const before = Number(await score.textContent());
    await page.getByTestId("demo-row-2").getByRole("button").click();
    await expect(score).toHaveText(String(before + 1));
    await expect(pane.getByTestId("writes")).toHaveText("1");

    const result = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="demo-fast"]');
      if (!root) throw new Error("no demo pane");
      const { nodes, texts } = (
        window as unknown as { __demoBefore: { nodes: Node[]; texts: (string | null)[] } }
      ).__demoBefore;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
      const after: Node[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) after.push(node);
      const elementsBefore = nodes.filter((node) => node.nodeType === Node.ELEMENT_NODE);
      const elementsAfter = after.filter((node) => node.nodeType === Node.ELEMENT_NODE);
      // A node "changed" if it left the document or its text differs. A replaced text node has
      // no parent left to ask, so the owner is read from what replaced it. Whatever changed has
      // to sit inside an element that reads the signal that was written.
      const owners = new Set<string>();
      const ownerOf = (node: Node): string =>
        node.parentElement?.closest("[data-testid]")?.getAttribute("data-testid") ?? "?";
      nodes.forEach((node, i) => {
        if (node.isConnected && !Object.is(node.nodeValue, texts[i])) owners.add(ownerOf(node));
      });
      const added = after.filter((node) => !nodes.includes(node));
      for (const node of added) owners.add(ownerOf(node));
      return {
        sameElements:
          elementsAfter.length === elementsBefore.length &&
          elementsAfter.every((node, i) => Object.is(node, elementsBefore[i])),
        untouched: nodes.filter(
          (node, i) => node.isConnected && Object.is(node.nodeValue, texts[i]),
        ).length,
        total: nodes.length,
        added: added.length,
        owners: [...owners].sort(),
      };
    });
    // Every element in the pane is the very same object as before the click.
    expect(result.sameElements).toBe(true);
    // Of every node, only the score's text and the pane's own write counter changed: each is
    // one text node, edited in place (PRD-143), and each reads a signal the click wrote.
    expect(result.owners).toEqual(["score", "writes"]);
    expect(result.total - result.untouched).toBe(2);
    expect(result.added).toBe(0);

    // The flash comes from a MutationObserver on the pane: it marks what the DOM really wrote.
    await expect(pane.locator(".flash")).toHaveCount(1);
    await expect(page.getByTestId("demo-row-2").getByTestId("score")).toHaveClass(/flash/);
    await expect(pane.getByTestId("reruns")).toHaveText("0");

    // The re-render model beside it marks every component that would run again.
    const model = page.getByTestId("demo-model");
    const rows = await model.locator("[data-model-row]").count();
    await expect(model.locator(".flash")).toHaveCount(rows + 1);
  });

  test("every link in the comparison resolves", async ({ page, request }) => {
    await page.goto("/");
    const hrefs = await page
      .getByTestId("matrix")
      .locator("a")
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
    expect(hrefs.length).toBeGreaterThan(0);
    const external = new Set<string>();
    for (const href of hrefs) {
      if (href.startsWith(REPO_BASE)) {
        expect(existsInRepo(href.slice(REPO_BASE.length)), href).toBe(true);
      } else if (href.includes("#") && new URL(href).origin === new URL(page.url()).origin) {
        const id = new URL(href).hash.slice(1);
        await expect(page.locator(`[id="${id}"]`), href).toHaveCount(1);
      } else {
        expect(href, href).toMatch(/^https:\/\//);
        external.add(href.replace(/#.*$/, ""));
      }
    }
    // Each official doc page once, a few at a time. Some sites refuse a HEAD, so GET.
    const queue = [...external];
    const failures: string[] = [];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let url = queue.shift(); url; url = queue.shift()) {
          // One slow docs host should not fail the run: each URL gets a second try.
          let outcome = "";
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const response = await request.get(url, { timeout: 20_000, maxRedirects: 5 });
              outcome = response.status() < 400 ? "" : `${response.status()} ${url}`;
            } catch (error) {
              outcome = `${(error as Error).message.split("\n")[0]} ${url}`;
            }
            if (!outcome) break;
          }
          if (outcome) failures.push(outcome);
        }
      }),
    );
    expect(failures).toEqual([]);
  });

  test("375 px wide: no horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("no em dash or section sign on the page; the name comes from one constant", async ({
    page,
  }) => {
    await page.goto("/");
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/[—§]/);
    await expect(page.getByTestId("soon").locator("li")).toHaveCount(SOON.length);
    for (const number of NUMBERS) {
      await expect(page.getByTestId(`number-${number.id}`)).toContainText(number.display);
    }
  });

  test("the JavaScript this page ships matches the amount it states", async ({ page }, info) => {
    test.skip(info.config.metadata.server !== "start", "dev serves unbundled modules");
    const bodies: Buffer[] = [];
    page.on("response", async (response) => {
      if (/javascript/.test(response.headers()["content-type"] ?? "")) {
        bodies.push(await response.body());
      }
    });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const raw = bodies.reduce((sum, body) => sum + body.length, 0);
    const gzip = bodies.reduce((sum, body) => sum + gzipSync(body).length, 0);
    // A stated number within 5%: it is re-measured when the page changes, not guessed.
    const measured = `measured ${raw} bytes raw, ${gzip} gzip`;
    expect(Math.abs(gzip - PAGE_JS.gzipBytes) / PAGE_JS.gzipBytes, measured).toBeLessThan(0.05);
    expect(Math.abs(raw - PAGE_JS.rawBytes) / PAGE_JS.rawBytes, measured).toBeLessThan(0.05);
  });
});

// ---------------------------------------------------------------------------
// Theme: preference("theme"), applied by Fast's head script before the first frame
// ---------------------------------------------------------------------------

test.describe("landing-v2 theme", () => {
  test("static again: one cached document for everyone, its head script hashed", async ({
    request,
  }) => {
    const plain = await request.get("/");
    const dark = await request.get("/", { headers: { cookie: "fast-pref-theme=dark" } });
    const html = await plain.text();
    expect(html).toContain("window.__fastPrefs");
    expect(html).not.toMatch(/<html[^>]*data-theme/);
    expect(plain.headers()["content-security-policy"]).toMatch(/'sha256-/);
    expect(plain.headers().vary ?? "").not.toMatch(/cookie/i);
    expect((await dark.text()).match(/<html[^>]*>/)?.[0]).toBe(html.match(/<html[^>]*>/)?.[0]);
  });

  for (const [label, value, expected] of [
    ["no cookie", undefined, "light"],
    ["light", "light", "light"],
    ["dark", "dark", "dark"],
    ["an unknown value", "blue", "light"],
  ] as const) {
    test(`${label}: ${expected} on the first frame, no flip, no violation`, async ({
      browser,
    }, info) => {
      const context = await browser.newContext();
      const baseURL = String(info.project.use.baseURL);
      if (value !== undefined) {
        await context.addCookies([{ name: "fast-pref-theme", value, url: baseURL }]);
      }
      await context.addInitScript(recordFirstTheme);
      const page = await context.newPage();
      const violations = await watchViolations(page);
      await page.goto("/");
      expect(await firstFrameTheme(page)).toBe(expected);
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(background).toBe(expected === "dark" ? DARK_BG : LIGHT_BG);
      await page.waitForTimeout(500);
      await expect(page.locator("html")).toHaveAttribute("data-theme", expected);
      expect(violations).toEqual([]);
      await context.close();
    });
  }

  test("with JavaScript off the page paints its light default", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe(LIGHT_BG);
    await context.close();
  });

  test("the switch sets a year-long fast-pref-theme cookie; a reload keeps it", async ({
    page,
    context,
  }) => {
    const violations = await watchViolations(page);
    await page.goto("/");
    await waitForHydration(page);
    await page.getByTestId("theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const cookie = (await context.cookies()).find((entry) => entry.name === "fast-pref-theme");
    expect(cookie?.value).toBe("dark");
    expect(cookie?.path).toBe("/");
    expect(cookie?.sameSite).toBe("Lax");
    expect(cookie?.httpOnly).toBe(false);
    const days = ((cookie?.expires ?? 0) * 1000 - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(360);

    await context.addInitScript(recordFirstTheme);
    await page.reload();
    expect(await firstFrameTheme(page)).toBe("dark");

    await waitForHydration(page);
    await page.getByTestId("theme-toggle").click();
    await page.reload();
    expect(await firstFrameTheme(page)).toBe("light");
    await page.waitForTimeout(500);
    expect(violations).toEqual([]);
  });
});
