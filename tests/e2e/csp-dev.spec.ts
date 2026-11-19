// PRD-77 task 4, fast dev only (playwright.config.ts): a CSP violation reaches the
// terminal and the error overlay, and the dev tooling that swaps and adds styles works
// under the enforced policy on every render mode.
import { type ChildProcess, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

// Playwright loads specs as CommonJS, where import.meta is not available.
const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FIXTURE = join(__dirname, "fixture-app");

async function watch(page: Page): Promise<string[]> {
  const violations: string[] = [];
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

// ---------------------------------------------------------------------------
// Task 4: violations visible in fast dev
// ---------------------------------------------------------------------------

// An app of its own, so the test can read the dev server's terminal.
const APP: Record<string, string> = {
  "routes/index.tsx":
    `import { state } from "@fast/core";\n` +
    `export default function Home() {\n` +
    `  const n = state(0);\n` +
    `  return (\n` +
    `    <main>\n` +
    `      <script>{"window.injected = true"}</script>\n` +
    `      <img src="https://blocked.invalid/pixel.png" alt="" />\n` +
    `      <button type="button" data-testid="still-works" onClick={() => n.value++}>{n.value}</button>\n` +
    `    </main>\n` +
    `  );\n` +
    `}\n`,
};

interface DevServer {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

function writeApp(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-csp-dev-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "csp-dev", type: "module" }));
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

async function startDev(dir: string): Promise<DevServer> {
  const proc: ChildProcess = spawn("bun", [CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  proc.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  proc.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const exited = new Promise<void>((done) => proc.once("exit", () => done()));
  const stop = async (): Promise<void> => {
    proc.kill();
    await exited;
  };
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await new Promise((wait) => setTimeout(wait, 50));
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  return { origin, output: () => out, stop };
}

test.describe("fast dev: a CSP violation is reported, never fatal", () => {
  let dir = "";
  let dev: DevServer | null = null;

  test.beforeAll(async () => {
    dir = writeApp(APP);
    dev = await startDev(dir);
  });

  test.afterAll(async () => {
    await dev?.stop();
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  test("an injected inline script and a blocked image: in the overlay and the terminal, once each", async ({
    page,
  }) => {
    const server = dev as DevServer;
    const violationLines = (): string[] =>
      server
        .output()
        .split("\n")
        .filter((line) => line.includes("CSP violation"));

    await page.goto(server.origin);
    const overlay = page.locator("#fast-error-overlay");
    await expect(overlay).toContainText("script-src-elem");
    await expect(overlay).toContainText("inline");
    await expect(overlay).toContainText("img-src");
    await expect(overlay).toContainText("https://blocked.invalid/pixel.png");
    expect(await page.evaluate(() => (window as { injected?: boolean }).injected)).toBe(undefined);

    await expect.poll(() => violationLines().length).toBe(2);
    const lines = violationLines();
    expect(lines.some((line) => line.includes("script-src-elem") && line.includes("inline"))).toBe(
      true,
    );
    expect(lines.some((line) => line.includes("img-src") && line.includes("blocked.invalid"))).toBe(
      true,
    );

    // Never fatal: the page hydrated and stays interactive behind the overlay.
    await page.getByRole("button", { name: "Dismiss" }).click();
    await page.getByTestId("still-works").click();
    await expect(page.getByTestId("still-works")).toHaveText("1");

    // Deduplicated: the same violations on a reload are not printed again.
    await page.reload();
    await expect(page.locator("#fast-error-overlay")).toContainText("script-src-elem");
    await page.waitForTimeout(500);
    expect(violationLines()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Task 4: dev styles under the policy, on hashed pages too
// ---------------------------------------------------------------------------
test.describe("fast dev: stylesheet edits and CSS imports under the enforced policy", () => {
  const cssFile = join(FIXTURE, "routes", "global.css");
  let original = "";
  test.beforeEach(() => {
    original = readFileSync(cssFile, "utf8");
  });
  test.afterEach(() => writeFileSync(cssFile, original));

  for (const [mode, path, ready] of [
    ["ssr", "/csp/sweep/ssr", "sweep-click"],
    ["static", "/interactive/static", "interactive-click"],
    ["ppr", "/ppr", "ppr-click"],
  ] as const) {
    test(`${mode}: a stylesheet edit applies in place with no violation`, async ({ page }) => {
      const violations = await watch(page);
      await page.goto(path);
      await expect(page.getByTestId(ready)).toBeVisible();
      // Gone after a reload, so its survival shows the edit was swapped in place.
      await page.evaluate(() => ((window as { kept?: boolean }).kept = true));
      writeFileSync(cssFile, `${original}\nmain { color: rgb(7, 8, 9); }\n`);
      await expect
        .poll(() => page.locator("main").evaluate((el) => getComputedStyle(el).color))
        .toBe("rgb(7, 8, 9)");
      expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(true);
      await page.waitForTimeout(300);
      expect(violations).toEqual([]);
    });
  }

  test("a hashed page: client navigation adds a CSS import's style with no violation", async ({
    page,
  }) => {
    const violations = await watch(page);
    const response = await page.goto("/csp/styles");
    expect(response?.headers()["content-security-policy"]).toContain("'sha256-");
    await page.getByTestId("csp-styles-click").click();
    await expect(page.getByTestId("csp-styles-click")).toHaveText("1");
    await page.getByTestId("csp-styles-next").click();
    const styled = page.getByTestId("csp-styled-next");
    await expect(styled).toBeVisible();
    await expect
      .poll(() => styled.evaluate((el) => getComputedStyle(el).color))
      .toBe("rgb(1, 2, 3)");
    await page.waitForTimeout(300);
    expect(violations).toEqual([]);
  });

  test("server navigation: the partial and its page's styles apply with no violation", async ({
    page,
  }) => {
    const violations = await watch(page);
    await page.goto("/csp/styles");
    await page.getByTestId("csp-styles-click").click();
    await expect(page.getByTestId("csp-styles-click")).toHaveText("1");
    await page.evaluate(() => ((window as { kept?: boolean }).kept = true));
    await page.getByTestId("csp-styles-server").click();
    const styled = page.getByTestId("csp-styled-server");
    await expect(styled).toBeVisible();
    await expect
      .poll(() => styled.evaluate((el) => getComputedStyle(el).color))
      .toBe("rgb(4, 5, 6)");
    // A client navigation, not a document load.
    expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(true);
    await page.waitForTimeout(300);
    expect(violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 5: Studio, a component edit and report-only, under the policy
// ---------------------------------------------------------------------------
test.describe("fast dev: Studio and a component edit under the enforced policy", () => {
  test("the mini studio shows on an app page and Studio opens live, with no violation", async ({
    page,
  }) => {
    const violations = await watch(page);
    await page.goto("/csp/sweep/ssr");
    // PRD-85: a module script and a constructed stylesheet in a shadow root, under the policy.
    const pill = page.locator('#__fast-mini-studio [data-part="pill"]');
    await expect(pill).toBeVisible();
    expect(await pill.evaluate((el) => getComputedStyle(el).borderRadius)).toBe("999px");
    await page.getByTestId("sweep-click").click();
    await expect(page.getByTestId("sweep-click")).toHaveText("1");

    const response = await page.goto("/__studio");
    expect(response?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
    await expect(page.getByRole("status")).toContainText("live", { timeout: 10_000 });
    await page.getByRole("link", { name: "Signals", exact: true }).click();
    await expect(page).toHaveURL(/#\/signals$/);
    await page.waitForTimeout(300);
    // Studio's fonts come from Google, which a machine offline cannot reach: not a violation.
    expect(violations).toEqual([]);
  });

  for (const [mode, file] of [
    ["ssr", "ssr.tsx"],
    ["static", "static.tsx"],
  ] as const) {
    test(`${mode}: a component edit is applied with no violation`, async ({ page }) => {
      const source = join(FIXTURE, "routes", "csp", "sweep", file);
      const original = readFileSync(source, "utf8");
      try {
        const violations = await watch(page);
        await page.goto(`/csp/sweep/${mode}`);
        await page.getByTestId("sweep-click").click();
        await expect(page.getByTestId("sweep-click")).toHaveText("1");
        writeFileSync(source, original.replace(`>${mode}</h1>`, `>${mode} edited</h1>`));
        await expect(page.getByTestId("sweep-mode")).toHaveText(`${mode} edited`, {
          timeout: 15_000,
        });
        // Still interactive: 2 if the edit kept the count, 1 if it remounted the page.
        await page.getByTestId("sweep-click").click();
        await expect(page.getByTestId("sweep-click")).toHaveText(/^[12]$/);
        await page.waitForTimeout(300);
        expect(violations).toEqual([]);
      } finally {
        writeFileSync(source, original);
      }
    });
  }
});

test.describe("fast dev: reportOnly reports and blocks nothing", () => {
  let dir = "";
  let dev: DevServer | null = null;

  test.beforeAll(async () => {
    dir = writeApp({
      ...APP,
      "fast.config.ts": `export default { security: { csp: { reportOnly: true } } };\n`,
    });
    dev = await startDev(dir);
  });

  test.afterAll(async () => {
    await dev?.stop();
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  test("only the Report-Only header; the inline script runs and is still reported", async ({
    page,
  }) => {
    const server = dev as DevServer;
    const violations = await watch(page);
    const response = await page.goto(server.origin);
    const headers = response?.headers() ?? {};
    expect(headers["content-security-policy"]).toBeUndefined();
    expect(headers["content-security-policy-report-only"]).toContain("'strict-dynamic'");
    await expect
      .poll(() => page.evaluate(() => (window as { injected?: boolean }).injected))
      .toBe(true);
    await expect.poll(() => violations).toContain("script-src-elem blocked inline");
    await page.getByRole("button", { name: "Dismiss" }).click();
    await page.getByTestId("still-works").click();
    await expect(page.getByTestId("still-works")).toHaveText("1");
  });
});
