import { afterAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { ClaudeAvailability } from "../src/studio/claude-bridge";
import {
  ATTACHMENTS_DIR,
  createOnboarding,
  loadPlan,
  type Onboarding,
  planFile,
  savePlan,
} from "../src/studio/onboarding";
import {
  blueprintOf,
  DOC_LIMITS,
  emptyPlanDoc,
  type PlanDoc,
} from "../src/studio/ui/onboarding/plan";

const FAKE = join(import.meta.dir, "fixtures", "claude-stream", "fake-claude.ts");
const dirs: string[] = [];

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function fakeBin(env: Record<string, string> = {}): string {
  const dir = temp("fast-onboard-bin-");
  const bin = join(dir, "claude");
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}='${value}'\n`)
    .join("");
  writeFileSync(bin, `#!/bin/sh\n${exports}exec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const READY: ClaudeAvailability = { state: "ready", version: "9.9.9", authMethod: "claude.ai" };
const COLLECTIBLES =
  "A marketplace for trading collectibles and rare vintage items, with live bidding.";

interface Harness {
  root: string;
  onboarding: Onboarding;
  messages: Record<string, unknown>[];
  log: string;
}

function harness(
  options: {
    root?: string;
    env?: Record<string, string>;
    availability?: ClaudeAvailability;
    bin?: string | null;
  } = {},
): Harness {
  const root = options.root ?? temp("fast-onboard-");
  const log = `${root}.log`;
  dirs.push(log);
  const bin =
    options.bin === undefined ? fakeBin({ FAKE_CLAUDE_LOG: log, ...options.env }) : options.bin;
  const messages: Record<string, unknown>[] = [];
  const onboarding = createOnboarding({
    root,
    broadcast: (message) => messages.push(message),
    findBin: () => bin,
    availability: async () => options.availability ?? READY,
  });
  return { root, onboarding, messages, log };
}

function calls(log: string): { argv: string[]; stdin: string }[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { argv: string[]; stdin: string });
}

async function planned(h: Harness, description = COLLECTIBLES): Promise<PlanDoc> {
  const started = await h.onboarding.start({ description, likeSite: null });
  expect(started).toEqual({ ok: true });
  await h.onboarding.settled();
  return h.onboarding.plan();
}

// ---------------------------------------------------------------------------
// PRD-154 step 3: the plan persists in Studio's state folder, outside the app
// ---------------------------------------------------------------------------

describe("onboarding: loadPlan and savePlan", () => {
  it("an empty folder has an empty plan and nothing is written until something happens", () => {
    const root = temp("fast-onboard-");
    expect(loadPlan(root)).toEqual({ ...emptyPlanDoc(), updatedAt: expect.any(String) });
    expect(readdirSync(root)).toEqual([]);
  });

  it("saves owner-only in an owner-only folder and reads back the same", () => {
    const root = temp("fast-onboard-");
    const doc = { ...emptyPlanDoc(), description: "x", status: "manual" as const };
    savePlan(root, doc);
    const file = planFile(root);
    expect(file.startsWith(root)).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
    expect(loadPlan(root)).toEqual(doc);
  });

  it("a corrupt or foreign file reads as an empty plan", () => {
    const root = temp("fast-onboard-");
    writeFileSync(planFile(root), "{not json");
    expect(loadPlan(root).status).toBe("start");
    writeFileSync(planFile(root), JSON.stringify({ version: 99 }));
    expect(loadPlan(root).status).toBe("start");
  });

  it("a plan saved mid-turn reads back idle: an interrupted first turn returns to the start", () => {
    const root = temp("fast-onboard-");
    savePlan(root, { ...emptyPlanDoc(), description: "x", status: "planning", working: true });
    const doc = loadPlan(root);
    expect(doc.status).toBe("start");
    expect(doc.working).toBe(false);
    expect(doc.description).toBe("x");
    expect(doc.note).toContain("Studio stopped while Claude was planning");
  });
});

// ---------------------------------------------------------------------------
// PRD-154 step 3 (FR6): describe first
// ---------------------------------------------------------------------------

