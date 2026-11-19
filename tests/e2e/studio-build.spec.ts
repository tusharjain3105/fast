// PRD-154 step 4: Build it in a real browser. From an empty folder, a fake `claude` plans a
// two-role todo app and replays a recorded build turn whose Fast tool calls run in this Studio
// and whose Writes land on disk; Studio scaffolds, branches, runs its checks and smoke pass. Then
// the person tries the app as the owner and as a member, reads the diff, keeps it, and opens
// History. No model runs; node_modules is linked from this checkout, so nothing is installed.

import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { fakeFastHome, linkAppModules } from "../../packages/cli/tests/helpers/linked-app";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FIXTURES = join(REPO, "packages", "cli", "tests", "fixtures");
const FAKE = join(FIXTURES, "claude-stream", "fake-claude.ts");
const SHOTS = join(REPO, "test-results", "studio-build");
const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const BUN = ((): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (existsSync(join(dir, "bun"))) return join(dir, "bun");
  }
  throw new Error("bun is not on PATH");
})();

const cleanup: string[] = [];

function temp(prefix: string): string {
  mkdirSync(BASE, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(BASE, prefix)));
  cleanup.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const run = spawnSync("git", ["-C", cwd, ...args], {
    env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  if (run.status !== 0) throw new Error(String(run.stderr));
  return String(run.stdout).trim();
}

interface Studio {
  url: string;
  root: string;
  stop(): Promise<void>;
}

async function startStudio(): Promise<Studio> {
  const root = temp("fast-build-e2e-");
  linkAppModules(root, REPO);
  const bin = temp("fast-build-e2e-bin-");
  // The turn takes a moment per step, so the build is seen streaming in.
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/sh",
      "export FAKE_CLAUDE_DELAY_MS=150",
      "export FAKE_CLAUDE_EXECUTE=1",
      `export FAKE_CLAUDE_FIXTURE="${join(FIXTURES, "claude-stream", "build-turn.jsonl")}"`,
      `export FAKE_CLAUDE_PLAN="${join(FIXTURES, "claude-plan", "todos.json")}"`,
      `export FAKE_CLAUDE_PLAN_UPDATE="${join(FIXTURES, "claude-plan", "todos-update.json")}"`,
      `exec "${BUN}" "${FAKE}" "$@"`,
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "claude"), 0o755);
  const proc = spawn(BUN, [CLI, "studio", root, "--port", "0"], {
    cwd: root,
    env: {
      ...process.env,
      PATH: [bin, dirname(BUN), "/usr/bin", "/bin"].join(":"),
      FAST_HOME: fakeFastHome(temp("fast-build-e2e-home-"), REPO),
      FAST_STUDIO_SKIP_INSTALL: "1",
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
    root,
    stop: async () => {
      proc.kill("SIGTERM");
      await new Promise((r) => proc.once("exit", r));
    },
  };
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() !== "error" || m.text().includes("fonts.g")) return;
    if (m.text().startsWith("Failed to load resource")) return;
    errors.push(m.text());
  });
  return errors;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

