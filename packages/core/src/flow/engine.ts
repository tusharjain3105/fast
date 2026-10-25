// Runs: creation by start() or a first event, lookup by key or id, idle expiry, and
// the step that applies an event (FR3): checks, handler and enter outside the
// transaction, then one rev-checked commit.

import { validateStandard } from "../socket/standard-schema";
import { flowError } from "./errors";
import { newRunId, randomBase62 } from "./ids";
import { resolveRunRef, resolveStartKey } from "./keys";
import { lookupFlow, resolveRunFlow } from "./registry";
import { resolveFlowStore } from "./resolve-store";
import { commitStep, createStepCollector, runEnter, runHandler } from "./step";
import type { StepCaller, StepCommit, StepPlan } from "./step";
import type { EventRecord, EventSenderKind, FlowStore, RunRecord, TimerRecord } from "./store";
import type {
  AnyFlow,
  CompiledEvent,
  CompiledFlow,
  FlowData,
  RunRef,
  StartOptions,
  StepDecision,
} from "./types";
import { currentVersion } from "./version";

export const EXPIRED_STATE = "expired";
export const START_EVENT = "$start";
export const IDLE_EVENT = "$idle";
export const TIMER_EVENT = "$timer";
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
}

/** Why an event did not apply. A send never throws for these. */
export type SendReason =
  | "missing"
  | "ended"
  | "not-allowed"
  | "server-only"
  | "cooldown"
  | "invalid"
  | "ignored"
  | "conflict";

export interface SendResult {
  readonly applied: boolean;
  readonly state: string;
  readonly reason?: SendReason;
  /** Null when no run exists and this event could not create one. */
  readonly runId: string | null;
  /** From `fail()`: the step applied, its patch saved, and the state kept. */
  readonly errors?: Readonly<Record<string, string>>;
  /** The input failed the event's schema; nothing was saved. */
  readonly issues?: readonly string[];
}

export interface SendOptions {
  /** One per user action; a repeat returns the first result. Generated when absent. */
  readonly eventId?: string;
  readonly actor?: string;
  /** Who sent it. `page` is refused for events not marked `from: "page"`. Default `server`. */
  readonly sender?: EventSenderKind;
  readonly request?: Request;
  readonly session?: unknown;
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
}

/**
 * `fired`: applied. `stale`: the run ended, left the state or already fired it; the row
 * is gone. `unknown-flow`: this process does not define the run's flow. `conflict`: two
 * passes lost a rev race; the runner tries again later.
 */
export type TimerOutcome = "fired" | "stale" | "unknown-flow" | "conflict";

async function validateData(flow: CompiledFlow, value: unknown): Promise<FlowData> {
  let data = value;
  if (flow.data !== undefined) {
    const result = await validateStandard(flow.data, value);
    if (!result.ok) {
      throw flowError(
        "FLOW_DATA",
        flow.name,
        `flow "${flow.name}": data does not match its schema: ${result.issues.join("; ")}`,
      );
    }
    data = result.value;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw flowError("FLOW_DATA", flow.name, `flow "${flow.name}": data must be an object`);
  }
  return data as FlowData;
}

function isIdle(run: RunRecord, now: number): boolean {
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
  };
}

