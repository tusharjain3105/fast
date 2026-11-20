import { spawn, spawnSync } from "node:child_process";
// PRD-154 step 2: `fast studio`'s workbench in a real browser against a throwaway app: the
// shell, areas, Bar / Side / Full and Cmd J, the app frame and Alt-click, Inspect, and Claude,
// both missing and as a fake `claude` that replays a recorded stream-json turn. No model runs.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FAKE = join(REPO, "packages", "cli", "tests", "fixtures", "claude-stream", "fake-claude.ts");
const SHOTS = join(REPO, "test-results", "studio-workbench");
// Playwright runs under Node, so bun is found on PATH for the studio and the fake claude.
const BUN = ((): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (existsSync(join(dir, "bun"))) return join(dir, "bun");
  }
  throw new Error("bun is not on PATH");
})();

interface Studio {
  url: string;
  root: string;
  stop(): Promise<void>;
}

const cleanup: string[] = [];

function makeApp(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-e2e-")));
  cleanup.push(root);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "vaultline", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    ".gitignore": "node_modules\n.fast\n",
    "routes/index.tsx":
      'export default function Home() {\n  return (\n    <main>\n      <h1 id="title">Vaultline</h1>\n      <p>Rare guitars, verified.</p>\n      <a href="/about">About</a>\n    </main>\n  );\n}\n',
    "routes/about.tsx": "export default function About() {\n  return <h1>About us</h1>;\n}\n",
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  mkdirSync(join(root, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(root, "node_modules", "@fast", pkg));
  }
  const git = (args: string[]): void => {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: root,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
      ),
    });
    if (run.status !== 0) throw new Error(String(run.stderr));
  };
  git(["init", "-q", "-b", "main"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "first"]);
  return root;
}

/** A folder holding only a fake `claude`, or nothing; PATH is that, bun's folder and the system's. */
function pathWith(fake: boolean): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-fake-bin-")));
  cleanup.push(dir);
  if (fake) {
    const bin = join(dir, "claude");
    writeFileSync(
      bin,
      `#!/bin/sh\nexport FAKE_CLAUDE_WRITE=routes/hello.tsx\nexport FAKE_CLAUDE_DELAY_MS=60\nexec "${BUN}" "${FAKE}" "$@"\n`,
    );
    chmodSync(bin, 0o755);
  }
  return [dir, dirname(BUN), "/usr/bin", "/bin"].join(":");
}

async function startStudio(fakeClaude: boolean): Promise<Studio> {
  const root = makeApp();
  const proc = spawn(BUN, [CLI, "studio", root, "--port", "0"], {
    cwd: root,
    env: { ...process.env, PATH: pathWith(fakeClaude), FORCE_COLOR: "0", FAST_NO_OPEN: "1" },
  });
  let out = "";
  proc.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  proc.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const deadline = Date.now() + 20_000;
  let url: string | null = null;
  while (url === null && Date.now() < deadline) {
    url = /http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/.exec(out)?.[0] ?? null;
    if (url === null) await new Promise((r) => setTimeout(r, 50));
  }
  if (url === null) throw new Error(`fast studio did not start:\n${out}`);
  return {
    url,
    root,
    stop: async () => {
      proc.kill("SIGTERM");
      await new Promise((r) => proc.once("exit", r));
    },
  };
}

