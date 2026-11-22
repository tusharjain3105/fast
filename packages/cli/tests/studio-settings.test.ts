// PRD-154 step 5: Project settings. Re-describe keeps the original description, a read-only
// planning turn proposes only what is new against the app and its plan, nothing existing is
// removed, "Plan it with Claude" puts the proposal into the plan for a build on a new branch, and
// turning a capability off deletes no code. With a fake `claude`; nothing calls a model.

import { afterAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { initRepoWithCommit } from "../../create-fast/git";
import { scaffoldStudioApp, STUDIO_BASE } from "../../create-fast/scaffold";
import { extendBuildPrompt, newPart } from "../src/studio/build-prompt";
import type { BuildSpec } from "../src/studio/build-spec";
import type { ClaudeAvailability } from "../src/studio/claude-bridge";
import { clearStudioBase, isStudioBase } from "../src/studio/fresh-app";
import { createOnboarding, type Onboarding } from "../src/studio/onboarding";
import {
  appRoutePaths,
  capabilityUses,
  createProjectSettings,
  currentApp,
  entityKey,
  entityNameOf,
  loadSettings,
  mergeProposal,
  newOnly,
  type ProjectSettings,
  type Proposal,
  routeKey,
  settingsFile,
  validateSettings,
} from "../src/studio/settings";
import { writeStateFile } from "../src/studio/state-dir";
import {
  blueprintOf,
  type ClaudePlan,
  resolvedOf,
  validatePlanDoc,
} from "../src/studio/ui/onboarding/plan";

const FIXTURES = join(import.meta.dir, "fixtures");
const FAKE = join(FIXTURES, "claude-stream", "fake-claude.ts");
const READY: ClaudeAvailability = { state: "ready", version: "9.9.9", authMethod: "claude.ai" };
const TODOS = "A todo list for a small team.";
const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function fakeBin(env: Record<string, string>): string {
  const bin = join(temp("fast-settings-bin-"), "claude");
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}='${value}'\n`)
    .join("");
  writeFileSync(bin, `#!/bin/sh\n${exports}exec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(bin, 0o755);
  return bin;
}

function cleanGitEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

function gitOut(dir: string, args: string[]): string {
  return Bun.spawnSync(["git", ...args], { cwd: dir, env: cleanGitEnv() })
    .stdout.toString()
    .trim();
}

function redescribedPlan(): ClaudePlan {
  const raw = JSON.parse(
    readFileSync(join(FIXTURES, "claude-plan", "todos-redescribe.json"), "utf8"),
  ) as { structured_output: ClaudePlan };
  return raw.structured_output;
}

interface Harness {
  root: string;
  log: string;
  onboarding: Onboarding;
  settings: ProjectSettings;
  messages: Record<string, unknown>[];
  busy: { why: string | null };
}

/** An app with Studio's todo plan, its sign-in module and a /team page on disk. */
async function harness(env: Record<string, string> = {}): Promise<Harness> {
  const root = temp("fast-settings-app-");
  write(root, "package.json", JSON.stringify({ name: "team-todos" }));
  write(root, "routes/index.tsx", "export default () => null;\n");
  write(root, "routes/team/index.tsx", "export default () => null;\n");
  write(root, "server/sign-in.ts", "export function signedInEmail() { return null; }\n");
  write(root, "routes/login.tsx", 'import { signedInEmail } from "../server/sign-in";\n');
  const log = `${root}.log`;
  dirs.push(log);
  const bin = fakeBin({
    FAKE_CLAUDE_LOG: log,
    FAKE_CLAUDE_PLAN: join(FIXTURES, "claude-plan", "todos.json"),
    FAKE_CLAUDE_PLAN_UPDATE: join(FIXTURES, "claude-plan", "todos-update.json"),
    ...env,
  });
  const messages: Record<string, unknown>[] = [];
  const onboarding = createOnboarding({
    root,
    broadcast: (m) => messages.push(m),
    findBin: () => bin,
    availability: async () => READY,
  });
  await onboarding.start({ description: TODOS, likeSite: null });
  await onboarding.settled();
  expect(onboarding.plan().status).toBe("planned");
  const busy = { why: null as string | null };
  const settings = createProjectSettings({
    root,
    appName: () => "team-todos",
    onboarding,
    broadcast: (m) => messages.push(m),
    findBin: () => bin,
    availability: async () => READY,
    buildBusy: () => busy.why,
  });
  return { root, log, onboarding, settings, messages, busy };
}

