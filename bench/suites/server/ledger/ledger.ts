// PRD-153's cost ledger. Server CPU per request for the floor (raw Bun.serve), Elysia, Fast
// and one scratch build of Fast per ablated stage, on every server bench route, interleaved.
//
//   bun bench/suites/server/ledger/ledger.ts [--rounds 5] [--requests 100000] [--warmup 30000]
//     [--routes json,params,...] [--variants aa,...] [--before <git ref>] [--skip-build]
//     [--out file.json] [--guard | --write-budget] [--budget file.json]
//
// `--guard` (`bun run bench:guard`) measures the base build and Elysia only and exits 1 when
// a route's Fast/Elysia CPU ratio is more than 5% over its budget in budget.json, naming it;
// `--write-budget` records the measured routes' ratios in the budget.
//
// `--before main` adds a build of the same apps on that ref's packages to every route: its
// column is this tree's CPU minus the ref's, paired by round (negative: this tree is cheaper).
//
// A route's stage cost is the paired saving of its ablation against the base build (cpu.ts).
// The `aa` build is an identical copy: its saving is the method's noise on that route.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { SESSION_COOKIE } from "../apps/shared/batteries";
import { ECHO_BODY } from "../apps/shared/page";
import {
  BARE_PROFILE,
  BATTERIES_PROFILE,
  checkConformance,
  type ConformanceProfile,
} from "../src/conformance";
import { checkSecurityConformance } from "../src/security-conformance";
import { type Ablation, ABLATIONS, type AppKind, combinedAblation, GROUPS } from "./ablations";
import { iqr, median, microsPerRequest, pairedSaving, readTreeCpuSeconds, roundOrder } from "./cpu";
import { APP_DIRS, buildScratch } from "./scratch";

export interface LedgerRoute {
  /** As the server suite names it; batteries routes are `batteries-<name>`. */
  name: string;
  app: AppKind;
  path: string;
  post: boolean;
  /** Ablation ids measured on this route, besides the base build. */
  variants: readonly string[];
}

const COMMON = [
  "aa",
  "no-compression",
  "no-headers",
  "no-csrf-limit",
  "no-request-scope",
  "no-response-scope",
];
const BATTERIES_COMMON = [...COMMON, "lazy-mw-context", "no-span", "direct-chain"];

// Bare plaintext is a constant route: Bun serves a prebuilt Response, so no stage runs per
// request and only the A/A copy and the combined build are measured.
export const LEDGER_ROUTES: readonly LedgerRoute[] = [
  { name: "plaintext", app: "bare", path: "/plaintext", post: false, variants: ["aa", "all"] },
  { name: "json", app: "bare", path: "/json", post: false, variants: [...COMMON, "all"] },
  {
    name: "params",
    app: "bare",
    path: "/users/42",
    post: false,
    variants: [...COMMON, "pattern-from-bun", "all"],
  },
  {
    name: "post-json",
    app: "bare",
    path: "/echo",
    post: true,
    variants: [...COMMON, "no-json-guard", "json-body-direct", "all"],
  },
  {
    name: "ssr",
    app: "bare",
    path: "/ssr",
    post: false,
    variants: [...COMMON, "no-csp", "ssr-render-once", "all"],
  },
  ...[
    { name: "plaintext", path: "/plaintext", post: false, extra: [] },
    { name: "json", path: "/json", post: false, extra: [] },
    { name: "params", path: "/users/42", post: false, extra: ["pattern-from-bun"] },
    { name: "post-json", path: "/echo", post: true, extra: ["no-json-guard", "json-body-direct"] },
    { name: "ssr", path: "/ssr", post: false, extra: ["no-csp"] },
    { name: "me", path: "/me", post: false, extra: [] },
  ].map((route): LedgerRoute => ({
    name: `batteries-${route.name}`,
    app: "batteries",
    path: route.path,
    post: route.post,
    variants: [...BATTERIES_COMMON, ...route.extra, "all"],
  })),
];

/** The build an ablation id names for an app: `all` is per app. */
export function buildIdFor(variant: string, app: AppKind): string {
  return variant === "all" ? `all-${app}` : variant;
}

/** The `--before` build: the same apps on an earlier commit's packages. */
export const BEFORE_ID = "before";

