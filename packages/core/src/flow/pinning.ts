// Pinned versions (PRD-149 FR6): each flow file is bundled with its imports, the
// bundle's hash is the version, and the code is kept in fast_flow_versions so any
// process can run an old run on the code it started with. The CLI wires this into
// `fast build`, `fast start` and `fast flows upgrade`; `fast dev` never pins.

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type { FlowEngine, UpgradedRun } from "./engine";
import { randomBase62 } from "./ids";
import { _setVersionLoader, captureFlows, listFlows, loadRunFlow, lookupFlow } from "./registry";
import type { FlowStore, VersionRecord } from "./store";
import type { AnyFlow, CompiledFlow } from "./types";
import { _setVersionProvider, currentVersion, UNVERSIONED } from "./version";

/** Where a pinned version's code is written so it can be imported. */
export const VERSIONS_DIR = join(".fast", "flows-versions");

/** One flow file bundled with what it imports. */
export interface FlowBundle {
  /** The flow file, absolute. */
  readonly file: string;
  readonly version: string;
  readonly code: string;
}

/** The version of a bundle: the first 16 hex characters of its SHA-256. */
export function flowVersionHash(code: string): string {
  return new Bun.CryptoHasher("sha256").update(code).digest("hex").slice(0, 16);
}

// What flowVersionHash() gives. A stored version names a file to import, so anything
// else (a hand-edited or hostile database) is never used as a path.
const VERSION_FORMAT = /^[0-9a-f]{16}$/;

/**
 * Stands for the app's root in stored code. Bun writes absolute paths into a bundle
 * (CommonJS `__filename`, an external app module), so they are stored as this and
 * put back when the code is loaded: the version is the same wherever the app lives.
 */
export const APP_ROOT_PLACEHOLDER = "@@FAST_APP_ROOT@@";

// Bun heads each bundled module with `// <path>`, relative to the process's cwd.
const MODULE_HEADER = /^\/\/ (?!@bun\b)\S+\.(?:[cm]?[jt]sx?|json)\n/gm;

/** The bundle as it is hashed and stored: no module headers, the app's root a placeholder. */
export function normalizeBundle(code: string, roots: readonly string[]): string {
  let out = code.replace(MODULE_HEADER, "");
  // Longest first, so a root that contains another is replaced whole.
  for (const root of [...new Set(roots)].sort((a, b) => b.length - a.length)) {
    out = out.replaceAll(root, APP_ROOT_PLACEHOLDER);
  }
  return out;
}

/** Stored code made runnable for the app at `root`. */
export function restoreBundle(code: string, root: string): string {
  return code.replaceAll(APP_ROOT_PLACEHOLDER, root);
}

const DB_ENTRY = /^index\.(?:ts|tsx|js|jsx|mts|mjs)$/;

function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Keeps the app's `db/index.*` an import of the live module rather than a bundled
 * copy: pinned code then shares the app's one connection, so a `db.write()` that uses
 * the module's db inside the commit cannot lock against it. Changes to db/index.ts
 * are not pinned.
 */
function appDbExternal(root: string): import("bun").BunPlugin {
  const dbDir = join(root, "db");
  return {
    name: "fast-flow-app-db",
    setup(build) {
      build.onResolve({ filter: /(?:^|\/)db(?:\/index(?:\.[cm]?[jt]sx?)?)?$/ }, (args) => {
        if (!args.path.startsWith(".") && !isAbsolute(args.path)) return undefined;
        const target = resolve(args.importer === "" ? root : dirname(args.importer), args.path);
        const candidates = [
          target,
          ...["ts", "tsx", "js", "jsx", "mts", "mjs"].map((ext) => join(target, `index.${ext}`)),
        ];
        const entry = candidates.find(
          (candidate) =>
            Object.is(dirname(candidate), dbDir) &&
            DB_ENTRY.test(basename(candidate)) &&
            existsSync(candidate),
        );
        return entry === undefined ? undefined : { path: entry, external: true };
      });
    },
  };
}

/**
 * Bundles one flow file and what it imports into one module. Fast's own packages and
 * the app's db/index.* stay imports, so old code shares today's engine, registry and
 * database connection; Bun built-ins and native modules stay external as Bun's bun
 * target leaves them.
 */
export async function bundleFlowFile(root: string, file: string): Promise<FlowBundle> {
  const appRoot = realOrSame(root);
  const result = await Bun.build({
    entrypoints: [realOrSame(file)],
    root: appRoot,
    target: "bun",
    format: "esm",
    external: ["@fast/*"],
    sourcemap: "none",
    plugins: [appDbExternal(appRoot)],
  });
  if (!result.success) {
    const messages = result.logs.map((entry) => String(entry.message ?? entry)).join("\n");
    throw new Error(`could not bundle ${file}:\n${messages}`);
  }
  const output = result.outputs[0];
  if (output === undefined) throw new Error(`bundling ${file} produced no output`);
  const code = normalizeBundle(await output.text(), [appRoot, resolve(root)]);
  return { file: realOrSame(file), version: flowVersionHash(code), code };
}