function lastStdin(log: string): { argv: string[]; stdin: string } {
  const lines = readFileSync(log, "utf8").trim().split("\n");
  return JSON.parse(lines.at(-1) ?? "{}") as { argv: string[]; stdin: string };
}

// ---------------------------------------------------------------------------
// What the app has
// ---------------------------------------------------------------------------

describe("settings: the app as it is", () => {
  it("entityKey and routeKey: tables and plan names, and params by place, compare equal", () => {
    expect(entityKey("listings")).toBe(entityKey("Listing"));
    expect(entityKey("categories")).toBe(entityKey("Category"));
    expect(entityKey("addresses")).toBe(entityKey("Address"));
    expect(entityKey("Status")).toBe("status");
    expect(entityNameOf("listing_items")).toBe("ListingItem");
    expect(entityNameOf("users")).toBe("User");
    expect(routeKey("/items/[id]")).toBe(routeKey("/items/[slug]/"));
    expect(routeKey("/items")).not.toBe(routeKey("/items/[id]"));
  });

  it("appRoutePaths: pages and APIs from the routes folder, never layouts, UI or types", () => {
    const root = temp("fast-settings-routes-");
    for (const file of [
      "routes/index.tsx",
      "routes/todos/index.tsx",
      "routes/todos/[id].tsx",
      "routes/(app)/team.tsx",
      "routes/api/health.ts",
      "routes/_layout.tsx",
      "routes/admin/_middleware.ts",
      "routes/_ui/button.tsx",
      "routes/global.css",
      "routes/todos/$types.d.ts",
    ]) {
      write(root, file, "export {};\n");
    }
    expect(appRoutePaths(root)).toEqual(["/", "/api/health", "/team", "/todos", "/todos/[id]"]);
  });

  it("capabilityUses: the app's files per capability; packages and Studio's state never", () => {
    const root = temp("fast-settings-uses-");
    write(root, "server/sign-in.ts", "export const x = 1;\n");
    write(root, "routes/login.tsx", 'import { signedInEmail } from "../server/sign-in";\n');
    write(root, "flows/onboard.flow.ts", "export {};\n");
    write(root, "routes/ws.ts", "export const socket = defineSocket({});\n");
    write(root, "node_modules/x/login.ts", "import '@fast/session';\n");
    write(root, ".fast/login.ts", "import '@fast/session';\n");
    const uses = capabilityUses(root);
    expect(uses.auth).toEqual(["routes/login.tsx", "server/sign-in.ts"]);
    expect(uses.flows).toEqual(["flows/onboard.flow.ts"]);
    expect(uses.realtime).toEqual(["routes/ws.ts"]);
    expect(uses.payments).toEqual([]);
  });

  it("newOnly: drops what the app or plan has, and names an existing entity as the app does", () => {
    const current = {
      appName: "x",
      category: "saas",
      surfaces: ["app"],
      capabilities: ["auth"],
      entities: [{ name: "Todo", fields: ["title"] }],
      routes: ["/todos", "/team"],
      flows: ["Add a todo"],
    };
    const kept = newOnly(redescribedPlan(), current);
    expect(kept.plan.entities.map((e) => e.name)).toEqual(["Comment"]);
    expect(kept.plan.entities[0]?.relations).toEqual([{ kind: "belongs-to", entity: "Todo" }]);
    expect(kept.plan.routes.map((r) => r.path)).toEqual(["/todos/[id]"]);
    expect(kept.plan.flows.map((f) => f.name)).toEqual(["Comment on a todo"]);
    expect(kept.skipped).toEqual(["entity Todo", "route /todos"]);
  });
});

