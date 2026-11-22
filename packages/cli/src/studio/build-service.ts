// PRD-154 step 4 (FR3, FR4, FR8): Build it. From a validated plan, Studio scaffolds the base app
// with create-fast's generators when the folder has none and commits it as "New Fast app", makes
// a build branch from a checkpoint, runs one Claude build turn there with the step 2 bridge and
// its locked-down permissions, then runs the app's check, build and tests itself, seeds a dev
// user per role in the dev database and smoke-tests every route on the running dev server. The
// person tries the app as each role, then keeps it (a merge), discards it, or asks for changes
// (back to the plan, the branch still checked out, the next turn continuing on it). The whole
// state lives in Studio's state folder (build.json), so a refresh or a restart shows the same build.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type * as Releases from "../../../create-fast/releases";
import type * as Scaffold from "../../../create-fast/scaffold";
import {
  checkEnv,
  type CheckRun,
  concretePath,
  DEFAULT_CHECK_TIMEOUT_MS,
  runChecks,
  runCommand,
  runMigrations,
  seedDevDatabase,
  type SeedResult,
  type SmokeResult,
  type SmokeRoute,
  smokeRoutes,
  testCounts,
} from "./build-checks";
import {
  type BuildBranch,
  buildDiff,
  commitBuild,
  type DiffFile,
  discardBuild,
  filePatch,
  keepBuild,
  startBuildBranch,
} from "./build-git";
import {
  BUILD_SYSTEM_PROMPT,
  changeBuildPrompt,
  EXTEND_SYSTEM_PROMPT,
  extendBuildPrompt,
  type Extension,
  firstBuildPrompt,
} from "./build-prompt";
import { type BuildSpec, buildSpecOf, plannedLeftovers } from "./build-spec";
import { type CheckSandbox, checkSandbox, noSandbox } from "./check-sandbox";
import { commitAll, gitInfo, initRepo } from "./checkpoint";
import { STUDIO_BASH_COMMANDS } from "./claude-argv";
import type { Answer, ClaudeService } from "./claude-service";
import type { BridgeEvent } from "./claude-stream";
import { mintTicket } from "./dev-users";
import { clearStudioBase, isStudioBase } from "./fresh-app";
import type { McpTool } from "./mcp";
import { createValueRedactor, envFileValues, redactInPlace } from "./redact";
import { signInFiles } from "./sign-in-scaffold";
import { statePath, writeStateFile } from "./state-dir";
import type { Turn } from "./threads";
import type { PlanDoc } from "./ui/onboarding/plan";

/** The build's state, in Studio's state folder outside the app. */
export function buildFile(root: string): string {
  return statePath(root, "build.json");
}
const CREATE_FAST_DIRS = [
  resolve(import.meta.dir, "..", "..", "..", "create-fast"),
  resolve(import.meta.dir, "..", "..", "..", "..", "create-fast"),
];
const DEFAULT_BUILD_TIMEOUT_MS = 45 * 60_000;
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const DEV_WAIT_MS = 60_000;
const PUBLISH_EVERY_MS = 150;
const LINES_MAX = 400;
const LEFT_MAX = 20;

export type BuildPhase = "scaffolding" | "building" | "checking" | "review" | "changes" | "failed";
export type SectionId = "config" | "data" | "auth" | "domain" | "pages" | "checks";

export interface BuildLine {
  id: string;
  section: SectionId;
  /** Fast tool: a generator wrote it. Claude: Claude did. Studio: Studio ran it. */
  label: "Fast tool" | "Claude" | "Studio";
  text: string;
  /** null while it runs. */
  ok: boolean | null;
  files: string[];
}

export interface TryThis {
  label: string;
  path: string;
  role: string | null;
}

export interface BuildState {
  version: 1;
  id: string;
  phase: BuildPhase;
  appName: string;
  branch: BuildBranch | null;
  /** The app was scaffolded by this build, so the branch starts at "New Fast app". */
  scaffolded: boolean;
  startedAt: string;
  updatedAt: string;
  /** The Claude thread every turn of this build runs in, so a later turn resumes it. */
  threadId: string | null;
  turns: number;
  turnStatus: Turn["status"] | null;
  lines: BuildLine[];
  migrate: CheckRun | null;
  checks: CheckRun[];
  seed: SeedResult | null;
  smoke: SmokeResult | null;
  roles: string[];
  tryThese: TryThis[];
  leftForYou: string[];
  /** Claude's closing words. */
  summary: string | null;
  costUsd: number | null;
  durationMs: number | null;
  denied: { tool: string; detail: string | null }[];
  error: string | null;
  /** When the person asked for changes, so the next turn hears what they said since. */
  changesAt?: string | null;
  /**
   * Set when there is no sandbox to run the checks in: why, until the person says to run them
   * without one. Claude wrote the code they would run.
   */
  checksWaiting?: string | null;
}

