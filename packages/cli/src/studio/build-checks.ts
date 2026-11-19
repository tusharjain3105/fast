// PRD-154 step 4: what Studio itself runs after a build turn, whatever Claude said it ran: the
// app's check, build and tests, its migrations, the plan's dev users in the dev database, and a
// smoke pass over every route on the running dev server. Each command is a child process with a
// minimal environment (no cloud, git or npm credentials, no DATABASE_URL, so only the dev
// database) and a timeout that kills its whole process group. The ones that run the app's code
// run in check-sandbox.ts's sandbox when the caller passes one.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { CheckSandbox } from "./check-sandbox";
import { turnPath } from "./claude-bridge";
import { DEV_USER_COOKIE, devUserEmail } from "./dev-users";

export interface CommandResult {
  ok: boolean;
  code: number | null;
  timedOut: boolean;
  durationMs: number;
  /** The end of what it printed, stdout and stderr together. */
  output: string;
}

export interface CheckRun extends CommandResult {
  name: "check" | "build" | "test" | "migrate";
  command: string;
  /** Why it did not run, when it did not. */
  skipped: string | null;
}

const OUTPUT_KEPT = 6_000;
const PASSED = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR"];
const STOP_GRACE_MS = 2_000;
export const DEFAULT_CHECK_TIMEOUT_MS = 5 * 60_000;

/** The environment Studio runs the app's commands with: enough to run bun, nothing secret. */
export function checkEnv(
  source: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of PASSED) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  env.PATH = turnPath();
  env.NO_COLOR = "1";
  env.FORCE_COLOR = "0";
  env.CI = "1";
  return env;
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // Gone already.
  }
}

/** Runs one command in the app with Studio's environment, killed with its children at the timeout. */
export async function runCommand(
  root: string,
  argv: string[],
  o: { timeoutMs: number; env?: Record<string, string>; sandbox?: CheckSandbox },
): Promise<CommandResult> {
  const started = Date.now();
  const wrapped = o.sandbox?.wrap(argv, o.env ?? checkEnv()) ?? { argv, env: o.env ?? checkEnv() };
  const proc = Bun.spawn(wrapped.argv, {
    cwd: root,
    env: wrapped.env,
    detached: true,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let output = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) {
      output = (output + decoder.decode(chunk, { stream: true })).slice(-OUTPUT_KEPT);
    }
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    signalGroup(proc.pid, "SIGTERM");
    setTimeout(() => signalGroup(proc.pid, "SIGKILL"), STOP_GRACE_MS);
  }, o.timeoutMs);
  const code = await proc.exited;
  clearTimeout(timer);
  signalGroup(proc.pid, "SIGKILL");
  await Promise.race([Promise.all([read(proc.stdout), read(proc.stderr)]), Bun.sleep(1_000)]);
  return {
    ok: !timedOut && code === 0,
    code: timedOut ? null : code,
    timedOut,
    durationMs: Date.now() - started,
    output: output.trim(),
  };
}

