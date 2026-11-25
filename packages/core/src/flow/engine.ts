// Runs: creation by start() or a first event, lookup by key or id, idle expiry, and
// the step that applies an event (FR3): checks, handler and enter outside the
// transaction, then one rev-checked commit. Also the server API's reads (FR5) and
// moving runs onto the latest version (FR6).

import { validateStandard } from "../socket/standard-schema";
import { parseDuration } from "./duration";
import { flowError, markFailedStep } from "./errors";
import { newRunId, randomBase62 } from "./ids";
import { resolveRunRef, resolveStartKey } from "./keys";
import { flowRunChanged } from "./live-bus";
import { maskSecrets } from "./mask";
import { registryFlows } from "./registry";
import type { FlowResolver } from "./registry";
import { resolveFlowStore } from "./resolve-store";
import { commitStep, createStepCollector, runEnter, runHandler } from "./step";
import type { QueuedStart, StepCaller, StepCommit, StepPlan } from "./step";
import type {
  EffectRecord,
  EventRecord,
  EventSenderKind,
  FlowStore,
  RunRecord,
  TimerRecord,
} from "./store";
import type {
  AnyFlow,
  CompiledEvent,
  CompiledFlow,
  ErasedRun,
  FlowData,
  ListQuery,
  RunDetails,
  RunRef,
  SendOptions,
  SendReason,
  SendResult,
  StartOptions,
  StepDecision,
} from "./types";
import { currentVersion } from "./version";

export type { SendOptions, SendReason, SendResult } from "./types";

export const EXPIRED_STATE = "expired";
/** Where Studio and `fast flows cancel` end a run, unless the flow declares its own. */
export const CANCELLED_STATE = "cancelled";
export const START_EVENT = "$start";
export const IDLE_EVENT = "$idle";
export const TIMER_EVENT = "$timer";
/** A run moved onto the latest version by `upgrade()`, `fast flows upgrade` or `fast dev`. */
export const UPGRADE_EVENT = "$upgrade";
/** Operator actions from Studio and `fast flows` (PRD-151), recorded in the run's history. */
export const CANCEL_EVENT = "$cancel";
export const RETRY_EVENT = "$retry";
export const ADVANCE_EVENT = "$advance";
// A start() inside a step may start a flow whose enter starts another; this bounds a cycle.
const MAX_START_DEPTH = 8;
/** A fired timer's event id is this plus the timer id, so a double fire applies once. */
export const TIMER_EVENT_ID_PREFIX = "timer:";
// Engine rows ($start, $idle:<rev>, timer:<id>) use these prefixes, so callers may not.
const RESERVED_PREFIXES = ["$", TIMER_EVENT_ID_PREFIX];

export interface FlowEngineOptions {
  /** The store, or a loader called once on first use. */
  readonly store: FlowStore | (() => Promise<FlowStore>);
  readonly now?: () => number;
  /** Called after each committed step with the effect rows it queued; the runner executes them. */
  readonly onCommit?: (commit: StepCommit) => void;
  /** Where definitions are looked up. Default: the process registry. */
  readonly flows?: FlowResolver;
}

/**
 * `found`: the run exists. `new`: no run yet and this event may create one; the draft
 * is unsaved (rev 0) and the step inserts it in its own transaction, so a refused
 * event saves nothing. `missing`: no run and this event cannot create one.
 */
export type EventRunDraft =
  | { readonly kind: "found"; readonly run: RunRecord }
  | { readonly kind: "new"; readonly run: RunRecord }
  | { readonly kind: "missing" };

export interface FlowEngine {
  now(): number;
  store(): Promise<FlowStore>;
  /** The store once it is open, for a server render, which cannot await; null before. */
  openedStore(): FlowStore | null;
  start(flow: AnyFlow, input?: unknown, options?: StartOptions): Promise<RunRecord>;
  /** A read: never creates a run. */
  find(flow: AnyFlow, ref: RunRef): Promise<RunRecord | null>;
  draftForEvent(flow: AnyFlow, ref: RunRef, event: string): Promise<EventRunDraft>;
  /** Applies one event (FR3). The server API and the page endpoint wrap this. */
  send(
    flow: AnyFlow,
    ref: RunRef,
    event: string,
    input?: unknown,
    options?: SendOptions,
  ): Promise<SendResult>;
  /** Moves live runs past their idle time to `expired`; returns how many moved. */
  expireIdle(options?: { readonly limit?: number }): Promise<number>;
  /** Applies a due timer as a step with event id `timer:<id>` (FR4). The runner calls this. */
  fireTimer(timer: TimerRecord): Promise<TimerOutcome>;
  /** The live run for a key, or any run by `{ id }`, with its timers, effects and history. */
  get(flow: AnyFlow, ref: RunRef): Promise<RunDetails | ErasedRun | null>;
  list(flow: AnyFlow, query?: ListQuery): Promise<RunRecord[]>;
  erase(flow: AnyFlow, ref: RunRef): Promise<ErasedRun[]>;
  /** Moves live runs onto `flow`'s latest version as recorded `$upgrade` events (FR6). */
  upgrade(flow: AnyFlow, options?: UpgradeOptions): Promise<UpgradeReport>;
  /**
   * Ends a live run in `cancelled` (PRD-151 E1): its timers are cancelled and queued
   * effects left to finish. A flow that declares its own `cancelled` state is moved
   * there as a step instead, its `enter` run.
   */
  cancel(runId: string, options?: OperatorOptions): Promise<OperatorResult>;
  /**
   * Queues the run's failed effects (or ones backing off after an error) named `effect`,
   * by name or id, to run now with their tries reset.
   */
  retryEffect(runId: string, effect: string, options?: OperatorOptions): Promise<OperatorResult>;
  /**
   * Development only (E2): moves the run's pending timers and idle time earlier by `by`,
   * so the runner fires what is now due. Throws under NODE_ENV=production.
   */
  advance(runId: string, by: string | number, options?: OperatorOptions): Promise<OperatorResult>;
}