/** Studio's own errors: a failed request to the framed app (its HMR after an undo) is the app's. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() !== "error" || m.text().includes("fonts.g")) return;
    if (m.text().startsWith("Failed to load resource")) return;
    errors.push(m.text());
  });
  page.on("response", (r) => {
    const studio = new URL(page.url()).origin;
    if (r.status() >= 400 && r.url().startsWith(studio)) errors.push(`${r.status()} ${r.url()}`);
  });
  return errors;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

async function appLoaded(page: Page): Promise<void> {
  const frame = page.frameLocator('iframe[title="Your running app"]');
  await expect(frame.getByRole("heading", { name: "Vaultline" })).toBeVisible({ timeout: 20_000 });
}

test.afterAll(() => {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

test.describe("Studio workbench without Claude", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio(false);
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("the shell: app frame, areas, Proof chip, and no errors", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    const nav = page.getByRole("navigation", { name: "Studio areas" });
    for (const name of ["App", "Map", "Data", "Flows", "Inspect", "History", "Settings"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(nav.getByRole("link", { name: "App" })).toHaveAttribute("aria-current", "page");
    await appLoaded(page);
    await expect(page.locator(".wb-proof")).toContainText("headers on", { timeout: 15_000 });
    await expect(page.locator(".wb-proof")).toContainText("ms");
    await expect(page.getByRole("button", { name: "Claude as a floating bar" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".wb-bubble")).toContainText("Claude Code is not installed");
    // This app installs no @fast/cli, so Studio's own runs it and the App area says so.
    await expect(page.locator(".wb-cli-note")).toContainText("The app has no @fast/cli installed");
    await shot(page, "bar-1440");

    for (const [name, heading] of [
      ["Map", "Map"],
      ["Data", "Data"],
      ["Flows", "Flows"],
      ["Settings", "Settings"],
      ["History", "History"],
    ] as const) {
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`#/${name.toLowerCase()}$`));
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    // History lists the app's own commit as the person's ("you"), not Studio's.
    await expect(
      page.getByRole("region", { name: "Checkpoints" }).getByRole("button", { name: /first.*you/ }),
    ).toBeVisible();
    await nav.getByRole("link", { name: "Inspect", exact: true }).click();
    await expect(page.getByRole("button", { name: /GET \// }).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("button", { name: "Explain this trace" })).toBeDisabled();
    await shot(page, "inspect-1440");
    expect(errors).toEqual([]);
  });

  test("Bar, Side and Full, by button and Cmd J, remembered across a reload", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await page.getByRole("button", { name: "Claude as a sidebar" }).click();
    const side = page.getByRole("complementary", { name: "Claude" });
    await expect(side).toBeVisible();
    await expect(side.getByRole("heading", { name: "Connect Claude Code" })).toBeVisible();
    await expect(side.getByText("npm install -g @anthropic-ai/claude-code")).toBeVisible();
    await expect(side.getByRole("textbox", { name: "Message Claude" })).toBeDisabled();
    await appLoaded(page);
    await shot(page, "side-empty-1440");

    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByRole("button", { name: "Claude full screen" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Live preview" })).toBeVisible();
    await shot(page, "full-empty-1440");

    await page.reload();
    await expect(page.getByRole("button", { name: "Claude full screen" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByRole("button", { name: "Claude as a floating bar" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("form", { name: "Ask Claude" })).toBeVisible();
  });

  test("Alt-click in the app picks an element for Claude", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await appLoaded(page);
    const frame = page.frameLocator('iframe[title="Your running app"]');
    await frame.getByRole("heading", { name: "Vaultline" }).click({ modifiers: ["Alt"] });
    const card = page.getByRole("region", { name: "Picked element" });
    await expect(card.getByRole("heading", { name: "<h1>" })).toBeVisible();
    // PRD-85: the dev tags name the line and the component.
    await expect(card).toContainText("routes/index.tsx:4");
    await expect(card.locator(".wb-context-preview")).toContainText(
      '<h1> div#root > main > h1#title, text "Vaultline". It is rendered at routes/index.tsx:4, by the component routes/index.tsx#Home.',
    );
    await shot(page, "inspector-1440");
    await page
      .getByRole("complementary", { name: "Inspecting" })
      .getByRole("button", { name: "Close" })
      .click();
    await expect(card).toHaveCount(0);

    await frame.getByRole("link", { name: "About" }).click();
    await expect(page.getByRole("textbox", { name: "Path" })).toHaveValue("/about");
  });

  test("the app is framed on the other host, sandboxed, and never gets Studio's cookie", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await appLoaded(page);
    const iframe = page.locator('iframe[title="Your running app"]');
    expect(new URL((await iframe.getAttribute("src")) ?? "").hostname).toBe("localhost");
    expect(await iframe.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms allow-popups",
    );
    const cookies = await page
      .frameLocator('iframe[title="Your running app"]')
      .locator("body")
      .evaluate(() => document.cookie);
    expect(cookies).not.toContain("fast_studio_");
    await page.getByRole("link", { name: "Inspect", exact: true }).click();
    await page
      .getByRole("button", { name: /GET \// })
      .first()
      .click();
    await expect(page.getByText("user-agent").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("body")).not.toContainText("fast_studio_");
  });

  test("hostile messages: only the app frame's, in known shapes, clamped, and shown before sending", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await appLoaded(page);
    const card = page.getByRole("region", { name: "Picked element" });
    // From Studio's own window, not the frame: ignored.
    await page.evaluate(() =>
      window.postMessage(
        {
          source: "fast-app",
          type: "pick",
          element: { tag: "h1", text: "forged", selector: "x", classes: [] },
        },
        "*",
      ),
    );
    // From the frame, but malformed: ignored.
    const frame = page.frames().find((f) => f.url().includes("localhost"));
    expect(frame).toBeDefined();
    await frame?.evaluate(() =>
      parent.postMessage(
        {
          source: "fast-app",
          type: "pick",
          element: { tag: "<img onerror=x>", text: "bad", selector: "x" },
        },
        "*",
      ),
    );
    await page.waitForTimeout(300);
    await expect(card).toHaveCount(0);
    // From the frame, well formed but huge: shown clamped, with the exact text Claude would get.
    await frame?.evaluate(() =>
      parent.postMessage(
        {
          source: "fast-app",
          type: "pick",
          element: {
            tag: "p",
            id: null,
            classes: [],
            text: "y".repeat(5000),
            selector: "main > p",
          },
        },
        "*",
      ),
    );
    await expect(card.getByRole("heading", { name: "<p>" })).toBeVisible();
    const preview = card.locator(".wb-context-preview");
    await expect(preview).toContainText("The user selected an element on /");
    const shown = (await preview.textContent()) ?? "";
    expect(shown.length).toBeLessThan(500);
    await card.getByRole("button", { name: "Ask Claude about this" }).click();
    await expect(page.getByRole("button", { name: /Context: <p>/ })).toBeVisible();
  });

  test("phone width: every surface fits without sideways scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(studio.url);
    await page.getByRole("button", { name: "Claude as a floating bar" }).click();
    await appLoaded(page);
    for (const [name, label] of [
      ["Claude as a floating bar", "bar"],
      ["Claude as a sidebar", "side"],
      ["Claude full screen", "full"],
    ] as const) {
      await page.getByRole("button", { name }).click();
      await page.waitForTimeout(200);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide).toBeLessThanOrEqual(390);
      await shot(page, `${label}-390`);
    }
    await page.getByRole("button", { name: "Claude as a floating bar" }).click();
  });
});

test.describe("Studio workbench with a fake claude", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio(true);
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("a turn streams into the sidebar with labels, changed files and Undo", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await page.getByRole("button", { name: "Claude as a sidebar" }).click();
    const side = page.getByRole("complementary", { name: "Claude" });
    await expect(side.getByRole("heading", { name: "What should we build?" })).toBeVisible({
      timeout: 15_000,
    });
    await side.getByRole("textbox", { name: "Message Claude" }).fill("Add posts");
    await side.getByRole("button", { name: "Send" }).click();
    await expect(side.getByRole("heading", { name: "Add posts" })).toBeVisible();
    const tools = side.getByRole("list", { name: "Tool calls" }).first();
    await expect(tools).toContainText("create_entity");
    await expect(tools.getByText("Fast tool")).toBeVisible();
    await expect(tools).toContainText("Write routes/posts/index.tsx");
    const files = side.getByRole("list", { name: "Changed files" });
    await expect(files).toContainText("routes/hello.tsx", { timeout: 15_000 });
    await expect(files).toContainText("Claude");
    await expect(side).toContainText("Not allowed in Studio: Bash rm -rf node_modules");
    await appLoaded(page);
    await shot(page, "side-turn-1440");

    await page.getByRole("button", { name: "Claude full screen" }).click();
    await expect(
      page.getByRole("navigation", { name: "Threads" }).getByRole("button", { name: "Add posts" }),
    ).toHaveAttribute("aria-current", "true");
    await shot(page, "full-turn-1440");
    await page.getByRole("button", { name: "Claude as a sidebar" }).click();

    expect(existsSync(join(studio.root, "routes", "hello.tsx"))).toBe(true);
    await side.getByRole("button", { name: "Undo", exact: true }).click();
    await side.getByRole("button", { name: "Undo changes" }).click();
    await expect(side).toContainText("Undone.");
    expect(existsSync(join(studio.root, "routes", "hello.tsx"))).toBe(false);

    await page.getByRole("link", { name: "History", exact: true }).click();
    await expect(page.getByRole("region", { name: "Checkpoints" })).toContainText("before undo to");
    expect(errors).toEqual([]);
  });

  test("Explain this trace starts a turn with the trace attached", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(studio.url);
    await page.getByRole("button", { name: "Claude as a floating bar" }).click();
    await appLoaded(page);
    await page.getByRole("link", { name: "Inspect", exact: true }).click();
    await page
      .getByRole("button", { name: /GET \// })
      .first()
      .click();
    await page.getByRole("button", { name: "Explain this trace" }).click();
    const side = page.getByRole("complementary", { name: "Claude" });
    await expect(side.locator(".wb-context").last()).toContainText("Explaining trace GET /");
    await expect(side.getByRole("list", { name: "Changed files" }).last()).toBeVisible({
      timeout: 15_000,
    });
    await shot(page, "inspect-explain-1440");
  });
});
