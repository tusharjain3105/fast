// PRD-160 FR3: `fast dev` serves each undeclared page in the mode `fast build` would
// give it. Pages resolve in the resolver's subprocess (resolve-render-mode.ts), in
// batches, never on the request path: a page is served ssr ("resolving") until its
// first result lands. The watcher calls changed(): a page whose page file, layouts,
// middleware or followed imports include the file is forgotten and resolved again.

import { mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import type { RecordedPage, RenderDefault, TablePath } from "./build-render-modes";
import {
  DEV_RENDER_MODES_FILE,
  recordedPage,
  routeDisplay,
  writeDevRenderModes,
} from "./build-render-modes";
import { type FrozenRead, frozenWarning } from "./frozen-values";
import {
  type PageRequest,
  type PageResult,
  resolutionOf,
  type ResolveBatchOptions,
  resolveRenderModeBatch,
} from "./resolve-render-mode";
import {
  _rememberPathModes,
  _rememberRenderMode,
  _setUnresolved,
  forgetRenderMode,
  RESOLVING,
} from "./resolved-render-mode";

export interface DevPage {
  file: string;
  /** The route pattern, e.g. `/posts/:slug`. */
  pattern: string;
  /** Outermost first. */
  layoutFiles: string[];
  /** The page exports a renderMode literal: nothing to resolve. */
  declared: boolean;
}

export interface DevRenderModesOptions extends Pick<
  ResolveBatchOptions,
  "root" | "routesDir" | "compile" | "preferences"
> {
  renderDefault: RenderDefault;
  /** The dev server's pages as they are now. */
  pages: () => readonly DevPage[];
  /** Where to write dev-render-modes.json for Studio's MCP, which runs in another process. */
  recordDir?: string;
  /** A frozen-value warning for the terminal. */
  warn?: (line: string) => void;
  /** How long a burst of watcher events is gathered before a batch starts. */
  debounceMs?: number;
  /** For tests: the batch resolver. */
  resolve?: typeof resolveRenderModeBatch;
  /** The `routes` map as the dev server holds it now (PRD-161). */
  routes?: () => ResolveBatchOptions["routes"];
}

export interface DevRenderModes {
  /** Resolves every undeclared page. */
  start(): void;
  /** A source file changed: re-resolve the pages that depend on it. */
  changed(file: string): void;
  /** Something every page depends on changed (the environment): re-resolve all. */
  changedAll(): void;
  /** Settles once no batch is running or due. */
  idle(): Promise<void>;
  stop(): void;
}

// A result that could not see the page's files: any edit may be the fix.
const FRAGILE = /^(?:import failed|render failed|resolver failed|render timed out)/;
// A layout or middleware added anywhere can cover pages that do not import it yet.
const COVERING_FILE = /^_(?:layout|middleware)\.[cm]?[jt]sx?$/;

const DEFAULT_DEBOUNCE_MS = 30;

function pageResolution(results: readonly PageResult[]): PageResult | undefined {
  // The page as a whole is static only when every path is.
  return results.find((result) => result.mode !== "static") ?? results[0];
}

function frozenOf(results: readonly PageResult[]): FrozenRead[] {
  const seen = new Map<string, FrozenRead>();
  for (const result of results) {
    for (const read of result.frozen ?? []) seen.set(`${read.what}@${read.at}`, read);
  }
  return [...seen.values()];
}

export function createDevRenderModes(options: DevRenderModesOptions): DevRenderModes {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  // Each page's files, from its last result.
  const deps = new Map<string, ReadonlySet<string>>();
  // Pages whose result is current.
  const done = new Set<string>();
  const fragile = new Set<string>();
  // Bumped when a page is forgotten, so a batch that started before keeps nothing for it.
  const versions = new Map<string, number>();
  const records = new Map<string, RecordedPage>();
  const warned = new Map<string, string>();
  // The pages of the batch in flight: their recorded deps are missing (a first
  // resolution) or old (an edit can add an import), so any change drops their result.
  const inFlight = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const resolveBatch = options.resolve ?? resolveRenderModeBatch;

  function writeRecord(): void {
    if (options.recordDir === undefined) return;
    try {
      mkdirSync(options.recordDir, { recursive: true });
      writeDevRenderModes(options.recordDir, options.root, records);
    } catch {
      // Only Studio's MCP reads it; the dev server serves from memory.
    }
  }

  function forget(file: string): void {
    versions.set(file, (versions.get(file) ?? 0) + 1);
    done.delete(file);
    fragile.delete(file);
    records.delete(file);
    forgetRenderMode(file);
  }

  function keep(page: DevPage, results: readonly PageResult[]): void {
    const first = results[0];
    deps.set(page.file, new Set(first?.deps ?? [page.file, ...page.layoutFiles]));
    done.add(page.file);
    forgetRenderMode(page.file);
    const whole = pageResolution(results);
    // Declared through something other than a literal: the module's export answers.
    if (whole === undefined || whole.source !== "auto") return;
    if (FRAGILE.test(whole.reason ?? "")) fragile.add(page.file);
    const resolution = resolutionOf(whole);
    delete resolution.frozen;
    const frozen = whole.mode === "static" ? frozenOf(results) : [];
    if (frozen.length > 0) resolution.frozen = frozen;
    _rememberRenderMode(page.file, resolution);
    const paths: TablePath[] = results.map((result) => ({
      path: result.path,
      ...resolutionOf(result),
    }));
    if (results.some((result) => result.path !== page.pattern)) {
      _rememberPathModes(
        page.file,
        new Map(results.map((result) => [result.path, resolutionOf(result)])),
      );
    }
    const recorded = recordedPage(page.pattern, paths, new Map());
    if (recorded !== null) records.set(page.file, recorded);
    warnFrozen(page, frozen);
  }

  function warnFrozen(page: DevPage, frozen: readonly FrozenRead[]): void {
    if (frozen.length === 0) {
      warned.delete(page.file);
      return;
    }
    const line = frozenWarning(routeDisplay(page.pattern), frozen);
    if (Object.is(warned.get(page.file), line)) return;
    warned.set(page.file, line);
    options.warn?.(line);
  }

  function pending(): DevPage[] {
    return options.pages().filter((page) => !page.declared && !done.has(page.file));
  }

  async function runBatches(): Promise<void> {
    do {
      again = false;
      const pages = pending();
      if (pages.length === 0 || stopped) break;
      const started = new Map(pages.map((page) => [page.file, versions.get(page.file) ?? 0]));
      for (const page of pages) inFlight.add(page.file);
      const requests: PageRequest[] = pages.map((page) => ({
        file: page.file,
        pattern: page.pattern,
        layoutFiles: page.layoutFiles,
        expandParams: true,
      }));
      let results: PageResult[][];
      try {
        results = await resolveBatch(
          {
            root: options.root,
            routesDir: options.routesDir,
            compile: options.compile,
            preferences: options.preferences,
            routes: options.routes?.(),
            reportDeps: true,
            remember: false,
          },
          requests,
        );
      } catch {
        // The pages stay ssr, resolving; the next change tries again.
        inFlight.clear();
        break;
      }
      inFlight.clear();
      if (stopped) break;
      const listed = new Set(options.pages().map((page) => page.file));
      for (const [i, page] of pages.entries()) {
        const current = versions.get(page.file) ?? 0;
        if (!Object.is(current, started.get(page.file)) || !listed.has(page.file)) {
          again = true;
          continue;
        }
        keep(page, results[i] ?? []);
      }
      writeRecord();
    } while (again || pending().length > 0);
  }

  function run(): void {
    if (running !== null) {
      again = true;
      return;
    }
    running = runBatches().finally(() => {
      running = null;
      if (again && !stopped) schedule();
    });
  }

  function schedule(): void {
    if (stopped || options.renderDefault === "ssr") return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      run();
    }, debounceMs);
  }

  function dropGone(): void {
    const listed = new Set(options.pages().map((page) => page.file));
    for (const file of [...deps.keys(), ...done]) {
      if (listed.has(file)) continue;
      forget(file);
      deps.delete(file);
      warned.delete(file);
    }
  }

  return {
    start() {
      _setUnresolved(
        options.renderDefault === "ssr"
          ? { mode: "ssr", source: "auto", reason: 'render.default "ssr"' }
          : { mode: "ssr", source: "auto", reason: RESOLVING },
      );
      schedule();
    },
    changed(file) {
      if (COVERING_FILE.test(basename(file))) {
        this.changedAll();
        return;
      }
      for (const page of options.pages()) {
        const depends = deps.get(page.file)?.has(file) === true || Object.is(page.file, file);
        if (depends || fragile.has(page.file) || inFlight.has(page.file)) forget(page.file);
      }
      dropGone();
      writeRecord();
      schedule();
    },
    changedAll() {
      for (const page of options.pages()) forget(page.file);
      dropGone();
      writeRecord();
      schedule();
    },
    async idle() {
      while (timer !== null || running !== null) {
        if (running !== null) await running;
        else await Bun.sleep(debounceMs + 1);
      }
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      _setUnresolved();
      if (options.recordDir !== undefined) {
        rmSync(join(options.recordDir, DEV_RENDER_MODES_FILE), { force: true });
      }
    },
  };
}
