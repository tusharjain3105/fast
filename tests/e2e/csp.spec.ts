// PRD-77 task 3: a page in each render mode hydrates and stays interactive with the
// policy enforced, and the browser reports no CSP violation. Runs under fast dev
// (playwright.config.ts) and fast start (playwright.start.config.ts).
import { expect, type Page, test } from "@playwright/test";

interface Seen {
  violations: string[];
  console: string[];
}

async function watch(page: Page): Promise<Seen> {
  const seen: Seen = { violations: [], console: [] };
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) seen.console.push(message.text());
  });
  await page.exposeFunction("__reportViolation", (text: string) => seen.violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation: (text: string) => void })
        .__reportViolation;
      report(`${event.violatedDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  return seen;
}

// Each render mode, the button that proves it is interactive, and its text after two clicks.
const PAGES: [mode: string, path: string, button: string, after: string][] = [
  ["ssr", "/", "increment", "count: 2"],
  ["static", "/interactive/static", "interactive-click", "2"],
  ["isr", "/interactive/isr", "interactive-click", "2"],
  ["ppr", "/ppr", "ppr-click", "2"],
  ["client", "/csp/client", "csp-client-click", "2"],
];

test.describe("strict CSP: every render mode hydrates with no violation", () => {
  for (const [mode, path, button, after] of PAGES) {
    test(`${mode}: ${path}`, async ({ page }) => {
      const seen = await watch(page);
      const response = await page.goto(path);
      const policy = response?.headers()["content-security-policy"] ?? "";
      expect(policy).toContain("'strict-dynamic'");
      expect(policy).toContain("object-src 'none'");

      const target = page.getByTestId(button);
      await target.click();
      await target.click();
      if (Object.is(mode, "ssr")) {
        await expect(page.getByTestId("count")).toHaveText("2");
        await expect(page.locator("p", { hasText: "count:" })).toHaveText(after);
      } else {
        await expect(target).toHaveText(after);
      }
      // Reports are queued as tasks; give them a beat to arrive before checking none did.
      await page.waitForTimeout(300);
      expect(seen.violations).toEqual([]);
      expect(seen.console).toEqual([]);
    });
  }
});

test.describe("strict CSP: scripts the app writes in JSX", () => {
  for (const path of ["/csp/scripts", "/csp/scripts-static"]) {
    test(`${path}: a same-origin <script src> runs; an inline body is blocked`, async ({ page }) => {
      const seen = await watch(page);
      await page.goto(path);
      await expect
        .poll(() => page.evaluate(() => (window as { cspAppRan?: boolean }).cspAppRan))
        .toBe(true);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => (window as { cspInlineRan?: boolean }).cspInlineRan)).toBe(
        undefined,
      );
      // The inline body is the one violation; the app's own script is not one.
      expect(seen.violations).toEqual(["script-src-elem blocked inline"]);
    });
  }
});
