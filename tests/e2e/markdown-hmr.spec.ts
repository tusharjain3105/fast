// PRD-164 task 2: editing a .md file in fast dev hot-updates it in place, and a frontmatter
// error shows in the dev overlay, named by file and line, until the fix arrives.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const FIXTURE = join(__dirname, "fixture-app");
const HMR_PAGE = join(FIXTURE, "routes", "markdown", "hmr.md");
const HMR_IMPORT = join(FIXTURE, "content", "markdown-hmr.md");
const originals = new Map([HMR_PAGE, HMR_IMPORT].map((file) => [file, readFileSync(file, "utf8")]));

// The layout's counter survives a hot update and resets on a reload.
async function bumpLayoutCounter(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1", { timeout: 1_000 });
  }).toPass();
}

test.describe("editing Markdown in fast dev", () => {
  test.describe.configure({ mode: "serial" });

  test.afterEach(() => {
    for (const [file, source] of originals) writeFileSync(file, source);
  });

  test("an edited .md page hot-updates in place", async ({ page }) => {
    await page.goto("/markdown/hmr");
    await expect(page.locator("main")).toContainText("hmr-page-version-1");
    await bumpLayoutCounter(page);
    writeFileSync(HMR_PAGE, originals.get(HMR_PAGE)?.replace("version-1", "version-2") ?? "");
    await expect(page.locator("main")).toContainText("hmr-page-version-2", { timeout: 15_000 });
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });

  test("an edited imported .md file hot-updates its importer", async ({ page }) => {
    await page.goto("/markdown/hmr-import");
    await expect(page.getByTestId("markdown-hmr-import")).toContainText("hmr-import-version-1");
    await bumpLayoutCounter(page);
    writeFileSync(HMR_IMPORT, originals.get(HMR_IMPORT)?.replace("version-1", "version-2") ?? "");
    await expect(page.getByTestId("markdown-hmr-import")).toContainText("hmr-import-version-2", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });

  test("a frontmatter error shows in the overlay with file and line, and clears when fixed", async ({
    page,
  }) => {
    await page.goto("/markdown/hmr");
    await expect(page.locator("main")).toContainText("hmr-page-version-1");
    const broken = (originals.get(HMR_PAGE) ?? "").replace("title: HMR page", "title: [HMR page");
    writeFileSync(HMR_PAGE, broken);
    const overlay = page.locator("#fast-error-overlay");
    await expect(overlay).toContainText("routes/markdown/hmr.md:2:1: invalid YAML frontmatter", {
      timeout: 15_000,
    });
    // Shown in place: the page under the overlay is the one that was open.
    await expect(overlay).toContainText("Compile error");
    await expect(page.locator("main")).toContainText("hmr-page-version-1");

    writeFileSync(HMR_PAGE, originals.get(HMR_PAGE)?.replace("version-1", "version-3") ?? "");
    await expect(page.locator("main")).toContainText("hmr-page-version-3", { timeout: 15_000 });
    await expect(overlay).toHaveCount(0);
  });

  test("a newer error on the overlay stays when the compile error is fixed", async ({ page }) => {
    await page.goto("/markdown/hmr");
    await expect(page.locator("main")).toContainText("hmr-page-version-1");
    const broken = (originals.get(HMR_PAGE) ?? "").replace("title: HMR page", "title: [HMR page");
    writeFileSync(HMR_PAGE, broken);
    const overlay = page.locator("#fast-error-overlay");
    await expect(overlay).toContainText("invalid YAML frontmatter", { timeout: 15_000 });

    // Something else goes wrong while the edit is broken: its overlay replaces the first.
    await page.evaluate(() =>
      (window as { __fastShowError?: (t: string, m: string, s: string) => void }).__fastShowError?.(
        "Client error",
        "something else broke",
        "",
      ),
    );
    await expect(overlay).toContainText("something else broke");

    writeFileSync(HMR_PAGE, originals.get(HMR_PAGE)?.replace("version-1", "version-4") ?? "");
    await expect(page.locator("main")).toContainText("hmr-page-version-4", { timeout: 15_000 });
    await expect(overlay).toContainText("something else broke");
  });
});
