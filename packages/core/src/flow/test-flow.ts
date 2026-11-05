// testFlow (PRD-149 FR8): one flow's runs driven from `bun test` through the real engine
// and runner, on an in-memory SQLite store with a fake clock. Nothing global changes:
// the default engine, the registry and the disk are left alone.

import { Database } from "bun:sqlite";

import { parseDuration } from "./duration";
import type { Duration } from "./duration";
import { resolveRunRef } from "./keys";
import { registryFlows } from "./registry";
import type { FlowResolver } from "./registry";
import { createFlowRunner } from "./runner";
import { createSqliteFlowStore } from "./sqlite-store";
import type { EventRecord, RunRecord, TimerRecord } from "./store";
import type {
  AnyEffect,
  AnyFlow,
  BuiltInState,
  EffectContext,
  ErasedRun,
  FlowData,
  FlowDefinition,
  ListQuery,
  RunDetails,
  RunHistoryEntry,
  RunRef,
  RunSnapshot,
  RunTimer,
  SendOptions,
  SendResult,
  StartOptions,
} from "./types";

/** 2026-01-01T00:00:00Z: where every harness's clock starts unless told otherwise. */
export const TEST_FLOW_EPOCH = Date.UTC(2026, 0, 1);
// Bounds a flow whose work keeps coming due at the same instant (a timer loop).
const MAX_ROUNDS = 10_000;

export interface TestFlowOptions<DI = FlowData> {
  /** The run's per key. Default `{ visitor: "test-visitor" }`, `{ user }` from `userKey` data, or `data` for a per function. */
  readonly key?: RunRef;
  /** The run's start data. Given, the run is started with it before the first event, as server code would. */
  readonly data?: DI;
  /** `record` (default) saves each effect's name and args without calling it; `run` calls it. */
  readonly effects?: "record" | "run";
  /** The fake clock's start, in epoch milliseconds. */
  readonly now?: number;
  /** Other flows this one starts, so their timers and effects run too. */
  readonly flows?: readonly AnyFlow[];
}

/** One effect the runner executed: in `record` mode, a call saved instead of made. */
export interface RecordedEffect {
  readonly flow: string;
  readonly runId: string;
  readonly name: string;
  readonly args: unknown;
  readonly key: string;
  readonly attempt: number;
}

export interface TestFlowEffects {
  /** Effect names in the order they ran (or were recorded). `run` mode lists every try. */
  names(): string[];
  calls(): RecordedEffect[];
  /** Calls the real function of each recorded effect of that name not yet run, in order. */
  run(name: string): Promise<unknown[]>;
}

/** The server API (`flow.start`, `send`, `get`, `list`, `erase`) on the harness's store and clock. */
export interface TestFlowServer<S extends string, D, DI> {
  start(input?: DI, options?: StartOptions): Promise<RunSnapshot<S | BuiltInState, D>>;
  send(ref: RunRef, event: string, input?: unknown, options?: SendOptions): Promise<SendResult>;
  get(ref: RunRef): Promise<RunDetails<S | BuiltInState, D> | ErasedRun | null>;
  list(query?: ListQuery<S | BuiltInState>): Promise<RunSnapshot<S | BuiltInState, D>[]>;
  erase(ref: RunRef): Promise<ErasedRun[]>;
}

export interface TestFlow<S extends string = string, D = FlowData, DI = FlowData> {
  readonly key: RunRef;
  /** The run's state, or `initial` before it exists. */
  readonly state: S | BuiltInState;
  readonly data: D;
  /** The run; throws before it exists. */
  readonly run: RunSnapshot<S | BuiltInState, D>;
  readonly history: RunHistoryEntry[];
  /** The run's timer rows: pending ones, and effect-only ones fired in the current state. */
  readonly timers: RunTimer[];
  /** The fake clock, in epoch milliseconds. */
  readonly now: number;
  readonly effects: TestFlowEffects;
  readonly server: TestFlowServer<S, D, DI>;
  /** The in-memory database the steps commit to, for `db.write()` assertions. */
  readonly database: Database;
  start(input?: DI): Promise<RunSnapshot<S | BuiltInState, D>>;
  /** Sends one event to the run (server sender unless `options.sender` says `page`). */
  send(event: string, input?: unknown, options?: SendOptions): Promise<SendResult>;
  /** Moves the clock on, firing due timers and effects in order on the way. */
  advance(by: Duration | number): Promise<void>;
  /** The run with its timers, effects and history; null before it exists or once erased. */
  get(): Promise<RunDetails<S | BuiltInState, D> | null>;
  close(): void;
}

