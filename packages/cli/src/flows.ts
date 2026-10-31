// PRD-149: `fast dev` and `fast start` import flows/**/*.flow.ts and run the flow runner,
// only when the app has at least one flow file. `flows: false` in fast.config.ts turns
// both off. The engine is imported here, never from the request path, so an app
// without flows loads none of it.
//
// Pinning (FR6): `fast build` bundles each flow file into .fast/dist/flows/; `fast start`
// saves those versions (bundling first for an unbuilt app), runs each run on its own
// version, and refuses to start when a page-facing state with live runs is gone.
// `fast dev` never pins and re-imports flow files when they change.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";

import type { FastFlowsConfig } from "../../core/src/config";
import type { FlowBundle, FlowRunner, FlowVersions } from "../../core/src/flow";
import { embeddedApp } from "./embedded-app";
import { OPERATE_USAGE, runOperateCommand } from "./flows-cli";

const OPERATE_COMMANDS = new Set(["show", "retry", "cancel", "send", "advance"]);

const FLOWS_DIR = "flows";
const FLOW_FILE = /\.flow\.(ts|tsx|js|jsx)$/;
const SKIP = new Set(["node_modules", ".git", ".fast", "dist"]);
/** Where `fast build` writes the bundled flow versions, under the build output. */
const BUNDLES_DIR = "flows";
const MANIFEST = "manifest.json";
// How often a long-running server retires versions whose last run ended.
const RETIRE_EVERY_MS = 3_600_000;
// Editors write a file in bursts; one re-import covers a burst.
const RELOAD_DEBOUNCE_MS = 50;

/** False only when fast.config.ts sets `flows: false`. */
export function flowsEnabled(config: Record<string, unknown> | undefined): boolean {
  return !Object.is(config?.flows, false);
}

/** False when fast.config.ts sets `flows: { pin: false }`: every run uses the latest code. */
export function flowsPinning(config: Record<string, unknown> | undefined): boolean {
  const flows = config?.flows;
  if (typeof flows !== "object" || flows === null) return true;
  return !Object.is((flows as { pin?: unknown }).pin, false);
}

type FlowsPubsub = NonNullable<FastFlowsConfig["pubsub"]>;

/** `flows.pubsub`, which shares live updates between processes; null when unset. */
export function flowsPubsub(config: Record<string, unknown> | undefined): FlowsPubsub | null {
  const flows = config?.flows;
  if (typeof flows !== "object" || flows === null) return null;
  const pubsub = (flows as { pubsub?: unknown }).pubsub;
  if (pubsub === undefined || pubsub === null) return null;
  const candidate = pubsub as Partial<Record<"publish" | "subscribe", unknown>>;
  if (typeof candidate.publish !== "function" || typeof candidate.subscribe !== "function") {
    throw new Error(
      "fast.config.ts: flows.pubsub needs publish() and subscribe(), as an @fast/cache instance has",
    );
  }
  return pubsub as FlowsPubsub;
}

/** The app's database module a compiled binary carries, in the form resolveFlowStore takes. */
function embeddedDb(
  embedded: ReturnType<typeof embeddedApp>,
): import("../../core/src/db").DbInstance | undefined {
  const dbModule = embedded?.db;
  if (dbModule === undefined) return undefined;
  return (dbModule.default ?? dbModule.db) as import("../../core/src/db").DbInstance | undefined;
}

/** Every `*.flow.ts` under the app's `flows/` folder, at any depth, sorted. */
export function findFlowFiles(projectPath: string): string[] {
  const found: string[] = [];
  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // No flows/ folder is the common case: an app without flows.
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full);
        continue;
      }
      if (FLOW_FILE.test(entry.name)) found.push(full);
    }
  }
  walk(join(projectPath, FLOWS_DIR));
  return found.sort();
}

// ---------------------------------------------------------------------------
// Bundles: written by fast build, read by fast start
// ---------------------------------------------------------------------------

interface ManifestEntry {
  readonly file: string;
  readonly version: string;
}

/** Bundles each flow file with its imports; the content hash is its version. */
export async function bundleFlows(
  projectPath: string,
  files: readonly string[],
): Promise<FlowBundle[]> {
  const { bundleFlowFile } = await import("../../core/src/flow/pinning");
  return Promise.all(files.map((file) => bundleFlowFile(projectPath, file)));
}