// Call inside a store transaction. `expired` is final, so the run ends and its key is
// free for a new run.
function expireRun(store: FlowStore, run: RunRecord, now: number): RunRecord | null {
  const next: RunRecord = {
    ...run,
    state: EXPIRED_STATE,
    rev: run.rev + 1,
    idleAt: null,
    updatedAt: now,
    endedAt: now,
  };
  if (!store.updateRun(next, run.rev)) return null;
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
  let storePromise: Promise<FlowStore> | null = null;

  function getStore(): Promise<FlowStore> {
    const source = options.store;
    storePromise ??= typeof source === "function" ? source() : Promise.resolve(source);
    // A failed open is retried on the next call rather than cached.
    storePromise.catch(() => {
      storePromise = null;
    });
    return storePromise;
  }

  async function start(
    flow: AnyFlow,
    input?: unknown,
    startOptions: StartOptions = {},
  ): Promise<RunRecord> {
    const compiled = flow._compiled;
    const key = resolveStartKey(compiled, input, startOptions.key);
    const data = await validateData(compiled, input ?? {});
    const store = await getStore();
    const now = clock();
    const existing = store.findLiveRun(compiled.name, key);
    if (existing !== null && !isIdle(existing, now)) return existing;

    const run = newRun(flow, key, data, now, 1);
    const caller: StepCaller = {
      actor: startOptions.actor,
      request: undefined,
      session: undefined,
    };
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

    const plan: StepPlan = {
      create: { run, event: startEvent(run, caller, "server", now) },
      update: null,
      enter: run.state,
      effects: collector.effects,
      writes: collector.writes,
    };
    const outcome = store.transaction((): { run: RunRecord; created: boolean } => {
      const live = store.findLiveRun(compiled.name, key);
      if (live !== null) {
        if (!isIdle(live, now)) return { run: live, created: false };
        if (expireRun(store, live, now) === null) {
          throw new Error(`flow "${compiled.name}": could not expire run ${live.id}`);
        }
      }
      if (commitStep(store, compiled, plan, now) === null) {
        throw new Error(`flow "${compiled.name}": could not insert run ${run.id}`);
      }
      return { run, created: true };
    });
    if (outcome.created) options.onCommit?.({ run, effects: collector.effects });
    return outcome.run;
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
    for (const run of store.listIdleRuns(now, expireOptions.limit ?? 100)) {
      // A run of a flow this process does not define is left for a process that does.
      if (lookupFlow(run.flow) === null) continue;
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
    const compiled = flow._compiled;
    const store = await getStore();
    const draft = await draftForEvent(flow, ref, event);
    if (draft.kind === "missing") {
      return done({ applied: false, state: compiled.initial, reason: "missing", runId: null });
    }
    const run = draft.run;
    const isNew = draft.kind === "new";
    const refuse = (reason: SendReason): Attempt =>
      done({ applied: false, state: run.state, reason, runId: isNew ? null : run.id });

    if (!isNew && sendOptions.eventId !== undefined) {
      const recorded = store.getEvent(run.id, sendOptions.eventId);
      if (recorded !== null) return done(recorded.result as SendResult);
    }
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
    };
    const collector = createStepCollector(compiled);
    const created: RunRecord | null = isNew ? { ...run, rev: 1 } : null;
    const base = created ?? run;
    const step = base.rev + 1;
    const context = { flow: compiled, run: base, now, caller, collector };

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
      patch === undefined ? base.data : await validateData(compiled, { ...base.data, ...patch });
    const state = decision.kind === "to" ? decision.state : base.state;
    if (decision.kind === "to") {
      await runEnter({ ...context, state, data, step });
    }
    collector.close();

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
        created === null ? null : { run: created, event: startEvent(created, caller, sender, now) },
      update: {
        run: next,
        expectedRev: base.rev,
        event: {
          runId: run.id,
          eventId: sendOptions.eventId ?? `evt_${randomBase62(22)}`,
          name: event,
          input: checkedInput ?? null,
          result,
          actor: sendOptions.actor ?? null,
          sender,
          at: now,
        },
      },
      enter: decision.kind === "to" ? state : created === null ? null : created.state,
      effects: collector.effects,
      writes: collector.writes,
    };
    const saved = store.transaction(() => commitStep(store, compiled, plan, now));
    if (saved === null) return { kind: "conflict", run };
    options.onCommit?.({ run: saved, effects: collector.effects });
    return done(result);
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
    const flow = resolveRunFlow(run.flow, run.version);
    if (flow === null) return "unknown-flow";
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
      firedTimer: "state" in target ? undefined : timer.id,
    };
    const saved = store.transaction((): RunRecord | "stale" | null => {
      const current = store.getTimer(timer.id);
      if (current === null || current.firedAt !== null) return "stale";
      return commitStep(store, compiled, plan, now);
    });
    if (saved === "stale") return "stale";
    if (saved === null) return "conflict";
    options.onCommit?.({ run: saved, effects: collector.effects });
    return "fired";
  }

  async function fireTimer(timer: TimerRecord): Promise<TimerOutcome> {
    const first = await fireTimerOnce(timer);
    if (first !== "conflict") return first;
    return fireTimerOnce(timer);
  }

  return { now: clock, store: getStore, start, find, draftForEvent, expireIdle, send, fireTimer };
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