async function api(page: Page, path: string, body: unknown): Promise<void> {
  await page.evaluate(
    async ([to, data]) => {
      await fetch(to as string, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
    },
    [path, body] as const,
  );
}

test.afterAll(() => {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

test.describe("Studio: Build it, try it, keep it", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio();
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("builds on a branch, tries the app as two roles, shows the diff, keeps it, then History", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    page.on("dialog", (dialog) => void dialog.accept());
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(studio.url);

    // Plan it: the fake claude's two-role todo app.
    await page.getByRole("textbox", { name: "Describe your app" }).fill("A todo list for a team.");
    await page.getByRole("button", { name: "Start building" }).click();
    await expect(page.getByRole("button", { name: "Team Todos. Rename" })).toBeVisible({
      timeout: 20_000,
    });
    // Plain CSS: the linked packages have no Tailwind.
    await api(page, "/api/plan/setting", { id: "look.ui", value: "plain" });

    // Build it: the build screen streams the build in, section by section.
    await page.getByRole("button", { name: "Build it" }).click();
    const progress = page.getByRole("region", { name: "Build progress" });
    await expect(progress).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/on branch studio\/build-[0-9a-f]{6}/)).toBeVisible();
    await expect(
      progress.getByRole("heading", { name: "Claude is building your app" }),
    ).toBeVisible({ timeout: 30_000 });
    // Each section shows who wrote its files; a finished one folds its steps away.
    await expect(progress.locator("summary", { hasText: "Data" })).toContainText("generators", {
      timeout: 30_000,
    });
    await shot(page, "building-1440");

    await expect(progress.getByRole("heading", { name: "Your app is running" })).toBeVisible({
      timeout: 120_000,
    });
    const steps = progress.getByRole("list", { name: "Build steps" });
    await expect(steps.getByText(/Config, env and security defaults/)).toBeVisible();
    await steps.locator("summary", { hasText: "Data" }).click();
    await expect(steps.getByText("create_entity todo")).toBeVisible();
    await expect(steps.getByText(/generators and Claude, \d+ files/).first()).toBeVisible();
    await expect(steps.getByText(/check passes · build passes · test passes/)).toBeVisible();
    const tryThese = page.getByRole("region", { name: "Try these" });
    await expect(tryThese.getByRole("link", { name: "Review the team as owner" })).toBeVisible();
    const left = page.getByRole("region", { name: "Left for you" });
    await expect(left.getByText(/Due dates are not built yet/)).toBeVisible();
    const frame = page.frameLocator('iframe[title="Your running app"]');
    await expect(frame.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });

    // Viewing as the owner: Studio signs the frame in through the dev server.
    await tryThese.getByRole("link", { name: "Review the team as owner" }).click();
    await expect(frame.getByText("Every todo of the team")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("combobox", { name: "Viewing as" })).toHaveValue("owner");
    await shot(page, "review-owner-1440");

    // As a member, the same page refuses.
    await page.getByRole("combobox", { name: "Viewing as" }).selectOption("member");
    await expect(frame.getByText("Only the owner sees the team")).toBeVisible({
      timeout: 20_000,
    });
    await shot(page, "review-member-1440");

    // Everyone: signed out.
    await page.getByRole("combobox", { name: "Viewing as" }).selectOption("");
    await expect(frame.getByText("Only the owner sees the team")).toBeVisible();

    // See the diff: every file with who wrote it, and one file's change.
    await page.getByRole("button", { name: "See the diff" }).click();
    const diff = page.getByRole("dialog", { name: "Changes on this branch" });
    await expect(diff.getByRole("heading", { name: /files changed on this branch/ })).toBeVisible();
    await expect(
      diff.getByRole("button", { name: /server\/todos\.server\.ts.*Fast tool/ }),
    ).toBeVisible();
    await diff.getByRole("button", { name: /server\/session\.ts/ }).click();
    await expect(diff.getByRole("region", { name: "Diff of server/session.ts" })).toContainText(
      "+export function signedIn",
    );
    await shot(page, "diff-1440");
    await diff.getByRole("button", { name: "Close the diff" }).click();

    // Phone width: no sideways scroll.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(progress).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    await shot(page, "review-390");
    await page.setViewportSize({ width: 1440, height: 980 });

    // Keep this app: merged into main, the branch gone, the workbench back.
    const branch = git(studio.root, ["symbolic-ref", "--short", "HEAD"]);
    expect(branch).toMatch(/^studio\/build-/);
    await page.getByRole("button", { name: "Keep this app" }).click();
    await expect(page.getByRole("navigation", { name: "Studio areas" })).toBeVisible({
      timeout: 20_000,
    });
    expect(git(studio.root, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(git(studio.root, ["branch", "--list", branch])).toBe("");
    expect(existsSync(join(studio.root, "routes", "team", "index.tsx"))).toBe(true);

    // History: the build and the new app, a commit's files, Preview here.
    await page
      .getByRole("navigation", { name: "Studio areas" })
      .getByRole("link", { name: "History" })
      .click();
    const list = page.getByRole("region", { name: "Checkpoints" });
    await expect(list.getByRole("button", { name: /Build Team Todos/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /New Fast app/ })).toBeVisible();
    await list.getByRole("button", { name: /Build Team Todos/ }).click();
    const detail = page.getByRole("main", { name: "Checkpoint" });
    await expect(detail.getByRole("list", { name: "Files" })).toContainText("server/session.ts");
    await expect(detail.getByRole("list", { name: "Files" })).toContainText("Fast tool");
    await shot(page, "history-1440");
    await list.getByRole("button", { name: /New Fast app/ }).click();
    await detail.getByRole("button", { name: "Preview here" }).click();
    const previewFrame = page.frameLocator('iframe[title^="The app at"]');
    await expect(previewFrame.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
    await shot(page, "history-preview-1440");
    await detail.getByRole("button", { name: "Stop the preview" }).click();
    await expect(page.locator('iframe[title^="The app at"]')).toHaveCount(0);
    await expect
      .poll(() => git(studio.root, ["worktree", "list", "--porcelain"]))
      .not.toContain("preview");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "history-390");
    expect(errors).toEqual([]);
  });
});