/** `fast build`: writes each flow file's bundle and a manifest under `<outDir>/flows/`. */
export async function writeFlowBundles(projectPath: string, outDir: string): Promise<FlowBundle[]> {
  const files = findFlowFiles(projectPath);
  if (files.length === 0) return [];
  const bundles = await bundleFlows(projectPath, files);
  const dir = join(outDir, BUNDLES_DIR);
  mkdirSync(dir, { recursive: true });
  for (const bundle of bundles) writeFileSync(join(dir, `${bundle.version}.js`), bundle.code);
  // Named as discovery found them, so readFlowBundles() compares like with like.
  const manifest: ManifestEntry[] = bundles.map((bundle, index) => ({
    file: relative(projectPath, files[index] ?? bundle.file),
    version: bundle.version,
  }));
  writeFileSync(join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return bundles;
}

// The newest change to anything under flows/, which a flow file may import.
function newestFlowsChange(projectPath: string): number {
  let newest = 0;
  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full);
        continue;
      }
      newest = Math.max(newest, statSync(full).mtimeMs);
    }
  }
  walk(join(projectPath, FLOWS_DIR));
  return newest;
}

/**
 * The bundles `fast build` wrote for these flow files, or null when there are none or
 * they are stale: a flow file added or removed since, a bundle missing, or anything
 * under flows/ changed after the build. fast start then bundles the files itself.
 * An edit to a module outside flows/ is not seen until the next build.
 */
export function readFlowBundles(
  projectPath: string,
  files: readonly string[],
): FlowBundle[] | null {
  const dir = join(projectPath, ".fast", "dist", BUNDLES_DIR);
  const manifestFile = join(dir, MANIFEST);
  if (!existsSync(manifestFile)) return null;
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as ManifestEntry[];
  const built = manifest.map((entry) => resolve(projectPath, entry.file)).sort();
  const current = files.map((file) => resolve(file)).sort();
  if (built.length !== current.length || built.some((file, index) => file !== current[index])) {
    return null;
  }
  if (manifest.some((entry) => !existsSync(join(dir, `${entry.version}.js`)))) return null;
  if (newestFlowsChange(projectPath) > statSync(manifestFile).mtimeMs) return null;
  return manifest.map((entry) => ({
    file: resolve(projectPath, entry.file),
    version: entry.version,
    code: readFileSync(join(dir, `${entry.version}.js`), "utf8"),
  }));
}

// ---------------------------------------------------------------------------
// fast dev and fast start
// ---------------------------------------------------------------------------

export interface FlowsRuntime {
  readonly files: readonly string[];
  /** The names of the flows the files defined. */
  readonly flows: readonly string[];
  readonly runner: FlowRunner;
  /** Whether runs execute their pinned version (fast start with pinning on). */
  readonly pinned: boolean;
  /** Stops the runner and releases its leases. */
  stop(): Promise<void>;
}

export interface StartFlowsOptions {
  readonly projectPath: string;
  readonly config: Record<string, unknown> | undefined;
  /** `dev` re-imports flow files on edit and never pins. Default `start`. */
  readonly mode?: "dev" | "start";
  /** A flow file that failed to import; the others still load. */
  readonly onImportError?: (file: string, error: unknown) => void;
  /** A run moved because its state is gone, a reload, and the like. */
  readonly onNotice?: (line: string) => void;
  /** `fast dev`: after the flow files were imported again. */
  readonly onReload?: () => void;
}

/** `fast start` stops: a state live page-facing runs occupy is gone and nothing maps it. */
export interface FlowsRefusal extends Error {
  readonly messages: readonly string[];
}

export function isFlowsRefusal(error: unknown): error is FlowsRefusal {
  return error instanceof Error && Object.is(error.name, "FlowsRefusal");
}

function refusal(messages: readonly string[]): FlowsRefusal {
  const error = new Error(`fast start refused to start:\n${messages.join("\n")}`);
  error.name = "FlowsRefusal";
  return Object.assign(error, { messages });
}

async function importFlowFiles(
  files: readonly string[],
  query: string,
  onImportError: ((file: string, error: unknown) => void) | undefined,
): Promise<void> {
  // A compiled binary evaluated its flow files when it started (PRD-152).
  if (embeddedApp() !== null) return;
  for (const file of files) {
    try {
      await import(query === "" ? file : `${file}?${query}`);
    } catch (error) {
      onImportError?.(file, error);
    }
  }
}

/**
 * Imports the app's flow files and starts the runner on the app's flow store. Null, with
 * nothing imported and no database opened, when flows are off or the app has none.
 * Throws a FlowsRefusal, with the runner not started, when `fast start` must not start.
 */