export function ablationFor(buildId: string, before?: string): Ablation {
  if (buildId === BEFORE_ID) {
    if (before === undefined) throw new Error("The before build needs --before <ref>");
    return { id: BEFORE_ID, stage: "", removes: "", apps: ["bare", "batteries"], ref: before };
  }
  if (buildId === "base")
    return { id: "base", stage: "", removes: "", apps: ["bare", "batteries"] };
  if (buildId === "all-bare") return { ...combinedAblation("bare"), id: buildId };
  if (buildId === "all-batteries") return { ...combinedAblation("batteries"), id: buildId };
  const found = [...ABLATIONS, ...GROUPS].find((each) => each.id === buildId);
  if (found === undefined) throw new Error(`Unknown ablation: ${buildId}`);
  return found;
}

/** Samples in microseconds per request, per route, per target id. */
export type Samples = Record<string, Record<string, number[]>>;

export interface LedgerRow {
  route: string;
  floor: number;
  elysia: number;
  /** Elysia with Fast's default security added (apps/elysia-secure): the headline rival. */
  elysiaSecure: number;
  fast: number;
  /** Fast minus Elysia: what parity has to remove. */
  gap: number;
  /** Fast minus Elysia-secure: the equal-security gap. */
  gapSecure: number;
  /** Paired saving per ablation id, `aa` included. */
  savings: Record<string, number>;
  /** Sum of the single-stage savings (not `aa`, not `all`), against `all`'s own saving. */
  sumOfStages: number;
  /** IQR of the base build's samples. */
  spread: number;
}

export function summarize(samples: Samples): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const [route, targets] of Object.entries(samples)) {
    const base = targets.fast ?? [];
    const savings: Record<string, number> = {};
    let sumOfStages = 0;
    for (const [id, values] of Object.entries(targets)) {
      if (!id.startsWith("fast@")) continue;
      const variant = id.slice("fast@".length);
      const saving = pairedSaving(base, values);
      savings[variant] = saving;
      if (!["aa", "all", "pipeline", "pipeline-body", "defaults", BEFORE_ID].includes(variant))
        sumOfStages += saving;
    }
    const fast = median(base);
    const elysia = median(targets.elysia ?? []);
    const elysiaSecure = median(targets["elysia-secure"] ?? []);
    rows.push({
      route,
      floor: median(targets.floor ?? []),
      elysia,
      elysiaSecure,
      fast,
      gap: fast - elysia,
      gapSecure: fast - elysiaSecure,
      savings,
      sumOfStages,
      spread: iqr(base),
    });
  }
  return rows;
}

function fixed(value: number | undefined): string {
  return value === undefined || Number.isNaN(value) ? "" : value.toFixed(2);
}

