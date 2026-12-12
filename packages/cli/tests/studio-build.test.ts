// PRD-154 step 4: Build it end to end against a real `fast studio`, with a fake `claude` that
// plans a two-role todo app and replays a recorded build turn (its Fast tool calls run in this
// Studio, its Writes land on disk). From an empty folder: the scaffold, "New Fast app", the build
// branch, the turn, Studio's own checks and smoke pass, the dev users, signing the dev server in
// as each role, the diff, keep; and ask for changes, a second turn, discard.

import { afterAll, afterEach, describe, expect, it } from "bun:test";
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
import { dirname, join, resolve } from "node:path";

import { initRepoWithCommit } from "../../create-fast/git";
import { scaffoldStudioApp, STUDIO_BASE, STUDIO_BASE_COMMIT } from "../../create-fast/scaffold";
import { buildFile } from "../src/studio/build-service";
import { mintTicket } from "../src/studio/dev-users";
import { SIGN_IN_PATH } from "../src/studio/ui/sign-in-path";
import { fakeFastHome, linkAppModules } from "./helpers/linked-app";
import { type RunningStudio, startStudio } from "./helpers/studio";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const FIXTURES = join(import.meta.dir, "fixtures");
const FAKE = join(FIXTURES, "claude-stream", "fake-claude.ts");
const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const dirs: string[] = [];
let running: RunningStudio | null = null;

function temp(prefix: string): string {
  mkdirSync(BASE, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(BASE, prefix)));
  dirs.push(dir);
  return dir;
}

function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

function git(cwd: string, args: string[]): string {
  const run = Bun.spawnSync(["git", "-C", cwd, ...args], {
    env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString().trim();
}

function studioEnv(extra: Record<string, string> = {}, log?: string): Record<string, string> {
  const bin = temp("fast-build-bin-");
  const logLine = log === undefined ? "" : `export FAKE_CLAUDE_LOG="${log}"\n`;
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\n${logLine}export FAKE_CLAUDE_DELAY_MS=5\nexport FAKE_CLAUDE_EXECUTE=1\nexport FAKE_CLAUDE_FIXTURE="${join(FIXTURES, "claude-stream", "build-turn.jsonl")}"\nexport FAKE_CLAUDE_PLAN="${join(FIXTURES, "claude-plan", "todos.json")}"\nexport FAKE_CLAUDE_PLAN_UPDATE="${join(FIXTURES, "claude-plan", "todos-update.json")}"\nexec "${process.execPath}" "${FAKE}" "$@"\n`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  return {
    PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    FAST_HOME: fakeFastHome(temp("fast-build-home-"), REPO),
    FAST_STUDIO_SKIP_INSTALL: "1",
    ...extra,
  };
}

afterEach(async () => {
  await running?.stop();
  running = null;
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface BuildBody {
  build: {
    phase: string;
    branch: { branch: string; base: string } | null;
    lines: { section: string; label: string; text: string; ok: boolean | null; files: string[] }[];
    checks: { name: string; ok: boolean; skipped: string | null; output: string }[];
    seed: { users: { role: string; ok: boolean; error: string | null }[] } | null;
    smoke: {
      hits: { path: string; role: string | null; ok: boolean; problem: string | null }[];
    } | null;
    tryThese: { label: string; path: string; role: string | null }[];
    leftForYou: string[];
    checksWaiting?: string | null;
    roles: string[];
    error: string | null;
    turns: number;
    turnStatus: string | null;
  } | null;
}

function studio(): RunningStudio {
  if (running === null) throw new Error("no studio");
  return running;
}

async function post(path: string, body: unknown = {}): Promise<Response> {
  if (running === null) throw new Error("no studio");
  return running.get(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function buildState(): Promise<BuildBody["build"]> {
  if (running === null) throw new Error("no studio");
  return ((await (await running.get("/api/build")).json()) as BuildBody).build;
}

async function waitFor(
  phase: string,
  timeoutMs = 150_000,
): Promise<NonNullable<BuildBody["build"]>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await buildState();
    if (state !== null && state.phase === phase) return state;
    if (state?.phase === "failed") throw new Error(`build failed: ${state.error}`);
    if (Date.now() > deadline)
      throw new Error(`no ${phase}: ${JSON.stringify(state).slice(0, 2000)}`);
    await Bun.sleep(200);
  }
}

async function planAndBuild(
  dir: string,
  env: Record<string, string> = {},
  log?: string,
): Promise<void> {
  running = await startStudio(dir, [], studioEnv(env, log));
  expect(
    (await post("/api/plan/start", { description: "A todo list for a small team." })).status,
  ).toBe(200);
  for (let i = 0; i < 200; i++) {
    const plan = (await (await running.get("/api/plan")).json()) as { plan: { status: string } };
    if (plan.plan.status === "planned") break;
    await Bun.sleep(50);
  }
  // Plain CSS: the linked node_modules has no Tailwind.
  expect((await post("/api/plan/setting", { id: "look.ui", value: "plain" })).status).toBe(200);
  const answer = (await (await post("/api/plan/build")).json()) as {
    ok: boolean;
    ready: boolean;
    error?: string;
  };
  expect(answer).toMatchObject({ ok: true, ready: true });
}

async function signInAs(devUrl: string, role: string | null): Promise<string> {
  const answer = (await (await post("/api/build/sign-in", { role })).json()) as {
    ok: boolean;
    ticket: string;
  };
  expect(answer.ok).toBe(true);
  const res = await fetch(`${devUrl}${SIGN_IN_PATH}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: running?.origin ?? "",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ ticket: answer.ticket, next: "/team" }).toString(),
  });
  expect(res.status).toBe(303);
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