// ---------------------------------------------------------------------------
// The proposal into the plan: nothing existing removed
// ---------------------------------------------------------------------------

describe("settings: mergeProposal", () => {
  it("keeps every entity, route, flow, answer and question, and only adds", async () => {
    const h = await harness();
    const before = h.onboarding.plan();
    expect(h.onboarding.answer("visibility", { option: "lead" }).ok).toBe(true);
    await h.onboarding.settled();
    const doc = h.onboarding.plan();
    const app = currentApp(h.root, doc, "team-todos");
    const kept = newOnly(redescribedPlan(), app);
    // A question id the plan already has is renamed, not replaced.
    kept.plan.questions.push({ ...kept.plan.questions[0], id: "visibility" } as never);
    const proposal: Proposal = {
      added: "We now also want comments on todos.",
      plan: kept.plan,
      knownEntities: app.entities.map((e) => e.name),
      skipped: kept.skipped,
      costUsd: 0.05,
      at: new Date().toISOString(),
    };
    const merged = mergeProposal(doc, proposal);
    expect(validatePlanDoc(merged)).not.toBeNull();
    const had = blueprintOf(doc);
    const now = blueprintOf(merged);
    for (const entity of had.entities) expect(now.entities).toContainEqual(entity);
    for (const route of had.routes) expect(now.routes).toContainEqual(route);
    for (const flow of had.flows) expect(now.flows).toContainEqual(flow);
    expect(now.entities.map((e) => e.name)).toContain("Comment");
    expect(now.routes.map((r) => r.path)).toContain("/todos/[id]");
    expect(merged.description.startsWith(before.description)).toBe(true);
    expect(merged.description).toContain("We now also want comments on todos.");
    const caps = resolvedOf(merged).values.capabilities as string[];
    expect(caps).toEqual(expect.arrayContaining(["auth", "roles", "notifications"]));
    expect(merged.questions.find((q) => q.id === "visibility")?.answer).toEqual({
      option: "lead",
    });
    expect(merged.questions.map((q) => q.id)).toEqual(
      expect.arrayContaining(["comment-notify", "visibility-2"]),
    );
    expect(merged.fresh.entities).toEqual(["Comment"]);
    expect(merged.status).toBe("planned");
  });
});

// ---------------------------------------------------------------------------
// The service: propose, plan it, back, build started
// ---------------------------------------------------------------------------