/** The ledger as a markdown table: one row per route, one column per ablation. */
export function ledgerTable(rows: readonly LedgerRow[]): string {
  const variants = [...new Set(rows.flatMap((row) => Object.keys(row.savings)))];
  const head = [
    "Route",
    "floor",
    "Elysia",
    "Elysia-secure",
    "Fast",
    "gap",
    "gap-secure",
    ...variants,
    "sum",
    "spread",
  ];
  const lines = [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`];
  for (const row of rows) {
    const cells = [
      row.route,
      fixed(row.floor),
      fixed(row.elysia),
      fixed(row.elysiaSecure),
      fixed(row.fast),
      fixed(row.gap),
      fixed(row.gapSecure),
      ...variants.map((variant) => fixed(row.savings[variant])),
      fixed(row.sumOfStages),
      fixed(row.spread),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// The guard: CPU per request against a per-route budget
// ---------------------------------------------------------------------------

/**
 * Per route, Fast's CPU per request over Elysia's, measured in the same interleaved run.
 * A ratio rather than microseconds: it holds across machines and loads, as the ledger's
 * absolute numbers do not.
 */
export type Budget = Record<string, number>;

/** A route fails the guard when its ratio is more than this above its budget. */
export const BUDGET_TOLERANCE = 0.05;

export const BUDGET_FILE = join(import.meta.dir, "budget.json");

export interface BudgetCheck {
  route: string;
  budget: number | null;
  measured: number;
  /** The most the ratio may be: budget times (1 + tolerance). */
  limit: number | null;
  status: "ok" | "over" | "unbudgeted" | "unmeasured";
}

/** Fast over Elysia per route, as `--write-budget` saves it. */
export function budgetFrom(rows: readonly LedgerRow[]): Budget {
  const budget: Budget = {};
  for (const row of rows) {
    const ratio = row.fast / row.elysia;
    if (Number.isFinite(ratio)) budget[row.route] = Number(ratio.toFixed(3));
  }
  return budget;
}

/** `--write-budget`: the routes measured take the run's ratio, the others keep theirs. */
export function mergeBudget(existing: Budget, rows: readonly LedgerRow[]): Budget {
  return { ...existing, ...budgetFrom(rows) };
}

export function checkBudget(
  rows: readonly LedgerRow[],
  budget: Budget,
  tolerance = BUDGET_TOLERANCE,
): BudgetCheck[] {
  return rows.map((row): BudgetCheck => {
    const measured = row.fast / row.elysia;
    const allowed = budget[row.route];
    if (!Number.isFinite(measured)) {
      return {
        route: row.route,
        budget: allowed ?? null,
        measured,
        limit: null,
        status: "unmeasured",
      };
    }
    if (allowed === undefined) {
      return { route: row.route, budget: null, measured, limit: null, status: "unbudgeted" };
    }
    const limit = allowed * (1 + tolerance);
    return {
      route: row.route,
      budget: allowed,
      measured,
      limit,
      status: measured > limit ? "over" : "ok",
    };
  });
}

/** Over budget or not measured fails; a route with no budget yet is reported, not failed. */
export function guardFailed(checks: readonly BudgetCheck[]): boolean {
  return (
    checks.length === 0 ||
    checks.some((check) => check.status === "over" || check.status === "unmeasured")
  );
}

export function formatBudget(
  checks: readonly BudgetCheck[],
  tolerance = BUDGET_TOLERANCE,
): string[] {
  const width = Math.max(0, ...checks.map((check) => check.route.length));
  const lines = [
    `CPU per request, fast/elysia, against the budget (fails above it by more than ${Math.round(tolerance * 100)}%):`,
  ];
  for (const check of checks) {
    const budget = check.budget === null ? "-" : check.budget.toFixed(3);
    const verdict =
      check.status === "ok"
        ? "ok"
        : check.status === "over"
          ? "OVER"
          : check.status === "unbudgeted"
            ? "no budget"
            : "NOT MEASURED";
    lines.push(
      `  ${check.route.padEnd(width)}  ${Number.isFinite(check.measured) ? check.measured.toFixed(3) : "-"}  budget ${budget}  ${verdict}`,
    );
  }
  lines.push(`  ${guardVerdict(checks)}`);
  return lines;
}

/** `pass`, or `FAIL:` and every route that failed, so the last line says which. */
function guardVerdict(checks: readonly BudgetCheck[]): string {
  if (checks.length === 0) return "FAIL: no route measured";
  const failing = checks.flatMap((check) => {
    if (check.status === "over") return [`${check.route} over budget`];
    if (check.status === "unmeasured") return [`${check.route} not measured`];
    return [];
  });
  return failing.length === 0 ? "pass" : `FAIL: ${failing.join(", ")}`;
}

export function guardExitCode(checks: readonly BudgetCheck[]): 0 | 1 {
  return guardFailed(checks) ? 1 : 0;
}

export interface RoutePlanOptions {
  /** `--routes`: comma-separated route names, empty for every route. */
  routes: string;
  /** `--variants`: empty for each route's own list, `none`, or comma-separated ids. */
  variants: string;
  before?: string;
  /** `--guard` or `--write-budget`: the base build, Elysia and nothing else. */
  guard: boolean;
}

/** The routes a run measures, each with the ablations it builds. */
export function planRoutes(options: RoutePlanOptions): LedgerRoute[] {
  const { before, guard } = options;
  if (guard && (options.variants !== "" || before !== undefined)) {
    throw new Error("--guard measures the base build only; drop --variants and --before");
  }
  const only = options.routes.split(",").filter((name) => name !== "");
  const unknown = only.filter((name) => !LEDGER_ROUTES.some((route) => route.name === name));
  if (unknown.length > 0) throw new Error(`Unknown routes: ${unknown.join(", ")}`);
  const noVariants = options.variants === "none" || guard;
  const chosen = noVariants ? [] : options.variants.split(",").filter((id) => id !== "");
  return LEDGER_ROUTES.filter((route) => only.length === 0 || only.includes(route.name))
    .map((route) =>
      chosen.length === 0
        ? { ...route, variants: noVariants ? [] : route.variants }
        : {
            ...route,
            variants: chosen.filter((id) =>
              ablationFor(buildIdFor(id, route.app), before).apps.includes(route.app),
            ),
          },
    )
    .map((route) =>
      before === undefined ? route : { ...route, variants: [...route.variants, BEFORE_ID] },
    );
}

/** The targets a route drives: a guard run needs Fast and Elysia only. */
export function targetIdsFor(route: LedgerRoute, guard: boolean): Set<string> {
  if (guard) return new Set(["fast", "elysia"]);
  return new Set([
    "fast",
    "floor",
    "elysia",
    "elysia-secure",
    ...route.variants.map((variant) => `fast@${buildIdFor(variant, route.app)}`),
  ]);
}

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

interface Target {
  id: string;
  app: AppKind;
  command: (port: number) => string[];
  cwd: string;
}

interface Running {
  target: Target;
  child: Bun.Subprocess;
  port: number;
}

const here = import.meta.dir;
const repo = join(here, "..", "..", "..", "..");
const appsDir = join(repo, "bench/suites/server/apps");

function fastTarget(id: string, root: string, app: AppKind): Target {
  return {
    id,
    app,
    cwd: root,
    command: (port) => [
      process.execPath,
      join(root, "packages/cli/src/index.ts"),
      "start",
      join(root, APP_DIRS[app]),
      "--port",
      String(port),
    ],
  };
}

function otherTargets(app: AppKind): Target[] {
  const elysia = app === "bare" ? "elysia" : "elysia-batteries";
  const floor = app === "bare" ? "floor.ts" : "floor-batteries.ts";
  return [
    { id: "floor", app, cwd: here, command: () => [process.execPath, join(here, floor)] },
    {
      id: "elysia",
      app,
      cwd: join(appsDir, elysia),
      command: () => [process.execPath, "server.tsx"],
    },
    {
      id: "elysia-secure",
      app,
      cwd: join(appsDir, "elysia-secure"),
      command: () => [process.execPath, app === "bare" ? "server.tsx" : "batteries.tsx"],
    },
  ];
}

async function start(target: Target, port: number): Promise<Running> {
  const child = Bun.spawn(target.command(port), {
    cwd: target.cwd,
    env: { ...process.env, PORT: String(port), NODE_ENV: "production" },
    stdout: "ignore",
    stderr: "ignore",
  });
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${port}/plaintext`);
      return { target, child, port };
    } catch {
      await Bun.sleep(100);
    }
  }
  child.kill();
  throw new Error(`${target.app}/${target.id} did not start`);
}

