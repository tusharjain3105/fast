// PRD-77 task 5: the browser sweep. With the default policy enforced, a page in each render
// mode loads, hydrates, stays interactive and navigates client-side to the other four with
// no CSP violation; a hashed page's hashes match the bytes served. Runs under fast dev
// (playwright.config.ts) and fast build + start (playwright.start.config.ts).
import { createHash } from "node:crypto";

import { expect, type Page, test } from "@playwright/test";

const MODES = ["ssr", "client", "static", "isr", "ppr"] as const;
const HASHED = new Set<string>(["static", "isr", "ppr"]);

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

async function clickTwice(page: Page, mode: string): Promise<void> {
  await expect(page.getByTestId("sweep-mode")).toHaveText(mode);
  const button = page.getByTestId("sweep-click");
  await button.click();
  await button.click();
  await expect(button).toHaveText("2");
}

// ---------------------------------------------------------------------------
// Task 5: every mode hydrates and navigates client-side to the others
// ---------------------------------------------------------------------------
test.describe("CSP sweep: each render mode, then a client navigation to each other mode", () => {
  for (const start of MODES) {
    test(`${start}: loads, hydrates, and navigates to the other four`, async ({ page }) => {
      const violations = await watch(page);
      const response = await page.goto(`/csp/sweep/${start}`);
      const policy = response?.headers()["content-security-policy"] ?? "";
      expect(policy).toContain("'strict-dynamic'");
      expect(response?.headers()["content-security-policy-report-only"]).toBeUndefined();
      await clickTwice(page, start);

      // A document load would drop this, so its survival shows each hop was client-side.
      await page.evaluate(() => ((window as { sweepKept?: boolean }).sweepKept = true));
      for (const next of MODES.filter((mode) => !Object.is(mode, start))) {
        await page.getByTestId(`sweep-to-${next}`).click();
        await expect(page).toHaveURL(new RegExp(`/csp/sweep/${next}$`));
        await clickTwice(page, next);
        expect(await page.evaluate(() => (window as { sweepKept?: boolean }).sweepKept)).toBe(true);
      }
      // Reports are queued as tasks; give them a beat to arrive before checking none did.
      await page.waitForTimeout(300);
      expect(violations).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Task 5: a hashed page's hashes are the bytes it serves
// ---------------------------------------------------------------------------

interface Block {
  tag: string;
  attributes: string;
  content: string;
}

// The inline scripts and styles CSP governs: a JSON data block and a <script src> are not.
function inlineBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  for (const match of html.matchAll(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const [, tag, attributes, content] = match;
    if (/\bsrc\s*=/.test(attributes)) continue;
    if (/type\s*=\s*"application\/json"/.test(attributes)) continue;
    blocks.push({ tag, attributes, content });
  }
  return blocks;
}

function directive(policy: string, name: string): string[] {
  const entry = policy
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .find(([head]) => Object.is(head, name));
  return entry?.slice(1) ?? [];
}

// Under fast start nothing on a hashed page carries a nonce but the PPR holes patch, which
// is made per request. Under fast dev a hashed page also lends its nonce to the dev tooling
// (HMR rewrites style text), so there a nonce'd block is allowed if the header holds it.
function isDevServer(): boolean {
  return !/\bstart\b/.test(String(test.info().config.webServer?.command ?? ""));
}

test.describe("CSP sweep: hashes recomputed from the served bytes", () => {
  for (const mode of MODES.filter((name) => HASHED.has(name))) {
    test(`${mode}: every inline script and style is hashed in the header`, async ({ request }) => {
      // Twice: the first request to a cached page can render it; the second is the cached copy.
      await request.get(`/csp/sweep/${mode}`);
      const response = await request.get(`/csp/sweep/${mode}`);
      const policy = response.headers()["content-security-policy"] ?? "";
      const html = await response.text();
      const blocks = inlineBlocks(html);
      const scriptSrc = directive(policy, "script-src");
      const styleSrc = directive(policy, "style-src");
      const describe = (block: Block): string =>
        `<${block.tag}${block.attributes}>${block.content.slice(0, 80)}`;

      const hashed = blocks.filter((block) => !/\bnonce=/.test(block.attributes));
      expect(hashed.some((block) => Object.is(block.tag, "script"))).toBe(true);
      const missing = hashed
        .filter((block) => {
          const digest = createHash("sha256").update(block.content, "utf8").digest("base64");
          const list = Object.is(block.tag, "script") ? scriptSrc : styleSrc;
          return !list.includes(`'sha256-${digest}'`);
        })
        .map(describe);
      expect(missing).toEqual([]);

      const nonced = blocks.filter((block) => /\bnonce=/.test(block.attributes));
      for (const block of nonced) {
        const nonce = /\bnonce="([^"]*)"/.exec(block.attributes)?.[1] ?? "";
        const list = Object.is(block.tag, "script") ? scriptSrc : styleSrc;
        expect(list, describe(block)).toContain(`'nonce-${nonce}'`);
      }
      if (isDevServer()) return;
      const perRequest = nonced.filter((block) => block.content.startsWith("(function(){var h="));
      expect(nonced.map(describe)).toEqual(perRequest.map(describe));
      if (!Object.is(mode, "ppr")) expect(nonced).toEqual([]);
    });
  }
});