function defaultKey(flow: AnyFlow, options: TestFlowOptions<unknown>): RunRef {
  if (options.key !== undefined) return options.key;
  const compiled = flow._compiled;
  const data = typeof options.data === "object" && options.data !== null ? options.data : null;
  if (typeof compiled.per === "function") {
    if (data !== null) return data;
    throw new Error(
      `testFlow(): flow "${flow.name}" is keyed by a per function; pass key (such as { orderId: "o1" }) or data it can read the key from`,
    );
  }
  if (Object.is(compiled.per, "user")) {
    const user =
      compiled.userKey === null || data === null ? undefined : Reflect.get(data, compiled.userKey);
    return { user: typeof user === "string" && user.length > 0 ? user : "test-user" };
  }
  return { visitor: "test-visitor" };
}

function historyEntry(event: EventRecord): RunHistoryEntry {
  return {
    eventId: event.eventId,
    name: event.name,
    input: event.input,
    result: event.result,
    actor: event.actor,
    sender: event.sender,
    at: event.at,
  };
}

function timerEntry(timer: TimerRecord): RunTimer {
  return {
    id: timer.id,
    dueAt: timer.dueAt,
    target: timer.target,
    firedAt: timer.firedAt,
    failedAt: timer.failedAt,
    attempts: timer.attempts,
    lastError: timer.lastError,
  };
}