export async function startFlows(options: StartFlowsOptions): Promise<FlowsRuntime | null> {
  if (!flowsEnabled(options.config)) return null;
  const { projectPath } = options;
  const embedded = embeddedApp();
  const files =
    embedded === null
      ? findFlowFiles(projectPath)
      : Object.keys(embedded.flows).map((path) => join(projectPath, path));
  if (files.length === 0) return null;
  const isDev = Object.is(options.mode, "dev");
  const pubsub = flowsPubsub(options.config);

  const core = await import("../../core/src/flow");
  await importFlowFiles(files, "", options.onImportError);
  const runner = core.createFlowRunner({
    store: async () =>
      (await core.resolveFlowStore({ root: projectPath, db: embeddedDb(embedded) })).store,
  });
  const store = await runner.engine.store();

  const pinned = !isDev && flowsPinning(options.config);
  let versions: FlowVersions | null = null;
  try {
    if (pinned) {
      const bundles =
        readFlowBundles(projectPath, files) ?? (await bundleFlows(projectPath, files));
      versions = core.installFlowVersions({ store, root: projectPath, bundles });
      versions.sync();
    }
    const orphans = await core.applyOrphanRules(runner.engine, { mode: isDev ? "dev" : "start" });
    if (orphans.refused.length > 0) throw refusal(orphans.refused.map((state) => state.message));
    for (const line of orphans.warnings) options.onNotice?.(line);
    for (const run of isDev ? [] : orphans.moved) {
      options.onNotice?.(
        `run ${run.id} of ${run.fromState} moved to "${run.toState}" by migrate (version ${run.fromVersion})`,
      );
    }
    versions?.retire();
  } catch (error) {
    // Nothing started yet: leave no provider, loader or open database behind.
    versions?.uninstall();
    store.close();
    throw error;
  }

  // flow.start() and send() in routes now commit through the engine that wakes the runner.
  core._setFlowEngine(runner.engine);
  const { _setFlowLiveBridge } = await import("../../core/src/flow/live-bus");
  if (pubsub !== null) await _setFlowLiveBridge(pubsub);
  await runner.start();

  const cleanups: (() => void)[] = [];
  if (versions !== null) {
    const retiring = setInterval(() => {
      try {
        versions?.retire();
      } catch (error) {
        console.error("[flows] retiring versions failed:", error);
      }
    }, RETIRE_EVERY_MS);
    retiring.unref?.();
    cleanups.push(() => clearInterval(retiring));
  }
  if (isDev) cleanups.push(watchFlows(projectPath, runner, options));

  return {
    files,
    flows: core.listFlows().map((flow) => flow.name),
    runner,
    pinned,
    async stop() {
      for (const cleanup of cleanups) cleanup();
      await runner.stop();
      if (pubsub !== null) await _setFlowLiveBridge(null);
      versions?.uninstall();
      core._setFlowEngine(null);
      store.close();
    },
  };
}

/**
 * `fast dev`: an edit under flows/ re-imports every flow file, so the next event runs
 * the new code, and moves runs out of states the edit removed. Helpers imported from
 * outside flows/ keep the copy loaded first, as server modules do.
 */
function watchFlows(
  projectPath: string,
  runner: FlowRunner,
  options: StartFlowsOptions,
): () => void {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reloading: Promise<void> = Promise.resolve();

  async function reload(): Promise<void> {
    generation += 1;
    const core = await import("../../core/src/flow");
    const files = findFlowFiles(projectPath);
    await importFlowFiles(files, `flow=${Date.now()}-${generation}`, options.onImportError);
    const names = core.listFlows().map((flow) => flow.name);
    options.onNotice?.(`flows reloaded: ${names.join(", ")}`);
    options.onReload?.();
    const orphans = await core.applyOrphanRules(runner.engine, { mode: "dev" });
    for (const line of orphans.warnings) options.onNotice?.(line);
    // New timers or flows may be due sooner than the runner's next look.
    void runner.tick().catch(() => undefined);
  }

  const watcher = watch(join(projectPath, FLOWS_DIR), { recursive: true }, (_event, filename) => {
    if (filename === null || !/\.(ts|tsx|js|jsx|mts|mjs)$/.test(filename)) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      reloading = reloading.then(reload).catch((error: unknown) => {
        console.error("[flows] reload failed:", error);
      });
    }, RELOAD_DEBOUNCE_MS);
  });
  return () => {
    if (timer !== null) clearTimeout(timer);
    watcher.close();
  };
}

// ---------------------------------------------------------------------------
// fast flows: the command family. upgrade is here; the rest is in flows-cli.ts
// ---------------------------------------------------------------------------

