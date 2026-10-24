import { createLoadGuard } from "../../../harness/src/load";
import type { LoadGuard } from "../../../harness/src/load";
import type {
  MeasuredScenario,
  RunConditions,
  Scenario,
  Suite,
  SuiteContext,
} from "../../../harness/src/runner";
import { TIMING_TOLERANCE } from "../../self/src/timing";
import { SESSION_COOKIE } from "../apps/shared/batteries";
import {
  BARE_PROFILE,
  BATTERIES_PROFILE,
  BATTERIES_ROUTES,
  checkConformance,
  ROUTES,
} from "./conformance";
import type { LoadedRoute } from "./conformance";
import { runK6 } from "./k6";
import { prepareTarget, SERVER_TARGETS, startServer } from "./servers";
import type { RunningServer, ServerTarget } from "./servers";

// 1000 is opt-in: macOS caps a listen backlog at kern.ipc.somaxconn (128 by default),
// so 1000 connections opening at once are reset by the kernel, not the framework.
// Raising it needs sudo; FAST_BENCH_SERVER_1000=1 adds the level on a machine that has.
const DEFAULT_CONNECTIONS = [50, 200];
const RAISED_BACKLOG_CONNECTIONS = 1000;

export function connectionLevels(options: { quick?: boolean; with1000?: boolean }): number[] {
  if (options.quick === true) return DEFAULT_CONNECTIONS.slice(0, 1);
  return options.with1000 === true
    ? [...DEFAULT_CONNECTIONS, RAISED_BACKLOG_CONNECTIONS]
    : DEFAULT_CONNECTIONS;
}
/** Seconds of load per measured run. PRD-68's gate takes the median of the 3 runs. */
const DURATION_SECONDS = 5;
const ITERATIONS = 3;

export interface ServerSuiteOptions {
  /** 50 connections only, 1-second runs: for the suite's own tests. Recorded as quick mode. */
  quick?: boolean;
  /** Adds 1000 connections; only meaningful where the kernel backlog was raised. */
  with1000?: boolean;
  targets?: ServerTarget[];
  /** Defaults to the harness guard: half the cores, read before and after each run. */
  loadGuard?: (log: (line: string) => void) => LoadGuard;
}

/** kern.ipc.somaxconn on macOS, net.core.somaxconn on Linux; null where neither reads. */
export function listenBacklogLimit(): number | null {
  const proc =
    process.platform === "darwin"
      ? Bun.spawnSync(["sysctl", "-n", "kern.ipc.somaxconn"])
      : Bun.spawnSync(["cat", "/proc/sys/net/core/somaxconn"]);
  const value = Number(proc.stdout.toString().trim());
  return proc.exitCode === 0 && Number.isInteger(value) && value > 0 ? value : null;
}

function scenarioFor(
  target: ServerTarget,
  route: LoadedRoute,
  connections: number,
  duration: string,
  guard: LoadGuard,
): MeasuredScenario {
  let server: RunningServer | null = null;
  // Its own scenario name, so a batteries run is never compared with a bare one.
  const name = `${target.batteries === true ? "batteries-" : ""}${route.name}/c=${connections}`;
  const label = `${target.id} ${name}`;
  return {
    name,
    framework: target.framework,
    runtime: target.runtime,
    warmup: 1,
    iterations: ITERATIONS,
    metrics: {
      rps: { unit: "req/s", better: "higher", tolerance: TIMING_TOLERANCE },
      p50: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
      p99: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
      // Any error is news: no tolerance.
      errorRate: { unit: "fraction", better: "lower" },
    },
    setup: async () => {
      await guard.begin(label);
      server = await startServer(target);
    },
    run: async () => {
      if (server === null) throw new Error(`${name} ${target.id}: no server running`);
      const result = await runK6({
        url: `${server.url}${route.path}`,
        method: route.method,
        body: route.requestBody,
        connections,
        duration,
        ...(target.batteries === true ? { cookie: SESSION_COOKIE } : {}),
      });
      return { ...result };
    },
    teardown: async () => {
      await server?.stop();
      server = null;
      await guard.end(label);
    },
  };
}