export interface OperatorOptions {
  /** Who did it: `studio`, `cli`, or a person. Stored on the history entry. */
  readonly actor?: string;
}

/** Why an operator action did nothing. Nothing is written for any of them. */
export type OperatorReason =
  "missing" | "ended" | "cancelled" | "no-effect" | "nothing-due" | "invalid" | "conflict";

export interface OperatorResult {
  readonly applied: boolean;
  readonly runId: string;
  /** The run's state after the action; null when there is no such run. */
  readonly state: string | null;
  readonly reason?: OperatorReason;
  /** A sentence for Studio and the terminal, set when the action was refused. */
  readonly message?: string;
  /** retryEffect(): the effect ids queued again. */
  readonly effects?: readonly string[];
  /** advance(): how many timers moved. */
  readonly timers?: number;
}

export interface UpgradeOptions {
  /** Only runs pinned to this version. */
  readonly from?: string;
  /** Only runs in this state. */
  readonly state?: string;
  /** Old state to new state; wins over the flow's `migrate`. */
  readonly map?: Readonly<Record<string, string>>;
  /** Where a run goes whose state is gone and unmapped; unset lists it as unfit. */
  readonly fallback?: string;
  /** Check data against the latest schema and leave runs that fail. Default true. */
  readonly checkData?: boolean;
  /** Only runs whose state the latest definition lacks; their version is left alone otherwise. */
  readonly orphansOnly?: boolean;
  readonly actor?: string;
}

export interface UpgradedRun {
  readonly id: string;
  readonly key: string;
  readonly fromVersion: string;
  readonly fromState: string;
  readonly toState: string;
}

/** A run `upgrade()` left where it was, and why. */
export interface UnfitRun {
  readonly id: string;
  readonly key: string;
  readonly version: string;
  readonly state: string;
  readonly reason: string;
}

export interface UpgradeReport {
  readonly flow: string;
  readonly version: string;
  readonly moved: readonly UpgradedRun[];
  readonly unfit: readonly UnfitRun[];
}

/**
 * `fired`: applied. `stale`: the run ended, left the state or already fired it; the row
 * is gone. `unknown-flow`: this process does not define the run's flow. `conflict`: two
 * passes lost a rev race; the runner tries again later.
 */
export type TimerOutcome = "fired" | "stale" | "unknown-flow" | "conflict";

async function validateData(
  flow: CompiledFlow,
  value: unknown,
  where = `flow "${flow.name}"`,
): Promise<FlowData> {
  let data = value;
  if (flow.data !== undefined) {
    const result = await validateStandard(flow.data, value);
    if (!result.ok) {
      throw flowError(
        "FLOW_DATA",
        flow.name,
        `${where}: data does not match its schema: ${result.issues.join("; ")}`,
      );
    }
    data = result.value;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw flowError("FLOW_DATA", flow.name, `flow "${flow.name}": data must be an object`);
  }
  return data as FlowData;
}

export function isIdle(run: RunRecord, now: number): boolean {
  return run.idleAt !== null && run.idleAt <= now;
}

function newRun(flow: AnyFlow, key: string, data: FlowData, now: number, rev: number): RunRecord {
  const compiled = flow._compiled;
  return {
    id: newRunId(),
    flow: compiled.name,
    version: currentVersion(flow),
    key,
    state: compiled.initial,
    data,
    rev,
    idleAt: compiled.idleMs === null ? null : now + compiled.idleMs,
    createdAt: now,
    updatedAt: now,
    endedAt: null,
    erasedAt: null,
  };
}

// Call inside a store transaction. `expired` is final, so the run ends and its key is
// free for a new run.
export function expireRun(store: FlowStore, run: RunRecord, now: number): RunRecord | null {
  const next: RunRecord = {
    ...run,
    state: EXPIRED_STATE,
    rev: run.rev + 1,
    idleAt: null,
    updatedAt: now,
    endedAt: now,
  };
  if (!store.updateRun(next, run.rev)) return null;
  flowRunChanged(next);
  store.deleteTimers(run.id);
  store.insertEvent({
    runId: run.id,
    eventId: `${IDLE_EVENT}:${run.rev}`,
    name: IDLE_EVENT,
    input: null,
    result: { applied: true, state: EXPIRED_STATE, runId: run.id },
    actor: null,
    sender: "server",
    at: now,
  });
  return next;
}

type Attempt =
  | { readonly kind: "done"; readonly result: SendResult }
  | { readonly kind: "conflict"; readonly run: RunRecord };

function done(result: SendResult): Attempt {
  return { kind: "done", result };
}

function startEvent(
  run: RunRecord,
  caller: StepCaller,
  sender: EventSenderKind,
  now: number,
): EventRecord {
  return {
    runId: run.id,
    eventId: START_EVENT,
    name: START_EVENT,
    // The start input is the run's data, already stored on the run.
    input: null,
    result: { applied: true, state: run.state, runId: run.id },
    actor: caller.actor ?? null,
    sender,
    at: now,
  };
}

function acceptsAtStart(flow: CompiledFlow, event: string): boolean {
  const accepted = flow.states[flow.initial]?.on[event] ?? flow.on[event];
  return accepted !== undefined && !Object.is(accepted.kind, "ignore");
}