export interface FlowsCommandOptions {
  readonly projectPath: string;
  readonly config: Record<string, unknown> | undefined;
  /** The words after `fast flows`. */
  readonly args: readonly string[];
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

const FLOWS_USAGE = [
  "Usage: fast flows [command] [--db <path>] [--json]",
  "",
  "Commands:",
  OPERATE_USAGE,
  "",
  "  upgrade <flow> [--from <version>] [--map old:new]...",
  "      Move live runs of <flow> onto its latest version. migrate in the flow and",
  "      --map name where runs in a removed state go; runs whose state or data do",
  "      not fit are listed and left where they are.",
].join("\n");

interface UpgradeArgs {
  readonly flow: string;
  readonly from: string | undefined;
  readonly map: Record<string, string>;
}

function parseUpgradeArgs(args: readonly string[]): UpgradeArgs | string {
  let flowName: string | undefined;
  let from: string | undefined;
  const map: Record<string, string> = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    const [flag, inline] = arg.startsWith("--") ? arg.split("=", 2) : [arg, undefined];
    if (Object.is(flag, "--from") || Object.is(flag, "--map")) {
      const value = inline ?? args[++index];
      if (value === undefined || value.length === 0) return `${flag} needs a value`;
      if (Object.is(flag, "--from")) {
        from = value;
        continue;
      }
      const [oldState, newState] = value.split(":");
      if (!oldState || !newState || value.split(":").length !== 2) {
        return `--map takes old:new, got "${value}"`;
      }
      map[oldState] = newState;
      continue;
    }
    if (arg.startsWith("-")) return `unknown option ${arg}`;
    if (flowName !== undefined) return `one flow at a time; got "${flowName}" and "${arg}"`;
    flowName = arg;
  }
  if (flowName === undefined) return "name the flow to upgrade";
  return { flow: flowName, from, map };
}

/** Runs `fast flows <command>`; resolves to the exit code. */
export async function runFlowsCommand(options: FlowsCommandOptions): Promise<number> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;
  // Flags may come first (`fast flows --db prod.db`); the first other word is the command.
  const commandIndex = options.args.findIndex(
    (arg, index) => !arg.startsWith("--") && !Object.is(options.args[index - 1], "--db"),
  );
  const subcommand = commandIndex === -1 ? undefined : options.args[commandIndex];
  const rest = options.args.filter((_, index) => index !== commandIndex);
  if (Object.is(subcommand, "help") || options.args.includes("--help")) {
    log(FLOWS_USAGE);
    return 0;
  }
  if (subcommand === undefined || OPERATE_COMMANDS.has(subcommand)) {
    return runOperateCommand(
      { projectPath: options.projectPath, config: options.config, log, error },
      subcommand,
      rest,
      FLOWS_USAGE,
    );
  }
  if (!Object.is(subcommand, "upgrade")) {
    error(`Unknown flows command: ${subcommand}\n\n${FLOWS_USAGE}`);
    return 1;
  }
  const parsed = parseUpgradeArgs(rest);
  if (typeof parsed === "string") {
    error(`fast flows upgrade: ${parsed}\n\n${FLOWS_USAGE}`);
    return 1;
  }
  return upgradeCommand(options, parsed, log, error);
}

async function upgradeCommand(
  options: FlowsCommandOptions,
  args: UpgradeArgs,
  log: (line: string) => void,
  error: (line: string) => void,
): Promise<number> {
  const { projectPath } = options;
  const files = findFlowFiles(projectPath);
  if (!flowsEnabled(options.config) || files.length === 0) {
    error("fast flows upgrade: this app has no flows (flows/**/*.flow.ts)");
    return 1;
  }
  const core = await import("../../core/src/flow");
  let importFailed = false;
  await importFlowFiles(files, "", (file, failure) => {
    importFailed = true;
    error(`could not load ${relative(projectPath, file)}: ${String(failure)}`);
  });
  if (importFailed) return 1;
  const latest = core.lookupFlow(args.flow);
  if (latest === null) {
    const known = core.listFlows().map((flow) => flow.name);
    error(`fast flows upgrade: no flow "${args.flow}" (flows: ${known.join(", ")})`);
    return 1;
  }

  const store = (await core.resolveFlowStore({ root: projectPath })).store;
  const engine = core.createFlowEngine({ store });
  let versions: FlowVersions | null = null;
  try {
    if (flowsPinning(options.config)) {
      const bundles =
        readFlowBundles(projectPath, files) ?? (await bundleFlows(projectPath, files));
      versions = core.installFlowVersions({ store, root: projectPath, bundles });
      versions.sync();
    }
    const report = await engine.upgrade(latest, {
      from: args.from,
      map: args.map,
      actor: "fast flows upgrade",
    });
    for (const run of report.moved) {
      const move = Object.is(run.fromState, run.toState)
        ? `in "${run.toState}"`
        : `"${run.fromState}" -> "${run.toState}"`;
      log(`moved ${run.id} (${run.key}) ${run.fromVersion} -> ${report.version}, ${move}`);
    }
    for (const run of report.unfit) {
      error(`not moved ${run.id} (${run.key}) on ${run.version} in "${run.state}": ${run.reason}`);
    }
    const unfit = report.unfit.length === 0 ? "" : `, ${report.unfit.length} not moved`;
    log(`${args.flow}: ${report.moved.length} run(s) moved to ${report.version}${unfit}`);
    versions?.retire();
    return report.unfit.length === 0 ? 0 : 1;
  } catch (failure) {
    error(`fast flows upgrade: ${failure instanceof Error ? failure.message : String(failure)}`);
    return 1;
  } finally {
    versions?.uninstall();
    store.close();
  }
}
