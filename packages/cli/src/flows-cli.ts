// PRD-151 FR4: `fast flows` in the terminal. Lists flows, their live runs per state and
// failing effects; shows a run; retries, cancels, sends and (in development) advances.
// Works on the app's flow store or on any SQLite file given with --db, with the app
// running or stopped: every write goes through the engine's rev-checked step (E4).

import { Database } from "bun:sqlite";
import { existsSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import type { FailingEffect, FlowEngine, FlowStore, FlowVersions } from "../../core/src/flow";
import {
  type ActionContext,
  type ActionResult,
  advanceRun,
  cancelRun,
  failingEffects,
  type FlowOverview,
  flowsOverview,
  retryRunEffect,
  type RunTimeline,
  runTimeline,
  sendRunEvent,
  type TimelineEntry,
} from "./flow-ops";

export interface FlowsCliOptions {
  readonly projectPath: string;
  readonly config: Record<string, unknown> | undefined;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

/** What the flow files and flags gave the command to work with. */
interface Session {
  readonly store: FlowStore;
  /** The database file the store is on. */
  readonly path: string;
  readonly engine: FlowEngine;
  readonly json: boolean;
  readonly context: ActionContext;
  close(): void;
}

export const OPERATE_USAGE = [
  "  (none)                            Flows, their live runs per state, failing effects",
  "  show <run-id>                     A run's timeline: events, state changes, effects, timers",
  "  retry <run-id> <effect>           Run a failed effect again (by name or id)",
  "  cancel <run-id>                   End a live run in cancelled; queued effects still finish",
  "  send <run-id> <event> [json]      Send a server event, with optional JSON input",
  "  advance <run-id> <duration>       Development only: move the run's timers earlier (10m, 1h)",
  "",
  "Options:",
  "  --db <path>   Use this SQLite file (a production copy, a stopped app) instead of the app's store",
  "  --json        Print data rather than text",
].join("\n");

const FAILING_LIMIT = 50;
const NAME_WIDTH = 16;

/** The flags every operating command takes, pulled out of the words after `fast flows`. */
export function parseFlowsFlags(
  args: readonly string[],
): { readonly rest: string[]; readonly db: string | null; readonly json: boolean } | string {
  const rest: string[] = [];
  let db: string | null = null;
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (Object.is(arg, "--json")) {
      json = true;
      continue;
    }
    if (Object.is(arg, "--db") || arg.startsWith("--db=")) {
      const value = arg.startsWith("--db=") ? arg.slice(5) : args[++index];
      if (value === undefined || value.length === 0) return "--db needs a path";
      db = value;
      continue;
    }
    rest.push(arg);
  }
  return { rest, db, json };
}

/**
 * `db/index.ts`'s database when the app has one, else `.fast/flows.db`: what `fast dev`
 * uses. Never creates `.fast/flows.db`. Reading `db/index.ts`'s path means importing it,
 * as `fast dev` does, which opens the app's own development database (creating it when
 * missing); the `--db` file is never touched by this.
 */
async function devStorePath(root: string): Promise<string> {
  const entry = ["db/index.ts", "db/index.js"].map((f) => join(root, f)).find(existsSync);
  if (entry !== undefined) {
    const loaded = (await import(entry)) as Record<string, unknown>;
    const candidate = (loaded.default ?? loaded.db) as { _config?: { url?: unknown } } | undefined;
    const url = candidate?._config?.url;
    if (typeof url === "string") return resolve(root, url);
  }
  return join(root, ".fast", "flows.db");
}

function samePath(a: string, b: string): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  return Object.is(real(a), real(b));
}

/**
 * A `--db` file, never created and never migrated: `list` and `show` open it read-only,
 * and a schema older than this engine is refused rather than upgraded (that is
 * `fast start`'s job on the app's own server).
 */