function profileOf(app: AppKind, routes: readonly LedgerRoute[]): ConformanceProfile {
  if (app === "batteries") return BATTERIES_PROFILE;
  const names = new Set(routes.filter((route) => route.app === "bare").map((route) => route.name));
  return { routes: BARE_PROFILE.routes.filter((route) => names.has(route.name)) };
}

const ECHO = JSON.stringify(ECHO_BODY);

/** Drives `requests` requests; throws unless every one answered 200. */
function drive(server: Running, route: LedgerRoute, requests: number): void {
  const args = ["oha", "--no-tui", "-n", String(requests), "-c", "50"];
  // oha asks for compression unless told not to; k6, the suite's driver, never does.
  args.push("--disable-compression", "--output-format", "json");
  if (route.app === "batteries") args.push("-H", `cookie: ${SESSION_COOKIE}`);
  if (route.post) args.push("-m", "POST", "-T", "application/json", "-d", ECHO);
  args.push(`http://127.0.0.1:${server.port}${route.path}`);
  const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`oha: ${result.stderr.toString()}`);
  const report = JSON.parse(result.stdout.toString()) as {
    statusCodeDistribution?: Record<string, number>;
  };
  const statuses = report.statusCodeDistribution ?? {};
  const ok = statuses["200"] ?? 0;
  if (ok !== requests) {
    throw new Error(
      `${route.name} on ${server.target.id}: ${ok} of ${requests} answered 200 (${JSON.stringify(statuses)})`,
    );
  }
}

