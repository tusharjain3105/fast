// PRD-154 step 5: Project settings in a real browser. An app with a Studio plan (the fake
// `claude`'s two-role todo app) and its own /team page: the original description is kept, an
// addition gets a proposal of only what is new, "Plan it with Claude" puts it into the plan
// conversation and "Back to settings" puts the plan back, and turning a capability off deletes no
// code and lists the files that use it. No model runs.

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

import { linkAppModules } from "../../packages/cli/tests/helpers/linked-app";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FIXTURES = join(REPO, "packages", "cli", "tests", "fixtures");
const FAKE = join(FIXTURES, "claude-stream", "fake-claude.ts");
// Kept: test-results/ is cleared by every Playwright run.
const SHOTS = join(REPO, "test-results-keep", "studio-settings");
const BUN = ((): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (existsSync(join(dir, "bun"))) return join(dir, "bun");
  }
  throw new Error("bun is not on PATH");
})();

const cleanup: string[] = [];

function temp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanup.push(dir);
  return dir;
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

interface Studio {
  url: string;
  root: string;
  stop(): Promise<void>;
}

async function startStudio(): Promise<Studio> {
  const root = temp("fast-settings-e2e-");
  linkAppModules(root, REPO);
  write(
    root,
    "package.json",
    JSON.stringify({ name: "team-todos", type: "module", scripts: { dev: "fast dev" } }),
  );
  write(
    root,
    "routes/index.tsx",
    "export default function Home() { return <h1>Team Todos</h1>; }\n",
  );
  write(
    root,
    "routes/team/index.tsx",
    "export default function Team() { return <h1>Team</h1>; }\n",
  );
  write(root, "server/sign-in.ts", "export function signedInEmail(): null { return null; }\n");
  write(root, "routes/login.tsx", 'import "../server/sign-in";\nexport default () => null;\n');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
  const bin = temp("fast-settings-e2e-bin-");
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/sh",
      "export FAKE_CLAUDE_DELAY_MS=600",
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
      ...env,
      PATH: [bin, dirname(BUN), "/usr/bin", "/bin"].join(":"),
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

/** The last capability row, scrolled to the bottom of the page, is what is at its center. */
async function lastRowUncovered(page: Page): Promise<boolean> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  return page.evaluate(() => {
    const rows = document.querySelectorAll(".st-cap");
    const last = rows[rows.length - 1];
    if (last === undefined) return false;
    const box = last.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && last.contains(hit);
  });
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  // Scrolled to the end, as the person sees it: a full-page capture draws the fixed bar where the
  // first viewport ended, over content it never covers on screen.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.afterAll(() => {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

test.describe("Studio: Project settings", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio();
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("re-describe proposes only what is new; capabilities off delete nothing", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(studio.url);
    // The app's plan, made through Studio's own API: the todo app the fake claude plans.
    await page.evaluate(async () => {
      await fetch("/api/plan/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ description: "A todo list for a small team.", likeSite: null }),
      });
    });
    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const body = (await (await fetch("/api/plan")).json()) as { plan: { status: string } };
            return body.plan.status;
          }),
        { timeout: 20_000 },
      )
      .toBe("planned");

    await page
      .getByRole("navigation", { name: "Studio areas" })
      .getByRole("link", { name: "Settings" })
      .click();
    const settings = page.getByRole("main", { name: "Project settings" });
    await expect(settings.getByRole("heading", { name: "Project settings" })).toBeVisible();
    await expect(settings.getByText("A todo list for a small team.")).toBeVisible();
    await expect(settings.getByText(/^Original, /)).toBeVisible();

    await settings
      .getByRole("textbox", { name: "Add to the description" })
      .fill("We now also want comments on todos, and the owner hears about new ones.");
    await settings.getByRole("button", { name: "Propose changes" }).click();
    await expect(settings.getByText(/Claude is reading your app/)).toBeVisible();
    const proposal = settings.getByRole("region", { name: "Proposed changes" });
    await expect(proposal).toBeVisible({ timeout: 20_000 });
    await expect(proposal.getByText("Nothing existing is removed")).toBeVisible();
    await expect(proposal.getByText(/New entity/)).toContainText("Comment");
    await expect(proposal.getByText(/New entity/)).toContainText("linked to Todo");
    await expect(proposal.getByText(/^Routes:/)).toContainText("/todos/[id]");
    await expect(proposal.getByText(/Turns on: Notifications and email/)).toBeVisible();
    await expect(proposal.getByText(/Left out, the app has them already/)).toContainText(
      "route /todos",
    );
    await shot(page, "describe-proposal-1440");

    // Plan it with Claude: the plan conversation, the new parts marked, a way back.
    await proposal.getByRole("button", { name: "Plan it with Claude" }).click();
    const banner = page.getByRole("region", { name: "Adding to the app" });
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Start over" })).toHaveCount(0);
    await expect(page.getByText("Who hears about a new comment?")).toBeVisible();
    await shot(page, "plan-it-1440");
    await banner.getByRole("button", { name: "Back to settings" }).click();
    await expect(page.getByRole("main", { name: "Project settings" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("region", { name: "Proposed changes" })).toBeVisible();

    // Phone width: no sideways scroll.
    await page.setViewportSize({ width: 390, height: 844 });
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    await shot(page, "describe-proposal-390");
    await page.setViewportSize({ width: 1440, height: 980 });

    // Capabilities: off deletes nothing and lists the files that still use it.
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", {
        name: "Capabilities",
      })
      .click();
    await page.getByRole("button", { name: "Turn Sign-in and accounts off" }).click();
    const off = page.getByRole("status").filter({ hasText: "nothing was deleted" });
    await expect(off).toBeVisible();
    await expect(off).toContainText("server/sign-in.ts");
    await expect(off).toContainText("routes/login.tsx");
    expect(existsSync(join(studio.root, "server", "sign-in.ts"))).toBe(true);
    await expect(page.getByRole("button", { name: "Turn Sign-in and accounts on" })).toBeVisible();
    await shot(page, "capabilities-off-1440");
    // The floating Claude bar leaves room below every area: the last row is not under it.
    await expect(page.locator(".wb-bar")).toBeVisible();
    expect(await lastRowUncovered(page)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => lastRowUncovered(page)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 980 });

    // Discard the proposal: back to an empty addition.
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", {
        name: "Describe",
      })
      .click();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("region", { name: "Proposed changes" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
