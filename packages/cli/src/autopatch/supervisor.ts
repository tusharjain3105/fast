// PRD-159 FR3: `fast start` as a supervisor, when advisories may swap code.
//
// The supervisor serves no request. It owns the advisory feed, fetches and checks patch
// releases, and runs the app in a worker process (`fast start` itself, under FAST_WORKER=1).
// A swap starts a second worker on the patch, on a private loopback port; the supervisor checks
// its /__fast/health and renders up to three routes on that port, then tells it to listen on
// the shared port (SO_REUSEPORT) and tells the old worker to stop accepting and drain. Any
// failure keeps the old worker, marks the version bad and logs one line.
//
// A supervisor rather than a worker replacing itself: as PID 1 in a container, a process that
// exits takes the container with it, so the process the orchestrator watches must outlive
// every swap. It is the installed CLI and is never patched itself; it runs no app code.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type {
  AdvisoryFeed,
  AdvisoryKeySet,
  AdvisoryPatch,
  AdvisorySeverity,
} from "../../../core/src/advisories/feed";
import {
  type AdvisoryLoader,
  createAdvisoryLoader,
  type FeedSource,
} from "../../../core/src/advisories/loader";
import { type PatchChoice, selectPatch } from "../../../core/src/advisories/select";
import { forwardedExecArgv } from "../run-in-app";
import { isPatchTransient } from "./errors";
import { OVERLAY_ENV, type OverlayMapping, type ServedPatch } from "./overlay";
import { createPatchStore, type InstalledPackage, type PreparedPatch } from "./patch-store";

export const WORKER_ENV = "FAST_WORKER";
export const WORKER_PORT_ENV = "FAST_WORKER_PORT";

/** How long a boot waits for a patch it does not have yet before serving unpatched. */
const BOOT_BUDGET_MS = 5000;
const WORKER_READY_MS = 60_000;
const RETRY_MS = [30_000, 120_000, 600_000, 3_600_000];

export interface InstalledFast extends InstalledPackage {
  /** The package's real folder: what a patched worker's overlay maps. */
  root: string;
  version: string;
}

export interface SupervisorOptions {
  projectPath: string;
  /** The port the app serves on; 0 picks a free one for every worker to share. */
  port: number;
  /** The command that runs this server as a worker: bun, the entry, its arguments. */
  workerCommand: { preload: string; entry: string; args: string[] };
  installed: Record<string, InstalledFast>;
  codeSeverities: ReadonlySet<AdvisorySeverity>;
  source: FeedSource;
  keySet: AdvisoryKeySet;
  patchRoot: string;
  registry?: string;
  intervalMs?: number;
  log: (line: string) => void;
}

/** Messages a worker sends. */
type WorkerMessage =
  | { type: "ready"; port: number; routes: string[]; loaded: ServedPatch[] }
  | { type: "listening"; port: number }
  | { type: "drained" }
  | { type: "applied" };

interface Worker {
  proc: import("bun").Subprocess;
  running: Record<string, string>;
  patches: PreparedPatch[];
  /** Resolves with the first message of a type. */
  next(type: WorkerMessage["type"], timeoutMs: number): Promise<WorkerMessage>;
  send(message: unknown): void;
  draining: boolean;
}

function readBad(file: string): Set<string> {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { bad?: unknown };
    return new Set(
      Array.isArray(parsed.bad) ? parsed.bad.filter((v) => typeof v === "string") : [],
    );
  } catch {
    return new Set();
  }
}

function writeBad(file: string, bad: Set<string>): void {
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify({ bad: [...bad] }), { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } catch {
    // A read-only filesystem: the mark lives in memory until the process exits.
  }
}

function freePort(requested: number): number {
  if (requested !== 0) return requested;
  const probe = Bun.serve({ port: 0, fetch: () => new Response(null) });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}