describe("onboarding: describe first", () => {
  it("runs one planning turn and fills the blueprint, the pre-fills and the questions", async () => {
    const h = harness();
    const doc = await planned(h);
    expect(doc.status).toBe("planned");
    expect(doc.mode).toBe("describe");
    expect(doc.appName).toBe("Gavel & Relic");
    expect(doc.prefill.category).toBe("marketplace");
    expect(doc.prefill.surfaces).toEqual(["public", "app", "admin"]);
    expect(doc.lists?.entities.map((e) => e.name)).toContain("Bid");
    expect(doc.lists?.routes.some((r) => r.path === "/admin/disputes")).toBe(true);
    expect(doc.questions.length).toBeGreaterThanOrEqual(2);
    expect(doc.questions.every((q) => q.answer === null)).toBe(true);
    expect(doc.thread.map((e) => e.role)).toEqual(["user", "claude"]);
    expect(doc.thread[0]?.text).toBe(COLLECTIBLES);
    expect(doc.revision).toBe(1);
    expect(doc.working).toBe(false);
    // Nothing is written in the app: Studio keeps its own state outside it.
    expect(readdirSync(h.root)).toEqual([]);
    expect(h.messages.some((m) => m.type === "plan")).toBe(true);
  });

  it("the description reaches claude only on stdin, never on its command line", async () => {
    const h = harness();
    await planned(h, "A secret garden club for rare orchids");
    const [call] = calls(h.log);
    expect(call?.stdin).toContain("A secret garden club for rare orchids");
    expect(call?.argv.join(" ")).not.toContain("orchids");
    const argv = call?.argv ?? [];
    expect(argv[argv.indexOf("--tools") + 1]).toBe("Read,Glob,Grep");
    expect(call?.argv).toContain("--json-schema");
  });

  it("a site the user likes is passed as text with a note that it is not opened", async () => {
    const h = harness();
    await h.onboarding.start({ description: "Auctions", likeSite: "https://www.ebay.com/" });
    await h.onboarding.settled();
    const stdin = calls(h.log)[0]?.stdin ?? "";
    expect(stdin).toContain("https://www.ebay.com/");
    expect(stdin).toContain("You cannot open it");
  });

  it("refuses an empty description, a non-http site and a second start", async () => {
    const h = harness();
    expect(await h.onboarding.start({ description: "  ", likeSite: null })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await h.onboarding.start({ description: "x", likeSite: "javascript:alert(1)" }),
    ).toMatchObject({ ok: false, status: 400 });
    await planned(h);
    expect(await h.onboarding.start({ description: "again", likeSite: null })).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("an invalid plan falls back to the forms with a note naming what was wrong", async () => {
    const root = temp("fast-onboard-");
    const bad = `${root}-bad.json`;
    dirs.push(bad);
    writeFileSync(bad, JSON.stringify({ type: "result", structured_output: { appName: "X" } }));
    const h = harness({ root, env: { FAKE_CLAUDE_PLAN: bad } });
    const doc = await planned(h);
    expect(doc.status).toBe("manual");
    expect(doc.mode).toBe("forms");
    expect(doc.note).toContain("could not be used");
    expect(doc.note).toContain("message: missing");
    expect(doc.description).toBe(COLLECTIBLES);
    expect(doc.lists).toBeNull();
    // The manual graph still yields a blueprint from its defaults.
    expect(blueprintOf(doc).routes.length).toBeGreaterThan(0);
  });

  it("a claude that fails falls back the same way", async () => {
    const doc = await planned(harness({ env: { FAKE_CLAUDE_PLAN_FAIL: "1" } }));
    expect(doc.status).toBe("manual");
    expect(doc.note).toContain("no plan today");
  });

  it("without Claude Code, start goes straight to the forms and says why", async () => {
    const h = harness({ bin: null, availability: { state: "missing" } });
    const doc = await planned(h);
    expect(doc.status).toBe("manual");
    expect(doc.note).toContain("Claude Code is not installed");
    expect(calls(h.log)).toEqual([]);
  });
});

describe("onboarding: answers and replies update the plan through later turns", () => {
  it("a chip answer is recorded at once and applied by a later turn that highlights what it added", async () => {
    const h = harness();
    await planned(h);
    const answered = h.onboarding.answer("authenticity", { option: "expert-authentication" });
    expect(answered).toEqual({ ok: true });
    const right = h.onboarding.plan();
    expect(right.questions.find((q) => q.id === "authenticity")?.answer).toEqual({
      option: "expert-authentication",
    });
    expect(right.thread.at(-1)).toMatchObject({
      role: "user",
      text: "Optional paid expert authentication",
    });
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    expect(doc.revision).toBe(2);
    expect(doc.pending).toEqual([]);
    expect(doc.lists?.entities.map((e) => e.name)).toContain("Authentication");
    expect(doc.fresh.entities).toEqual(["Authentication"]);
    expect(doc.fresh.routes).toEqual(["/sell/lots/[id]/authenticate", "/admin/authentication"]);
    expect(doc.thread.at(-1)?.role).toBe("claude");
    // The answered question stays answered; the others are still open.
    expect(doc.questions.find((q) => q.id === "authenticity")?.answer).not.toBeNull();
    expect(doc.questions.filter((q) => q.answer === null).length).toBe(5);
    const later = calls(h.log)[1]?.stdin ?? "";
    expect(later).toContain("This is a later planning turn.");
    expect(later).toContain("authenticity");
    expect(later).toContain("Optional paid expert authentication");
  });

  it("decide later keeps the recommendation and runs no turn", async () => {
    const h = harness();
    await planned(h);
    expect(h.onboarding.answer("fees", { later: true })).toEqual({ ok: true });
    await h.onboarding.settled();
    expect(calls(h.log)).toHaveLength(1);
    expect(h.onboarding.plan().questions.find((q) => q.id === "fees")?.answer).toEqual({
      later: true,
    });
  });

  it("a free-text reply runs a later turn carrying it", async () => {
    const h = harness();
    await planned(h);
    expect(h.onboarding.reply("Grader above $500. Late bids extend the auction.")).toEqual({
      ok: true,
    });
    await h.onboarding.settled();
    expect(calls(h.log)[1]?.stdin).toContain("Grader above $500. Late bids extend the auction.");
    expect(h.onboarding.plan().revision).toBe(2);
  });

  it("refuses answers to unknown questions or options", async () => {
    const h = harness();
    await planned(h);
    expect(h.onboarding.answer("nope", { option: "x" })).toMatchObject({ ok: false, status: 404 });
    expect(h.onboarding.answer("fees", { option: "free-money" })).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("a later turn that fails keeps the answers and the blueprint, and says so", async () => {
    const root = temp("fast-onboard-");
    const bad = `${root}-bad.json`;
    dirs.push(bad);
    writeFileSync(bad, "{}");
    const h = harness({ root, env: { FAKE_CLAUDE_PLAN_UPDATE: bad } });
    const before = await planned(h);
    h.onboarding.reply("Add a watchlist");
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    expect(doc.lists).toEqual(before.lists);
    expect(doc.pending).toEqual(["Add a watchlist"]);
    expect(doc.thread.at(-1)?.role).toBe("note");
    expect(doc.thread.at(-1)?.text).toContain("could not update the plan");
  });
});

describe("onboarding: answer() is idempotent, and a new choice replaces the old", () => {
  it("the same option chosen three times: one thread entry, one pending answer", async () => {
    const h = harness();
    const before = (await planned(h)).thread.length;
    for (let i = 0; i < 3; i++) {
      expect(h.onboarding.answer("fees", { option: "commission" })).toEqual({ ok: true });
    }
    const doc = h.onboarding.plan();
    expect(doc.thread.slice(before)).toMatchObject([
      { role: "user", text: "Seller commission only" },
    ]);
    expect(doc.pending).toHaveLength(1);
    await h.onboarding.settled();
    expect(calls(h.log)).toHaveLength(2);
    expect(h.onboarding.plan().pending).toEqual([]);
  });

  it("the option it has already, once applied: no thread entry, no turn", async () => {
    const h = harness();
    await planned(h);
    h.onboarding.answer("fees", { option: "commission" });
    await h.onboarding.settled();
    const thread = h.onboarding.plan().thread.length;
    expect(h.onboarding.answer("fees", { option: "commission" })).toEqual({ ok: true });
    await h.onboarding.settled();
    expect(h.onboarding.plan().thread).toHaveLength(thread);
    expect(h.onboarding.plan().pending).toEqual([]);
    expect(calls(h.log)).toHaveLength(2);
  });

  it("a different option while the first is still pending: the queue holds only the latest", async () => {
    const h = harness();
    const before = (await planned(h)).thread.length;
    h.onboarding.answer("fees", { option: "commission" });
    expect(h.onboarding.answer("fees", { option: "buyer-premium" })).toEqual({ ok: true });
    const doc = h.onboarding.plan();
    expect(doc.questions.find((q) => q.id === "fees")?.answer).toEqual({ option: "buyer-premium" });
    expect(doc.thread.slice(before).map((e) => e.text)).toEqual([
      "Seller commission only",
      "Buyer's premium only",
    ]);
    expect(doc.pending).toHaveLength(1);
    expect(doc.pending[0]).toContain("Buyer's premium");
    await h.onboarding.settled();
    const later = calls(h.log)[1]?.stdin ?? "";
    expect(later).toContain("Buyer's premium");
    expect(later).not.toContain("Seller commission only");
  });

  it("a different option while the first is with Claude: both reach Claude, in order", async () => {
    const h = harness({ env: { FAKE_CLAUDE_DELAY_MS: "4000" } });
    await planned(h);
    h.onboarding.answer("fees", { option: "commission" });
    // Wait until the later turn has read its prompt, so the first answer is in flight.
    const deadline = Date.now() + 60_000;
    while (calls(h.log).length < 2 && Date.now() < deadline) await Bun.sleep(20);
    expect(h.onboarding.answer("fees", { option: "buyer-premium" })).toEqual({ ok: true });
    expect(h.onboarding.plan().pending).toHaveLength(2);
    await h.onboarding.settled();
    expect(h.onboarding.plan().pending).toEqual([]);
    expect(calls(h.log)).toHaveLength(3);
    expect(calls(h.log)[2]?.stdin).toContain("Buyer's premium");
  }, 120_000);

  it("decide later twice is one entry; later after a pending option drops it from the queue", async () => {
    const h = harness();
    const before = (await planned(h)).thread.length;
    h.onboarding.answer("fees", { later: true });
    h.onboarding.answer("fees", { later: true });
    expect(
      h.onboarding
        .plan()
        .thread.slice(before)
        .map((e) => e.text),
    ).toEqual(["Decide later"]);
    h.onboarding.answer("buy-now", { option: "fixed-price" });
    h.onboarding.answer("buy-now", { later: true });
    expect(h.onboarding.plan().pending).toEqual([]);
    expect(h.onboarding.plan().questions.find((q) => q.id === "buy-now")?.answer).toEqual({
      later: true,
    });
  });
});

describe("onboarding: the queue and the questions stay within what a saved plan holds", () => {
  it("a Decide later that empties the queue while Claude's availability is checked runs no turn", async () => {
    const root = temp("fast-onboard-");
    const log = `${root}.log`;
    dirs.push(log);
    const bin = fakeBin({ FAKE_CLAUDE_LOG: log });
    let gate: Promise<void> = Promise.resolve();
    const onboarding = createOnboarding({
      root,
      broadcast: () => {},
      findBin: () => bin,
      availability: async () => {
        await gate;
        return READY;
      },
    });
    expect(await onboarding.start({ description: COLLECTIBLES, likeSite: null })).toEqual({
      ok: true,
    });
    await onboarding.settled();
    let release = (): void => {};
    gate = new Promise((resolve) => (release = resolve));
    onboarding.answer("fees", { option: "commission" });
    // The pump is now waiting on availability; Decide later takes the queued answer back.
    await Bun.sleep(20);
    onboarding.answer("fees", { later: true });
    expect(onboarding.plan().pending).toEqual([]);
    release();
    await onboarding.settled();
    expect(calls(log)).toHaveLength(1);
    expect(onboarding.plan().working).toBe(false);
    expect(onboarding.plan().revision).toBe(1);
  });

  it(`questions stop being added at ${DOC_LIMITS.questions}, so plan.json always loads back`, async () => {
    const first = harness();
    const doc = await planned(first);
    const template = doc.questions[0];
    if (template === undefined) throw new Error("fixture");
    const answered = Array.from({ length: DOC_LIMITS.questions - 1 }, (_, i) => ({
      ...template,
      id: `asked-${i}`,
      answer: { later: true } as const,
    }));
    savePlan(first.root, { ...doc, questions: answered, pending: ["Add a watchlist"] });
    const again = harness({ root: first.root });
    await again.onboarding.settled();
    const after = again.onboarding.plan();
    expect(after.revision).toBe(2);
    expect(after.questions).toHaveLength(DOC_LIMITS.questions);
    expect(loadPlan(first.root).questions).toHaveLength(DOC_LIMITS.questions);
  });

  it(`a queue of ${DOC_LIMITS.pending} answers refuses another with 409 until Claude catches up`, async () => {
    const first = harness();
    const doc = await planned(first);
    const full = Array.from({ length: DOC_LIMITS.pending }, (_, i) => `Waiting ${i}`);
    savePlan(first.root, { ...doc, pending: full });
    const again = harness({ root: first.root, env: { FAKE_CLAUDE_HANG: "1" } });
    try {
      expect(again.onboarding.answer("fees", { option: "commission" })).toMatchObject({
        ok: false,
        status: 409,
      });
      expect(again.onboarding.reply("One more thing")).toMatchObject({ ok: false, status: 409 });
      expect(again.onboarding.plan().pending).toHaveLength(DOC_LIMITS.pending);
      expect(loadPlan(first.root).pending).toHaveLength(DOC_LIMITS.pending);
    } finally {
      // Stop the hanging turn once it has started, so nothing is left running.
      const deadline = Date.now() + 60_000;
      while (calls(again.log).length === 0 && Date.now() < deadline) await Bun.sleep(20);
      await Bun.sleep(100);
      again.onboarding.stopNow();
      await again.onboarding.settled();
    }
  }, 120_000);
});

describe("onboarding: a plan at a list's limit never sticks", () => {
  function overLimitUpdate(root: string): string {
    const source = join(import.meta.dir, "fixtures", "claude-plan", "collectibles-update.json");
    const result = JSON.parse(readFileSync(source, "utf8")) as {
      structured_output: { assumptions: string[] };
    };
    result.structured_output.assumptions = Array.from({ length: 13 }, (_, i) => `Kept ${i + 1}`);
    const file = `${root}-update-13.json`;
    dirs.push(file);
    writeFileSync(file, JSON.stringify(result));
    return file;
  }

  it("a later turn with 13 assumptions updates the plan, trimmed to 12", async () => {
    const root = temp("fast-onboard-");
    const h = harness({ root, env: { FAKE_CLAUDE_PLAN_UPDATE: overLimitUpdate(root) } });
    await planned(h);
    h.onboarding.reply("Add a watchlist");
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    expect(doc.revision).toBe(2);
    expect(doc.pending).toEqual([]);
    expect(doc.assumptions).toHaveLength(12);
    expect(doc.assumptions[11]).toBe("Kept 12");
  });

  it("a session stuck before the fix recovers: its queued answers apply on the next turn", async () => {
    const root = temp("fast-onboard-");
    const first = harness({ root });
    const doc = await planned(first);
    const stuck: PlanDoc = {
      ...doc,
      assumptions: Array.from({ length: 12 }, (_, i) => `Assumed ${i + 1}`),
      pending: ["Markdown with live preview", "Markdown with live preview"],
      thread: [
        ...doc.thread,
        {
          role: "note",
          text: "Claude could not update the plan (the plan did not match the schema: assumptions: more than 12).",
          at: new Date().toISOString(),
        },
      ],
    };
    savePlan(root, stuck);
    const again = harness({ root, env: { FAKE_CLAUDE_PLAN_UPDATE: overLimitUpdate(root) } });
    await again.onboarding.settled();
    const resumed = again.onboarding.plan();
    expect(resumed.pending).toEqual([]);
    expect(resumed.revision).toBe(2);
    expect(resumed.assumptions).toHaveLength(12);
    expect(again.onboarding.retry()).toMatchObject({ ok: false, status: 409 });
  });

  it("the planner prompt tells Claude the limits on later turns", async () => {
    const h = harness();
    await planned(h);
    h.onboarding.reply("Add a watchlist");
    await h.onboarding.settled();
    const later = calls(h.log)[1]?.stdin ?? "";
    expect(later).toContain("At most 12 assumptions");
    expect(later).toContain("drop or merge the least important");
  });
});

describe("onboarding: a restart resumes", () => {
  it("a new service over the same folder picks the plan up where it was", async () => {
    const first = harness();
    await planned(first);
    first.onboarding.answer("fees", { later: true });
    const again = harness({ root: first.root });
    const doc = again.onboarding.plan();
    expect(doc.status).toBe("planned");
    expect(doc.appName).toBe("Gavel & Relic");
    expect(doc.questions.find((q) => q.id === "fees")?.answer).toEqual({ later: true });
  });

  it("answers no turn applied before the restart are applied after it", async () => {
    const first = harness();
    const doc = await planned(first);
    savePlan(first.root, { ...doc, pending: ["Add a watchlist"], working: true });
    const again = harness({ root: first.root });
    await again.onboarding.settled();
    const resumed = again.onboarding.plan();
    expect(resumed.pending).toEqual([]);
    expect(resumed.revision).toBe(2);
    expect(calls(again.log).at(-1)?.stdin).toContain("Add a watchlist");
  });
});

// ---------------------------------------------------------------------------
// PRD-154 step 3 (FR2): Prefer forms, edits, Build it
// ---------------------------------------------------------------------------

describe("onboarding: forms and edits", () => {
  it("Prefer forms from the start screen opens the graph with every default", async () => {
    const h = harness();
    expect(h.onboarding.setMode("forms")).toEqual({ ok: true });
    const doc = h.onboarding.plan();
    expect(doc.status).toBe("manual");
    expect(doc.mode).toBe("forms");
    expect(doc.note).toBeNull();
    expect(await h.onboarding.build()).toMatchObject({ ok: true, ready: true });
  });

  it("a graph answer is validated, stored as the user's own, and can be reset", () => {
    const h = harness();
    h.onboarding.setMode("forms");
    expect(h.onboarding.setAnswer("category", "casino")).toMatchObject({ ok: false, status: 400 });
    expect(h.onboarding.setAnswer("nope", "x")).toMatchObject({ ok: false, status: 404 });
    expect(h.onboarding.setAnswer("category", "education")).toEqual({ ok: true });
    expect(h.onboarding.plan().answers.category).toBe("education");
    expect(blueprintOf(h.onboarding.plan()).entities.map((e) => e.name)).toEqual([
      "Course",
      "Lesson",
      "Progress",
    ]);
    expect(h.onboarding.setAnswer("category", null)).toEqual({ ok: true });
    expect(h.onboarding.plan().answers.category).toBeUndefined();
  });

  it("routes, entities and flows can be added, changed and removed, and are validated", async () => {
    const h = harness();
    await planned(h);
    const route = { path: "/watch", kind: "page", surface: "app", purpose: "Watchlist" };
    expect(h.onboarding.edit({ kind: "route", key: null, value: route })).toEqual({ ok: true });
    expect(h.onboarding.edit({ kind: "route", key: null, value: route })).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(
      h.onboarding.edit({ kind: "route", key: "/watch", value: { ...route, path: "no" } }),
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      h.onboarding.edit({ kind: "route", key: "/watch", value: { ...route, purpose: "Mine" } }),
    ).toEqual({ ok: true });
    expect(h.onboarding.plan().lists?.routes.find((r) => r.path === "/watch")?.purpose).toBe(
      "Mine",
    );
    expect(h.onboarding.edit({ kind: "route", key: "/watch", value: null })).toEqual({ ok: true });
    expect(h.onboarding.plan().lists?.routes.some((r) => r.path === "/watch")).toBe(false);

    // Renaming an entity follows its relations; removing one drops relations to it.
    expect(
      h.onboarding.edit({
        kind: "entity",
        key: "Lot",
        value: {
          ...h.onboarding.plan().lists?.entities.find((e) => e.name === "Lot"),
          name: "Item",
        },
      }),
    ).toEqual({ ok: true });
    const entities = h.onboarding.plan().lists?.entities ?? [];
    expect(entities.some((e) => e.relations.some((r) => r.entity === "Lot"))).toBe(false);
    expect(entities.find((e) => e.name === "Bid")?.relations).toContainEqual({
      kind: "belongs-to",
      entity: "Item",
    });
    expect(h.onboarding.edit({ kind: "entity", key: "Item", value: null })).toEqual({ ok: true });
    const after = h.onboarding.plan().lists?.entities ?? [];
    expect(after.some((e) => e.relations.some((r) => r.entity === "Item"))).toBe(false);

    expect(
      h.onboarding.edit({
        kind: "flow",
        key: null,
        value: { name: "Ship", purpose: "x", steps: ["a"] },
      }),
    ).toEqual({ ok: true });
    expect(h.onboarding.edit({ kind: "flow", key: "Ship", value: null })).toEqual({ ok: true });
  });

  it("editing the manual blueprint keeps it from then on", () => {
    const h = harness();
    h.onboarding.setMode("forms");
    expect(h.onboarding.plan().lists).toBeNull();
    h.onboarding.edit({
      kind: "route",
      key: null,
      value: { path: "/pricing", kind: "page", surface: "public", purpose: "Prices" },
    });
    const doc = h.onboarding.plan();
    expect(doc.lists?.routes.map((r) => r.path)).toContain("/pricing");
    expect(doc.lists?.routes.map((r) => r.path)).toContain("/");
  });

  it("the starter data answer adds and removes entities in a kept blueprint", async () => {
    const h = harness();
    await planned(h);
    const names = (h.onboarding.plan().lists?.entities ?? []).map((e) => e.name);
    expect(
      h.onboarding.setAnswer("data.entities", [...names.filter((n) => n !== "Watch"), "Coupon"]),
    ).toEqual({
      ok: true,
    });
    const now = (h.onboarding.plan().lists?.entities ?? []).map((e) => e.name);
    expect(now).toContain("Coupon");
    expect(now).not.toContain("Watch");
  });

  it("the app can be renamed, and a later plan keeps the name", async () => {
    const h = harness();
    await planned(h);
    expect(h.onboarding.rename("Vaultline")).toEqual({ ok: true });
    h.onboarding.reply("Add a watchlist");
    await h.onboarding.settled();
    expect(h.onboarding.plan().appName).toBe("Vaultline");
    expect(h.onboarding.rename("")).toMatchObject({ ok: false, status: 400 });
  });
});

describe("onboarding: Build it", () => {
  it("an incomplete plan lists what is missing and stays as it is", async () => {
    const h = harness();
    h.onboarding.setMode("forms");
    h.onboarding.setAnswer("capabilities", ["search"]);
    const result = await h.onboarding.build();
    expect(result).toEqual({
      ok: true,
      ready: false,
      issues: ["A signed-in app or an admin area needs auth."],
      message: null,
    });
    expect(h.onboarding.plan().status).toBe("manual");
  });

  it("a complete plan with no build step attached is only saved, and nothing is written", async () => {
    const h = harness();
    await planned(h);
    const result = await h.onboarding.build();
    expect(result).toMatchObject({ ok: true, ready: true, issues: [] });
    if (!result.ok) return;
    expect(result.message).toContain("No build step is attached");
    const doc = h.onboarding.plan();
    expect(doc.status).toBe("handoff");
    expect(doc.handoff?.message).toContain("No build step is attached");
    expect(readdirSync(h.root)).toEqual([]);
    expect(h.onboarding.reopen()).toEqual({ ok: true });
    expect(h.onboarding.plan().status).toBe("planned");
  });

  it("reset forgets the plan and its attachments", async () => {
    const h = harness();
    await h.onboarding.attach({
      name: "spec.md",
      type: "text/markdown",
      bytes: new TextEncoder().encode("# Spec"),
    });
    await planned(h);
    expect(h.onboarding.reset()).toEqual({ ok: true });
    expect(h.onboarding.plan().status).toBe("start");
    expect(existsSync(planFile(h.root))).toBe(false);
    expect(existsSync(join(h.root, ATTACHMENTS_DIR))).toBe(false);
  });
});

describe("onboarding: attachments are read locally", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it("a text spec goes into the prompt; an image is saved for Claude to read", async () => {
    const h = harness();
    const spec = await h.onboarding.attach({
      name: "../../spec.md",
      type: "text/markdown",
      bytes: new TextEncoder().encode("# Lots\nEvery lot has a grade."),
    });
    expect(spec).toMatchObject({ ok: true, attachment: { name: "spec.md", kind: "text" } });
    const sketch = await h.onboarding.attach({ name: "sketch.png", type: "image/png", bytes: PNG });
    if (!sketch.ok) throw new Error(sketch.error);
    const file = join(h.root, ATTACHMENTS_DIR, `${sketch.attachment.id}.png`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    await planned(h);
    const stdin = calls(h.log)[0]?.stdin ?? "";
    expect(stdin).toContain("Every lot has a grade.");
    expect(stdin).toContain(`${ATTACHMENTS_DIR}/${sketch.attachment.id}.png`);
    expect(h.onboarding.plan().thread[0]?.text).toContain("spec.md");
  });

  it("refuses an image that is not one, binary text, oversize files and too many", async () => {
    const h = harness();
    expect(
      await h.onboarding.attach({
        name: "x.png",
        type: "image/png",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      await h.onboarding.attach({
        name: "x.txt",
        type: "text/plain",
        bytes: new Uint8Array([104, 0, 105]),
      }),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      await h.onboarding.attach({
        name: "big.txt",
        type: "text/plain",
        bytes: new Uint8Array(300_000).fill(97),
      }),
    ).toMatchObject({ ok: false, status: 413 });
    for (let i = 0; i < 5; i++) {
      await h.onboarding.attach({
        name: `${i}.txt`,
        type: "text/plain",
        bytes: new Uint8Array([97]),
      });
    }
    expect(
      await h.onboarding.attach({ name: "6.txt", type: "text/plain", bytes: new Uint8Array([97]) }),
    ).toMatchObject({ ok: false, status: 409 });
  });

  it("an attachment can be removed before starting", async () => {
    const h = harness();
    const added = await h.onboarding.attach({
      name: "a.txt",
      type: "text/plain",
      bytes: new Uint8Array([97]),
    });
    if (!added.ok) throw new Error(added.error);
    expect(h.onboarding.detach(added.attachment.id)).toEqual({ ok: true });
    expect(h.onboarding.plan().attachments).toEqual([]);
    expect(readdirSync(join(h.root, ATTACHMENTS_DIR))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review 2 to 5: generations, edits during a turn, revalidated files, Stop
// ---------------------------------------------------------------------------

describe("onboarding: a reset during a planning turn", () => {
  it("a start right after a reset gets its own plan, not the stopped turn's fallback", async () => {
    const h = harness({ env: { FAKE_CLAUDE_DELAY_MS: "400" } });
    await h.onboarding.start({ description: "First idea", likeSite: null });
    await Bun.sleep(100);
    expect(h.onboarding.reset()).toEqual({ ok: true });
    expect(await h.onboarding.start({ description: COLLECTIBLES, likeSite: null })).toEqual({
      ok: true,
    });
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    expect(doc.status).toBe("planned");
    expect(doc.note).toBeNull();
    expect(doc.description).toBe(COLLECTIBLES);
    expect(doc.thread.map((e) => e.role)).toEqual(["user", "claude"]);
  });
});

describe("onboarding: edits wait for a running turn", () => {
  it("an edit while Claude updates the plan is refused with 409, and works after", async () => {
    const h = harness({ env: { FAKE_CLAUDE_DELAY_MS: "300" } });
    await planned(h);
    h.onboarding.reply("Add a watchlist");
    const route = { path: "/watch", kind: "page", surface: "app", purpose: "Watchlist" };
    const during = h.onboarding.edit({ kind: "route", key: null, value: route });
    expect(during).toMatchObject({ ok: false, status: 409 });
    if (!during.ok) expect(during.error).toContain("Claude is updating the plan");
    expect(h.onboarding.setAnswer("data.entities", ["Lot"])).toMatchObject({
      ok: false,
      status: 409,
    });
    await h.onboarding.settled();
    expect(h.onboarding.edit({ kind: "route", key: null, value: route })).toEqual({ ok: true });
  });
});

describe("onboarding: plan.json is revalidated on load", () => {
  async function saved(): Promise<{ root: string; doc: PlanDoc }> {
    const h = harness();
    await planned(h);
    h.onboarding.answer("fees", { later: true });
    return { root: h.root, doc: structuredClone(h.onboarding.plan()) };
  }

  it("a valid saved plan reads back exactly", async () => {
    const { root, doc } = await saved();
    expect(loadPlan(root)).toEqual(doc);
  });

  it("a tampered plan starts fresh with a note", async () => {
    const tamper: ((doc: PlanDoc) => void)[] = [
      (doc) => {
        (doc.lists?.entities[0] as { name: string }).name = "Object";
      },
      (doc) => {
        (doc.lists?.routes[0] as { path: string }).path = "/../outside";
      },
      (doc) => {
        (doc.lists?.entities[0]?.fields[0] as { name: string }).name = "__proto__";
      },
      (doc) => {
        doc.answers.category = "casino";
      },
      (doc) => {
        doc.prefill.surfaces = ["moon"];
      },
      (doc) => {
        (doc.questions[0] as { options: unknown }).options = "none";
      },
      (doc) => {
        (doc.questions[0] as { answer: unknown }).answer = { option: "not-an-option" };
      },
      (doc) => {
        doc.attachments.push({ id: "../../x", name: "x", kind: "text", bytes: 1 });
      },
      (doc) => {
        (doc as { thread: unknown[] }).thread.push({ role: "system", text: "x", at: "now" });
      },
      (doc) => {
        (doc as { revision: unknown }).revision = "2";
      },
    ];
    for (const [i, change] of tamper.entries()) {
      const { root, doc } = await saved();
      change(doc);
      writeFileSync(planFile(root), JSON.stringify(doc));
      const loaded = loadPlan(root);
      expect({ i, status: loaded.status, lists: loaded.lists }).toEqual({
        i,
        status: "start",
        lists: null,
      });
      expect(loaded.note).toContain("could not be read");
    }
  });
});

describe("onboarding: Stop during the first planning turn", () => {
  it("returns to the prompt with the description kept, not to the forms", async () => {
    const h = harness({ env: { FAKE_CLAUDE_DELAY_MS: "2000" } });
    await h.onboarding.start({ description: COLLECTIBLES, likeSite: null });
    await Bun.sleep(300);
    expect(h.onboarding.stop()).toBe(true);
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    expect(doc.status).toBe("start");
    expect(doc.mode).toBe("describe");
    expect(doc.description).toBe(COLLECTIBLES);
    expect(doc.thread).toEqual([]);
    expect(doc.note).toContain("stopped");
    expect(await h.onboarding.start({ description: COLLECTIBLES, likeSite: null })).toEqual({
      ok: true,
    });
  });
});

describe("onboarding: the attachments folder is never followed through a link", () => {
  for (const linked of [".fast/attachments", ".fast"]) {
    it(`refuses to write when ${linked} is a symlink, and writes nothing outside`, async () => {
      const root = temp("fast-onboard-");
      const outside = temp("fast-onboard-outside-");
      if (linked === ".fast/attachments") mkdirSync(join(root, ".fast"), { recursive: true });
      symlinkSync(outside, join(root, linked));
      const h = harness({ root });
      const added = await h.onboarding.attach({
        name: "spec.md",
        type: "text/markdown",
        bytes: new TextEncoder().encode("# Spec"),
      });
      expect(added).toMatchObject({ ok: false, status: 409 });
      expect(readdirSync(outside)).toEqual([]);
    });
  }
});