export function createFlowEngine(options: FlowEngineOptions): FlowEngine {
  const clock = options.now ?? Date.now;
  const flows = options.flows ?? registryFlows;
  let storePromise: Promise<FlowStore> | null = null;
  let opened: FlowStore | null = typeof options.store === "function" ? null : options.store;

  function committed(commit: StepCommit): void {
    options.onCommit?.(commit);
    flowRunChanged(commit.run);
  }

  function getStore(): Promise<FlowStore> {
    const source = options.store;
    storePromise ??= typeof source === "function" ? source() : Promise.resolve(source);
    // A failed open is retried on the next call rather than cached.
    storePromise.then(
      (store) => {
        opened = store;
      },
      () => {
        storePromise = null;
      },
    );
    return storePromise;
  }

  // A run start() will create: its initial enter has run and its plan is ready to
  // commit. `existing` when the key already has a live run, so nothing ran.
  type PreparedStart =
    | { readonly kind: "existing"; readonly run: RunRecord }
    | {
        readonly kind: "new";
        readonly flow: AnyFlow;
        readonly run: RunRecord;
        readonly plan: StepPlan;
        readonly nested: readonly PreparedStart[];
      };

  async function prepareStart(
    flow: AnyFlow,
    input: unknown,
    key: RunRef | undefined,
    caller: StepCaller,
    now: number,
    depth: number,
  ): Promise<PreparedStart> {
    const compiled = flow._compiled;
    // Key errors come before data errors, except for a userKey, which reads the data.
    const early =
      key !== undefined || typeof compiled.per === "function" || compiled.userKey === null
        ? resolveStartKey(compiled, input, key, {})
        : null;
    const data = await validateData(compiled, input ?? {});
    const runKey = early ?? resolveStartKey(compiled, input, key, data);
    const store = await getStore();
    const existing = store.findLiveRun(compiled.name, runKey);
    if (existing !== null && !isIdle(existing, now)) return { kind: "existing", run: existing };

    const run = newRun(flow, runKey, data, now, 1);
    const collector = createStepCollector(compiled);
    await runEnter({
      flow: compiled,
      run,
      state: run.state,
      data: run.data,
      step: run.rev,
      now,
      caller,
      collector,
    });
    collector.close();
    const nested = await prepareStarts(compiled, collector.starts, caller, now, depth + 1);
    const plan: StepPlan = {
      create: { run, event: startEvent(run, caller, "server", now) },
      update: null,
      enter: run.state,
      effects: collector.effects,
      writes: collector.writes,
      links: collector.links,
    };
    return { kind: "new", flow, run, plan, nested };
  }

  // The start() calls a step queued, each on its flow's latest definition.
  async function prepareStarts(
    from: CompiledFlow,
    queued: readonly QueuedStart[],
    caller: StepCaller,
    now: number,
    depth: number,
  ): Promise<PreparedStart[]> {
    if (queued.length === 0) return [];
    if (depth > MAX_START_DEPTH) {
      throw flowError(
        "FLOW_HANDLER",
        from.name,
        `flow "${from.name}": start() inside a step nested more than ${MAX_START_DEPTH} deep; do two flows start each other?`,
      );
    }
    const prepared: PreparedStart[] = [];
    for (const item of queued) {
      const latest = flows.lookup(item.flow.name) ?? item.flow;
      prepared.push(await prepareStart(latest, item.input, item.key, caller, now, depth));
    }
    return prepared;
  }

  /**
   * Call inside a store transaction. Inserts the prepared run unless its key has a
   * live run by now (start() is idempotent per key), then the runs it started.
   * Returns the created run, or null when one was already live.
   */
  function commitStart(
    store: FlowStore,
    prepared: PreparedStart,
    now: number,
    commits: StepCommit[],
  ): RunRecord | null {
    if (prepared.kind === "existing") return null;
    const { flow, run, plan } = prepared;
    const compiled = flow._compiled;
    const live = store.findLiveRun(compiled.name, run.key);
    if (live !== null) {
      if (!isIdle(live, now)) return null;
      if (expireRun(store, live, now) === null) {
        throw new Error(`flow "${compiled.name}": could not expire run ${live.id}`);
      }
    }
    if (commitStep(store, compiled, plan, now) === null) {
      throw new Error(`flow "${compiled.name}": could not insert run ${run.id}`);
    }
    commits.push({ run, effects: plan.effects as EffectRecord[] });
    for (const nested of prepared.nested) commitStart(store, nested, now, commits);
    return run;
  }

  function notify(commits: readonly StepCommit[]): void {
    for (const commit of commits) committed(commit);
  }

  async function start(
    flow: AnyFlow,
    input?: unknown,
    startOptions: StartOptions = {},
  ): Promise<RunRecord> {
    const compiled = flow._compiled;
    const caller: StepCaller = {
      actor: startOptions.actor,
      request: undefined,
      session: undefined,
    };
    const now = clock();
    const prepared = await prepareStart(flow, input, startOptions.key, caller, now, 0);
    if (prepared.kind === "existing") return prepared.run;
    const store = await getStore();
    const commits: StepCommit[] = [];
    const run = store.transaction(
      (): RunRecord =>
        commitStart(store, prepared, now, commits) ??
        (store.findLiveRun(compiled.name, prepared.run.key) as RunRecord),
    );
    notify(commits);
    return run;
  }

  async function find(flow: AnyFlow, ref: RunRef): Promise<RunRecord | null> {
    const resolved = resolveRunRef(flow._compiled, ref);
    const store = await getStore();
    if (resolved.kind === "key") return store.findLiveRun(flow.name, resolved.key);
    const run = store.getRun(resolved.id);
    return run !== null && Object.is(run.flow, flow.name) ? run : null;
  }

  async function draftForEvent(flow: AnyFlow, ref: RunRef, event: string): Promise<EventRunDraft> {
    const compiled = flow._compiled;
    const resolved = resolveRunRef(compiled, ref);
    const store = await getStore();
    const now = clock();

    if (resolved.kind === "id") {
      const run = store.getRun(resolved.id);
      if (run === null || !Object.is(run.flow, compiled.name)) return { kind: "missing" };
      if (!isIdle(run, now)) return { kind: "found", run };
      const expired = store.transaction(() => expireRun(store, run, now));
      return { kind: "found", run: expired ?? store.getRun(run.id) ?? run };
    }

    const live = store.findLiveRun(compiled.name, resolved.key);
    if (live !== null) {
      if (!isIdle(live, now)) return { kind: "found", run: live };
      store.transaction(() => expireRun(store, live, now));
    }
    if (!acceptsAtStart(compiled, event)) return { kind: "missing" };
    const data = await validateData(compiled, {});
    return { kind: "new", run: newRun(flow, resolved.key, data, now, 0) };
  }

  async function expireIdle(expireOptions: { readonly limit?: number } = {}): Promise<number> {
    const store = await getStore();
    const now = clock();
    let moved = 0;
    // Filtered in the query, so idle runs of a flow this process does not define cannot
    // fill the limit and starve the flows it does; a process that defines them expires them.
    const names = flows.list().map((flow) => flow.name);
    for (const run of store.listIdleRuns(now, expireOptions.limit ?? 100, names)) {
      if (store.transaction(() => expireRun(store, run, now)) !== null) moved += 1;
    }
    return moved;
  }

  // One pass of the step. A rev conflict returns `conflict` before anything is saved.
  async function attempt(
    flow: AnyFlow,
    ref: RunRef,
    event: string,
    input: unknown,
    sendOptions: SendOptions,
  ): Promise<Attempt> {
    const store = await getStore();
    const draft = await draftForEvent(flow, ref, event);
    if (sendOptions.eventId !== undefined) {
      const recorded = recordedEvent(store, flow._compiled, ref, draft, sendOptions.eventId);
      if (recorded !== null) return done({ ...(recorded.result as SendResult), duplicate: true });
    }
    if (draft.kind === "missing") {
      return done({
        applied: false,
        state: flow._compiled.initial,
        reason: "missing",
        runId: null,
      });
    }
    const run = draft.run;
    const isNew = draft.kind === "new";
    // An existing run steps on the code it started with; a new one on the latest.
    const definition = isNew ? flow : runDefinition(flows, flow, run);
    const compiled = (definition instanceof Promise ? await definition : definition)._compiled;
    const refuse = (reason: SendReason): Attempt =>
      done({ applied: false, state: run.state, reason, runId: isNew ? null : run.id });

    if (run.endedAt !== null) return refuse("ended");
    const spec: CompiledEvent | undefined =
      compiled.states[run.state]?.on[event] ?? compiled.on[event];
    if (spec === undefined) return refuse("not-allowed");
    // From before ignore: a page learns nothing about server-only events, ignored or not.
    const sender = sendOptions.sender ?? "server";
    if (Object.is(sender, "page") && !Object.is(spec.from, "page")) return refuse("server-only");
    if (Object.is(spec.kind, "ignore")) return refuse("ignored");

    const now = clock();
    if (spec.cooldownMs !== undefined && !isNew) {
      const last = store.lastEventAt(run.id, event);
      if (last !== null && now - last < spec.cooldownMs) return refuse("cooldown");
    }
    let checkedInput = input;
    if (spec.input !== undefined) {
      const checked = await validateStandard(spec.input, input);
      if (!checked.ok) {
        return done({
          applied: false,
          state: run.state,
          reason: "invalid",
          runId: isNew ? null : run.id,
          issues: checked.issues,
        });
      }
      checkedInput = checked.value;
    }

    const caller: StepCaller = {
      actor: sendOptions.actor,
      request: sendOptions.request,
      session: sendOptions.session,
      page: sendOptions.page,
    };
    const collector = createStepCollector(compiled);
    const created: RunRecord | null = isNew ? { ...run, rev: 1 } : null;
    const base = created ?? run;
    const step = base.rev + 1;
    const context = { flow: compiled, run: base, now, caller, collector };
    try {
      // A run created by this event enters its initial state first, as start() would.
      if (created !== null) {
        await runEnter({ ...context, state: created.state, data: created.data, step: created.rev });
      }
      const decision: StepDecision =
        spec.handle === undefined
          ? { kind: "to", state: spec.target as string, patch: undefined }
          : await runHandler(
              { ...context, state: base.state, data: base.data, step, event, input: checkedInput },
              spec.handle,
            );
      if (Object.is(decision.kind, "ignore")) {
        collector.close();
        return refuse("ignored");
      }

      const patch = decision.kind === "ignore" ? undefined : decision.patch;
      const data =
        patch === undefined
          ? base.data
          : await validateData(
              compiled,
              { ...base.data, ...patch },
              `flow "${compiled.name}", state "${base.state}", event "${event}", ${decision.kind}() patch`,
            );
      const state = decision.kind === "to" ? decision.state : base.state;
      if (decision.kind === "to") {
        await runEnter({ ...context, state, data, step });
      }
      collector.close();
      const starts = await prepareStarts(compiled, collector.starts, caller, now, 1);

      const final = compiled.states[state]?.final ?? false;
      const next: RunRecord = {
        ...base,
        state,
        data,
        rev: step,
        idleAt: final || compiled.idleMs === null ? null : now + compiled.idleMs,
        updatedAt: now,
        endedAt: final ? now : null,
      };
      const result: SendResult =
        decision.kind === "fail"
          ? { applied: true, state, runId: run.id, errors: decision.errors }
          : { applied: true, state, runId: run.id };
      const plan: StepPlan = {
        create:
          created === null
            ? null
            : { run: created, event: startEvent(created, caller, sender, now) },
        update: {
          run: next,
          expectedRev: base.rev,
          event: {
            runId: run.id,
            eventId: sendOptions.eventId ?? `evt_${randomBase62(22)}`,
            name: event,
            // Only the stored copy is masked; the handler above saw the real input.
            input: maskSecrets(checkedInput ?? null, spec.secret),
            result,
            actor: sendOptions.actor ?? null,
            sender,
            at: now,
          },
        },
        enter: decision.kind === "to" ? state : created === null ? null : created.state,
        effects: collector.effects,
        writes: collector.writes,
        links: collector.links,
      };
      const commits: StepCommit[] = [];
      const saved = store.transaction((): RunRecord | null => {
        const committed = commitStep(store, compiled, plan, now);
        if (committed === null) return null;
        for (const prepared of starts) commitStart(store, prepared, now, commits);
        return committed;
      });
      if (saved === null) return { kind: "conflict", run };
      notify([{ run: saved, effects: collector.effects }, ...commits]);
      return done(result);
    } catch (error) {
      markFailedStep(error, { flow: compiled.name, state: base.state, event });
      throw error;
    }
  }

  async function send(
    flow: AnyFlow,
    ref: RunRef,
    event: string,
    input?: unknown,
    sendOptions: SendOptions = {},
  ): Promise<SendResult> {
    const eventId = sendOptions.eventId;
    if (eventId !== undefined && RESERVED_PREFIXES.some((prefix) => eventId.startsWith(prefix))) {
      // A read only: refusing must not expire an idle run or write anything.
      const current = await find(flow, ref);
      return {
        applied: false,
        state: current?.state ?? flow._compiled.initial,
        reason: "invalid",
        runId: current?.id ?? null,
        issues: [
          `event ids starting with ${RESERVED_PREFIXES.join(" or ")} are kept for the engine`,
        ],
      };
    }
    const first = await attempt(flow, ref, event, input, sendOptions);
    if (first.kind === "done") return first.result;
    // Another step won the race: run the handler once more against the reloaded run.
    const second = await attempt(flow, ref, event, input, sendOptions);
    if (second.kind === "done") return second.result;
    const store = await getStore();
    const current = store.getRun(second.run.id) ?? store.findLiveRun(flow.name, second.run.key);
    return {
      applied: false,
      state: current?.state ?? second.run.state,
      reason: "conflict",
      runId: current?.id ?? null,
    };
  }

  // One pass of a timer step. The handler-free twin of attempt(): no input, no checks
  // beyond "is this timer still live", and no caller.
  async function fireTimerOnce(timer: TimerRecord): Promise<TimerOutcome> {
    const store = await getStore();
    const run = store.getRun(timer.runId);
    if (run === null || run.endedAt !== null) {
      store.deleteTimer(timer.id);
      return "stale";
    }
    const latest = flows.lookup(run.flow);
    if (latest === null) return "unknown-flow";
    const definition = runDefinition(flows, latest, run);
    const flow = definition instanceof Promise ? await definition : definition;
    const compiled = flow._compiled;
    const now = clock();
    if (isIdle(run, now)) {
      store.transaction(() => expireRun(store, run, now));
      return "stale";
    }

    const step = run.rev + 1;
    const collector = createStepCollector(compiled);
    const caller: StepCaller = { actor: undefined, request: undefined, session: undefined };
    const target = timer.target;
    let state = run.state;
    if ("state" in target) {
      state = target.state;
      if (compiled.states[state] === undefined) {
        throw flowError(
          "FLOW_HANDLER",
          compiled.name,
          `flow "${compiled.name}": timer ${timer.id} moves to "${state}", which is not a state`,
        );
      }
      await runEnter({ flow: compiled, run, state, data: run.data, step, now, caller, collector });
    } else {
      // D4: an effect-only timer passes the run's data as it is when the timer fires.
      collector.effectsFor(run.id, step, now)(target.effect, run.data);
    }
    collector.close();
    const starts = await prepareStarts(compiled, collector.starts, caller, now, 1);

    const final = compiled.states[state]?.final ?? false;
    // A timer is not a visit, so it leaves the idle clock where the last event set it.
    const next: RunRecord = {
      ...run,
      state,
      rev: step,
      idleAt: final ? null : run.idleAt,
      updatedAt: now,
      endedAt: final ? now : null,
    };
    const plan: StepPlan = {
      create: null,
      update: {
        run: next,
        expectedRev: run.rev,
        event: {
          runId: run.id,
          eventId: `${TIMER_EVENT_ID_PREFIX}${timer.id}`,
          name: TIMER_EVENT,
          input: null,
          result: { applied: true, state, runId: run.id },
          actor: null,
          sender: "timer",
          at: now,
        },
      },
      enter: "state" in target ? state : null,
      effects: collector.effects,
      writes: collector.writes,
      links: collector.links,
      firedTimer: "state" in target ? undefined : timer.id,
    };
    const commits: StepCommit[] = [];
    const saved = store.transaction((): RunRecord | "stale" | null => {
      const current = store.getTimer(timer.id);
      if (current === null || current.firedAt !== null) return "stale";
      const committed = commitStep(store, compiled, plan, now);
      if (committed === null) return null;
      for (const prepared of starts) commitStart(store, prepared, now, commits);
      return committed;
    });
    if (saved === "stale") return "stale";
    if (saved === null) return "conflict";
    notify([{ run: saved, effects: collector.effects }, ...commits]);
    return "fired";
  }

  async function fireTimer(timer: TimerRecord): Promise<TimerOutcome> {
    const first = await fireTimerOnce(timer);
    if (first !== "conflict") return first;
    return fireTimerOnce(timer);
  }

  async function get(flow: AnyFlow, ref: RunRef): Promise<RunDetails | ErasedRun | null> {
    const resolved = resolveRunRef(flow._compiled, ref);
    const store = await getStore();
    const run =
      resolved.kind === "key"
        ? store.findLiveRun(flow.name, resolved.key)
        : store.getRun(resolved.id);
    if (run === null || !Object.is(run.flow, flow.name)) return null;
    if (run.erasedAt !== null) return erasedStub(run, run.erasedAt);
    return {
      ...run,
      erased: false,
      timers: store.listTimers(run.id).map((timer) => ({
        id: timer.id,
        dueAt: timer.dueAt,
        target: timer.target,
        firedAt: timer.firedAt,
        failedAt: timer.failedAt,
        attempts: timer.attempts,
        lastError: timer.lastError,
      })),
      effects: store.listEffects(run.id).map((effect) => ({
        id: effect.id,
        name: effect.name,
        args: effect.args,
        key: effect.key,
        status: effect.status,
        attempts: effect.attempts,
        nextAt: effect.nextAt,
        lastError: effect.lastError,
      })),
      history: store.listEvents(run.id).map((entry) => ({
        eventId: entry.eventId,
        name: entry.name,
        input: entry.input,
        result: entry.result,
        actor: entry.actor,
        sender: entry.sender,
        at: entry.at,
      })),
    };
  }

  async function list(flow: AnyFlow, query: ListQuery = {}): Promise<RunRecord[]> {
    checkListQuery(flow._compiled.name, query);
    const store = await getStore();
    return store.listRuns(flow.name, query);
  }

  async function erase(flow: AnyFlow, ref: RunRef): Promise<ErasedRun[]> {
    const resolved = resolveRunRef(flow._compiled, ref);
    const store = await getStore();
    let runs: RunRecord[];
    if (resolved.kind === "key") {
      runs = store.listRunsByKey(flow.name, resolved.key);
    } else {
      const run = store.getRun(resolved.id);
      runs = run !== null && Object.is(run.flow, flow.name) ? [run] : [];
    }
    const now = clock();
    return store.transaction((): ErasedRun[] =>
      runs.map((run) => {
        if (run.erasedAt !== null) return erasedStub(run, run.erasedAt);
        store.eraseRun(run.id, now);
        return erasedStub(run, now);
      }),
    );
  }

  async function upgrade(
    flow: AnyFlow,
    upgradeOptions: UpgradeOptions = {},
  ): Promise<UpgradeReport> {
    const compiled = flow._compiled;
    const version = currentVersion(flow);
    const map = { ...compiled.migrate, ...upgradeOptions.map };
    for (const [from, to] of Object.entries(map)) {
      if (compiled.states[to] === undefined) {
        throw flowError(
          "FLOW_DEFINITION",
          compiled.name,
          `flow "${compiled.name}": map ${from}:${to} names "${to}", which is not a state of the latest definition`,
        );
      }
    }
    const store = await getStore();
    const runs = store
      .listLiveRuns(compiled.name, { version: upgradeOptions.from, state: upgradeOptions.state })
      .filter((run) => {
        const orphan = compiled.states[run.state] === undefined;
        return upgradeOptions.orphansOnly === true
          ? orphan
          : orphan || !Object.is(run.version, version);
      });
    const moved: UpgradedRun[] = [];
    const unfit: UnfitRun[] = [];
    for (const run of runs) {
      const outcome = await upgradeRun(store, flow, version, run, map, upgradeOptions);
      if ("reason" in outcome) unfit.push(outcome);
      else moved.push(outcome);
    }
    return { flow: compiled.name, version, moved, unfit };
  }

  async function upgradeRun(
    store: FlowStore,
    flow: AnyFlow,
    version: string,
    run: RunRecord,
    map: Readonly<Record<string, string>>,
    upgradeOptions: UpgradeOptions,
  ): Promise<UpgradedRun | UnfitRun> {
    const compiled = flow._compiled;
    const unfitRun = (reason: string): UnfitRun => ({
      id: run.id,
      key: run.key,
      version: run.version,
      state: run.state,
      reason,
    });
    const known = compiled.states[run.state] !== undefined;
    const target = map[run.state] ?? (known ? run.state : upgradeOptions.fallback);
    if (target === undefined || compiled.states[target] === undefined) {
      return unfitRun(
        `state "${run.state}" is not in the latest definition; map it with migrate or --map ${run.state}:<state>`,
      );
    }
    let data = run.data;
    if (upgradeOptions.checkData !== false) {
      try {
        data = await validateData(compiled, run.data);
      } catch (error) {
        return unfitRun(error instanceof Error ? error.message : String(error));
      }
    }
    const now = clock();
    const final = compiled.states[target]?.final ?? false;
    const next: RunRecord = {
      ...run,
      version,
      state: target,
      data,
      rev: run.rev + 1,
      idleAt: final ? null : run.idleAt,
      updatedAt: now,
      endedAt: final ? now : null,
    };
    const moves = !Object.is(target, run.state);
    const plan: StepPlan = {
      create: null,
      update: {
        run: next,
        expectedRev: run.rev,
        event: {
          runId: run.id,
          eventId: `${UPGRADE_EVENT}:${next.rev}`,
          name: UPGRADE_EVENT,
          input: {
            fromVersion: run.version,
            toVersion: version,
            fromState: run.state,
            toState: target,
          },
          result: { applied: true, state: target, runId: run.id },
          actor: upgradeOptions.actor ?? null,
          sender: "server",
          at: now,
        },
      },
      // A moved run gets the new state's timers; enter is not run, so nothing is sent.
      enter: moves ? target : null,
      effects: [],
      writes: [],
    };
    const saved = store.transaction((): RunRecord | null => {
      const committed = commitStep(store, compiled, plan, now);
      if (committed === null || moves) return committed;
      // A run kept in its state keeps its timers, less those the latest code cannot fire.
      for (const timer of store.listTimers(run.id)) {
        const valid =
          "state" in timer.target
            ? compiled.states[timer.target.state] !== undefined
            : Object.hasOwn(compiled.effects, timer.target.effect);
        if (!valid) store.deleteTimer(timer.id);
      }
      return committed;
    });
    if (saved === null) return unfitRun("it changed while upgrading; run the upgrade again");
    committed({ run: saved, effects: [] });
    return {
      id: run.id,
      key: run.key,
      fromVersion: run.version,
      fromState: run.state,
      toState: target,
    };
  }

  function refused(
    runId: string,
    state: string | null,
    reason: OperatorReason,
    message: string,
  ): OperatorResult {
    return { applied: false, runId, state, reason, message };
  }

  function operatorEvent(
    run: RunRecord,
    rev: number,
    name: string,
    input: unknown,
    state: string,
    actor: string | undefined,
    now: number,
  ): EventRecord {
    return {
      runId: run.id,
      eventId: `${name}:${rev}`,
      name,
      input,
      result: { applied: true, state, runId: run.id },
      actor: actor ?? null,
      sender: "server",
      at: now,
    };
  }

  /**
   * Saves an operator action as a step of its own: the run's rev moves on (so a racing
   * event reruns against it), the history entry is written, then `writes` run inside
   * the same transaction. Null on a rev conflict, with nothing written.
   */
  function recordOperation(
    store: FlowStore,
    run: RunRecord,
    next: RunRecord,
    event: EventRecord,
    writes: () => void,
  ): RunRecord | null {
    return store.transaction((): RunRecord | null => {
      if (!store.updateRun(next, run.rev)) return null;
      store.insertEvent(event);
      writes();
      return next;
    });
  }

  // Up to two passes, as send() does: a step that won a rev race is reloaded once.
  async function operate(
    runId: string,
    once: (store: FlowStore, run: RunRecord) => Promise<OperatorResult | null>,
  ): Promise<OperatorResult> {
    const store = await getStore();
    for (let pass = 0; pass < 2; pass++) {
      const run = store.getRun(runId);
      if (run === null || run.erasedAt !== null) {
        return refused(runId, null, "missing", `no run ${runId}`);
      }
      const result = await once(store, run);
      if (result !== null) return result;
    }
    const current = store.getRun(runId);
    return refused(runId, current?.state ?? null, "conflict", "the run kept changing; try again");
  }

  async function cancel(runId: string, opts: OperatorOptions = {}): Promise<OperatorResult> {
    return operate(runId, async (store, run) => {
      if (run.endedAt !== null) {
        return refused(run.id, run.state, "ended", `run ${run.id} already ended in "${run.state}"`);
      }
      // A flow's own cancelled state can be live; cancelling again would rerun its enter.
      if (Object.is(run.state, CANCELLED_STATE)) {
        return refused(run.id, run.state, "cancelled", `run ${run.id} is already cancelled`);
      }
      const now = clock();
      const latest = flows.lookup(run.flow);
      const definition = latest === null ? null : await runDefinition(flows, latest, run);
      const own = definition?._compiled.states[CANCELLED_STATE];
      if (definition !== null && own !== undefined && !own.builtIn) {
        return cancelIntoOwnState(store, definition, run, now, opts.actor);
      }
      const next: RunRecord = {
        ...run,
        state: CANCELLED_STATE,
        rev: run.rev + 1,
        idleAt: null,
        updatedAt: now,
        endedAt: now,
      };
      const event = operatorEvent(
        run,
        next.rev,
        CANCEL_EVENT,
        null,
        CANCELLED_STATE,
        opts.actor,
        now,
      );
      const saved = recordOperation(store, run, next, event, () => store.deleteTimers(run.id));
      if (saved === null) return null;
      committed({ run: saved, effects: [] });
      return { applied: true, runId: run.id, state: CANCELLED_STATE };
    });
  }

  // The flow's own `cancelled`: a step like any event's, so its enter queues what it queues.
  async function cancelIntoOwnState(
    store: FlowStore,
    flow: AnyFlow,
    run: RunRecord,
    now: number,
    actor: string | undefined,
  ): Promise<OperatorResult | null> {
    const compiled = flow._compiled;
    const caller: StepCaller = { actor, request: undefined, session: undefined };
    const collector = createStepCollector(compiled);
    const step = run.rev + 1;
    await runEnter({
      flow: compiled,
      run,
      state: CANCELLED_STATE,
      data: run.data,
      step,
      now,
      caller,
      collector,
    });
    collector.close();
    const starts = await prepareStarts(compiled, collector.starts, caller, now, 1);
    const final = compiled.states[CANCELLED_STATE]?.final ?? false;
    const next: RunRecord = {
      ...run,
      state: CANCELLED_STATE,
      rev: step,
      idleAt: final ? null : run.idleAt,
      updatedAt: now,
      endedAt: final ? now : null,
    };
    const plan: StepPlan = {
      create: null,
      update: {
        run: next,
        expectedRev: run.rev,
        event: operatorEvent(run, step, CANCEL_EVENT, null, CANCELLED_STATE, actor, now),
      },
      enter: CANCELLED_STATE,
      effects: collector.effects,
      writes: collector.writes,
      links: collector.links,
    };
    const commits: StepCommit[] = [];
    const saved = store.transaction((): RunRecord | null => {
      const committed = commitStep(store, compiled, plan, now);
      if (committed === null) return null;
      for (const prepared of starts) commitStart(store, prepared, now, commits);
      return committed;
    });
    if (saved === null) return null;
    notify([{ run: saved, effects: collector.effects }, ...commits]);
    return { applied: true, runId: run.id, state: CANCELLED_STATE };
  }

  function retryable(effect: EffectRecord, now: number): boolean {
    if (Object.is(effect.status, "failed")) return true;
    const running = effect.leaseUntil !== null && effect.leaseUntil > now;
    return Object.is(effect.status, "queued") && effect.lastError !== null && !running;
  }

  async function retryEffect(
    runId: string,
    effect: string,
    opts: OperatorOptions = {},
  ): Promise<OperatorResult> {
    return operate(runId, async (store, run) => {
      const now = clock();
      const all = store.listEffects(run.id);
      const named = all.filter((row) => Object.is(row.id, effect) || Object.is(row.name, effect));
      const targets = named.filter((row) => retryable(row, now));
      if (targets.length === 0) {
        const candidates = [
          ...new Set(all.filter((row) => retryable(row, now)).map((r) => r.name)),
        ];
        const what = named.length === 0 ? `no effect "${effect}"` : `"${effect}" has not failed`;
        const hint =
          candidates.length === 0
            ? "nothing on it has failed"
            : `failing: ${candidates.join(", ")}`;
        return refused(run.id, run.state, "no-effect", `run ${run.id}: ${what}; ${hint}`);
      }
      const ids = targets.map((row) => row.id);
      const next: RunRecord = { ...run, rev: run.rev + 1, updatedAt: now };
      const name = targets[0]?.name ?? effect;
      const event = operatorEvent(
        run,
        next.rev,
        RETRY_EVENT,
        { effect: name, ids },
        run.state,
        opts.actor,
        now,
      );
      const saved = recordOperation(store, run, next, event, () => {
        for (const id of ids) store.retryEffect(id, now);
      });
      if (saved === null) return null;
      const queued = ids.map((id) => store.getEffect(id)).filter((row) => row !== null);
      // Effects in the commit wake the runner at once.
      committed({ run: saved, effects: queued });
      return { applied: true, runId: run.id, state: run.state, effects: ids };
    });
  }

  async function advance(
    runId: string,
    by: string | number,
    opts: OperatorOptions = {},
  ): Promise<OperatorResult> {
    if (Object.is(process.env.NODE_ENV, "production")) {
      throw flowError(
        "FLOW_OPERATION",
        "",
        "advancing a run's clock is for development only; NODE_ENV is production",
      );
    }
    const ms = typeof by === "number" ? by : parseDuration(by);
    const label = typeof by === "number" ? `${by}ms` : by;
    return operate(runId, async (store, run) => {
      if (ms === null || !Number.isFinite(ms) || ms <= 0) {
        return refused(
          run.id,
          run.state,
          "invalid",
          `${JSON.stringify(by)} is not a duration such as 10m or 1h`,
        );
      }
      if (run.endedAt !== null) {
        return refused(run.id, run.state, "ended", `run ${run.id} already ended in "${run.state}"`);
      }
      const pending = store
        .listTimers(run.id)
        .filter((t) => t.firedAt === null && t.failedAt === null && t.leaseUntil === null).length;
      if (pending === 0 && run.idleAt === null) {
        return refused(run.id, run.state, "nothing-due", `run ${run.id} has no pending timers`);
      }
      const now = clock();
      const next: RunRecord = {
        ...run,
        rev: run.rev + 1,
        idleAt: run.idleAt === null ? null : run.idleAt - ms,
        updatedAt: now,
      };
      let moved = 0;
      const event = operatorEvent(
        run,
        next.rev,
        ADVANCE_EVENT,
        { by: label, ms, timers: pending },
        run.state,
        opts.actor,
        now,
      );
      const saved = recordOperation(store, run, next, event, () => {
        moved = store.shiftTimers(run.id, ms);
      });
      if (saved === null) return null;
      // No effects: the runner looks again for what is due now.
      committed({ run: saved, effects: [] });
      return { applied: true, runId: run.id, state: run.state, timers: moved };
    });
  }

  return {
    now: clock,
    store: getStore,
    openedStore: () => opened,
    start,
    find,
    draftForEvent,
    expireIdle,
    send,
    fireTimer,
    get,
    list,
    erase,
    upgrade,
    cancel,
    retryEffect,
    advance,
  };
}

