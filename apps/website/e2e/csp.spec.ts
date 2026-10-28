// PRD-77 task 5: every route of the website loads and hydrates under Fast's default CSP
// with no violation.
import { expect, type Page, test } from "@playwright/test";

const ROUTES = [
  "/",
  "/blog",
  "/blog/fine-grained-reactivity-explained",
  "/compare",
  "/docs",
  "/examples",
  "/examples/control-flow",
  "/examples/counter",
  "/examples/fine-grained",
  "/examples/form",
  "/examples/independent-signals",
  "/examples/peek",
  "/examples/search",
  "/examples/todo",
  "/sse",
  "/ws",
];

async function watch(page: Page): Promise<string[]> {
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

test.describe("website: every route under the default CSP", () => {
  for (const path of ROUTES) {
    test(`${path}: loads and hydrates with no violation`, async ({ page }) => {
      const violations = await watch(page);
      const hydrated = page.waitForEvent("console", (msg) => msg.text().includes("Hydrated"));
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      expect(response?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
      await hydrated;
      // Reports are queued as tasks; give them a beat to arrive before checking none did.
      await page.waitForTimeout(500);
      expect(violations).toEqual([]);
    });
  }

  test("/sse: the event stream connects and its animation style applies", async ({ page }) => {
    const violations = await watch(page);
    await page.goto("/sse");
    await expect(page.getByText("Event #1")).toBeVisible({ timeout: 10_000 });
    const keyframes = await page.evaluate(() =>
      [...document.styleSheets].some((sheet) =>
        [...sheet.cssRules].some(
          (rule) => rule instanceof CSSKeyframesRule && Object.is(rule.name, "slideIn"),
        ),
      ),
    );
    expect(keyframes).toBe(true);
    expect(violations).toEqual([]);
  });
});
