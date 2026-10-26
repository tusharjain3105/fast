// Screenshots of the finished page, desktop and mobile, for review. Clicks the demo first so the
// flash is in frame. Usage: bun scripts/capture-page.ts [url] [outDir], against a running
// `bun run start` (or dev) of this app.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://localhost:3413/";
const outDir = resolve(process.argv[3] ?? join(import.meta.dir, "..", "screenshots"));
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const errors: string[] = [];

for (const [name, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 375, height: 812 }],
] as const) {
  for (const theme of ["dark", "light"] as const) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: name === "mobile" ? 2 : 1,
    });
    await context.addCookies([{ name: "theme", value: theme, url }]);
    const page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`${name}/${theme}: ${m.text()}`);
    });
    page.on("pageerror", (e) => errors.push(`${name}/${theme}: ${e.message}`));
    await page.goto(url, { waitUntil: "networkidle" });
    // A click proves hydration; the toggle is pressed twice to come back to the chosen theme.
    for (let i = 0; i < 40; i++) {
      await page.getByTestId("theme-toggle").click();
      const now = await page.evaluate(
        () => document.querySelector<HTMLElement>(".page")?.dataset.theme,
      );
      if (now !== theme) break;
      await page.waitForTimeout(250);
    }
    await page.getByTestId("theme-toggle").click();
    await page.getByTestId("demo-row-2").getByRole("button").click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(outDir, `${name}-${theme}-top.png`) });
    // JPEG for the full page: a PNG of 8,000 px is several megabytes in the repository.
    await page.screenshot({
      path: join(outDir, `${name}-${theme}-full.jpg`),
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });
    await context.close();
  }
}

await browser.close();
console.log(`saved to ${outDir}`);
if (errors.length > 0) {
  console.log(errors.join("\n"));
  process.exitCode = 1;
}
