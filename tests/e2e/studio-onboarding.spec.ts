import { spawn } from "node:child_process";
// PRD-154 step 3: onboarding in `fast studio` over an empty folder, in a real browser. A fake
// `claude` replays a recorded structured plan (a collectibles marketplace with live bidding,
// recorded from a real planning turn) and a revised one for later turns. No model runs.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FAKE = join(REPO, "packages", "cli", "tests", "fixtures", "claude-stream", "fake-claude.ts");
const SHOTS = join(REPO, "test-results", "studio-onboarding");
const BUN = ((): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (existsSync(join(dir, "bun"))) return join(dir, "bun");
  }
  throw new Error("bun is not on PATH");
})();

const COLLECTIBLES =
  "A marketplace for trading collectibles and rare vintage items, with live bidding.";

interface Studio {
  url: string;
  root: string;
  stop(): Promise<void>;
}

const cleanup: string[] = [];

function emptyFolder(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-onboarding-e2e-")));
  cleanup.push(root);
  return root;
}

function pathWith(fake: boolean, env: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-fake-bin-")));
  cleanup.push(dir);
  if (fake) {
    const bin = join(dir, "claude");
    // A planning turn takes a moment, so the working states are visible.
    const exports = Object.entries({ FAKE_CLAUDE_DELAY_MS: "600", ...env })
      .map(([key, value]) => `export ${key}='${value}'\n`)
      .join("");
    writeFileSync(bin, `#!/bin/sh\n${exports}exec "${BUN}" "${FAKE}" "$@"\n`);
    chmodSync(bin, 0o755);
  }
  return [dir, dirname(BUN), "/usr/bin", "/bin"].join(":");
}