async function checkWorker(
  port: number,
  routes: string[],
  running: Record<string, string>,
): Promise<string | null> {
  const origin = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${origin}/__fast/health`, { signal: AbortSignal.timeout(10_000) });
    if (health.status !== 200) return `/__fast/health answered ${health.status}`;
    const body = (await health.json()) as { running?: Record<string, string> };
    for (const [name, version] of Object.entries(running)) {
      if (!Object.is(body.running?.[name], version)) {
        return `/__fast/health reports ${name}@${String(body.running?.[name])}, not ${version}`;
      }
    }
    for (const route of routes.slice(0, 3)) {
      const res = await fetch(`${origin}${route}`, {
        signal: AbortSignal.timeout(10_000),
        redirect: "manual",
      });
      await res.arrayBuffer();
      if (res.status >= 500) return `${route} answered ${res.status}`;
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Null when the worker really served every patch from its own folder: what it reports the
 * overlay loaded, by real path, not what it was told to run.
 */
export function checkLoaded(
  expected: readonly PreparedPatch[],
  loaded: readonly ServedPatch[] | undefined,
): string | null {
  for (const patch of expected) {
    const served = loaded?.find((entry) => Object.is(entry.name, patch.name));
    if (served === undefined || served.modules === 0) {
      return `the worker loaded nothing from ${patch.name}@${patch.version}`;
    }
    let folder: string;
    try {
      folder = realpathSync(patch.dir);
    } catch {
      return `${patch.dir} is gone`;
    }
    if (!Object.is(served.version, patch.version) || !Object.is(served.patch, folder)) {
      return `the worker served ${served.name}@${served.version} from ${served.patch}, not ${patch.version} from ${folder}`;
    }
  }
  if ((loaded ?? []).some((entry) => !expected.some((patch) => patch.name === entry.name))) {
    return "the worker served a patch it was not given";
  }
  return null;
}

export async function runSupervisor(options: SupervisorOptions): Promise<never> {
  const { log } = options;
  const sharedPort = freePort(options.port);
  const badFile = join(options.projectPath, ".fast", "cache", "autopatch.json");
  const bad = readBad(badFile);
  const store = createPatchStore({ root: options.patchRoot, registry: options.registry });
  const installedVersions = Object.fromEntries(
    Object.values(options.installed).map((pkg) => [pkg.name, pkg.version]),
  );

  let current: Worker | null = null;
  let swapping = false;
  let stopping = false;
  let retryAt = 0;
  let retryStep = 0;

  function spawnWorker(patches: PreparedPatch[]): Worker {
    const running = { ...installedVersions };
    const mappings: OverlayMapping[] = [];
    for (const patch of patches) {
      const installed = options.installed[patch.name];
      if (installed === undefined) continue;
      mappings.push({
        name: patch.name,
        version: patch.version,
        installed: installed.root,
        patch: patch.dir,
        files: patch.files,
      });
      running[patch.name] = patch.version;
    }
    const waiting = new Map<string, (message: WorkerMessage) => void>();
    const received: WorkerMessage[] = [];
    const proc = Bun.spawn(
      [
        process.execPath,
        // The app's own Bun flags (an instrumentation --preload, say) run in every worker too.
        ...forwardedExecArgv(process.execArgv, process.cwd()),
        "--preload",
        options.workerCommand.preload,
        options.workerCommand.entry,
        ...options.workerCommand.args,
      ],
      {
        cwd: options.projectPath,
        env: {
          ...process.env,
          [WORKER_ENV]: "1",
          [WORKER_PORT_ENV]: String(sharedPort),
          [OVERLAY_ENV]: JSON.stringify(mappings),
          FAST_RERUN_IN_APP: "1",
        },
        stdio: ["inherit", "inherit", "inherit"],
        ipc(message) {
          const typed = message as WorkerMessage;
          const resolve = waiting.get(typed.type);
          // An unawaited "applied" (a later status update) is not kept.
          if (resolve === undefined) {
            if (typed.type !== "applied") received.push(typed);
          } else {
            waiting.delete(typed.type);
            resolve(typed);
          }
        },
      },
    );
    return {
      proc,
      running,
      patches,
      draining: false,
      send: (message) => proc.send(message),
      next(type, timeoutMs): Promise<WorkerMessage> {
        const early = received.findIndex((message) => message.type === type);
        if (early !== -1) return Promise.resolve(received.splice(early, 1)[0] as WorkerMessage);
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            waiting.delete(type);
            reject(new Error(`the worker sent no ${type} within ${timeoutMs / 1000} s`));
          }, timeoutMs);
          waiting.set(type, (message) => {
            clearTimeout(timer);
            resolve(message);
          });
          void proc.exited.then((code) => {
            clearTimeout(timer);
            if (waiting.delete(type)) reject(new Error(`the worker exited (${code})`));
          });
        });
      },
    };
  }

  /** Starts a worker and checks it on its private port. Null and a reason when it fails. */
  async function startChecked(
    patches: PreparedPatch[],
  ): Promise<{ worker: Worker; problem: null } | { worker: null; problem: string }> {
    const worker = spawnWorker(patches);
    try {
      const ready = (await worker.next("ready", WORKER_READY_MS)) as Extract<
        WorkerMessage,
        { type: "ready" }
      >;
      const loadProblem = checkLoaded(patches, ready.loaded);
      if (loadProblem !== null) throw new Error(loadProblem);
      // The shields are in force before the worker is checked or takes any traffic.
      if (loader !== null) {
        worker.send({ type: "status", feed: loader.status(), current: loader.current() });
        await worker.next("applied", WORKER_READY_MS);
      }
      const problem = await checkWorker(ready.port, ready.routes, worker.running);
      if (problem !== null) throw new Error(problem);
      return { worker, problem: null };
    } catch (error) {
      worker.proc.kill("SIGKILL");
      await worker.proc.exited;
      return { worker: null, problem: error instanceof Error ? error.message : String(error) };
    }
  }

  async function goLive(worker: Worker): Promise<void> {
    worker.send({ type: "listen" });
    await worker.next("listening", WORKER_READY_MS);
  }

  function watch(worker: Worker): void {
    void worker.proc.exited.then((code) => {
      if (stopping || worker.draining || current !== worker) return;
      // The serving worker died on its own: the orchestrator restarts the whole server.
      log(`[autopatch] the server process exited (${code}); stopping`);
      process.exit(code ?? 1);
    });
  }

  function choose(feed: AdvisoryFeed | null, allowNew: boolean): PatchChoice | null {
    if (feed === null) return null;
    const choice = selectPatch({
      feed,
      installed: installedVersions,
      running: current?.running,
      codeSeverities: options.codeSeverities,
      bad,
    });
    if (choice === null) return null;
    // A stale feed may re-apply a patch already stored and checked, never start a new one.
    if (!allowNew) {
      const installed = options.installed[choice.patch.name];
      if (installed === undefined || store.verifyStored(choice.patch, installed) === null)
        return null;
    }
    return choice;
  }

  const downloads = new Map<string, Promise<PreparedPatch>>();

  async function prepare(patch: AdvisoryPatch, budgetMs: number | null): Promise<PreparedPatch> {
    const installed = options.installed[patch.name];
    if (installed === undefined) throw new Error(`${patch.name} is not installed`);
    const key = `${patch.name}@${patch.version}`;
    let download = downloads.get(key);
    if (download === undefined) {
      const stored = store.verifyStored(patch, installed);
      if (stored !== null) return stored;
      // One download per version: a boot that gave up waiting leaves it running for later.
      download = store.download(patch, installed).finally(() => downloads.delete(key));
      downloads.set(key, download);
    }
    if (budgetMs === null) return await download;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`not downloaded within ${budgetMs / 1000} s`)),
        budgetMs,
      );
    });
    try {
      return await Promise.race([download, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  function markBad(patch: AdvisoryPatch, reason: string): void {
    bad.add(`${patch.name}@${patch.version}`);
    writeBad(badFile, bad);
    log(
      `[autopatch] ${patch.name}@${patch.version} not applied: ${reason}; marked bad, still serving ${current?.running[patch.name] ?? "the installed version"}`,
    );
  }

  function runningPatches(): PreparedPatch[] {
    return current?.patches ?? [];
  }

  async function swap(choice: PatchChoice): Promise<void> {
    if (swapping || stopping) return;
    swapping = true;
    try {
      let prepared: PreparedPatch;
      try {
        prepared = await prepare(choice.patch, null);
        retryStep = 0;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        // Only a typed transient failure (the network, the registry's answer) is retried;
        // anything else about the patch is final.
        if (isPatchTransient(error)) {
          retryAt = Date.now() + (RETRY_MS[Math.min(retryStep, RETRY_MS.length - 1)] ?? 3_600_000);
          retryStep += 1;
          log(
            `[autopatch] could not fetch ${choice.patch.name}@${choice.patch.version}: ${reason}; trying again later`,
          );
        } else {
          markBad(choice.patch, reason);
        }
        return;
      }
      const patches = [...runningPatches().filter((p) => p.name !== prepared.name), prepared];
      const started = await startChecked(patches);
      if (started.worker === null) {
        markBad(choice.patch, started.problem);
        return;
      }
      const next = started.worker;
      try {
        await goLive(next);
      } catch (error) {
        // It never took the shared port over from the serving worker: stop it, keep that one.
        if (current !== next) {
          next.proc.kill("SIGKILL");
          await next.proc.exited;
        }
        markBad(choice.patch, error instanceof Error ? error.message : String(error));
        return;
      }
      const previous = current;
      current = next;
      watch(next);
      if (previous !== null) {
        previous.draining = true;
        previous.send({ type: "drain" });
        await previous.proc.exited;
      }
      log(
        `[autopatch] now serving ${choice.patch.name}@${choice.patch.version} (${choice.advisory.id}), patched from ${choice.from}`,
      );
      sendStatus();
    } catch (error) {
      log(`[autopatch] swap failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      swapping = false;
    }
  }

  let loader: AdvisoryLoader | null = null;

  function sendStatus(): void {
    if (current === null || loader === null) return;
    try {
      current.send({ type: "status", feed: loader.status(), current: loader.current() });
    } catch {
      // The worker is gone; its exit is handled where it is watched.
    }
  }

  function evaluate(): void {
    if (loader === null || stopping) return;
    sendStatus();
    const status = loader.status();
    if (!status.codeSwaps) return;
    if (Date.now() < retryAt) return;
    const choice = choose(loader.current(), true);
    if (choice !== null) void swap(choice);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (stopping) process.exit(signal === "SIGINT" ? 130 : 143);
      stopping = true;
      const serving = current;
      if (serving === null) process.exit(0);
      serving.proc.kill(signal);
      void serving.proc.exited.then((code) => process.exit(code ?? 0));
    });
  }

  loader = createAdvisoryLoader({
    source: options.source,
    keySet: options.keySet,
    cacheFile: join(options.projectPath, ".fast", "cache", "advisories.json"),
    intervalMs: options.intervalMs,
    log: (line) => log(line),
    onUpdate: () => {
      // After the refresh settles, so status() reflects it.
      queueMicrotask(evaluate);
    },
  });

  // Boot: the cached feed, then a first check, both within the boot budget.
  const bootStarted = Date.now();
  loader.start();
  await Promise.race([loader.settled(), Bun.sleep(BOOT_BUDGET_MS)]);
  const status = loader.status();
  const bootChoice = choose(loader.current(), status.codeSwaps);
  let bootPatches: PreparedPatch[] = [];
  if (bootChoice !== null) {
    const left = Math.max(0, BOOT_BUDGET_MS - (Date.now() - bootStarted));
    try {
      bootPatches = [await prepare(bootChoice.patch, left)];
    } catch (error) {
      log(
        `[autopatch] serving unpatched for now: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  let first = await startChecked(bootPatches);
  if (first.worker === null && bootChoice !== null && bootPatches.length > 0) {
    markBad(bootChoice.patch, first.problem);
    first = await startChecked([]);
  }
  if (first.worker === null) {
    // Unpatched and still failing: the app itself does not start. Its own output said why.
    log(`[autopatch] the server did not start: ${first.problem}`);
    process.exit(1);
  }
  current = first.worker;
  watch(current);
  await goLive(current);
  if (bootPatches.length > 0 && bootChoice !== null) {
    log(
      `[autopatch] serving ${bootChoice.patch.name}@${bootChoice.patch.version} (${bootChoice.advisory.id}), patched from ${bootChoice.from}`,
    );
  }
  sendStatus();
  // A patch not ready at boot, or one a later feed brings: checked again as feeds arrive and
  // on a timer, so an unreachable registry is retried.
  setInterval(evaluate, 30_000);
  evaluate();
  // The supervisor lives as long as its workers; the exit handlers above end it.
  return await new Promise<never>(() => {});
}