function loadAverage(): number {
  return Number(Bun.spawnSync(["sysctl", "-n", "vm.loadavg"]).stdout.toString().split(" ")[1]);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      rounds: { type: "string", default: "5" },
      requests: { type: "string", default: "100000" },
      warmup: { type: "string", default: "30000" },
      routes: { type: "string", default: "" },
      scratch: { type: "string", default: join(tmpdir(), "fast-ledger") },
      "skip-build": { type: "boolean", default: false },
      out: { type: "string", default: "" },
      // Replaces every route's own list, keeping those that apply to the route's app.
      variants: { type: "string", default: "" },
      before: { type: "string" },
      // The guard: base build, floor and Elysia only, checked against the budget file.
      guard: { type: "boolean", default: false },
      budget: { type: "string", default: BUDGET_FILE },
      "write-budget": { type: "boolean", default: false },
    },
  });
  const before = values.before;
  const rounds = Number(values.rounds);
  const requests = Number(values.requests);
  const warmup = Number(values.warmup);
  // Only the ratio to Elysia is budgeted, so a guard run drives nothing else.
  const guard = values.guard || values["write-budget"];
  const routes = planRoutes({
    routes: values.routes,
    variants: values.variants,
    before,
    guard,
  });

  // Every build the chosen routes need.
  const builds = new Map<string, Set<AppKind>>([["base", new Set()]]);
  for (const route of routes) {
    builds.get("base")?.add(route.app);
    for (const variant of route.variants) {
      const id = buildIdFor(variant, route.app);
      builds.set(id, (builds.get(id) ?? new Set()).add(route.app));
    }
  }
  mkdirSync(values.scratch, { recursive: true });
  const targets: Target[] = [];
  for (const [id, apps] of builds) {
    const root = join(values.scratch, id);
    if (!values["skip-build"]) {
      console.log(`build ${id}`);
      await buildScratch(repo, values.scratch, { ...ablationFor(id, before), apps: [...apps] });
    }
    for (const app of apps)
      targets.push(fastTarget(id === "base" ? "fast" : `fast@${id}`, root, app));
  }
  for (const app of new Set(routes.map((route) => route.app))) {
    targets.push(...otherTargets(app).filter((target) => !guard || target.id === "elysia"));
  }

  const running: Running[] = [];
  let port = 42100;
  try {
    for (const target of targets) running.push(await start(target, port++));
    // A build that does not answer as the bench app does is left out, and said so.
    const excluded = new Set<Running>();
    for (const server of running) {
      const problems = await checkConformance(
        `http://127.0.0.1:${server.port}`,
        profileOf(server.target.app, routes),
      );
      // The equal-security pair must both do Fast's security work (PRD-153).
      if (problems.length === 0 && ["fast", "elysia-secure"].includes(server.target.id)) {
        const security = await checkSecurityConformance(`http://127.0.0.1:${server.port}`, {
          cookie: server.target.app === "batteries" ? SESSION_COOKIE : undefined,
        });
        problems.push(...security.map((problem) => `security: ${problem}`));
      }
      if (problems.length === 0) continue;
      excluded.add(server);
      console.log(`EXCLUDED ${server.target.app}/${server.target.id}: ${problems.join("; ")}`);
    }

    const samples: Samples = {};
    const loads: number[] = [loadAverage()];
    for (const route of routes) {
      const wanted = targetIdsFor(route, guard);
      const servers = running.filter(
        (server) =>
          server.target.app === route.app && wanted.has(server.target.id) && !excluded.has(server),
      );
      for (const server of servers) drive(server, route, warmup);
      const perTarget: Record<string, number[]> = {};
      for (let round = 0; round < rounds; round++) {
        for (const server of roundOrder(servers, round)) {
          const before = readTreeCpuSeconds(server.child.pid);
          drive(server, route, requests);
          const us = microsPerRequest(before, readTreeCpuSeconds(server.child.pid), requests);
          // `all-bare` and `all-batteries` are both `all` in the ledger.
          const key = server.target.id.replace(/^fast@all-(bare|batteries)$/, "fast@all");
          (perTarget[key] ??= []).push(us);
        }
        loads.push(loadAverage());
      }
      samples[route.name] = perTarget;
      const [row] = summarize({ [route.name]: perTarget });
      console.log(ledgerTable(row === undefined ? [] : [row]));
    }

    const rows = summarize(samples);
    const commit = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: repo })
      .stdout.toString()
      .trim();
    const report = {
      commit,
      bun: Bun.version,
      date: new Date().toISOString(),
      rounds,
      requests,
      loads,
      excluded: [...excluded].map((server) => `${server.target.app}/${server.target.id}`),
      samples,
      rows,
    };
    const out =
      values.out === "" ? join(repo, "bench/results", `ledger-${Date.now()}.json`) : values.out;
    mkdirSync(join(out, ".."), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      `\n${ledgerTable(rows)}\n\nloads ${loads.map((l) => l.toFixed(1)).join(" ")}\nsaved ${out}`,
    );
    if (values["write-budget"]) {
      const existing = existsSync(values.budget)
        ? (JSON.parse(readFileSync(values.budget, "utf8")) as Budget)
        : {};
      writeFileSync(values.budget, `${JSON.stringify(mergeBudget(existing, rows), null, 2)}\n`);
      console.log(`budget written to ${values.budget}`);
    }
    if (values.guard) {
      const budget = JSON.parse(readFileSync(values.budget, "utf8")) as Budget;
      const checks = checkBudget(rows, budget);
      console.log(`\n${formatBudget(checks).join("\n")}`);
      process.exitCode = guardExitCode(checks);
    }
  } finally {
    for (const server of running) server.child.kill();
  }
}

if (import.meta.main) await main();