export interface BuildServiceOptions {
  root: string;
  claude: ClaudeService;
  tools: readonly McpTool[];
  broadcast(message: Record<string, unknown>): void;
  /** Holds the dev server off while the app is scaffolded and installed. */
  holdDev(hold: boolean): void;
  devUrl(): string | null;
  /** Writes the session's mcp.json, which a turn needs, once the app exists. */
  ensureSession(): void;
  signInKey: string;
  /** Puts the plan back in the conversation, for "Ask for changes". */
  reopenPlan(): void;
  /** FAST_STUDIO_BUILD_TIMEOUT_MS, or 45 minutes. */
  turnTimeoutMs?: number;
  checkTimeoutMs?: number;
}

export interface BuildService {
  state(): BuildState | null;
  /** `extend`: Project settings' re-describe, built on the app as it is (PRD-154 step 5). */
  start(doc: PlanDoc, request?: string | null, extend?: Extension | null): Promise<Answer<object>>;
  stop(): boolean;
  keep(): Promise<Answer<{ how: string; sha: string }>>;
  discard(): Promise<Answer<object>>;
  askForChanges(): Answer<object>;
  /** Back from the plan to the build, without changes. */
  back(): Answer<object>;
  diff(): Promise<Answer<{ files: DiffFile[] }>>;
  patch(path: string): Promise<Answer<{ patch: string }>>;
  /** A one-time ticket the frame posts to the dev server's sign-in path (ui/sign-in-path.ts). */
  signIn(role: string | null): Answer<{ ticket: string }>;
  /** Runs the checks a missing sandbox held back, without one, as the person asked. */
  runChecksUnsandboxed(): Answer<object>;
  /** True while a build step runs, so History and other writers wait. */
  busy(): boolean;
  settled(): Promise<void>;
}

