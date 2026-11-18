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
  BATTERIES_ROUTES,
  checkConformance,
  checkSocketConformance,
  profileFor,
  responseBytes,
  ROUTES,
  SOCKET_ROUTES,
} from "./conformance";
import type { LoadedRoute, SocketRoute } from "./conformance";
import { runK6, runK6Socket } from "./k6";
import type { LoadResult } from "./k6";
import { checkSecurityConformance } from "./security-conformance";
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
/** Quick mode's runs: short enough for `--against elysia --quick` to finish in under 10 minutes. */
export const QUICK_SECONDS = 2;
const ITERATIONS = 3;

export interface ServerSuiteOptions {
  /** 50 connections only, short runs, as `--quick` asks per run. Recorded as quick mode. */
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

// One room, fixed: the levels measure many independent clients, this measures one fan-out.
const BROADCAST_CLIENTS = 100;
// Time for every client to join the room before the sender starts.
const BROADCAST_SETTLE_MS = 1000;

const LATENCY_METRICS = {
  p50: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
  p99: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
  // Any error is news: no tolerance.
  errorRate: { unit: "fraction", better: "lower" },
} as const;

// Bytes of one response body, beside rps: a full-stack framework's /ssr carries its own
// scripts and hydration data, and this shows how much. Exact, so no tolerance.
const BYTES_METRIC = { unit: "B", better: "lower" } as const;

function measuredScenario(
  target: ServerTarget,
  name: string,
  rpsUnit: string,
  guard: LoadGuard,
  load: (server: RunningServer) => Promise<LoadResult>,
  /** HTTP scenarios: the size of one response body, read once per server start. */
  bytes?: (server: RunningServer) => Promise<number>,
): MeasuredScenario {
  let server: RunningServer | null = null;
  let size = 0;
  const label = `${target.id} ${name}`;
  return {
    name,
    framework: target.framework,
    runtime: target.runtime,
    warmup: 1,
    iterations: ITERATIONS,
    metrics: {
      rps: { unit: rpsUnit, better: "higher", tolerance: TIMING_TOLERANCE },
      ...(bytes === undefined ? {} : { bytes: BYTES_METRIC }),
      ...LATENCY_METRICS,
    },
    setup: async () => {
      await guard.begin(label);
      server = await startServer(target);
      if (bytes !== undefined) size = await bytes(server);
    },
    run: async () => {
      if (server === null) throw new Error(`${name} ${target.id}: no server running`);
      const result = await load(server);
      return bytes === undefined ? { ...result } : { ...result, bytes: size };
    },
    teardown: async () => {
      await server?.stop();
      server = null;
      await guard.end(label);
    },
  };
}

function scenarioFor(
  target: ServerTarget,
  route: LoadedRoute,
  connections: number,
  duration: string,
  guard: LoadGuard,
): MeasuredScenario {
  // Its own scenario name, so a batteries run is never compared with a bare one.
  const name = `${target.batteries === true ? "batteries-" : ""}${route.name}/c=${connections}`;
  return measuredScenario(
    target,
    name,
    "req/s",
    guard,
    (server) =>
      runK6({
        url: `${server.url}${route.path}`,
        method: route.method,
        body: route.requestBody,
        connections,
        duration,
        ...(target.batteries === true ? { cookie: SESSION_COOKIE } : {}),
      }),
    (server) => responseBytes(server.url, route, profileFor(target)),
  );
}

function socketScenarioFor(
  target: ServerTarget,
  route: SocketRoute,
  connections: number,
  seconds: number,
  guard: LoadGuard,
): MeasuredScenario {
  const broadcast = route.name === "ws-broadcast";
  return measuredScenario(target, `${route.name}/c=${connections}`, "msg/s", guard, (server) =>
    runK6Socket({
      url: `${server.url.replace(/^http/, "ws")}${route.path}`,
      scenario: broadcast ? "broadcast" : "echo",
      connections,
      seconds,
      ...(broadcast ? { settleMs: BROADCAST_SETTLE_MS } : {}),
    }),
  );
}

interface ConformingTargets {
  targets: ServerTarget[];
  /** Ids of the targets that also passed the WebSocket checks. */
  sockets: Set<string>;
  /** "<id>: fails conformance" per target dropped from the run. */
  excluded: string[];
}

function logProblems(log: (line: string) => void, heading: string, problems: string[]): void {
  log(heading);
  for (const problem of problems) log(`    ${problem}`);
}

async function conformingTargets(
  targets: ServerTarget[],
  checkSockets: boolean,
  log: (line: string) => void,
): Promise<ConformingTargets> {
  const passed: ServerTarget[] = [];
  const sockets = new Set<string>();
  const excluded: string[] = [];
  for (const target of targets) {
    let problems: string[];
    let socketProblems: string[] = [];
    const wantsSockets = checkSockets && target.sockets === true;
    try {
      prepareTarget(target);
      const server = await startServer(target);
      try {
        problems = await checkConformance(server.url, profileFor(target));
        if (problems.length === 0 && target.equalSecurity === true) {
          const security = await checkSecurityConformance(server.url, {
            cookie: target.batteries === true ? SESSION_COOKIE : undefined,
          });
          problems = security.map((problem) => `security: ${problem}`);
        }
        if (wantsSockets) socketProblems = await checkSocketConformance(server.url);
      } finally {
        await server.stop();
      }
    } catch (error) {
      problems = [error instanceof Error ? error.message : String(error)];
    }
    if (problems.length > 0) {
      logProblems(log, `  ${target.id}: fails conformance, excluded from this run`, problems);
      excluded.push(`${target.id}: fails conformance`);
      continue;
    }
    passed.push(target);
    if (target.conformance === "full-stack") {
      log(
        `  ${target.id}: full-stack conformance, /ssr checked for the rendered list inside its own document; its size is in each scenario's bytes`,
      );
    }
    if (!wantsSockets) continue;
    if (socketProblems.length === 0) {
      sockets.add(target.id);
      continue;
    }
    logProblems(
      log,
      `  ${target.id}: fails WebSocket conformance, excluded from the ws scenarios`,
      socketProblems,
    );
  }
  return { targets: passed, sockets, excluded };
}

export function createServerSuite(options: ServerSuiteOptions = {}): Suite {
  let quick = options.quick ?? false;
  let environment: Record<string, string> = {};
  let overrides: Record<string, string> = {};
  let guard: LoadGuard | null = null;
  let excludedTargets: string[] = [];
  return {
    name: "server",
    frameworks: [
      ...new Set((options.targets ?? SERVER_TARGETS).map((target) => target.framework.name)),
    ],
    scenarios: async (context: SuiteContext): Promise<Scenario[]> => {
      quick = (options.quick ?? false) || context.quick === true;
      guard = (options.loadGuard ?? ((log) => createLoadGuard({ log })))(context.log);
      context.log(`  ${guard.describe()}`);
      const active = guard;
      const allNames = [
        ...new Set([...ROUTES, ...BATTERIES_ROUTES, ...SOCKET_ROUTES].map((route) => route.name)),
      ];
      const wanted = context.routes ?? [];
      const unknown = wanted.filter((name) => !allNames.includes(name));
      if (unknown.length > 0) {
        throw new Error(`unknown route(s) ${unknown.join(", ")}; known: ${allNames.join(", ")}`);
      }
      const levels =
        (context.connections ?? []).length > 0
          ? (context.connections ?? [])
          : connectionLevels({ quick, with1000: options.with1000 });
      const defaultSeconds = quick ? QUICK_SECONDS : DURATION_SECONDS;
      const seconds = context.durationSeconds ?? defaultSeconds;
      const duration = `${seconds}s`;
      // A different window measures something else, so it is compared but never a baseline.
      overrides = seconds === defaultSeconds ? {} : { duration };
      const chosen = (options.targets ?? SERVER_TARGETS).filter(
        (target) =>
          (context.only.length === 0
            ? target.optIn !== true
            : context.only.includes(target.framework.name)) &&
          (context.runtime === null || target.runtime.name === context.runtime) &&
          (context.batteries !== false || target.batteries !== true),
      );
      // --against is PRD-153's HTTP check: WebSockets only when --routes names them.
      const defaultNames =
        (context.against ?? null) === null
          ? allNames
          : allNames.filter((name) => !SOCKET_ROUTES.some((route) => route.name === name));
      const names = wanted.length === 0 ? defaultNames : allNames.filter((n) => wanted.includes(n));
      const socketRoutes = SOCKET_ROUTES.filter((route) => names.includes(route.name));
      const { targets, sockets, excluded } = await conformingTargets(
        chosen,
        socketRoutes.length > 0,
        context.log,
      );
      const k6 = Bun.spawnSync([Bun.which("k6") ?? "k6", "version"])
        .stdout.toString()
        .trim();
      const backlog = listenBacklogLimit();
      if (backlog !== null && backlog < Math.max(...levels)) {
        context.log(
          `  warning: the kernel caps a listen backlog at ${backlog} connections, below ${Math.max(...levels)}: connections beyond it are reset while k6 opens them, and count as errors`,
        );
      }
      excludedTargets = excluded;
      environment = {
        k6: k6.split(" ")[1] ?? k6,
        "load-duration": duration,
        connections: levels.join(","),
        ...(backlog === null ? {} : { somaxconn: String(backlog) }),
      };
      const scenarios: Scenario[] = [];
      // Route, then level, then framework: each server runs alone, and the frameworks
      // take turns, so a slow stretch of the machine does not land on one of them.
      for (const name of names) {
        const socketRoute = socketRoutes.find((route) => route.name === name);
        if (socketRoute !== undefined) {
          const socketLevels = socketRoute.name === "ws-broadcast" ? [BROADCAST_CLIENTS] : levels;
          for (const connections of socketLevels) {
            for (const target of targets.filter((candidate) => sockets.has(candidate.id))) {
              scenarios.push(socketScenarioFor(target, socketRoute, connections, seconds, active));
            }
          }
          continue;
        }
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
      excluded: excludedTargets,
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
