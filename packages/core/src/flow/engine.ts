// Runs: creation by start() or a first event, lookup by key or id, and idle expiry.
// The step pipeline (PRD-149 task 2) builds on draftForEvent() and the store.

import { validateStandard } from "../socket/standard-schema";
import { flowError } from "./errors";
import { newRunId } from "./ids";
import { resolveRunRef, resolveStartKey } from "./keys";
import { lookupFlow } from "./registry";
import { resolveFlowStore } from "./resolve-store";
import type { FlowStore, RunRecord } from "./store";
import type { AnyFlow, CompiledFlow, FlowData, RunRef, StartOptions } from "./types";
import { currentVersion } from "./version";

export const EXPIRED_STATE = "expired";
export const START_EVENT = "$start";
export const IDLE_EVENT = "$idle";

export interface FlowEngineOptions {
  /** The store, or a loader called once on first use. */
  readonly store: FlowStore | (() => Promise<FlowStore>);
  readonly now?: () => number;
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
  /** Moves live runs past their idle time to `expired`; returns how many moved. */
  expireIdle(options?: { readonly limit?: number }): Promise<number>;
}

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
    return store.transaction(() => {
      const live = store.findLiveRun(compiled.name, key);
      if (live !== null) {
        if (!isIdle(live, now)) return live;
        expireRun(store, live, now);
      }
      const run = newRun(flow, key, data, now, 1);
      store.insertRun(run);
      store.insertEvent({
        runId: run.id,
        eventId: START_EVENT,
        name: START_EVENT,
        // The start input is the run's data, already stored on the run.
        input: null,
        result: { applied: true, state: run.state, runId: run.id },
        actor: startOptions.actor ?? null,
        sender: "server",
        at: now,
      });
      return run;
    });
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

  return { now: clock, store: getStore, start, find, draftForEvent, expireIdle };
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