function siteFile(flow: AnyFlow): string | null {
  const site = flow._compiled.site;
  if (site === null) return null;
  const path = isAbsolute(site) ? site : resolve(process.cwd(), site);
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export interface FlowVersionsOptions {
  readonly store: FlowStore;
  /** The app's root; pinned code is written under `.fast/flows-versions/`. */
  readonly root: string;
  /** The latest bundle of each flow file. */
  readonly bundles: readonly FlowBundle[];
  readonly now?: () => number;
}

export interface FlowVersions {
  /**
   * Saves the latest version of every defined flow: adds it, or gives a version
   * deployed again its code back and clears its retirement. Returns the rows written.
   */
  sync(): VersionRecord[];
  /**
   * Retires versions no live run uses and deletes the code of those retired for the
   * flow's `retain`. Returns the newly retired versions per flow.
   */
  retire(): { readonly flow: string; readonly versions: readonly string[] }[];
  /** Removes the provider and loader: runs go back to the latest code. */
  uninstall(): void;
}

// Each install imports pinned files under a fresh query, so a version imported by an
// earlier install in this process is evaluated again into this install's capture.
let installs = 0;

/** Whether `file` is a plain file (not a link) holding exactly `text`. */
function isFileWith(file: string, text: string): boolean {
  try {
    return lstatSync(file).isFile() && Object.is(readFileSync(file, "utf8"), text);
  } catch {
    return false;
  }
}

/**
 * Makes new runs record their flow's bundle hash and existing runs load their pinned
 * version's stored code, once per process.
 */
export function installFlowVersions(options: FlowVersionsOptions): FlowVersions {
  const { store, root } = options;
  const clock = options.now ?? Date.now;
  const byFile = new Map<string, FlowBundle>();
  for (const bundle of options.bundles) byFile.set(bundle.file, bundle);
  const versionOf = new WeakMap<AnyFlow, string>();
  installs += 1;
  const install = installs;

  function provide(flow: AnyFlow): string {
    const known = versionOf.get(flow);
    if (known !== undefined) return known;
    const file = siteFile(flow);
    const version = (file === null ? undefined : byFile.get(file)?.version) ?? UNVERSIONED;
    versionOf.set(flow, version);
    return version;
  }

  // One import per version: a file defining two flows is loaded once for both.
  const modules = new Map<string, Promise<AnyFlow[]>>();

  function importVersion(version: string, code: string): Promise<AnyFlow[]> {
    // The stored code is the version only when it hashes to it; anything else was not stored
    // by sync() and is never run.
    if (!Object.is(flowVersionHash(code), version)) {
      return Promise.reject(new Error(`stored code for flow version ${version} does not match it`));
    }
    const dir = join(root, VERSIONS_DIR);
    const file = join(dir, `${version}.js`);
    const expected = restoreBundle(code, realOrSame(root));
    // The file on disk is only a cache of the stored code: anything else there (a file a
    // command in the app wrote) is replaced before it is imported.
    if (!isFileWith(file, expected)) {
      mkdirSync(dir, { recursive: true });
      // Written whole then renamed, so another process never imports half a file.
      const partial = `${file}.${randomBase62(8)}.tmp`;
      writeFileSync(partial, expected);
      renameSync(partial, file);
    }
    return captureFlows(() => import(`${file}?install=${install}`));
  }

  async function load(name: string, version: string): Promise<AnyFlow | null> {
    if (!VERSION_FORMAT.test(version)) return null;
    let loading = modules.get(version);
    if (loading === undefined) {
      const row = store.getVersion(name, version);
      if (row === null || row.code === null) return null;
      loading = importVersion(version, row.code);
      modules.set(version, loading);
      // A failed import is tried again on the next run that needs it.
      loading.catch(() => modules.delete(version));
    }
    const flows = await loading;
    return flows.find((flow) => Object.is(flow.name, name)) ?? null;
  }

  _setVersionProvider(provide);
  _setVersionLoader(load);

  function sync(): VersionRecord[] {
    const added: VersionRecord[] = [];
    const now = clock();
    for (const flow of listFlows()) {
      const file = siteFile(flow);
      const bundle = file === null ? undefined : byFile.get(file);
      if (bundle === undefined) continue;
      const record: VersionRecord = {
        flow: flow.name,
        version: bundle.version,
        code: bundle.code,
        createdAt: now,
        retiredAt: null,
      };
      if (store.saveLatestVersion(record)) added.push(record);
    }
    return added;
  }

  function retire(): { flow: string; versions: string[] }[] {
    const now = clock();
    const retired: { flow: string; versions: string[] }[] = [];
    for (const flow of listFlows()) {
      const latest = currentVersion(flow);
      const outcome = store.retireVersions(flow.name, latest, now, flow._compiled.retainMs);
      if (outcome.retired.length > 0) retired.push({ flow: flow.name, versions: outcome.retired });
      for (const version of outcome.purged) {
        modules.delete(version);
        if (!VERSION_FORMAT.test(version)) continue;
        rmSync(join(root, VERSIONS_DIR, `${version}.js`), { force: true });
      }
    }
    return retired;
  }

  return {
    sync,
    retire,
    uninstall() {
      _setVersionProvider(null);
      _setVersionLoader(null);
    },
  };
}

// ---------------------------------------------------------------------------
// A deploy that drops a state live runs occupy
// ---------------------------------------------------------------------------

/** A page renders a run in this state: an event of it, or the flow, says `from: "page"`. */
export function isPageFacing(flow: CompiledFlow, state: string): boolean {
  if (Object.is(flow.from, "page")) return true;
  const events = [...Object.values(flow.states[state]?.on ?? {}), ...Object.values(flow.on)];
  return events.some((event) => Object.is(event.from, "page"));
}

export interface RefusedState {
  readonly flow: string;
  readonly state: string;
  readonly version: string;
  readonly count: number;
  readonly message: string;
}

export interface OrphanReport {
  /** States that stop `fast start`; empty in dev. */
  readonly refused: readonly RefusedState[];
  /** Runs moved onto the latest definition (`migrate` at start, `initial` in dev). */
  readonly moved: readonly UpgradedRun[];
  /** One line per moved group in dev, naming the runs. */
  readonly warnings: readonly string[];
}

export interface OrphanRulesOptions {
  /** `start` refuses unmapped page-facing states; `dev` moves every orphaned run to `initial`. */
  readonly mode: "start" | "dev";
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Checks live runs against the latest definitions. In `start`, a state the latest
 * lacks is fine while the run's pinned code still has it and no page renders it;
 * otherwise `migrate` must map it (those runs move now) or the start is refused.
 * In `dev` nothing is pinned, so such runs move to `migrate`'s state or `initial`.
 */
export async function applyOrphanRules(
  engine: FlowEngine,
  options: OrphanRulesOptions,
): Promise<OrphanReport> {
  const store = await engine.store();
  const refused: RefusedState[] = [];
  const moved: UpgradedRun[] = [];
  const warnings: string[] = [];

  for (const group of store.liveRunGroups()) {
    const latest = lookupFlow(group.flow);
    if (latest === null) continue;
    const compiled = latest._compiled;
    if (compiled.states[group.state] !== undefined) continue;

    if (Object.is(options.mode, "dev")) {
      const report = await engine.upgrade(latest, {
        state: group.state,
        orphansOnly: true,
        fallback: compiled.initial,
        checkData: false,
      });
      moved.push(...report.moved);
      if (report.moved.length > 0) {
        const target = report.moved[0].toState;
        warnings.push(
          `flow "${group.flow}": state "${group.state}" is gone; moved ${plural(report.moved.length, "run")} to "${target}": ${report.moved.map((run) => run.id).join(", ")}`,
        );
      }
      continue;
    }

    // Still runnable on its pinned code, and no page needs to render it with today's.
    let pinned: AnyFlow | null = null;
    let loadError: string | null = null;
    try {
      pinned = await loadRunFlow(group.flow, group.version);
    } catch (error) {
      // Old code that no longer imports cannot run the run: as good as no code.
      loadError = error instanceof Error ? error.message : String(error);
    }
    const keepsRunning =
      pinned !== null &&
      pinned !== latest &&
      pinned._compiled.states[group.state] !== undefined &&
      !isPageFacing(pinned._compiled, group.state);
    if (keepsRunning) continue;

    const mapped = compiled.migrate[group.state];
    if (mapped !== undefined) {
      const report = await engine.upgrade(latest, { state: group.state, from: group.version });
      moved.push(...report.moved);
      for (const unfit of report.unfit) {
        refused.push({
          flow: group.flow,
          state: group.state,
          version: group.version,
          count: 1,
          message: `flow "${group.flow}": run ${unfit.id} in state "${group.state}" cannot move to "${mapped}": ${unfit.reason}`,
        });
      }
      continue;
    }

    const why =
      loadError !== null
        ? `version ${group.version} could not load its stored code: ${loadError}`
        : pinned === null || pinned === latest
          ? "no stored code can run it"
          : "a page renders it with the latest code";
    refused.push({
      flow: group.flow,
      state: group.state,
      version: group.version,
      count: group.count,
      message:
        `flow "${group.flow}": state "${group.state}" is gone from the latest definition, and ${plural(group.count, "live run")} ${group.count === 1 ? "is" : "are"} in it (${why}). ` +
        `Map it with migrate: { ${group.state}: "<state>" } in the flow, or run fast flows upgrade ${group.flow} --map ${group.state}:<state>`,
    });
  }
  return { refused, moved, warnings };
}
