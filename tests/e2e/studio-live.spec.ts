import { spawn, spawnSync } from "node:child_process";
// PRD-85 task 4: the Live view in `fast studio`'s App area, against a throwaway app with a
// layout, components, For rows and a server function: the tree, selection both ways, Alt-click
// with file:line, the last 10 seconds and its trace, X-ray and Boundaries, at 1440 and 390 px,
// light and dark.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, type FrameLocator, type Page, test } from "@playwright/test";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const SHOTS = join(REPO, "test-results", "studio-live");
const BUN = ((): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (existsSync(join(dir, "bun"))) return join(dir, "bun");
  }
  throw new Error("bun is not on PATH");
})();

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "groceries", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
  }),
  ".gitignore": "node_modules\n.fast\n",
  // The server function takes a plain number; no schema library in a throwaway app.
  "fast.config.ts": 'export default { validation: "optional" };\n',
  "routes/_layout.tsx": `import type { LayoutProps } from "@fast/core";

function Nav() {
  return (
    <nav>
      <a href="/">Groceries</a>
    </nav>
  );
}

export default function Layout({ children }: LayoutProps) {
  return (
    <div>
      <Nav />
      {children}
    </div>
  );
}
`,
  "routes/index.tsx": `import { For, state } from "@fast/core";

import { addTodo } from "../server/todos.server";

function Counter() {
  const count = state(0);
  return (
    <section>
      <span data-testid="count">{count.value}</span>
      <button data-testid="inc" onClick={() => count.value++}>
        Add one
      </button>
    </section>
  );
}

function TodoItem({ title }: { title: string }) {
  return <li>{title}</li>;
}

function TodoList() {
  const todos = state(["milk", "eggs", "bread"]);
  return (
    <section>
      <ul>
        <For each={todos}>{(title) => <TodoItem title={title} />}</For>
      </ul>
      <button
        data-testid="add"
        onClick={async () => {
          todos.value = await addTodo(todos.value.length);
        }}
      >
        Add todo
      </button>
    </section>
  );
}

export default function Home() {
  return (
    <main>
      <h1>Groceries</h1>
      <Counter />
      <TodoList />
    </main>
  );
}
`,
  "server/todos.server.ts": `import { rpc } from "@fast/core/server";

export const addTodo = rpc(async (count: number): Promise<string[]> => {
  return [...["milk", "eggs", "bread"], ...Array.from({ length: count - 2 }, (_, i) => \`item \${i + 1}\`)];
});
`,
};

const cleanup: string[] = [];

function makeApp(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-live-")));
  cleanup.push(root);
  for (const [rel, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  mkdirSync(join(root, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(root, "node_modules", "@fast", pkg));
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["add", "-A"],
    ["commit", "-q", "-m", "first"],
  ]) {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: root,
      env,
    });
    if (run.status !== 0) throw new Error(String(run.stderr));
  }
  return root;
}

interface Studio {
  url: string;
  stop(): Promise<void>;
}