async function openDbFile(path: string, readonly: boolean): Promise<FlowStore | string> {
  if (!existsSync(path)) return `no database at ${path}`;
  let db: Database | null = null;
  try {
    db = readonly
      ? new Database(path, { readonly: true })
      : new Database(path, { readwrite: true, create: false });
    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fast_flow_runs'")
      .all();
    if (tables.length === 0) {
      db.close();
      return `no flow tables in ${path}; is it the database a Fast app with flows writes to?`;
    }
    // A live app may hold the write lock for a moment; wait as the app's own store does.
    db.exec("PRAGMA busy_timeout = 5000;");
    const { createSqliteFlowStore } = await import("../../core/src/flow/sqlite-store");
    return createSqliteFlowStore(db, { migrate: false });
  } catch (failure) {
    db?.close();
    return `${path}: ${messageOf(failure)}`;
  }
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function iso(epoch: number): string {
  return new Date(epoch).toISOString();
}

function tries(count: number): string {
  return `${count} ${count === 1 ? "try" : "tries"}`;
}

function failingLine(effect: FailingEffect): string {
  const status = Object.is(effect.status, "failed") ? "failed" : "retrying";
  return `${effect.runId}  ${effect.flow}  ${effect.name}  ${status}, ${tries(effect.attempts)}: ${effect.lastError ?? ""}`;
}

function printOverview(
  flows: readonly FlowOverview[],
  failing: readonly FailingEffect[],
  log: (line: string) => void,
): void {
  if (flows.length === 0) log("No flows and no runs yet.");
  for (const flow of flows) {
    log(`${flow.name}  ${flow.live} live${flow.graph === null ? "  (no definition here)" : ""}`);
    const states = flow.graph?.states.map((state) => state.name) ?? Object.keys(flow.counts);
    const width = Math.max(0, ...states.map((state) => state.length));
    for (const state of states) {
      log(`  ${state.padEnd(width)}  ${flow.counts[state] ?? 0}`);
    }
  }
  if (failing.length === 0) return;
  log("");
  log("Failing effects");
  for (const effect of failing) log(`  ${failingLine(effect)}`);
}

const EVENT_LABEL: Readonly<Record<string, string>> = {
  $start: "started",
  $timer: "timer fired",
  $idle: "idle, expired",
  $upgrade: "upgraded",
  $cancel: "cancelled",
  $retry: "effect retried",
  $advance: "clock advanced",
};

function entryLines(entry: TimelineEntry): string[] {
  const at = iso(entry.at);
  if (entry.kind === "event") {
    const name = EVENT_LABEL[entry.name] ?? entry.name;
    const move =
      entry.from === null
        ? `-> ${entry.to}`
        : entry.from === entry.to
          ? ""
          : `${entry.from} -> ${entry.to}`;
    const lines = [
      `  ${at}  ${name.padEnd(NAME_WIDTH)}  ${move.padEnd(NAME_WIDTH)}  by ${entry.actor ?? entry.sender}`,
    ];
    if (entry.input !== null && entry.input !== undefined) {
      lines.push(`      input ${JSON.stringify(entry.input)}`);
    }
    if (entry.errors !== null) lines.push(`      errors ${JSON.stringify(entry.errors)}`);
    if (!entry.applied) lines.push("      not applied");
    return lines;
  }
  const retrying = Object.is(entry.status, "queued") && entry.lastError !== null;
  const lines = [
    `  ${at}  effect ${entry.name}()  ${retrying ? "retrying" : entry.status}, ${tries(entry.attempts)}`,
  ];
  if (entry.args !== undefined) lines.push(`      args ${JSON.stringify(entry.args)}`);
  if (entry.lastError !== null) lines.push(`      last error: ${entry.lastError}`);
  return lines;
}

function printTimeline(timeline: RunTimeline, log: (line: string) => void): void {
  const { run } = timeline;
  log(`${run.id}  ${run.flow}  key ${run.key}`);
  const ended = run.endedAt === null ? "live" : `ended ${iso(run.endedAt)}`;
  log(`state ${run.state} (${ended}), version ${run.version}, started ${iso(run.createdAt)}`);
  log("");
  log("Timeline");
  for (const entry of timeline.entries) for (const line of entryLines(entry)) log(line);
  const pending = timeline.timers.filter((timer) => Object.is(timer.status, "pending"));
  log("");
  log("Pending timers");
  if (pending.length === 0) log("  none");
  for (const timer of pending) {
    const target =
      "state" in timer.target ? `-> ${timer.target.state}` : `${timer.target.effect}()`;
    log(`  ${target}  due ${iso(timer.dueAt)}`);
  }
  if (timeline.accepts.length > 0) {
    log("");
    log(`Accepts: ${timeline.accepts.join(", ")}`);
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const ACTIONS = new Set(["retry", "cancel", "send", "advance"]);

/**
 * `fast flows`, `show` and the actions. `upgrade` stays in flows.ts. Resolves to the
 * exit code: 0 done, 1 refused or failed.
 */
export async function runOperateCommand(
  options: FlowsCliOptions,
  subcommand: string | undefined,
  rawArgs: readonly string[],
  usage: string,
): Promise<number> {
  const { log, error } = options;
  const name = subcommand === undefined ? "fast flows" : `fast flows ${subcommand}`;
  const parsed = parseFlowsFlags(rawArgs);
  if (typeof parsed === "string") {
    error(`${name}: ${parsed}`);
    return 1;
  }
  const args = parsed.rest;
  const unknown = args.find((arg) => arg.startsWith("--"));
  if (unknown !== undefined) {
    error(`${name}: unknown option ${unknown}\n\n${usage}`);
    return 1;
  }
  const needs: Record<string, number> = { show: 1, retry: 2, cancel: 1, send: 2, advance: 2 };
  const most: Record<string, number> = { show: 1, retry: 2, cancel: 1, send: 3, advance: 2 };
  const key = subcommand ?? "";
  if (args.length < (needs[key] ?? 0) || args.length > (most[key] ?? 0)) {
    error(`${name}: wrong arguments\n\n${usage}`);
    return 1;
  }
  // Before anything is opened: production never gets as far as a database.
  if (Object.is(subcommand, "advance") && Object.is(process.env.NODE_ENV, "production")) {
    error(`${name}: advancing a run's clock is for development only; NODE_ENV is production`);
    return 1;
  }
  let input: unknown;
  if (Object.is(subcommand, "send") && args[2] !== undefined) {
    try {
      input = JSON.parse(args[2]) as unknown;
    } catch {
      error(`${name}: the input ${args[2]} is not JSON`);
      return 1;
    }
  }

  let session: Session | string;
  try {
    session = await openSession(options, parsed.db, parsed.json, subcommand);
  } catch (failure) {
    session = messageOf(failure);
  }
  if (typeof session === "string") {
    error(`${name}: ${session}`);
    return 1;
  }
  try {
    if (Object.is(subcommand, "advance")) {
      const refusal = await advanceRefusal(options.projectPath, session.path);
      if (refusal !== null) {
        error(`${name}: ${refusal}`);
        return 1;
      }
    }
    if (subcommand === undefined) return await listCommand(session, log);
    const runId = args[0] as string;
    if (Object.is(subcommand, "show")) return await showCommand(session, runId, log, error);
    if (!ACTIONS.has(subcommand)) return 1;
    let result: ActionResult;
    if (Object.is(subcommand, "retry")) {
      result = await retryRunEffect(session.context, runId, args[1] as string);
    } else if (Object.is(subcommand, "cancel")) {
      result = await cancelRun(session.context, runId);
    } else if (Object.is(subcommand, "send")) {
      result = await sendRunEvent(session.context, runId, args[1] as string, input);
    } else {
      result = await advanceRun(session.context, runId, args[1] as string);
    }
    return reportAction(session, subcommand, args, result, log, error);
  } catch (failure) {
    error(`${name}: ${messageOf(failure)}`);
    return 1;
  } finally {
    session.close();
  }
}

// The rule (PRD-151 E2): a clock moves only on the app's own development store, and
// never under NODE_ENV=production. Checked on the store the session actually opened.
async function advanceRefusal(root: string, storePath: string): Promise<string | null> {
  if (Object.is(process.env.NODE_ENV, "production")) {
    return "advancing a run's clock is for development only; NODE_ENV is production";
  }
  const dev = await devStorePath(root);
  if (samePath(storePath, dev)) return null;
  return (
    `advance only works on this app's development store (${relative(root, dev) || dev}), ` +
    `not ${relative(root, storePath) || storePath}; a production clock is never moved`
  );
}

async function openSession(
  options: FlowsCliOptions,
  db: string | null,
  json: boolean,
  subcommand: string | undefined,
): Promise<Session | string> {
  const { projectPath } = options;
  const { findFlowFiles, flowsEnabled } = await import("./flows");
  const files = flowsEnabled(options.config) ? findFlowFiles(projectPath) : [];
  if (db === null && files.length === 0) {
    return "this app has no flows (flows/**/*.flow.ts); pass --db <path> to open a flow store directly";
  }
  const core = await import("../../core/src/flow");
  let store: FlowStore;
  let path: string;
  if (db === null) {
    const resolved = await core.resolveFlowStore({ root: projectPath });
    store = resolved.store;
    path = resolve(projectPath, resolved.path);
  } else {
    path = resolve(projectPath, db);
    const readonly = subcommand === undefined || Object.is(subcommand, "show");
    const opened = await openDbFile(path, readonly);
    if (typeof opened === "string") return opened;
    store = opened;
  }
  try {
    return await sessionOn(options, store, path, files, db !== null, json, subcommand);
  } catch (failure) {
    store.close();
    throw failure;
  }
}

async function sessionOn(
  options: FlowsCliOptions,
  store: FlowStore,
  path: string,
  files: readonly string[],
  external: boolean,
  json: boolean,
  subcommand: string | undefined,
): Promise<Session> {
  const { projectPath } = options;
  const core = await import("../../core/src/flow");
  // The query gives the CLI its own copy of each module, so definitions register here
  // even when the process imported the files before (tests do).
  for (const file of files) {
    try {
      await import(`${file}?flows-cli`);
    } catch (failure) {
      options.error(`could not load ${relative(projectPath, file)}: ${String(failure)}`);
    }
  }

  // Handlers and enter hooks run here for send and cancel: give pinned runs their own code.
  let versions: FlowVersions | null = null;
  const runsCode = Object.is(subcommand, "send") || Object.is(subcommand, "cancel");
  if (runsCode && files.length > 0) {
    const { bundleFlows, flowsPinning, readFlowBundles } = await import("./flows");
    if (flowsPinning(options.config)) {
      const bundles =
        readFlowBundles(projectPath, files) ?? (await bundleFlows(projectPath, files));
      versions = core.installFlowVersions({ store, root: projectPath, bundles });
      // A --db file's versions are its deploys' to write: runs load the code stored
      // there, and one on a version it lacks runs this checkout's latest.
      if (!external) versions.sync();
    }
  }

  const engine = core.createFlowEngine({ store });
  return {
    store,
    path,
    engine,
    json,
    context: { engine, lookup: (flow) => core.lookupFlow(flow), actor: "cli" },
    close() {
      versions?.uninstall();
      store.close();
    },
  };
}

async function listCommand(session: Session, log: (line: string) => void): Promise<number> {
  const core = await import("../../core/src/flow");
  const flows = flowsOverview(session.store, core.listFlows(), core.describeFlow);
  const failing = failingEffects(session.store, (flow) => core.lookupFlow(flow), FAILING_LIMIT);
  if (session.json) {
    log(JSON.stringify({ flows, failing }, null, 2));
    return 0;
  }
  printOverview(flows, failing, log);
  return 0;
}

async function showCommand(
  session: Session,
  runId: string,
  log: (line: string) => void,
  error: (line: string) => void,
): Promise<number> {
  const core = await import("../../core/src/flow");
  const run = session.store.getRun(runId);
  const definition = run === null ? null : core.lookupFlow(run.flow);
  const timeline = runTimeline(session.store, runId, definition);
  if (timeline === null) {
    error(`fast flows show: no run ${runId}`);
    return 1;
  }
  if (session.json) log(JSON.stringify(timeline, null, 2));
  else printTimeline(timeline, log);
  return 0;
}

function reportAction(
  session: Session,
  subcommand: string,
  args: readonly string[],
  result: ActionResult,
  log: (line: string) => void,
  error: (line: string) => void,
): number {
  if (session.json) {
    log(JSON.stringify(result, null, 2));
    return result.applied ? 0 : 1;
  }
  if (!result.applied) {
    error(`fast flows ${subcommand}: ${result.message ?? result.reason ?? "refused"}`);
    return 1;
  }
  const runId = result.runId;
  if (Object.is(subcommand, "retry")) {
    log(
      `${runId}: queued ${args[1]} again (${result.effects?.length ?? 0} effect(s)); the app's runner runs it`,
    );
  } else if (Object.is(subcommand, "cancel")) {
    log(`${runId}: cancelled, now in ${result.state ?? "cancelled"}`);
  } else if (Object.is(subcommand, "send")) {
    const errors = result.errors === undefined ? "" : `, errors ${JSON.stringify(result.errors)}`;
    log(`${runId}: ${args[1]} applied, now in ${result.state ?? "?"}${errors}`);
  } else {
    log(
      `${runId}: advanced ${args[1]}, ${result.timers ?? 0} timer(s) moved; the app's runner fires what is due`,
    );
  }
  return 0;
}