function fail(status: number, error: string): { ok: false; status: number; error: string } {
  return { ok: false, status, error };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

const RUNNING: readonly BuildPhase[] = ["scaffolding", "building", "checking"];

const BUILD_BRANCH = /^studio\/build-[0-9a-f]{6,12}$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

/** A branch name git itself accepts, read without a repository or any config. */
function isBranchName(name: unknown): boolean {
  if (typeof name !== "string" || name === "" || name.startsWith("-") || name.length > 200) {
    return false;
  }
  const run = Bun.spawnSync(["git", "check-ref-format", "--branch", name], {
    env: { PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    stdout: "ignore",
    stderr: "ignore",
  });
  return run.exitCode === 0;
}

/** The build's branch as Studio writes it: its own name, a real base branch, a full sha. */
export function validBuildBranch(value: unknown): value is BuildBranch {
  if (typeof value !== "object" || value === null) return false;
  const b = value as Partial<Record<keyof BuildBranch, unknown>>;
  return (
    typeof b.branch === "string" &&
    BUILD_BRANCH.test(b.branch) &&
    typeof b.baseSha === "string" &&
    FULL_SHA.test(b.baseSha) &&
    isBranchName(b.base) &&
    !String(b.base).startsWith("studio/build-")
  );
}

export function loadBuild(root: string): BuildState | null {
  let state: BuildState;
  try {
    state = JSON.parse(readFileSync(buildFile(root), "utf8")) as BuildState;
  } catch {
    return null;
  }
  if (state === null || typeof state !== "object" || state.version !== 1) return null;
  // Its branch names reach git: a file that is not one Studio wrote is dropped whole.
  if (state.branch !== null && !validBuildBranch(state.branch)) return null;
  if (RUNNING.includes(state.phase)) {
    state.phase = state.branch === null ? "failed" : "review";
    state.error = "Studio stopped while it was building. This is what was built until then.";
    for (const line of state.lines) if (line.ok === null) line.ok = false;
  }
  return state;
}

function saveBuild(root: string, state: BuildState | null): void {
  const file = buildFile(root);
  if (state === null) {
    rmSync(file, { force: true });
    return;
  }
  writeStateFile(file, `${JSON.stringify(state, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// Sections: where each step of the build shows on the build screen
// ---------------------------------------------------------------------------

const WRITES = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export function sectionOf(
  tool: string,
  source: "fast" | "claude",
  file: string | null,
  detail: string | null = null,
): SectionId | null {
  if (source === "fast") {
    if (tool === "create_entity") return "data";
    if (tool === "add_auth") return "auth";
    if (tool === "add_seo" || tool === "add_deploy") return "config";
    if (tool === "add_flow") return "domain";
    if (tool === "add_route" || tool === "add_socket") return "pages";
    // Read tools change nothing, so they are not build steps.
    return null;
  }
  // Only the checks a turn may run are build steps; anything else is refused and listed apart.
  if (tool === "Bash") {
    return (STUDIO_BASH_COMMANDS as readonly string[]).includes(detail?.trim() ?? "")
      ? "checks"
      : null;
  }
  if (!WRITES.has(tool) || file === null) return null;
  if (
    /^(fast\.config\.ts|env\.ts|\.env\.example|Dockerfile|\.dockerignore|\.github\/)/.test(file)
  ) {
    return "config";
  }
  if (file.startsWith("tests/") || /\.test\.[jt]sx?$/.test(file)) return "checks";
  if (file.startsWith("db/")) return "data";
  if (
    /(^|\/)(login|logout|signup|sign-in|sign-up|auth|session|payments?|checkout)([./]|$)/.test(file)
  ) {
    return "auth";
  }
  if (/(^|\/)_middleware\.[jt]sx?$/.test(file)) return "auth";
  if (file.startsWith("routes/")) return "pages";
  return "domain";
}

/** The lines after "Left for you:" in Claude's closing words. */
export function claudeLeftovers(text: string): string[] {
  const at = text.search(/left for you:?/i);
  if (at === -1) return [];
  return text
    .slice(at)
    .split("\n")
    .slice(1)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter((line) => line !== "")
    .slice(0, 8)
    .map((line) => (line.length > 300 ? `${line.slice(0, 299)}…` : line));
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2)
      .map((word) => word.replace(/s$/, "")),
  );
}

/** One link per main flow of the plan: the page that fits it best, as the role it names. */
export function tryTheseFor(
  spec: BuildSpec,
  pages: readonly string[],
  firstIds: Record<string, string>,
): TryThis[] {
  const out: TryThis[] = [];
  for (const flow of spec.flows.slice(0, 4)) {
    const text = [flow.name, flow.purpose, ...flow.steps].join(" ");
    const said = words(text);
    const role = spec.auth ? (spec.roles.find((r) => said.has(r.replace(/s$/, ""))) ?? null) : null;
    let best: { path: string; score: number } | null = null;
    for (const pattern of pages) {
      const path = pattern.includes("[") ? concretePath(pattern, firstIds) : pattern;
      if (path === null) continue;
      const planned = spec.routes.find((r) => Object.is(r.path, pattern));
      const theirs = words(`${pattern} ${planned?.purpose ?? ""}`);
      const score = [...said].filter((word) => theirs.has(word)).length;
      if (score > 0 && (best === null || score > best.score)) best = { path, score };
    }
    out.push({
      label: role === null ? flow.name : `${flow.name} as ${role}`,
      path: best?.path ?? "/",
      role,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

export function createBuildService(options: BuildServiceOptions): BuildService {
  const { root } = options;
  const turnTimeoutMs =
    options.turnTimeoutMs ?? envNumber("FAST_STUDIO_BUILD_TIMEOUT_MS", DEFAULT_BUILD_TIMEOUT_MS);
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  let state: BuildState | null = loadBuild(root);
  let task: Promise<void> = Promise.resolve();
  let running = false;
  let pending: ReturnType<typeof setTimeout> | null = null;

  // The app's .env values, out of everything the build screen shows and build.json keeps: a
  // check's output, a seed error or Claude's summary can hold one. Read again for each round.
  let redact = createValueRedactor(envFileValues(root));
  function rereadSecrets(): void {
    redact = createValueRedactor(envFileValues(root));
  }

  function flush(): void {
    if (pending !== null) clearTimeout(pending);
    pending = null;
    if (state !== null) {
      state.updatedAt = new Date().toISOString();
      redactInPlace(state, redact);
    }
    saveBuild(root, state);
    options.broadcast({ type: "build", build: state });
  }

  function publish(now = false): void {
    if (now) {
      flush();
      return;
    }
    if (pending === null) pending = setTimeout(flush, PUBLISH_EVERY_MS);
  }

  function addLine(line: Omit<BuildLine, "id">): BuildLine {
    const entry = { id: randomBytes(4).toString("hex"), ...line };
    if (state !== null && state.lines.length < LINES_MAX) state.lines.push(entry);
    publish();
    return entry;
  }

  async function studioStep<T>(
    section: SectionId,
    label: BuildLine["label"],
    text: string,
    run: () => Promise<{ value: T; files?: string[] }>,
  ): Promise<T> {
    const line = addLine({ section, label, text, ok: null, files: [] });
    try {
      const { value, files } = await run();
      line.ok = true;
      line.files = files ?? [];
      publish();
      return value;
    } catch (error) {
      line.ok = false;
      publish(true);
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Scaffold: the base app, with create-fast's own functions
  // -------------------------------------------------------------------------

  async function createFast(): Promise<{
    scaffold: typeof Scaffold;
    releases: typeof Releases;
    version: string;
  }> {
    const dir = CREATE_FAST_DIRS.find((candidate) => existsSync(join(candidate, "scaffold.ts")));
    if (dir === undefined) throw new Error("create-fast is not installed beside @fast/cli.");
    const scaffold = (await import(join(dir, "scaffold.ts"))) as typeof Scaffold;
    const releases = (await import(join(dir, "releases.ts"))) as typeof Releases;
    const version = (
      JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }
    ).version;
    return { scaffold, releases, version };
  }

  function callTool(
    name: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const tool = options.tools.find((t) => Object.is(t.name, name));
    if (tool === undefined) throw new Error(`Studio has no ${name} tool.`);
    return tool.run(input);
  }

  function writtenFiles(result: Record<string, unknown>): string[] {
    const files = Array.isArray(result.files) ? result.files : [];
    return files.flatMap((f) =>
      typeof f === "object" && f !== null && typeof (f as { path?: unknown }).path === "string"
        ? [(f as { path: string }).path]
        : [],
    );
  }

  async function scaffoldApp(spec: BuildSpec): Promise<void> {
    const { scaffold, releases, version } = await createFast();
    const monorepo = releases.findMonorepoRoot(CREATE_FAST_DIRS[0] as string);
    const inRepo =
      monorepo !== null &&
      releases.isInside(root, monorepo) &&
      releases.isWorkspaceMember(root, monorepo);
    const release = inRepo ? null : releases.readRelease(releases.fastHome(), version);
    if (!inRepo && release === null) {
      throw new Error(
        `No local Fast release v${version} to install the app from. Make one in the Fast repo first: bun run release minor`,
      );
    }
    await studioStep(
      "config",
      "Fast tool",
      "Base app: config, env, layout and security defaults",
      async () => {
        // The same base `bun create fast --studio` writes, with the check every build step runs.
        await scaffold.scaffoldStudioApp({
          targetDir: root,
          name: spec.packageName,
          title: spec.appName,
          useTailwind: spec.tailwind,
          useDb: false,
          useAuth: spec.auth,
          useSeo: spec.seo,
          useDeploy: spec.deploy,
          release,
        });
        const files = [
          "package.json",
          "fast.config.ts",
          "env.ts",
          "routes/_layout.tsx",
          "routes/index.tsx",
        ];
        if (spec.seo) files.push("public/og.png");
        if (spec.deploy) files.push("Dockerfile", ".github/workflows/ci.yml");
        return { value: undefined, files };
      },
    );
    if (spec.auth) {
      await studioStep("auth", "Fast tool", "Sign-in pages and a guarded area", async () => ({
        value: undefined,
        files: ["routes/login.tsx", "routes/logout.ts", "routes/admin/_middleware.ts"],
      }));
      await studioStep(
        "auth",
        "Studio",
        "Dev sign-in by email, refused outside Studio's dev server until @fast/session",
        async () => {
          const files = signInFiles();
          for (const [rel, text] of Object.entries(files)) {
            mkdirSync(dirname(join(root, rel)), { recursive: true });
            writeFileSync(join(root, rel), text);
          }
          return { value: undefined, files: Object.keys(files) };
        },
      );
    }
    if (process.env.FAST_STUDIO_SKIP_INSTALL === "1" && existsSync(join(root, "node_modules"))) {
      addLine({
        section: "config",
        label: "Studio",
        text: "Packages already installed",
        ok: true,
        files: [],
      });
    } else {
      await studioStep("config", "Studio", "bun install", async () => {
        const result = await runCommand(root, ["bun", "install"], {
          timeoutMs: INSTALL_TIMEOUT_MS,
          env: { ...checkEnv(), CI: "1" },
        });
        if (!result.ok) {
          throw new Error(
            `bun install ${result.timedOut ? "timed out" : "failed"}: ${result.output.slice(-800)}`,
          );
        }
        return { value: undefined, files: ["bun.lock"] };
      });
    }
    if (spec.auth) {
      await studioStep("data", "Fast tool", "users: email, name, role", async () => {
        const plan = spec.entities.find((e) => e.name === "User");
        const extra = (plan?.fields ?? [])
          .filter((f) => !["email", "name", "role"].includes(f.name))
          .map((f) => ({
            name: f.name.replace(/([A-Z])/g, "_$1").toLowerCase(),
            type: f.type === "date" ? "timestamp" : f.type,
          }));
        // The plan's roles are the fixed set the users table allows.
        const role =
          spec.roles.length > 0
            ? { name: "role", type: "enum", values: spec.roles, required: true }
            : { name: "role", type: "text", required: true };
        const result = await callTool("create_entity", {
          name: "user",
          fields: [
            { name: "email", type: "text", required: true, unique: true },
            { name: "name", type: "text" },
            role,
            ...extra,
          ],
        });
        return { value: undefined, files: writtenFiles(result) };
      });
    }
    await studioStep("config", "Studio", 'git: "New Fast app"', async () => {
      if ((await gitInfo(root)).repo) await commitAll(root, "New Fast app", {});
      else await initRepo(root, { subject: "New Fast app", branch: "main" });
      return { value: undefined };
    });
  }

  // -------------------------------------------------------------------------
  // The turn, and what Studio runs after it
  // -------------------------------------------------------------------------

  const openLines = new Map<string, BuildLine>();

  function onEvent(event: BridgeEvent): void {
    if (state === null) return;
    if (event.type === "tool") {
      const section = sectionOf(event.tool, event.source, event.file, event.detail);
      if (section === null) return;
      const line = addLine({
        section,
        label: event.label,
        text:
          event.source === "fast"
            ? `${event.tool} ${event.detail ?? ""}`.trim()
            : (event.detail ?? event.tool),
        ok: null,
        files:
          event.source === "claude" && event.file !== null && event.tool !== "Bash"
            ? [event.file]
            : [],
      });
      openLines.set(event.id, line);
    } else if (event.type === "tool-result") {
      const line = openLines.get(event.id);
      if (line === undefined) return;
      line.ok = event.ok;
      if (event.files.length > 0) line.files = event.files;
      openLines.delete(event.id);
      publish();
    } else if (event.type === "result") {
      state.summary = event.text.slice(0, 4_000) || null;
      state.costUsd = event.costUsd;
      state.durationMs = event.durationMs;
      state.denied = event.denied.slice(0, 30);
      publish();
    }
  }

  async function runTurn(spec: BuildSpec, prompt: string, systemPrompt: string): Promise<Turn> {
    options.ensureSession();
    return new Promise<Turn>((resolveTurn, rejectTurn) => {
      void options.claude
        .send(
          { threadId: state?.threadId ?? null, prompt, context: null },
          {
            systemPrompt,
            timeoutMs: turnTimeoutMs,
            title: `Build ${spec.appName}`,
            onEvent,
            onDone: resolveTurn,
          },
        )
        .then((answer) => {
          if (!answer.ok) {
            rejectTurn(new Error(answer.error));
            return;
          }
          if (state !== null) {
            state.threadId = answer.threadId;
            state.turnStatus = "running";
            publish(true);
          }
        }, rejectTurn);
    });
  }

  async function waitForDev(): Promise<string | null> {
    const deadline = Date.now() + DEV_WAIT_MS;
    for (;;) {
      const url = options.devUrl();
      if (url !== null) {
        try {
          await fetch(url, { signal: AbortSignal.timeout(5_000) });
          return url;
        } catch {
          // Not answering yet.
        }
      }
      if (Date.now() > deadline) return null;
      await Bun.sleep(250);
    }
  }

  async function smokeList(): Promise<SmokeRoute[]> {
    const listed = (await callTool("list_routes", {})) as {
      routes?: { path: string; kind: string; methods: string[] }[];
    };
    const routes = listed.routes ?? [];
    const pages = new Set(routes.filter((r) => r.kind === "page").map((r) => r.path));
    const out: SmokeRoute[] = [];
    for (const route of routes) {
      if (route.kind === "page") out.push({ pattern: route.path, kind: "page" });
      else if (route.kind === "api" && route.methods.includes("GET") && !pages.has(route.path)) {
        out.push({ pattern: route.path, kind: "api" });
      }
    }
    return out;
  }

  function leftovers(spec: BuildSpec, current: BuildState): string[] {
    const left = [...plannedLeftovers(spec), ...claudeLeftovers(current.summary ?? "")];
    if (current.migrate !== null && !current.migrate.ok && current.migrate.skipped === null) {
      left.push(`Migrations failed: ${firstError(current.migrate.output)}`);
    }
    for (const run of current.checks) {
      if (run.ok || run.skipped !== null) continue;
      left.push(
        `\`${run.command}\` ${run.timedOut ? "timed out" : "fails"}: ${firstError(run.output)}`,
      );
    }
    for (const user of current.seed?.users ?? []) {
      if (!user.ok)
        left.push(`The ${user.role} dev user could not be seeded: ${user.error ?? "unknown"}`);
    }
    if (
      current.seed?.error !== null &&
      current.seed?.error !== undefined &&
      current.roles.length > 0
    ) {
      left.push(`Dev users: ${current.seed.error}`);
    }
    for (const hit of current.smoke?.hits ?? []) {
      if (!hit.ok) left.push(`${hit.path} as ${hit.role ?? "everyone"}: ${hit.problem}`);
    }
    if (current.checksWaiting !== null && current.checksWaiting !== undefined) {
      left.push(
        `Studio did not run the checks: no sandbox here (${current.checksWaiting}). Run them without one from the build screen, or install the sandbox.`,
      );
    }
    if (current.turnStatus === "stopped")
      left.push("The build was stopped before Claude finished.");
    if (current.turnStatus === "error") left.push("Claude's build turn ended with an error.");
    return [...new Set(left)].slice(0, LEFT_MAX);
  }

  // The spec of the last turn, for checks run later on the person's word; gone after a restart.
  let lastSpec: BuildSpec | null = null;

  async function afterTurn(spec: BuildSpec, turn: Turn): Promise<void> {
    if (state === null) return;
    lastSpec = spec;
    state.turnStatus = turn.status;
    state.turns += 1;
    for (const line of state.lines) if (line.ok === null) line.ok = false;
    try {
      await commitBuild(root, `Build ${spec.appName}`);
    } catch (error) {
      state.error = `The build's changes could not be committed: ${messageOf(error)}`;
    }
    const sandbox = await checkSandbox(root);
    if (sandbox.kind === "none") {
      state.checksWaiting = sandbox.reason ?? "no sandbox";
      addLine({
        section: "checks",
        label: "Studio",
        text: "Checks not run: there is no sandbox to run Claude's code in here",
        ok: false,
        files: [],
      });
      state.leftForYou = leftovers(spec, state);
      state.phase = "review";
      publish(true);
      return;
    }
    try {
      await studioChecks(spec, sandbox);
    } finally {
      sandbox.cleanup();
    }
  }

  async function studioChecks(spec: BuildSpec, sandbox: CheckSandbox): Promise<void> {
    if (state === null) return;
    rereadSecrets();
    state.checksWaiting = null;
    state.phase = "checking";
    publish(true);
    state.migrate = await studioStep("checks", "Studio", "Migrate the dev database", async () => ({
      value: await runMigrations(root, checkTimeoutMs, sandbox),
    }));
    if (spec.auth) {
      state.seed = await studioStep(
        "data",
        "Studio",
        `Dev users: ${spec.roles.join(", ")}`,
        async () => ({
          value: await seedDevDatabase(root, spec.roles, { sandbox }),
        }),
      );
    } else {
      state.seed = await seedDevDatabase(root, [], { sandbox });
    }
    const checksLine = addLine({
      section: "checks",
      label: "Studio",
      text: "check, build and tests",
      ok: null,
      files: [],
    });
    state.checks = await runChecks(root, { timeoutMs: checkTimeoutMs, sandbox });
    const tests = testCounts(state.checks.find((r) => r.name === "test")?.output ?? "");
    checksLine.ok = state.checks.every((r) => r.ok);
    checksLine.text = [
      ...(sandbox.kind === "none" ? ["no sandbox"] : []),
      ...state.checks.map(
        (r) => `${r.name} ${r.skipped !== null ? "skipped" : r.ok ? "passes" : "fails"}`,
      ),
      ...(tests === null
        ? []
        : [`${tests.pass} tests pass${tests.fail > 0 ? `, ${tests.fail} fail` : ""}`]),
    ].join(", ");
    publish();
    const url = await waitForDev();
    if (url === null) {
      addLine({
        section: "checks",
        label: "Studio",
        text: "The dev server did not start, so no route was opened",
        ok: false,
        files: [],
      });
      state.smoke = { hits: [], skipped: [] };
    } else {
      const routes = await smokeList();
      state.smoke = await studioStep(
        "checks",
        "Studio",
        `Open every route as everyone${spec.auth ? " and each role" : ""}`,
        async () => ({
          value: await smokeRoutes(url, routes, {
            roles: spec.auth ? spec.roles : [],
            firstIds: state?.seed?.firstIds ?? {},
          }),
        }),
      );
      const bad = state.smoke.hits.filter((h) => !h.ok).length;
      const line = state.lines.at(-1);
      if (line !== undefined) {
        line.ok = bad === 0;
        line.text = `${line.text}: ${state.smoke.hits.length - bad} of ${state.smoke.hits.length} answered well`;
      }
      state.tryThese = tryTheseFor(
        spec,
        routes.filter((r) => r.kind === "page").map((r) => r.pattern),
        state.seed?.firstIds ?? {},
      );
    }
    state.leftForYou = leftovers(spec, state);
    state.phase = "review";
    publish(true);
  }

  async function run(
    spec: BuildSpec,
    request: string | null,
    extend: Extension | null,
  ): Promise<void> {
    rereadSecrets();
    const continuing = state?.branch !== null && state?.branch !== undefined;
    try {
      if (!continuing) {
        // No app yet, or the untouched base `bun create fast --studio` wrote: write it with the
        // plan's choices. An extension builds on the app as it is.
        const base = extend === null && (await isStudioBase(root));
        if (extend === null && (base || !existsSync(join(root, "package.json")))) {
          options.holdDev(true);
          try {
            if (base) await clearStudioBase(root);
            await scaffoldApp(spec);
            if (state !== null) state.scaffolded = true;
          } finally {
            options.holdDev(false);
          }
        }
        const branch = await studioStep(
          "config",
          "Studio",
          "A branch for this build",
          async () => ({
            value: await startBuildBranch(root, state?.id ?? "000000", `Build ${spec.appName}`),
          }),
        );
        if (state !== null) {
          state.branch = branch;
          const line = state.lines.at(-1);
          if (line !== undefined)
            line.text = `On branch ${branch.branch}, from a checkpoint of ${branch.base}`;
        }
      }
      if (state === null) return;
      state.phase = "building";
      publish(true);
      const prompt = continuing
        ? changeBuildPrompt(spec, request)
        : extend !== null
          ? extendBuildPrompt(spec, extend)
          : firstBuildPrompt(spec);
      const system = extend !== null && !continuing ? EXTEND_SYSTEM_PROMPT : BUILD_SYSTEM_PROMPT;
      const turn = await runTurn(spec, prompt, system);
      await afterTurn(spec, turn);
    } catch (error) {
      if (state !== null) {
        state.phase = state.branch === null ? "failed" : "review";
        state.error = messageOf(error);
        for (const line of state.lines) if (line.ok === null) line.ok = false;
        state.leftForYou = leftovers(spec, state);
        publish(true);
      }
    }
  }

  function newState(spec: BuildSpec): BuildState {
    const now = new Date().toISOString();
    return {
      version: 1,
      id: randomBytes(3).toString("hex"),
      phase: "scaffolding",
      appName: spec.appName,
      branch: null,
      scaffolded: false,
      startedAt: now,
      updatedAt: now,
      threadId: null,
      turns: 0,
      turnStatus: null,
      lines: [],
      migrate: null,
      checks: [],
      seed: null,
      smoke: null,
      roles: spec.auth ? spec.roles : [],
      tryThese: [],
      leftForYou: [],
      summary: null,
      costUsd: null,
      durationMs: null,
      denied: [],
      error: null,
    };
  }

  function busy(): boolean {
    return running || (state !== null && RUNNING.includes(state.phase));
  }

  return {
    state: () => state,
    busy,

    async start(doc, request = null, extend = null): Promise<Answer<object>> {
      if (busy()) return fail(409, "A build is running already.");
      if (state !== null && state.phase !== "changes" && state.phase !== "failed") {
        return fail(409, "Keep or discard the current build first.");
      }
      const result = buildSpecOf(doc, basename(root));
      if (!result.ok) return fail(400, `The plan cannot be built: ${result.errors.join("; ")}`);
      if (options.claude.running() !== null) {
        return fail(409, "Claude is still working on another message.");
      }
      const found = await options.claude.availability(true);
      if (found.state !== "ready") {
        return fail(
          409,
          found.state === "missing"
            ? "Claude Code is not installed."
            : "Claude Code is not signed in.",
        );
      }
      if (busy()) return fail(409, "A build is running already.");
      const spec = result.spec;
      if (state === null || state.phase === "failed" || state.branch === null)
        state = newState(spec);
      else {
        state.phase = "building";
        state.roles = spec.auth ? spec.roles : [];
        state.appName = spec.appName;
        state.error = null;
        state.summary = null;
        state.checks = [];
        state.smoke = null;
        state.leftForYou = [];
        state.lines.push({
          id: randomBytes(4).toString("hex"),
          section: "domain",
          label: "Studio",
          text: "Changes asked for: another turn on the same branch",
          ok: true,
          files: [],
        });
      }
      // What they told Claude in the plan's conversation since asking for changes.
      const since = state.changesAt ?? null;
      const said =
        since === null
          ? []
          : doc.thread.filter((e) => e.role === "user" && e.at > since).map((e) => e.text);
      const asked = request ?? (said.length === 0 ? null : said.join("\n"));
      running = true;
      publish(true);
      task = run(spec, asked, extend).finally(() => {
        running = false;
        publish(true);
      });
      return { ok: true };
    },

    stop(): boolean {
      if (state?.phase !== "building") return false;
      return options.claude.stop();
    },

    async keep(): Promise<Answer<{ how: string; sha: string }>> {
      if (busy()) return fail(409, "Wait for the build to finish.");
      if (state === null || state.branch === null) return fail(409, "There is no build to keep.");
      try {
        const kept = await keepBuild(root, state.branch);
        state = null;
        publish(true);
        return { ok: true, ...kept };
      } catch (error) {
        return fail(409, messageOf(error));
      }
    },

    async discard(): Promise<Answer<object>> {
      if (busy()) return fail(409, "Wait for the build to finish, or stop it.");
      if (state === null) return fail(409, "There is no build to discard.");
      try {
        if (state.branch !== null) await discardBuild(root, state.branch);
        // A build that never got a branch built nothing: back to the plan it came from.
        else options.reopenPlan();
        state = null;
        publish(true);
        return { ok: true };
      } catch (error) {
        return fail(409, messageOf(error));
      }
    },

    askForChanges(): Answer<object> {
      if (busy()) return fail(409, "Wait for the build to finish.");
      if (state === null || state.branch === null) return fail(409, "There is no build to change.");
      state.phase = "changes";
      state.changesAt = new Date().toISOString();
      options.reopenPlan();
      publish(true);
      return { ok: true };
    },

    back(): Answer<object> {
      if (state?.phase !== "changes") return fail(409, "There are no changes being planned.");
      state.phase = "review";
      publish(true);
      return { ok: true };
    },

    async diff(): Promise<Answer<{ files: DiffFile[] }>> {
      if (state?.branch === null || state?.branch === undefined)
        return fail(409, "There is no build.");
      try {
        return {
          ok: true,
          files: await buildDiff(root, state.branch, Date.parse(state.startedAt)),
        };
      } catch (error) {
        return fail(409, messageOf(error));
      }
    },

    async patch(path): Promise<Answer<{ patch: string }>> {
      if (state?.branch === null || state?.branch === undefined)
        return fail(409, "There is no build.");
      try {
        return { ok: true, patch: await filePatch(root, state.branch, path) };
      } catch (error) {
        return fail(404, messageOf(error));
      }
    },

    runChecksUnsandboxed(): Answer<object> {
      if (busy()) return fail(409, "Wait for the build to finish.");
      if (state === null || !state.checksWaiting) return fail(409, "No checks are waiting.");
      const spec = lastSpec;
      if (spec === null) {
        return fail(409, "Studio restarted since this build; ask for changes to run its checks.");
      }
      running = true;
      task = studioChecks(spec, noSandbox(state.checksWaiting))
        .catch((error: unknown) => {
          if (state !== null) state.error = messageOf(error);
        })
        .finally(() => {
          running = false;
          if (state !== null && state.phase === "checking") state.phase = "review";
          publish(true);
        });
      return { ok: true };
    },

    signIn(role): Answer<{ ticket: string }> {
      if (state === null) return fail(409, "There is no build to try.");
      if (role !== null && !state.roles.includes(role))
        return fail(400, "That is not one of the app's roles.");
      return { ok: true, ticket: mintTicket(options.signInKey, role) };
    },

    async settled(): Promise<void> {
      for (;;) {
        const seen = task;
        await seen;
        if (Object.is(seen, task)) return;
      }
    },
  };
}

function firstError(output: string): string {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const error = lines.find((l) => /error|fail|✗|Expected/i.test(l)) ?? lines.at(-1) ?? "no output";
  return error.length > 240 ? `${error.slice(0, 239)}…` : error;
}