describe("settings: re-describe with the planner", () => {
  it("proposes only what is new, with the read-only planning turn and the app in the prompt", async () => {
    const h = await harness();
    const original = h.onboarding.plan().description;
    expect(await h.settings.propose("We now also want comments on todos.")).toEqual({ ok: true });
    expect(h.settings.view().status).toBe("planning");
    await h.settings.settled();
    const view = h.settings.view();
    expect(view.status).toBe("proposed");
    expect(view.original?.text).toBe(original);
    expect(view.proposal?.plan.entities.map((e) => e.name)).toEqual(["Comment"]);
    expect(view.proposal?.plan.routes.map((r) => r.path)).toEqual(["/todos/[id]"]);
    expect(view.proposal?.skipped).toEqual(["entity Todo", "route /todos"]);
    expect(view.proposal?.costUsd).toBe(0.05);
    // The same locked-down planner as onboarding: structured output, read-only tools.
    const call = lastStdin(h.log);
    expect(call.argv).toContain("--json-schema");
    expect(call.argv[call.argv.indexOf("--tools") + 1]).toBe("Read,Glob,Grep");
    expect(call.argv).toContain("--no-session-persistence");
    expect(call.stdin).toContain("This is a re-describe planning turn.");
    expect(call.stdin).toContain(original);
    expect(call.stdin).toContain("We now also want comments on todos.");
    // The app's own /team page and its plan's entities reach Claude.
    expect(call.stdin).toContain('"/team"');
    expect(call.stdin).toContain('"Todo"');
    // Nothing in the plan changed yet.
    expect(blueprintOf(h.onboarding.plan()).entities.map((e) => e.name)).toEqual(["Todo"]);
  });

  it("Plan it with Claude puts the proposal into the plan; Back to settings puts the plan back", async () => {
    const h = await harness();
    const before = structuredClone(h.onboarding.plan());
    await h.settings.propose("We now also want comments on todos.");
    await h.settings.settled();
    expect(h.settings.planIt()).toEqual({ ok: true });
    const plan = h.onboarding.plan();
    expect(blueprintOf(plan).entities.map((e) => e.name)).toEqual(["Todo", "Comment"]);
    expect(plan.status).toBe("planned");
    expect(plan.questions.some((q) => q.id === "comment-notify" && q.answer === null)).toBe(true);
    const extension = h.settings.extension();
    expect(extension?.added).toBe("We now also want comments on todos.");
    expect(extension?.baseline.routes).toEqual(expect.arrayContaining(["/", "/todos", "/team"]));
    expect(extension?.baseline.entities).toEqual(["Todo"]);
    expect(extension?.signInReady).toBe(true);
    expect(h.settings.view().extending?.added).toBe("We now also want comments on todos.");
    // While the proposal is in the plan, Settings changes nothing else.
    expect((await h.settings.propose("more")).ok).toBe(false);

    expect(h.settings.back()).toEqual({ ok: true });
    expect(h.onboarding.plan().lists).toEqual(before.lists);
    expect(h.onboarding.plan().description).toBe(before.description);
    expect(h.settings.view().status).toBe("proposed");

    h.settings.planIt();
    h.settings.extensionStarted();
    const view = h.settings.view();
    expect(view.additions.map((a) => a.text)).toEqual(["We now also want comments on todos."]);
    expect(view.extending).toBeNull();
    expect(view.proposal).toBeNull();
    expect(h.settings.extension()).toBeNull();
    // Saved owner-only in Studio's state folder, and read back.
    expect(loadSettings(h.root).additions).toHaveLength(1);
    expect(settingsFile(h.root).startsWith(h.root)).toBe(false);
  });

  it("a failed planning turn changes nothing and keeps the text", async () => {
    const h = await harness({ FAKE_CLAUDE_PLAN_FAIL: "0" });
    const fail = fakeBin({ FAKE_CLAUDE_PLAN_FAIL: "1" });
    const settings = createProjectSettings({
      root: h.root,
      appName: () => "team-todos",
      onboarding: h.onboarding,
      broadcast: () => undefined,
      findBin: () => fail,
      availability: async () => READY,
      buildBusy: () => null,
    });
    const before = structuredClone(h.onboarding.plan());
    await settings.propose("We now also want comments on todos.");
    await settings.settled();
    expect(settings.view().status).toBe("idle");
    expect(settings.view().error).toContain("could not be used");
    expect(settings.view().draft).toBe("We now also want comments on todos.");
    expect(h.onboarding.plan().lists).toEqual(before.lists);
  });

  it("refuses an empty text, and anything while a build runs or waits", async () => {
    const h = await harness();
    expect(await h.settings.propose("  ")).toMatchObject({ ok: false, status: 400 });
    h.busy.why = "Keep or discard the current build first.";
    expect(await h.settings.propose("comments")).toMatchObject({ ok: false, status: 409 });
    expect(h.settings.setCapability("auth", false)).toMatchObject({ ok: false, status: 409 });
  });

  it("without Claude Code it says so and changes nothing", async () => {
    const h = await harness();
    const settings = createProjectSettings({
      root: h.root,
      appName: () => "team-todos",
      onboarding: h.onboarding,
      broadcast: () => undefined,
      findBin: () => null,
      availability: async () => ({ state: "logged-out", version: "9.9.9" }),
      buildBusy: () => null,
    });
    await settings.propose("comments");
    await settings.settled();
    expect(settings.view().status).toBe("idle");
    expect(settings.view().error).toContain("not signed in");
  });

  it("a saved proposal over a plan limit is refused on load, not trimmed", async () => {
    const h = await harness();
    expect(await h.settings.propose("We now also want comments on todos.")).toEqual({ ok: true });
    await h.settings.settled();
    const saved = JSON.parse(readFileSync(settingsFile(h.root), "utf8")) as {
      proposal: { plan: { assumptions: string[] } };
    };
    expect(validateSettings(saved)).not.toBeNull();
    saved.proposal.plan.assumptions = Array.from({ length: 13 }, (_, i) => `Assumed ${i + 1}`);
    expect(validateSettings(saved)).toBeNull();
    writeStateFile(settingsFile(h.root), JSON.stringify(saved));
    expect(loadSettings(h.root).proposal).toBeNull();
  });

  it("a settings file that is not valid reads as empty; one saved mid-turn reads back idle", async () => {
    const h = await harness();
    writeStateFile(settingsFile(h.root), "{nope");
    expect(loadSettings(h.root).status).toBe("idle");
    writeStateFile(
      settingsFile(h.root),
      JSON.stringify({ ...loadSettings(h.root), status: "planning", draft: "comments" }),
    );
    const loaded = loadSettings(h.root);
    expect(loaded.status).toBe("idle");
    expect(loaded.draft).toBe("comments");
    expect(loaded.error).toContain("Studio stopped");
  });
});