const LIST_ORDERS = new Set(["newest", "oldest", "updated"]);

// The store binds these into SQL; anything else is refused before it gets there.
function checkListQuery(flowName: string, query: ListQuery): void {
  function refuse(message: string): never {
    throw flowError("FLOW_QUERY", flowName, `flow "${flowName}": list(): ${message}`);
  }
  if (query.order !== undefined && !LIST_ORDERS.has(query.order)) {
    refuse(`order ${JSON.stringify(query.order)} is not newest, oldest or updated`);
  }
  for (const field of ["limit", "offset"] as const) {
    const value: unknown = query[field];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      refuse(`${field} must be a whole number from 0, not ${String(value)}`);
    }
  }
  const states = typeof query.state === "string" ? [query.state] : (query.state ?? []);
  if (!Array.isArray(states) || !states.every((state) => typeof state === "string")) {
    refuse("state must be a state name or a list of them");
  }
  for (const field of ["version", "live"] as const) {
    const value: unknown = query[field];
    const expected = Object.is(field, "live") ? "boolean" : "string";
    if (value !== undefined && typeof value !== expected) refuse(`${field} must be a ${expected}`);
  }
}

/**
 * The event this id already applied: on the run the draft found, else on an ended run
 * of the same key, newest first. A provider resending the webhook that ended a run
 * gets that first answer back, and never applies it to the key's next run.
 */