async function startStudio(): Promise<Studio> {
  const root = makeApp();
  const proc = spawn(BUN, [CLI, "studio", root, "--port", "0"], {
    cwd: root,
    env: {
      ...process.env,
      PATH: [dirname(BUN), "/usr/bin", "/bin"].join(":"),
      FORCE_COLOR: "0",
      FAST_NO_OPEN: "1",
    },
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
    stop: async () => {
      proc.kill("SIGTERM");
      await new Promise((r) => proc.once("exit", r));
    },
  };
}

function app(page: Page): FrameLocator {
  return page.frameLocator('iframe[title="Your running app"]');
}

async function ready(page: Page, width: number, theme: "light" | "dark" = "light"): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(studio.url);
  if (theme === "dark") {
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  }
  await page.getByRole("button", { name: "Claude as a floating bar" }).click();
  await expect(app(page).getByRole("heading", { name: "Groceries" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(tree(page).getByRole("treeitem", { name: /TodoItem/ })).toBeVisible({
    timeout: 15_000,
  });
}

function tree(page: Page): ReturnType<Page["getByRole"]> {
  return page.getByRole("complementary", { name: "Live tree" });
}

function inspecting(page: Page): ReturnType<Page["getByRole"]> {
  return page.getByRole("complementary", { name: "Inspecting" });
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

let studio: Studio;

test.beforeAll(async () => {
  studio = await startStudio();
});

test.afterAll(async () => {
  await studio.stop();
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

test.describe("Live view", () => {
  test("the tree lists the layout, page and components, For rows folded", async ({ page }) => {
    test.setTimeout(60_000);
    await ready(page, 1440);
    const rows = tree(page).getByRole("treeitem");
    await expect(rows).toHaveText([
      /^Layout\s*layout · _layout\.tsx/,
      /^Nav/,
      /^Home\s*page · index\.tsx/,
      /^Counter.*1 sig/,
      /^TodoList.*1 sig/,
      /^TodoItem\s*×3/,
    ]);
    await expect(page.getByRole("link", { name: /Connected app tabs: [1-9]/ })).toBeVisible();
  });

  test("selecting in the tree and in the frame agree", async ({ page }) => {
    test.setTimeout(60_000);
    await ready(page, 1440);
    await tree(page).getByRole("treeitem", { name: /^Counter/ }).click();
    await expect(inspecting(page).getByRole("heading", { name: "Counter" })).toBeVisible();
    await expect(inspecting(page)).toContainText("routes/index.tsx:8");
    await expect(inspecting(page).getByRole("region", { name: "Depends on" })).toContainText(
      "count",
    );
    const counter = app(page).locator('[data-fast-c="routes/index.tsx#Counter"]');
    await expect.poll(() => counter.evaluate((el) => (el as HTMLElement).style.outline)).not.toBe("");

    // X-ray: a plain click in the app selects, and the tree follows.
    await page.getByRole("button", { name: "X-ray" }).click();
    await app(page).getByRole("listitem").filter({ hasText: "eggs" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^TodoItem/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(inspecting(page).getByRole("heading", { name: "TodoItem" })).toBeVisible();
    await expect(inspecting(page)).toContainText("3 instances");
    await page.getByRole("button", { name: "Off" }).click();
  });

  test("an Alt-click names file:line and the component, and Claude gets both", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await ready(page, 1440);
    await app(page).getByTestId("inc").click({ modifiers: ["Alt"] });
    const picked = page.getByRole("region", { name: "Picked element" });
    await expect(picked).toContainText("routes/index.tsx:10");
    await expect(picked.locator(".wb-context-preview")).toContainText(
      "It is rendered at routes/index.tsx:10, by the component routes/index.tsx#Counter.",
    );
    await expect(tree(page).getByRole("treeitem", { name: /^Counter/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // The Alt-click is a pick, not the app's click.
    await expect(app(page).getByTestId("count")).toHaveText("0");
  });

  test("a click appears on the strip, and opens its trace in Inspect", async ({ page }) => {
    test.setTimeout(60_000);
    await ready(page, 1440);
    await app(page).getByTestId("add").click();
    await expect(app(page).getByRole("listitem")).toHaveCount(4);
    const strip = page.getByRole("region", { name: "Last 10 seconds" });
    const call = strip.getByRole("button", { name: "server: addTodo" });
    await expect(call).toBeVisible({ timeout: 10_000 });
    await expect(strip.getByRole("button", { name: "input: click button" }).first()).toBeVisible();
    await expect(strip.getByRole("button", { name: /^dom: \d+ patch/ }).first()).toBeVisible();
    await call.click();
    await expect(strip.getByRole("status")).toContainText("click button → addTodo 200");
    await shot(page, "strip-1440");
    await strip.getByRole("button", { name: "Open trace in Inspect" }).click();
    await expect(page).toHaveURL(/#\/inspect$/);
    await expect(page.getByText("rpc addTodo").first()).toBeVisible({ timeout: 10_000 });
  });

  test("X-ray labels a node; Boundaries outlines server-only and hydrated parts", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await ready(page, 1440);
    await page.getByRole("button", { name: "X-ray" }).click();
    await app(page).getByTestId("count").hover();
    const label = app(page).locator("#__fast-studio-overlay [data-xray-label]");
    await expect(label).toHaveText("Counter · routes/index.tsx:9");
    await shot(page, "xray-1440");

    await page.getByRole("button", { name: "Boundaries" }).click();
    const boxes = app(page).locator("#__fast-studio-overlay [data-boundary]");
    await expect(boxes.first()).toBeVisible();
    const kinds = await boxes.evaluateAll((all) => all.map((b) => b.getAttribute("data-boundary")));
    expect(kinds).toContain("server");
    expect(kinds).toContain("hydrated");
    await expect(page.getByText("server only, ships no JS")).toBeVisible();
    await shot(page, "boundaries-1440");
    await page.getByRole("button", { name: "Off" }).click();
    await expect(boxes).toHaveCount(0);
  });

  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 390]) {
      test(`${width} px, ${theme}: fits, with a component selected`, async ({ page }) => {
        test.setTimeout(60_000);
        await ready(page, width, theme);
        await tree(page).getByRole("treeitem", { name: /^TodoList/ }).click();
        await app(page).getByTestId("inc").click();
        await expect(
          page.getByRole("region", { name: "Last 10 seconds" }).getByRole("button").first(),
        ).toBeVisible({ timeout: 10_000 });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(wide).toBeLessThanOrEqual(width);
        await shot(page, `live-${width}-${theme}`);
      });
    }
  }
});