// ---------------------------------------------------------------------------
// Capabilities: off never deletes code
// ---------------------------------------------------------------------------

describe("settings: turning a capability off", () => {
  it("writes the plan's answer, deletes nothing, and lists the files that still use it", async () => {
    const h = await harness();
    const auth = h.settings.capabilities().find((c) => c.id === "auth");
    expect(auth).toMatchObject({ on: true, source: "plan" });
    expect(auth?.files).toEqual(expect.arrayContaining(["routes/login.tsx", "server/sign-in.ts"]));
    const off = h.settings.setCapability("auth", false);
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.files).toEqual(expect.arrayContaining(["routes/login.tsx", "server/sign-in.ts"]));
    expect(off.message).toContain("nothing was deleted");
    expect(existsSync(join(h.root, "server/sign-in.ts"))).toBe(true);
    expect(existsSync(join(h.root, "routes/login.tsx"))).toBe(true);
    expect(resolvedOf(h.onboarding.plan()).values.capabilities).not.toContain("auth");
    expect(h.settings.capabilities().find((c) => c.id === "auth")?.on).toBe(false);
  });

  it("turning one on goes through the description, since it writes code", async () => {
    const h = await harness();
    const on = h.settings.setCapability("payments", true);
    expect(on).toMatchObject({ ok: false, status: 409 });
    if (!on.ok) expect(on.error).toContain("add it to the description");
    expect(h.settings.setCapability("teleport", false)).toMatchObject({ ok: false, status: 404 });
  });

  it("an app made in the terminal has no plan: capabilities come from its code", () => {
    const root = temp("fast-settings-terminal-");
    write(root, "package.json", "{}");
    write(root, "flows/checkout.flow.ts", "export {};\n");
    const onboarding = createOnboarding({
      root,
      broadcast: () => undefined,
      findBin: () => null,
      availability: async () => READY,
    });
    const settings = createProjectSettings({
      root,
      appName: () => "x",
      onboarding,
      broadcast: () => undefined,
      findBin: () => null,
      availability: async () => READY,
      buildBusy: () => null,
    });
    const caps = settings.capabilities();
    expect(caps.find((c) => c.id === "flows")).toMatchObject({ on: true, source: "code" });
    expect(caps.find((c) => c.id === "auth")).toMatchObject({ on: false, source: "code" });
    expect(settings.view().original).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The build of the new part
// ---------------------------------------------------------------------------

describe("settings: the extension's build prompt", () => {
  const spec = {
    appName: "Team Todos",
    packageName: "team-todos",
    description: "x",
    surfaces: ["app"],
    category: "saas",
    capabilities: ["auth", "roles", "notifications"],
    auth: true,
    roles: ["owner", "member"],
    tailwind: false,
    seo: false,
    deploy: false,
    database: "sqlite",
    payments: null,
    entities: [
      { name: "Todo", fields: [], relations: [] },
      { name: "Comment", fields: [], relations: [{ kind: "belongs-to", entity: "Todo" }] },
    ],
    routes: [
      { path: "/todos", kind: "page", surface: "app", purpose: "Todos" },
      { path: "/todos/[id]", kind: "page", surface: "app", purpose: "One todo" },
    ],
    flows: [{ name: "Comment on a todo", purpose: "p", steps: ["a"] }],
    decisions: [],
    later: [],
    assumptions: [],
  } as unknown as BuildSpec;
  const baseline = {
    entities: ["Todo"],
    routes: ["/todos"],
    flows: [],
    capabilities: ["auth", "roles"],
  };

  it("lists only the new part, and keeps the sign-in rules only when Studio's sign-in is there", () => {
    expect(newPart(spec, { added: "comments", baseline, signInReady: true })).toEqual({
      entities: [spec.entities[1]],
      routes: [spec.routes[1]],
      flows: spec.flows,
      capabilitiesTurnedOn: ["notifications"],
    });
    const prompt = extendBuildPrompt(spec, { added: "comments", baseline, signInReady: true });
    expect(prompt).toContain("Build only this new part");
    expect(prompt).toContain("## Sign-in and roles");
    const without = extendBuildPrompt(spec, { added: "c", baseline, signInReady: false });
    expect(without).not.toContain("## Sign-in and roles");
    const authNew = extendBuildPrompt(spec, {
      added: "c",
      baseline: { ...baseline, capabilities: [] },
      signInReady: false,
    });
    expect(authNew).toContain("add_auth");
  });
});

// ---------------------------------------------------------------------------
// The base `bun create fast --studio` writes
// ---------------------------------------------------------------------------

describe("fresh-app: Studio's untouched base", () => {
  async function base(): Promise<string> {
    const root = temp("fast-settings-base-");
    await scaffoldStudioApp({ targetDir: root, name: "base", ...STUDIO_BASE, release: null });
    mkdirSync(join(root, "node_modules", "x"), { recursive: true });
    await initRepoWithCommit(root, "New Fast app, ready for Studio");
    return root;
  }

  it("is the base while its one commit is untouched; a lockfile from an install does not count", async () => {
    const root = await base();
    expect(await isStudioBase(root)).toBe(true);
    writeFileSync(join(root, "bun.lock"), "{}");
    expect(await isStudioBase(root)).toBe(true);
    writeFileSync(join(root, "routes", "index.tsx"), "export default () => 'mine';\n");
    expect(await isStudioBase(root)).toBe(false);
  });

  it("is not once there is a second commit, or in a folder with no repo of its own", async () => {
    const root = await base();
    write(root, "notes.md", "x");
    Bun.spawnSync(["git", "add", "-A"], { cwd: root, env: cleanGitEnv() });
    Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "mine", "--no-verify"],
      { cwd: root, env: cleanGitEnv() },
    );
    expect(gitOut(root, ["rev-list", "--count", "HEAD"])).toBe("2");
    expect(await isStudioBase(root)).toBe(false);
    expect(await isStudioBase(temp("fast-settings-none-"))).toBe(false);
  });

  it("clearStudioBase removes the commit's files and keeps installed packages", async () => {
    const root = await base();
    await clearStudioBase(root);
    expect(existsSync(join(root, "package.json"))).toBe(false);
    expect(existsSync(join(root, "Dockerfile"))).toBe(false);
    expect(existsSync(join(root, "node_modules", "x"))).toBe(true);
    // Only an untouched base: the cleared folder is no longer one, so a second call refuses.
    await expect(clearStudioBase(root)).rejects.toThrow("not Studio's untouched base");
  });
});