function recordedEvent(
  store: FlowStore,
  flow: CompiledFlow,
  ref: RunRef,
  draft: EventRunDraft,
  eventId: string,
): EventRecord | null {
  if (draft.kind === "found") {
    const recorded = store.getEvent(draft.run.id, eventId);
    if (recorded !== null) return recorded;
  }
  const resolved = resolveRunRef(flow, ref);
  if (resolved.kind === "id") return null;
  return store.findEndedRunEvent(flow.name, resolved.key, eventId);
}

function erasedStub(run: RunRecord, erasedAt: number): ErasedRun {
  return { erased: true, id: run.id, flow: run.flow, erasedAt };
}

/**
 * The definition a stored run steps with: `flow` (the latest) when the run is on it,
 * else its pinned version when this process can load it.
 */
function runDefinition(
  flows: FlowResolver,
  flow: AnyFlow,
  run: RunRecord,
): AnyFlow | Promise<AnyFlow> {
  // The common case answers without a microtask: a step should not wait on a lookup.
  if (Object.is(run.version, currentVersion(flow)) || !flow._compiled.pin) return flow;
  return flows.loadRun(run.flow, run.version).then((pinned) =>
    // The registry answers with its current definition when the run is not pinned.
    pinned === null || pinned === flows.lookup(run.flow) ? flow : pinned,
  );
}

let defaultEngine: FlowEngine | null = null;

/** The engine `flow.start()` uses: the app's store under the working directory, opened on first use. */
export function defaultFlowEngine(): FlowEngine {
  defaultEngine ??= createFlowEngine({
    store: async () => (await resolveFlowStore({ root: process.cwd() })).store,
  });
  return defaultEngine;
}

/** Replaces the default engine (tests, the runner); null restores the lazy default. */
export function _setFlowEngine(engine: FlowEngine | null): void {
  defaultEngine = engine;
}