/** Runs `definition` on an in-memory store with a fake clock and recorded effects (FR8). */
export function testFlow<S extends string, D, DI>(
  definition: FlowDefinition<S, D, DI>,
  options: TestFlowOptions<DI> = {},
): TestFlow<S, D, DI> {
  const mode = options.effects ?? "record";
  const key = defaultKey(definition, options);
  const resolvedKey = resolveRunRef(definition._compiled, key);
  let clock = options.now ?? TEST_FLOW_EPOCH;
  let currentId: string | null = null;
  let autoStarted = false;

  const database = new Database(":memory:");
  const store = createSqliteFlowStore(database);
  const local = new Map<string, AnyFlow>();
  for (const flow of [definition, ...(options.flows ?? [])]) local.set(flow.name, flow);

  const recorded: RecordedEffect[] = [];
  const unrun: { readonly call: RecordedEffect; readonly fn: AnyEffect }[] = [];
  const runnerErrors: string[] = [];
  const reportedTimerErrors = new Set<string>();

  // The harness's own definitions win over the registry, which other tests may reset.
  const flows: FlowResolver = {
    lookup: (name) => local.get(name) ?? registryFlows.lookup(name),
    list() {
      const byName = new Map(registryFlows.list().map((flow) => [flow.name, flow]));
      for (const [name, flow] of local) byName.set(name, flow);
      return [...byName.values()];
    },
    loadRun: async (name, version) => local.get(name) ?? registryFlows.loadRun(name, version),
    async loadEffect(flowName, version, name) {
      const owner = local.get(flowName) ?? (await registryFlows.loadRun(flowName, version));
      const effects = owner?._compiled.effects;
      if (effects === undefined || !Object.hasOwn(effects, name)) return null;
      const fn = effects[name] as AnyEffect;
      const wrapped = (args: never, context: EffectContext): unknown => {
        const call: RecordedEffect = {
          flow: flowName,
          runId: context.run.id,
          name,
          args,
          key: context.key,
          attempt: context.attempt,
        };
        recorded.push(call);
        if (Object.is(mode, "run")) return fn(args, context);
        unrun.push({ call, fn });
        return undefined;
      };
      return wrapped;
    },
  };

  const runner = createFlowRunner({
    store,
    now: () => clock,
    flows,
    onError: (error, what) =>
      runnerErrors.push(`${what}: ${error instanceof Error ? error.message : String(error)}`),
  });
  const engine = runner.engine;

  function flowNames(): string[] {
    return flows.list().map((flow) => flow.name);
  }

  // A timer step that throws is recorded on its row and retried; a test should hear of it.
  function throwFailures(): void {
    const failures = database
      .query(
        "SELECT id, run_id, attempts, last_error FROM fast_flow_timers WHERE last_error IS NOT NULL",
      )
      .all() as { id: string; run_id: string; attempts: number; last_error: string }[];
    for (const failure of failures) {
      const seen = `${failure.id}:${failure.attempts}`;
      if (reportedTimerErrors.has(seen)) continue;
      reportedTimerErrors.add(seen);
      throw new Error(
        `testFlow(): timer ${failure.id} of run ${failure.run_id} threw: ${failure.last_error}`,
      );
    }
    const runnerError = runnerErrors.shift();
    if (runnerError !== undefined) throw new Error(`testFlow(): ${runnerError}`);
  }

  // Runs everything due at the current instant, including work that work queues.
  async function drain(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const result = await runner.tick();
      await runner.settle();
      throwFailures();
      if (result.timers + result.effects + result.expired === 0) return;
    }
    throw new Error("testFlow(): work kept coming due at the same instant; do two timers loop?");
  }

  async function advanceTo(target: number): Promise<void> {
    let previous: number | null = null;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const due = store.nextDueAt(flowNames());
      if (due === null || due > target) break;
      if (Object.is(due, previous) && due <= clock) {
        throw new Error(`testFlow(): work due at ${new Date(due).toISOString()} was not picked up`);
      }
      previous = due;
      clock = Math.max(clock, due);
      await drain();
    }
    clock = Math.max(clock, target);
    await drain();
  }

  function advance(by: Duration | number): Promise<void> {
    const ms = typeof by === "number" ? by : parseDuration(by);
    if (ms === null || !Number.isFinite(ms) || ms < 0) {
      throw new Error(
        `testFlow(): advance(${JSON.stringify(by)}): not a duration (such as 30s, 10m, 1h, 3d) or a number of milliseconds`,
      );
    }
    return advanceTo(clock + ms);
  }

  // The live run for the harness's key, else the last run it addressed (ended or erased).
  function current(): RunRecord | null {
    if (Object.is(resolvedKey.kind, "key")) {
      const live = store.findLiveRun(definition.name, (resolvedKey as { key: string }).key);
      if (live !== null) {
        currentId = live.id;
        return live;
      }
    }
    return currentId === null ? null : store.getRun(currentId);
  }

  async function start(input?: DI): Promise<RunSnapshot<S | BuiltInState, D>> {
    autoStarted = true;
    const run = await engine.start(definition, input ?? options.data ?? {}, { key });
    currentId = run.id;
    await drain();
    return run as RunSnapshot<S | BuiltInState, D>;
  }

  async function send(
    event: string,
    input?: unknown,
    sendOptions?: SendOptions,
  ): Promise<SendResult> {
    if (options.data !== undefined && !autoStarted && current() === null) await start();
    const result = await engine.send(definition, key, event, input, sendOptions);
    if (result.runId !== null) currentId = result.runId;
    await drain();
    return result;
  }

  async function get(): Promise<RunDetails<S | BuiltInState, D> | null> {
    const run = current();
    if (run === null) return null;
    const details = await engine.get(definition, { id: run.id });
    return details === null || details.erased ? null : (details as RunDetails<S | BuiltInState, D>);
  }

  const effects: TestFlowEffects = {
    names: () => recorded.map((call) => call.name),
    calls: () => [...recorded],
    async run(name) {
      if (!recorded.some((call) => Object.is(call.name, name))) {
        throw new Error(`testFlow(): no recorded effect "${name}"`);
      }
      const due = unrun.filter((entry) => Object.is(entry.call.name, name));
      const results: unknown[] = [];
      for (const entry of due) {
        unrun.splice(unrun.indexOf(entry), 1);
        const { call } = entry;
        results.push(
          await entry.fn(call.args as never, {
            key: call.key,
            run: { id: call.runId, flow: call.flow },
            attempt: 1,
          }),
        );
      }
      return results;
    },
  };

  const server: TestFlowServer<S, D, DI> = {
    async start(input, startOptions) {
      const run = await engine.start(definition, input ?? {}, startOptions);
      await drain();
      return run as RunSnapshot<S | BuiltInState, D>;
    },
    async send(ref, event, input, sendOptions) {
      const result = await engine.send(definition, ref, event, input, sendOptions);
      await drain();
      return result;
    },
    async get(ref) {
      return (await engine.get(definition, ref)) as
        | RunDetails<S | BuiltInState, D>
        | ErasedRun
        | null;
    },
    async list(query) {
      return (await engine.list(definition, query)) as RunSnapshot<S | BuiltInState, D>[];
    },
    erase: (ref) => engine.erase(definition, ref),
  };

  return {
    key,
    get state(): S | BuiltInState {
      return (current()?.state ?? definition.initial) as S | BuiltInState;
    },
    get data(): D {
      return (current()?.data ?? {}) as D;
    },
    get run(): RunSnapshot<S | BuiltInState, D> {
      const run = current();
      if (run === null) {
        throw new Error("testFlow(): no run yet; send an event or call start() first");
      }
      return run as RunSnapshot<S | BuiltInState, D>;
    },
    get history(): RunHistoryEntry[] {
      const run = current();
      return run === null ? [] : store.listEvents(run.id).map(historyEntry);
    },
    get timers(): RunTimer[] {
      const run = current();
      return run === null ? [] : store.listTimers(run.id).map(timerEntry);
    },
    get now(): number {
      return clock;
    },
    effects,
    server,
    database,
    start,
    send,
    advance,
    get,
    close: () => store.close(),
  };
}