async function startStudio(
  fakeClaude: boolean,
  root = emptyFolder(),
  claudeEnv: Record<string, string> = {},
): Promise<Studio> {
  // No local Fast release here, so Build it stops before it writes anything: this spec is about
  // the plan; tests/e2e/studio-build.spec.ts builds one.
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fast-onboarding-home-")));
  cleanup.push(home);
  const proc = spawn(BUN, [CLI, "studio", root, "--port", "0"], {
    cwd: root,
    env: {
      ...process.env,
      PATH: pathWith(fakeClaude, claudeEnv),
      FAST_HOME: home,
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
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
}

test.afterAll(() => {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

test.describe("Studio onboarding with Claude", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio(true);
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("describe, converse beside a live blueprint, edit it, resume, and Build it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(studio.url);

    // Start: the prompt, attach, like this site, examples, Prefer forms, and Claude's status.
    await expect(
      page.getByRole("heading", { level: 1, name: "What should we build?" }),
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "Claude Code connected" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Attach a sketch, screenshot or spec" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Prefer forms?" })).toBeVisible();
    const examples = page.getByRole("group", { name: "Examples" });
    await examples.getByRole("button", { name: "A community forum with voting" }).click();
    await expect(page.getByRole("textbox", { name: "Describe your app" })).toHaveValue(
      "A community forum with voting",
    );
    await page.getByRole("textbox", { name: "Describe your app" }).fill(COLLECTIBLES);
    await page.getByRole("button", { name: "Start from a site you like" }).click();
    await page.getByRole("textbox", { name: "A site you like" }).fill("https://www.ebay.com");
    await page.locator('input[type="file"]').setInputFiles({
      name: "spec.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Lots\nEvery lot has a condition grade."),
    });
    await expect(page.getByText("Spec: spec.md")).toBeVisible();
    await shot(page, "start-1440");

    await page.getByRole("button", { name: "Start building" }).click();
    await expect(page.getByText("Claude is reading your description")).toBeVisible();
    await shot(page, "planning-1440");

    // The plan: Claude's understanding, one question at a time, the blueprint by surface.
    const conversation = page.getByRole("region", { name: "Conversation" });
    await expect(page.getByRole("button", { name: "Gavel & Relic. Rename" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("named by Claude, rename anytime")).toBeVisible();
    await expect(conversation.getByText(COLLECTIBLES)).toBeVisible();
    await expect(conversation.getByText("Like this site: https://www.ebay.com/")).toBeVisible();
    await expect(conversation.getByText(/I understood this as a marketplace/)).toBeVisible();
    const first = conversation.getByRole("group", { name: "How should auctions run?" });
    await expect(first).toBeVisible();
    await expect(first.getByRole("button", { name: /Timed lots.*recommended/ })).toBeVisible();
    const blueprint = page.getByRole("region", { name: "Live blueprint" });
    await expect(blueprint.getByText("Public site")).toBeVisible();
    await expect(blueprint.getByText("Signed in")).toBeVisible();
    await expect(blueprint.getByRole("button", { name: /^\/admin\/disputes,/ })).toBeVisible();
    await expect(blueprint.getByRole("button", { name: "Bid. Edit", exact: true })).toBeVisible();
    await expect(blueprint.getByText("Production readiness")).toBeVisible();
    await expect(
      blueprint.getByText("How should auctions run? Waiting on your answer"),
    ).toBeVisible();
    await shot(page, "conversation-1440");

    // An answer: recorded at once, the next question shows, a later turn adds what it needs.
    await first.getByRole("button", { name: /Timed lots/ }).click();
    await expect(
      conversation.getByRole("group", { name: /bids in the last moments/ }),
    ).toBeVisible();
    await expect(page.getByText(/Updating the blueprint/)).toBeVisible();
    await expect(
      blueprint.getByRole("button", { name: "Authentication, new. Edit", exact: true }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      blueprint.getByRole("button", { name: /^\/admin\/authentication, .*new/ }),
    ).toBeVisible();
    await expect(conversation.getByText(/Done: lots above \$500/)).toBeVisible();
    await shot(page, "updated-1440");

    // Decide later, then a free-text reply.
    await conversation
      .getByRole("group", { name: /bids in the last moments/ })
      .getByRole("button", { name: "Decide later" })
      .click();
    await page.getByRole("textbox", { name: "Reply to Claude" }).fill("Grader above $500, please.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(conversation.getByText("Grader above $500, please.")).toBeVisible();
    await expect(blueprint.getByText(/Claude is updating the plan/)).toBeVisible();
    await expect(conversation.getByText(/Done: lots above \$500/)).toHaveCount(2, {
      timeout: 20_000,
    });
    await expect(page.getByText(/Updating the blueprint/)).toBeHidden();

    // Edit a page in the blueprint, then remove one.
    await blueprint.getByRole("button", { name: /^\/watchlist,/ }).click();
    const editor = page.getByRole("region", { name: "Edit: Page /watchlist" });
    await editor.getByRole("textbox", { name: "What it is for" }).fill("Lots I am watching");
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(editor).toBeHidden();
    await expect(
      blueprint.getByRole("button", { name: "/watchlist, Lots I am watching. Edit" }),
    ).toBeVisible();
    await blueprint.getByRole("button", { name: /^\/notifications,/ }).click();
    await page
      .getByRole("region", { name: /Edit: Page \/notifications/ })
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(blueprint.getByRole("button", { name: /^\/notifications,/ })).toHaveCount(0);

    // Data and Flows.
    await blueprint.getByRole("tab", { name: "Data" }).click();
    await expect(blueprint.getByRole("button", { name: /^Entity Lot\./ })).toContainText(
      "startingPrice",
    );
    await shot(page, "data-1440");
    await blueprint.getByRole("tab", { name: "Flows" }).click();
    await expect(blueprint.getByRole("button", { name: /^Flow List an item/ })).toBeVisible();
    await blueprint.getByRole("tab", { name: "Map" }).click();

    // A reload resumes the same plan.
    await page.reload();
    await expect(page.getByRole("button", { name: "Gavel & Relic. Rename" })).toBeVisible();
    await expect(
      blueprint.getByRole("button", { name: "/watchlist, Lots I am watching. Edit" }),
    ).toBeVisible();
    await expect(page.getByText("Grader above $500, please.")).toBeVisible();

    // Build it: complete, so the build starts; with no release to install from it stops before
    // writing anything, says why, and goes back to the plan.
    await page.getByRole("button", { name: "Build it" }).click();
    await expect(page.getByRole("heading", { name: "The build stopped" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("alert").filter({ hasText: "No local Fast release" }),
    ).toBeVisible();
    await shot(page, "handoff-1440");
    expect(readdirSync(studio.root).sort()).toEqual([".fast"]);
    await page.getByRole("button", { name: "Back to the plan" }).click();
    await expect(blueprint).toBeVisible();

    // Phone width.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(blueprint).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, "conversation-390");
    expect(errors).toEqual([]);
  });
});

test.describe("Studio onboarding never sticks", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    // A plan already at 12 assumptions, and a later turn that keeps them and adds a 13th: the
    // live session that stuck. The later turn is slow, so its pending answers can be counted.
    const plans = join(REPO, "packages", "cli", "tests", "fixtures", "claude-plan");
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-onboarding-plans-")));
    cleanup.push(dir);
    const withAssumptions = (file: string, count: number): string => {
      const result = JSON.parse(readFileSync(join(plans, file), "utf8")) as {
        structured_output: { assumptions: string[] };
      };
      result.structured_output.assumptions = Array.from(
        { length: count },
        (_, i) => `Assumed ${i + 1}`,
      );
      const out = join(dir, file);
      writeFileSync(out, JSON.stringify(result));
      return out;
    };
    studio = await startStudio(true, emptyFolder(), {
      FAKE_CLAUDE_DELAY_MS: "2500",
      FAKE_CLAUDE_PLAN: withAssumptions("collectibles.json", 12),
      FAKE_CLAUDE_PLAN_UPDATE: withAssumptions("collectibles-update.json", 13),
    });
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("an option clicked rapidly is one answer, and a 13th assumption still updates the plan", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    const answers: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/plan/answer")) answers.push(r.url());
    });
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(studio.url);
    await page.getByRole("textbox", { name: "Describe your app" }).fill(COLLECTIBLES);
    await page.getByRole("button", { name: "Start building" }).click();
    const conversation = page.getByRole("region", { name: "Conversation" });
    const first = conversation.getByRole("group", { name: "How should auctions run?" });
    await expect(first).toBeVisible({ timeout: 60_000 });

    // Three rapid clicks: the button is disabled from the first, so one request goes out.
    await first.getByRole("button", { name: /Timed lots/ }).click({ clickCount: 3 });
    await expect(page.getByText(/Updating the blueprint with your answer/)).toBeVisible();
    expect(answers).toHaveLength(1);
    // The same answer sent again (a second tab, a retried request) changes nothing.
    await page.evaluate(async () => {
      const body = JSON.stringify({ question: "auction-format", option: "timed-lots" });
      const send = (): Promise<Response> =>
        fetch("/api/plan/answer", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
      await Promise.all([send(), send()]);
    });
    const label = "Timed lots, each with its own end time";
    await expect(conversation.locator(".ob-user").filter({ hasText: label })).toHaveCount(1);
    const during = await page.evaluate(async () => {
      const res = await fetch("/api/plan");
      return ((await res.json()) as { plan: { pending: string[]; working: boolean } }).plan;
    });
    expect(during.working).toBe(true);
    expect(during.pending).toHaveLength(1);

    // The later turn returns 13 assumptions: trimmed to 12, the plan still updates.
    const blueprint = page.getByRole("region", { name: "Live blueprint" });
    await expect(
      blueprint.getByRole("button", { name: "Authentication, new. Edit", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(conversation.getByText(/Done: lots above \$500/)).toBeVisible();
    await expect(conversation.getByText(/could not update the plan/)).toHaveCount(0);
    await expect(blueprint.getByText("12 assumptions by Claude")).toBeVisible();
    const after = await page.evaluate(async () => {
      const res = await fetch("/api/plan");
      return ((await res.json()) as { plan: { pending: string[]; assumptions: string[] } }).plan;
    });
    expect(after.pending).toEqual([]);
    expect(after.assumptions).toHaveLength(12);
    expect(errors).toEqual([]);
  });
});

test.describe("Studio onboarding: the conversation keeps focus and scroll", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio(true);
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("typing keeps the reply box focused, and plan updates never move the thread", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(studio.url);
    await page.getByRole("textbox", { name: "Describe your app" }).fill(COLLECTIBLES);
    await page.getByRole("button", { name: "Start building" }).click();
    const conversation = page.getByRole("region", { name: "Conversation" });
    await expect(conversation.locator(".ob-question")).toHaveCount(1, { timeout: 60_000 });

    // Each keystroke used to rebuild the conversation, so the box lost focus after one letter.
    const box = page.getByRole("textbox", { name: "Reply to Claude" });
    const typeAndCheck = async (text: string): Promise<void> => {
      await box.click();
      await box.evaluate((el) => ((el as HTMLElement & { marked?: boolean }).marked = true));
      await page.keyboard.type(text);
      const state = await box.evaluate((el) => ({
        same: (el as HTMLElement & { marked?: boolean }).marked === true,
        focused: document.activeElement === el,
      }));
      expect(state).toEqual({ same: true, focused: true });
    };
    await typeAndCheck("Grader above");
    // While a later turn runs and plan updates arrive, too.
    await conversation.locator(".ob-question").getByRole("button").first().click();
    await expect(page.getByText(/Updating the blueprint/)).toBeVisible();
    await typeAndCheck(" $500, please.");
    await expect(box).toHaveValue("Grader above $500, please.");
    await expect(page.getByText(/Updating the blueprint/)).toBeHidden({ timeout: 60_000 });
    await box.fill("");

    // A short window so the thread scrolls.
    await page.setViewportSize({ width: 1440, height: 420 });
    const thread = conversation.locator(".ob-thread");
    const scroll = (): Promise<{ top: number; bottom: number }> =>
      thread.evaluate((t) => ({ top: t.scrollTop, bottom: t.scrollHeight - t.clientHeight }));
    expect((await scroll()).bottom).toBeGreaterThan(100);

    // Mid-thread: an unrelated plan update (a rename) leaves it where it is.
    const middle = Math.floor((await scroll()).bottom / 2);
    await thread.evaluate((t, at) => (t.scrollTop = at), middle);
    await page.evaluate(() =>
      fetch("/api/plan/name", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Renamed" }),
      }),
    );
    await expect(page.getByRole("button", { name: "Renamed. Rename" })).toBeVisible();
    expect((await scroll()).top).toBe(middle);

    // At the bottom: a new message from Claude is followed.
    await thread.evaluate((t) => (t.scrollTop = t.scrollHeight));
    await box.fill("Add a watchlist");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Updating the blueprint/)).toBeHidden({ timeout: 60_000 });
    await expect(conversation.getByText(/Done: lots above \$500/).last()).toBeVisible();
    await expect.poll(async () => {
      const now = await scroll();
      return now.bottom - now.top;
    }).toBeLessThan(2);
    expect(errors).toEqual([]);
  });
});

test.describe("Studio onboarding without Claude", () => {
  let studio: Studio;
  test.beforeAll(async () => {
    studio = await startStudio(false);
  });
  test.afterAll(async () => {
    await studio.stop();
  });

  test("Prefer forms: the question graph as a form beside the blueprint", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(studio.url);
    await expect(
      page.getByRole("status").filter({ hasText: "Claude Code not found" }),
    ).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, "start-390");
    await page.setViewportSize({ width: 1440, height: 980 });

    await page.getByRole("button", { name: "Prefer forms?" }).click();
    const form = page.getByRole("region", { name: "Questions" });
    await expect(form.getByText("What kind of app is it?")).toBeVisible();
    await expect(form.getByText("Search engines and link previews")).toBeVisible();
    await form.getByRole("radio", { name: "Education" }).click();
    const blueprint = page.getByRole("region", { name: "Live blueprint" });
    await expect(
      blueprint.getByRole("button", { name: "Course. Edit", exact: true }),
    ).toBeVisible();
    await expect(form.getByRole("radio", { name: "Education" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // Follow-ups only for what is ticked: no public site, no SEO question.
    const publicSite = form.getByRole("button", { name: "Public site", exact: true });
    await publicSite.click();
    await expect(form.getByText("Search engines and link previews")).toHaveCount(0);
    await publicSite.click();
    await expect(form.getByText("Search engines and link previews")).toBeVisible();

    // A requirement: a signed-in app needs auth.
    const auth = form.getByRole("button", { name: "Sign-in and accounts" });
    await auth.click();
    await expect(auth).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Build it" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "needs auth" })).toBeVisible();
    await shot(page, "forms-1440");
    await auth.click();
    await expect(auth).toHaveAttribute("aria-pressed", "true");
    await expect(form.getByText("How do people sign in?")).toBeVisible();
    // Claude builds the app, so without Claude Code nothing is built and Studio says why.
    await page.getByRole("button", { name: "Build it" }).click();
    await expect(page.getByText("Claude Code is not installed.")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(form).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, "forms-390");
    expect(errors).toEqual([]);
  });

  test("Start without Claude Code falls back to the forms and says why", async ({ page }) => {
    const studio2 = await startStudio(false);
    try {
      await page.setViewportSize({ width: 1440, height: 980 });
      await page.goto(studio2.url);
      await page.getByRole("textbox", { name: "Describe your app" }).fill(COLLECTIBLES);
      await page.getByRole("button", { name: "Start building" }).click();
      await expect(
        page.getByText(/Claude Code is not installed, so here are the questions/),
      ).toBeVisible();
      await expect(page.getByRole("region", { name: "Questions" })).toBeVisible();
      await page.getByRole("button", { name: "Describe it instead" }).click();
      await expect(page.getByRole("textbox", { name: "Describe your app" })).toHaveValue(
        COLLECTIBLES,
      );
    } finally {
      await studio2.stop();
    }
  });
});