async function conformingTargets(
  targets: ServerTarget[],
  log: (line: string) => void,
): Promise<ServerTarget[]> {
  const passed: ServerTarget[] = [];
  for (const target of targets) {
    let problems: string[];
    try {
      prepareTarget(target);
      const server = await startServer(target);
      try {
        problems = await checkConformance(
          server.url,
          target.batteries === true ? BATTERIES_PROFILE : BARE_PROFILE,
        );
      } finally {
        await server.stop();
      }
    } catch (error) {
      problems = [error instanceof Error ? error.message : String(error)];
    }
    if (problems.length === 0) {
      passed.push(target);
      continue;
    }
    log(`  ${target.id}: fails conformance, excluded from this run`);
    for (const problem of problems) log(`    ${problem}`);
  }
  return passed;
}

export function createServerSuite(options: ServerSuiteOptions = {}): Suite {
  const quick = options.quick ?? false;
  let environment: Record<string, string> = {};
  let overrides: Record<string, string> = {};
  let guard: LoadGuard | null = null;
  return {
    name: "server",
    scenarios: async (context: SuiteContext): Promise<Scenario[]> => {
      guard = (options.loadGuard ?? ((log) => createLoadGuard({ log })))(context.log);
      context.log(`  ${guard.describe()}`);
      const active = guard;
      const allNames = [...new Set([...ROUTES, ...BATTERIES_ROUTES].map((route) => route.name))];
      const wanted = context.routes ?? [];
      const unknown = wanted.filter((name) => !allNames.includes(name));
      if (unknown.length > 0) {
        throw new Error(`unknown route(s) ${unknown.join(", ")}; known: ${allNames.join(", ")}`);
      }
      const levels =
        (context.connections ?? []).length > 0
          ? (context.connections ?? [])
          : connectionLevels({ quick, with1000: options.with1000 });
      const seconds = context.durationSeconds ?? (quick ? 1 : DURATION_SECONDS);
      const duration = `${seconds}s`;
      // A different window measures something else, so it is compared but never a baseline.
      overrides = seconds === (quick ? 1 : DURATION_SECONDS) ? {} : { duration };
      const chosen = (options.targets ?? SERVER_TARGETS).filter(
        (target) =>
          (context.only.length === 0 || context.only.includes(target.framework.name)) &&
          (context.runtime === null || target.runtime.name === context.runtime) &&
          (context.batteries !== false || target.batteries !== true),
      );
      const targets = await conformingTargets(chosen, context.log);
      const k6 = Bun.spawnSync([Bun.which("k6") ?? "k6", "version"])
        .stdout.toString()
        .trim();
      const backlog = listenBacklogLimit();
      if (backlog !== null && backlog < Math.max(...levels)) {
        context.log(
          `  warning: the kernel caps a listen backlog at ${backlog} connections, below ${Math.max(...levels)}: connections beyond it are reset while k6 opens them, and count as errors`,
        );
      }
      environment = {
        k6: k6.split(" ")[1] ?? k6,
        "load-duration": duration,
        connections: levels.join(","),
        ...(backlog === null ? {} : { somaxconn: String(backlog) }),
      };
      const scenarios: Scenario[] = [];
      // Route, then level, then framework: each server runs alone, and the frameworks
      // take turns, so a slow stretch of the machine does not land on one of them.
      const names = wanted.length === 0 ? allNames : allNames.filter((n) => wanted.includes(n));
      for (const name of names) {
        for (const connections of levels) {
          for (const target of targets) {
            const routes = target.batteries === true ? BATTERIES_ROUTES : ROUTES;
            const route = routes.find((candidate) => candidate.name === name);
            if (route === undefined) continue;
            scenarios.push(scenarioFor(target, route, connections, duration, active));
          }
        }
      }
      return scenarios;
    },
    conditions: (): Partial<RunConditions> => ({
      mode: quick ? "quick" : "standard",
      environment,
      overrides,
      ...(guard === null
        ? {}
        : {
            load: { threshold: guard.threshold, records: guard.records() },
            invalid: guard.violations(),
          }),
    }),
  };
}

export const serverSuite: Suite = createServerSuite({
  quick: process.env.FAST_BENCH_SERVER_QUICK === "1",
  with1000: process.env.FAST_BENCH_SERVER_1000 === "1",
});