function scripts(root: string): Record<string, string> {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    return Object.fromEntries(
      Object.entries(pkg.scripts ?? {}).filter(
        (e): e is [string, string] => typeof e[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

const SKIPPED_DIRS = new Set(["node_modules", ".fast", ".git", "dist"]);

function hasTestFiles(dir: string, depth = 0): boolean {
  if (depth > 6) return false;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
      if (hasTestFiles(join(dir, entry.name), depth + 1)) return true;
    } else if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      return true;
    }
  }
  return false;
}

function skipped(name: CheckRun["name"], command: string, why: string): CheckRun {
  return {
    name,
    command,
    skipped: why,
    ok: true,
    code: null,
    timedOut: false,
    durationMs: 0,
    output: "",
  };
}

/** Migrations first, so the dev database has the tables the seed and the pages need. */
export async function runMigrations(
  root: string,
  timeoutMs: number,
  sandbox?: CheckSandbox,
): Promise<CheckRun> {
  const has = scripts(root);
  const command = "bun run db:migrate";
  if (has["db:migrate"] === undefined)
    return skipped("migrate", command, "The app has no database.");
  const result = await runCommand(root, ["bun", "run", "db:migrate"], { timeoutMs, sandbox });
  return { name: "migrate", command, skipped: null, ...result };
}

/** check (or types and tsc), build and tests, one after the other. */
export async function runChecks(
  root: string,
  o: { timeoutMs?: number; sandbox?: CheckSandbox } = {},
): Promise<CheckRun[]> {
  const timeoutMs = o.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const sandbox = o.sandbox;
  const has = scripts(root);
  const runs: CheckRun[] = [];
  if (has.check !== undefined) {
    runs.push({
      name: "check",
      command: "bun run check",
      skipped: null,
      ...(await runCommand(root, ["bun", "run", "check"], { timeoutMs, sandbox })),
    });
  } else {
    // Route types first, as `bun run dev` would have written them.
    const types = await runCommand(root, ["bun", "run", "types"], { timeoutMs, sandbox });
    const tsc = types.ok
      ? await runCommand(root, ["bunx", "--no-install", "tsc", "--noEmit"], { timeoutMs, sandbox })
      : types;
    runs.push({
      name: "check",
      command: "bun run types && bunx tsc --noEmit",
      skipped: null,
      ...tsc,
    });
  }
  if (has.build === undefined) runs.push(skipped("build", "bun run build", "No build script."));
  else {
    runs.push({
      name: "build",
      command: "bun run build",
      skipped: null,
      ...(await runCommand(root, ["bun", "run", "build"], { timeoutMs, sandbox })),
    });
  }
  if (has.test !== undefined) {
    runs.push({
      name: "test",
      command: "bun run test",
      skipped: null,
      ...(await runCommand(root, ["bun", "run", "test"], { timeoutMs, sandbox })),
    });
  } else if (hasTestFiles(root)) {
    runs.push({
      name: "test",
      command: "bun test",
      skipped: null,
      ...(await runCommand(root, ["bun", "test"], { timeoutMs, sandbox })),
    });
  } else {
    runs.push(skipped("test", "bun test", "The app has no tests yet."));
  }
  return runs;
}

/** How many tests passed and failed, from bun test's summary. */
export function testCounts(output: string): { pass: number; fail: number } | null {
  const pass = /(\d+) pass/.exec(output)?.[1];
  const fail = /(\d+) fail/.exec(output)?.[1];
  if (pass === undefined && fail === undefined) return null;
  return { pass: Number(pass ?? 0), fail: Number(fail ?? 0) };
}

// ---------------------------------------------------------------------------
// The dev database: the plan's dev users, and an id per table for the smoke pass
// ---------------------------------------------------------------------------

export interface SeedResult {
  /** One per role: seeded, or why not. */
  users: { role: string; email: string; ok: boolean; error: string | null }[];
  /** The first id in each table, for a dynamic route's [id]. */
  firstIds: Record<string, string>;
  error: string | null;
}

// Runs in a child, in the app, with Studio's environment: it imports the app's db/index.ts (the
// createDb shape Studio's Database panel reads) and writes only to that dev database.
const SEED_SCRIPT = `
const [root, rolesJson] = process.argv.slice(-2);
const out = { users: [], firstIds: {}, error: null };
try {
  const mod = await import(root + "/db/index.ts");
  const raw = mod.default && mod.default._db;
  if (!raw || typeof raw.query !== "function") throw new Error("db/index.ts does not export a createDb() database");
  const tables = raw.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\\\_%' ESCAPE '\\\\'").all().map((r) => r.name);
  const roles = JSON.parse(rolesJson);
  if (roles.length > 0) {
    if (!tables.includes("users")) throw new Error("The app has no users table to seed.");
    const columns = raw.query("PRAGMA table_info(users)").all();
    const columnNames = columns.map((c) => c.name);
    for (const { role, email } of roles) {
      try {
        if (!columnNames.includes("email") || !columnNames.includes("role")) throw new Error("users has no email or role column");
        const existing = raw.query("SELECT id FROM users WHERE email = ?").get(email);
        if (existing) {
          raw.query("UPDATE users SET role = ? WHERE email = ?").run(role, email);
        } else {
          const cols = ["email", "role"];
          const values = [email, role];
          if (columnNames.includes("name")) { cols.push("name"); values.push(role[0].toUpperCase() + role.slice(1) + " (dev)"); }
          const missing = columns.filter((c) => c.notnull && c.dflt_value === null && !c.pk && !cols.includes(c.name));
          if (missing.length > 0) throw new Error("users requires " + missing.map((c) => c.name).join(", ") + ", which Studio cannot fill in");
          raw.query("INSERT INTO users (" + cols.join(", ") + ") VALUES (" + cols.map(() => "?").join(", ") + ")").run(...values);
        }
        out.users.push({ role, email, ok: true, error: null });
      } catch (error) {
        out.users.push({ role, email, ok: false, error: String(error && error.message || error) });
      }
    }
  }
  for (const table of tables) {
    try {
      const row = raw.query('SELECT id FROM "' + table.replaceAll('"', '""') + '" ORDER BY id LIMIT 1').get();
      if (row && row.id !== null && row.id !== undefined) out.firstIds[table] = String(row.id);
    } catch {}
  }
} catch (error) {
  out.error = String(error && error.message || error);
}
console.log("FAST_STUDIO_SEED " + JSON.stringify(out));
process.exit(0);
`;

/** Seeds one dev user per role into the dev database, and reads an id per table. */
export async function seedDevDatabase(
  root: string,
  roles: readonly string[],
  o: { timeoutMs?: number; sandbox?: CheckSandbox } = {},
): Promise<SeedResult> {
  const users = roles.map((role) => ({ role, email: devUserEmail(role) }));
  if (!existsSync(join(root, "db", "index.ts"))) {
    return {
      users: users.map((u) => ({ ...u, ok: false, error: "The app has no database." })),
      firstIds: {},
      error: roles.length === 0 ? null : "The app has no database to seed dev users into.",
    };
  }
  const result = await runCommand(root, ["bun", "-e", SEED_SCRIPT, root, JSON.stringify(users)], {
    timeoutMs: o.timeoutMs ?? 60_000,
    sandbox: o.sandbox,
  });
  const line = result.output.split("\n").find((l) => l.startsWith("FAST_STUDIO_SEED "));
  if (line === undefined) {
    return {
      users: users.map((u) => ({ ...u, ok: false, error: "The seed did not finish." })),
      firstIds: {},
      error: result.timedOut
        ? "Seeding timed out."
        : result.output.slice(-500) || "Seeding failed.",
    };
  }
  return JSON.parse(line.slice("FAST_STUDIO_SEED ".length)) as SeedResult;
}

// ---------------------------------------------------------------------------
// The smoke pass: every route on the running dev server, as everyone and as each role
// ---------------------------------------------------------------------------

export interface SmokeRoute {
  /** The route's pattern, in [id] syntax. */
  pattern: string;
  kind: "page" | "api";
}

export interface SmokeHit {
  path: string;
  pattern: string;
  kind: "page" | "api";
  /** null: signed out. */
  role: string | null;
  status: number | null;
  ok: boolean;
  /** What was wrong: a server error, a 404, no answer. */
  problem: string | null;
}

export interface SmokeResult {
  hits: SmokeHit[];
  /** Dynamic routes not tried, and why. */
  skipped: { pattern: string; reason: string }[];
}

function snake(text: string): string {
  return text.replace(/-/g, "_").toLowerCase();
}

/** A concrete path for a pattern, from the ids the dev database has; null when it has none. */
export function concretePath(pattern: string, firstIds: Record<string, string>): string | null {
  const segments = pattern.split("/");
  const out: string[] = [];
  for (const [i, segment] of segments.entries()) {
    const param = /^\[(\.\.\.)?([A-Za-z_][A-Za-z0-9_]*)\]$/.exec(segment);
    if (param === null) {
      out.push(segment);
      continue;
    }
    // [id] after /todos is a todos row; [todoId] is one too, wherever it sits.
    const before = segments[i - 1] ?? "";
    const named = (param[2] ?? "").replace(/Id$/, "");
    const candidates = [snake(before), `${snake(named)}s`, snake(named)];
    const id = candidates.map((table) => firstIds[table]).find((value) => value !== undefined);
    if (id === undefined) return null;
    out.push(encodeURIComponent(id));
  }
  return out.join("/") || "/";
}

function judge(kind: "page" | "api", status: number): string | null {
  if (status >= 500) return `server error ${status}`;
  if (status === 404) return "not found (404)";
  if (kind === "page" && status >= 400 && status !== 401 && status !== 403) {
    return `answered ${status}`;
  }
  return null;
}

export async function smokeRoutes(
  baseUrl: string,
  routes: readonly SmokeRoute[],
  o: { roles: readonly string[]; firstIds: Record<string, string>; timeoutMs?: number },
): Promise<SmokeResult> {
  const hits: SmokeHit[] = [];
  const skippedRoutes: SmokeResult["skipped"] = [];
  const who: (string | null)[] = [null, ...o.roles];
  for (const route of routes) {
    const path = route.pattern.includes("[")
      ? concretePath(route.pattern, o.firstIds)
      : route.pattern;
    if (path === null) {
      skippedRoutes.push({ pattern: route.pattern, reason: "no seeded row to open it with" });
      continue;
    }
    for (const role of who) {
      let status: number | null = null;
      let problem: string | null = null;
      try {
        const res = await fetch(new URL(path, baseUrl), {
          redirect: "manual",
          headers: {
            accept: route.kind === "api" ? "application/json" : "text/html",
            ...(role === null
              ? {}
              : { cookie: `${DEV_USER_COOKIE}=${encodeURIComponent(devUserEmail(role))}` }),
          },
          signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
        });
        status = res.status;
        await res.arrayBuffer();
        problem = judge(route.kind, status);
      } catch (error) {
        problem = `no answer: ${error instanceof Error ? error.message : String(error)}`;
      }
      hits.push({
        path,
        pattern: route.pattern,
        kind: route.kind,
        role,
        status,
        ok: problem === null,
        problem,
      });
    }
  }
  return { hits, skipped: skippedRoutes };
}