describe("fast studio: Build it", () => {
  it("scaffolds, branches, builds with Claude, checks it all itself, signs in as each role, and keeps it", async () => {
    const dir = temp("fast-build-app-");
    linkAppModules(dir, REPO);
    await planAndBuild(dir);
    const state = await waitFor("review");

    // The base app, committed as New Fast app on main; the build on its own branch.
    expect(existsSync(join(dir, "package.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name).toBe("team-todos");
    expect(readFileSync(join(dir, "fast.config.ts"), "utf8")).toContain('"Team Todos"');
    expect(git(dir, ["log", "--format=%s", "main"]).split("\n").at(-1)).toBe("New Fast app");
    expect(state.branch?.base).toBe("main");
    expect(git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe(state.branch?.branch ?? "");
    expect(state.error).toBeNull();
    expect(state.turnStatus).toBe("done");
    expect(git(dir, ["log", "-1", "--format=%s"])).toBe('fast studio: build "Build Team Todos"');

    // Each step under its section, labelled Fast tool or Claude.
    const line = (text: string) => state.lines.find((l) => l.text.includes(text));
    expect(line("create_entity todo")).toMatchObject({
      section: "data",
      label: "Fast tool",
      ok: true,
    });
    expect(line("create_entity todo")?.files).toContain("server/todos.server.ts");
    expect(line("add_route /team")).toMatchObject({ section: "pages", label: "Fast tool" });
    expect(line("server/session.ts")).toMatchObject({ section: "auth", label: "Claude" });
    expect(line("tests/session.test.ts")).toMatchObject({ section: "checks", label: "Claude" });
    expect(line("users: email, name, role")).toMatchObject({
      section: "data",
      label: "Fast tool",
      ok: true,
    });

    // Studio's own runs: check, build and the app's tests pass.
    expect(state.checks.map((c) => [c.name, c.ok, c.skipped])).toEqual([
      ["check", true, null],
      ["build", true, null],
      ["test", true, null],
    ]);
    // Claude's two tests and Studio's three sign-in tests, which prove the cookie is refused.
    expect(state.checks.find((c) => c.name === "test")?.output).toContain("5 pass");
    expect(state.checks.find((c) => c.name === "test")?.output).toContain(
      "production refuses a forged Cookie: user=admin@x",
    );
    expect(readFileSync(join(dir, "server/sign-in.ts"), "utf8")).toContain("@fast/session");
    expect(state.roles).toEqual(["owner", "member"]);
    expect(state.seed?.users.map((u) => [u.role, u.ok])).toEqual([
      ["owner", true],
      ["member", true],
    ]);
    const bad = state.smoke?.hits.filter((h) => !h.ok) ?? [];
    expect(bad).toEqual([]);
    expect(state.smoke?.hits.some((h) => h.path === "/team" && h.role === "owner")).toBe(true);
    expect(state.tryThese).toContainEqual({
      label: "Review the team as owner",
      path: "/team",
      role: "owner",
    });
    expect(state.leftForYou.join("\n")).toContain("Due dates are not built yet");
    expect(state.leftForYou.join("\n")).toContain("Do todos have due dates?");

    // Viewing as: the dev server takes Studio's ticket and the app sees that role.
    const status = await studio().status();
    const devUrl = status.devServer.url as string;
    const owner = await signInAs(devUrl, "owner");
    expect(owner).toBe("user=owner%40studio.invalid");
    const asOwner = await (await fetch(`${devUrl}/team`, { headers: { cookie: owner } })).text();
    expect(asOwner).toContain("Every todo of the team");
    const member = await signInAs(devUrl, "member");
    const asMember = await (await fetch(`${devUrl}/team`, { headers: { cookie: member } })).text();
    expect(asMember).toContain("Only the owner sees the team");
    expect((await post("/api/build/sign-in", { role: "root" })).status).toBe(400);
    // A ticket from any other key is refused by the dev server.
    const forged = await fetch(`${devUrl}${SIGN_IN_PATH}`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: studio().origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ticket: mintTicket("x".repeat(43), "owner") }).toString(),
    });
    expect(forged.status).toBe(403);

    // See the diff: every file, with who wrote it.
    const diff = (await (await studio().get("/api/build/diff")).json()) as {
      files: { path: string; by: string; added: number }[];
    };
    const by = Object.fromEntries(diff.files.map((f) => [f.path, f.by]));
    expect(by["server/todos.server.ts"]).toBe("fast");
    expect(by["server/session.ts"]).toBe("claude");
    // add_route wrote it, then Claude rewrote it.
    expect(by["routes/team/index.tsx"]).toBe("fast-edited");
    const patch = (await (
      await studio().get("/api/build/patch?path=server/session.ts")
    ).json()) as { patch: string };
    expect(patch.patch).toContain("+export function signedIn");
    expect((await studio().get("/api/build/patch?path=../../etc/passwd")).status).toBe(404);

    // Keep: a fast-forward of main, back on main, the branch gone.
    const branch = state.branch?.branch as string;
    const kept = (await (await post("/api/build/keep")).json()) as { ok: boolean; how: string };
    expect(kept).toMatchObject({ ok: true, how: "fast-forward" });
    expect(git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(git(dir, ["branch", "--list", branch])).toBe("");
    expect(existsSync(join(dir, "routes/team/index.tsx"))).toBe(true);
    expect(await buildState()).toBeNull();

    // History lists it: Studio's commits, the new app first.
    const history = (await (await studio().get("/api/history")).json()) as {
      entries: { subject: string; by: string }[];
    };
    expect(history.entries.at(-1)).toMatchObject({ subject: "New Fast app", by: "studio" });
    expect(history.entries.some((e) => e.subject.startsWith("fast studio: build"))).toBe(true);
  }, 240_000);

  it("ask for changes continues on the same branch with the same Claude session; discard drops it all", async () => {
    const dir = temp("fast-build-app-");
    linkAppModules(dir, REPO);
    await planAndBuild(dir);
    const first = await waitFor("review");
    const branch = first.branch?.branch as string;
    const mainBefore = git(dir, ["rev-parse", "main"]);

    expect((await post("/api/build/changes")).status).toBe(200);
    expect((await buildState())?.phase).toBe("changes");
    const plan = (await (await studio().get("/api/plan")).json()) as { plan: { status: string } };
    expect(plan.plan.status).toBe("planned");
    expect(git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe(branch);

    const again = (await (await post("/api/plan/build")).json()) as { ok: boolean };
    expect(again.ok).toBe(true);
    const second = await waitFor("review");
    expect(second.turns).toBe(2);
    expect(second.branch?.branch).toBe(branch);
    // The second turn resumed the first one's Claude session.
    const threads = (await (await studio().get("/api/threads")).json()) as {
      threads: { turns: number }[];
    };
    expect(threads.threads).toHaveLength(1);
    expect(threads.threads[0]?.turns).toBe(2);

    expect((await post("/api/build/discard")).status).toBe(200);
    expect(git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(git(dir, ["rev-parse", "main"])).toBe(mainBefore);
    expect(git(dir, ["branch", "--list", "studio/*"])).toBe("");
    expect(existsSync(join(dir, "routes/team/index.tsx"))).toBe(false);
    expect(existsSync(join(dir, "package.json"))).toBe(true);
  }, 300_000);

  it("no sandbox for the checks: nothing runs until the person says to run them without one", async () => {
    const dir = temp("fast-build-app-");
    linkAppModules(dir, REPO);
    await planAndBuild(dir, { FAST_STUDIO_CHECK_SANDBOX: "off" });
    const held = await waitFor("review");
    expect(held.checksWaiting).toContain("FAST_STUDIO_CHECK_SANDBOX");
    expect(held.checks).toEqual([]);
    expect(held.lines.some((l) => l.text.startsWith("Checks not run"))).toBe(true);
    expect(held.leftForYou.join("\n")).toContain("did not run the checks");
    // A value from the app's .env that a check prints: the build screen and build.json hide it.
    const secret = "fast types && tsc --noEmit";
    writeFileSync(join(dir, ".env"), `PROBE_VALUE="${secret}"\n`);
    expect((await post("/api/build/run-checks")).status).toBe(200);
    const deadline = Date.now() + 150_000;
    let ran = await buildState();
    while ((ran?.checks.length ?? 0) === 0 || ran?.phase !== "review") {
      if (Date.now() > deadline) throw new Error(JSON.stringify(ran).slice(0, 1000));
      await Bun.sleep(200);
      ran = await buildState();
    }
    expect(ran.checksWaiting ?? null).toBeNull();
    expect(ran.checks.map((c) => c.name)).toEqual(["check", "build", "test"]);
    const typeCheck = ran.checks.find((c) => c.name === "check");
    expect(typeCheck?.ok, typeCheck?.output).toBe(true);
    expect(JSON.stringify(ran)).not.toContain(secret);
    expect(JSON.stringify(ran)).toContain("[redacted]");
    expect(readFileSync(buildFile(dir), "utf8")).not.toContain(secret);
    expect((await post("/api/build/run-checks")).status).toBe(409);
  }, 300_000);

  // -------------------------------------------------------------------------
  // PRD-154 step 5: the base `bun create fast --studio` wrote, and Settings' re-describe
  // -------------------------------------------------------------------------

  it("the base bun create fast --studio wrote shows onboarding and is written again with the plan's choices", async () => {
    const dir = temp("fast-build-base-");
    await scaffoldStudioApp({ targetDir: dir, name: "my-app", ...STUDIO_BASE, release: null });
    linkAppModules(dir, REPO);
    await initRepoWithCommit(dir, STUDIO_BASE_COMMIT);
    expect(existsSync(join(dir, "routes", "global.css"))).toBe(true);

    running = await startStudio(dir, [], studioEnv());
    const status = (await (await studio().get("/api/status")).json()) as {
      app: { fresh: boolean; state: string };
    };
    expect(status.app).toMatchObject({ fresh: true, state: "ready" });
    const page = await (await studio().get("/")).text();
    expect(page).toContain('data-app-state="no-app"');
    await running.stop();
    running = null;

    await planAndBuild(dir);
    await waitFor("review");
    // The base, written again with the plan's choices (plain CSS), then the build on a branch.
    expect(git(dir, ["log", "--format=%s", "main"]).split("\n")).toEqual([
      "New Fast app",
      STUDIO_BASE_COMMIT,
    ]);
    expect(existsSync(join(dir, "routes", "global.css"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name).toBe("team-todos");
    const after = (await (await studio().get("/api/status")).json()) as { app: { fresh: boolean } };
    expect(after.app.fresh).toBe(false);
  }, 300_000);

  it("Settings: a re-describe after keep builds only the new part on a new branch", async () => {
    const dir = temp("fast-build-app-");
    linkAppModules(dir, REPO);
    const log = join(temp("fast-build-log-"), "claude.log");
    await planAndBuild(dir, {}, log);
    await waitFor("review");
    expect((await post("/api/build/keep")).status).toBe(200);
    const mainBefore = git(dir, ["rev-parse", "main"]);

    expect(
      (await post("/api/settings/propose", { text: "We now also want comments on todos." })).status,
    ).toBe(200);
    const deadline = Date.now() + 30_000;
    let settings: {
      status: string;
      proposal: { plan: { entities: { name: string }[] }; skipped: string[] } | null;
    };
    for (;;) {
      const body = (await (await studio().get("/api/settings")).json()) as {
        settings: typeof settings;
      };
      settings = body.settings;
      if (settings.status === "proposed" || Date.now() > deadline) break;
      await Bun.sleep(100);
    }
    expect(settings.status).toBe("proposed");
    expect(settings.proposal?.plan.entities.map((e) => e.name)).toEqual(["Comment"]);
    expect(settings.proposal?.skipped).toContain("entity Todo");
    // Studio reads the app it built: the plan's /team is not proposed again.
    expect(readFileSync(log, "utf8")).toContain("This is a re-describe planning turn.");

    expect((await post("/api/settings/plan")).status).toBe(200);
    // Start over would forget the plan the proposal is in.
    expect((await post("/api/plan/reset")).status).toBe(409);
    const answer = (await (await post("/api/plan/build")).json()) as { ok: boolean };
    expect(answer.ok).toBe(true);
    const built = await waitFor("review");
    expect(built.branch?.base).toBe("main");
    const prompts = readFileSync(log, "utf8").trim().split("\n");
    const last = JSON.parse(prompts.at(-1) ?? "{}") as { stdin: string; argv: string[] };
    expect(last.stdin).toContain("Build only this new part");
    expect(last.stdin).toContain('"Comment"');
    expect(last.argv.join(" ")).toContain("adds to an app that already exists");
    // Nothing reached main yet, and the addition is kept.
    expect(git(dir, ["rev-parse", "main"])).toBe(mainBefore);
    const final = (await (await studio().get("/api/settings")).json()) as {
      settings: { additions: { text: string }[]; extending: unknown };
    };
    expect(final.settings.additions.map((a) => a.text)).toEqual([
      "We now also want comments on todos.",
    ]);
    expect(final.settings.extending).toBeNull();
  }, 400_000);
});
