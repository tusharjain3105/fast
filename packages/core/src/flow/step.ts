// The pieces of one step (PRD-149 FR3): what the handler and enter hooks collect while
// they run outside the transaction, and the commit that saves it all at once.

import type { Database } from "bun:sqlite";

import { flowError } from "./errors";
import { randomBase62 } from "./ids";
import { assertSynchronous } from "./store";
import type { EffectRecord, EventRecord, FlowStore, RunRecord } from "./store";
import type {
  AnyFlow,
  CompiledFlow,
  EffectFunction,
  EnterArgs,
  FlowData,
  FlowDbAccess,
  HandleArgs,
  StepDecision,
} from "./types";

export interface QueuedEffect {
  readonly record: EffectRecord;
  readonly fn: EffectFunction;
}

/** What a committed step hands on: the saved run and the effects it queued, with their functions. */
export interface StepCommit {
  readonly run: RunRecord;
  readonly effects: readonly QueuedEffect[];
}

/** What the caller of a send passes through to handlers and enter hooks. */
export interface StepCaller {
  readonly actor: string | undefined;
  readonly request: Request | undefined;
  readonly session: unknown;
}

/** Effects and `db.write()` callbacks gathered by one step's handler and enter hooks. */
export interface StepCollector {
  readonly effects: QueuedEffect[];
  readonly writes: ((tx: Database) => void)[];
  readonly db: FlowDbAccess;
  effectsFor(runId: string, step: number, now: number): (name: string, fn: EffectFunction) => void;
  /** After the commit: later `effect()` or `db.write()` calls would be lost, so they throw. */
  close(): void;
}

export function createStepCollector(flowName: string): StepCollector {
  const effects: QueuedEffect[] = [];
  const writes: ((tx: Database) => void)[] = [];
  let closed = false;

  function ensureOpen(what: string): void {
    if (!closed) return;
    throw flowError(
      "FLOW_HANDLER",
      flowName,
      `flow "${flowName}": ${what} was called after its step finished; await it inside the handler or enter`,
    );
  }

  return {
    effects,
    writes,
    db: {
      write(fn) {
        ensureOpen("db.write()");
        writes.push(fn);
      },
    },
    effectsFor(runId, step, now) {
      return (name, fn) => {
        ensureOpen(`effect("${name}")`);
        effects.push({
          fn,
          record: {
            id: `eff_${randomBase62(22)}`,
            runId,
            step,
            name,
            key: `run:${runId}:${step}:${name}`,
            status: "queued",
            attempts: 0,
            nextAt: now,
            leaseUntil: null,
            lastError: null,
          },
        });
      };
    },
    close() {
      closed = true;
    },
  };
}

interface EnterContext {
  readonly flow: CompiledFlow;
  readonly run: RunRecord;
  readonly state: string;
  readonly data: FlowData;
  readonly step: number;
  readonly now: number;
  readonly caller: StepCaller;
  readonly collector: StepCollector;
}

function enterArgs(context: EnterContext): EnterArgs<string, FlowData> {
  const { flow, run, caller, collector } = context;
  return {
    data: context.data,
    key: run.key,
    run: { id: run.id, state: context.state },
    actor: caller.actor,
    request: caller.request,
    session: caller.session,
    db: collector.db,
    effect: collector.effectsFor(run.id, context.step, context.now),
    start: async (_other: AnyFlow): Promise<void> => {
      throw flowError(
        "FLOW_HANDLER",
        flow.name,
        `flow "${flow.name}": start() of another flow inside a step is not available yet`,
      );
    },
  };
}

/** Runs the state's `enter`, if any. Its effects and writes land in the collector. */
export async function runEnter(context: EnterContext): Promise<void> {
  const enter = context.flow.states[context.state]?.enter;
  if (enter === undefined) return;
  await (enter as (args: EnterArgs<string, FlowData>) => void | Promise<void>)(enterArgs(context));
}

function isDecision(value: unknown): value is StepDecision {
  if (typeof value !== "object" || value === null) return false;
  const kind = (value as { kind?: unknown }).kind;
  return Object.is(kind, "to") || Object.is(kind, "fail") || Object.is(kind, "ignore");
}

/** Runs an event's handler and returns its checked decision. */
export async function runHandler(
  context: EnterContext & { readonly event: string; readonly input: unknown },
  handle: (args: never) => unknown,
): Promise<StepDecision> {
  const { flow, event } = context;
  const where = `flow "${flow.name}", state "${context.state}", event "${event}"`;
  const args: HandleArgs<string, FlowData, unknown> = {
    ...enterArgs(context),
    input: context.input,
    to(state, patch) {
      if (flow.states[state] === undefined) {
        throw flowError(
          "FLOW_HANDLER",
          flow.name,
          `${where}: to(${JSON.stringify(state)}) is not a state`,
        );
      }
      return { kind: "to", state, patch };
    },
    fail: (errors, patch) => ({ kind: "fail", errors, patch }),
    ignore: () => ({ kind: "ignore" }),
  };
  const decision: unknown = await (
    handle as (args: HandleArgs<string, FlowData, unknown>) => unknown
  )(args);
  if (!isDecision(decision)) {
    throw flowError(
      "FLOW_HANDLER",
      flow.name,
      `${where}: the handler must return to(), fail() or ignore()`,
    );
  }
  return decision;
}

/**
 * Everything one step saves. `create` inserts a new run with its `$start` event;
 * `update` moves an existing (or just created) run on, only at `expectedRev`.
 * `enter` names the state whose timers replace the run's; null keeps them.
 */
export interface StepPlan {
  readonly create: { readonly run: RunRecord; readonly event: EventRecord } | null;
  readonly update: {
    readonly run: RunRecord;
    readonly expectedRev: number;
    readonly event: EventRecord;
  } | null;
  readonly enter: string | null;
  readonly effects: readonly QueuedEffect[];
  readonly writes: readonly ((tx: Database) => void)[];
}

/**
 * Saves a step. Call inside a store transaction: a throw from a `db.write()` callback
 * rolls the step back with it. Null on a rev conflict, before anything is written.
 */
export function commitStep(
  store: FlowStore,
  flow: CompiledFlow,
  plan: StepPlan,
  now: number,
): RunRecord | null {
  let saved: RunRecord | null = null;
  if (plan.create !== null) {
    if (!store.insertRun(plan.create.run)) return null;
    store.insertEvent(plan.create.event);
    saved = plan.create.run;
  }
  if (plan.update !== null) {
    if (!store.updateRun(plan.update.run, plan.update.expectedRev)) {
      // Returning null here would commit the half-made run; throwing rolls it back.
      if (plan.create !== null) {
        throw new Error(`commitStep(): run ${plan.create.run.id} changed while it was created`);
      }
      return null;
    }
    store.insertEvent(plan.update.event);
    saved = plan.update.run;
  }
  if (saved === null) throw new Error("commitStep(): a plan must create or update a run");

  if (plan.enter !== null) {
    store.deleteTimers(saved.id);
    const state = flow.states[plan.enter];
    if (state !== undefined && !state.final) {
      for (const timer of state.timers) {
        store.insertTimer({
          id: `tmr_${randomBase62(22)}`,
          runId: saved.id,
          stateEntry: saved.rev,
          dueAt: now + timer.ms,
          target: timer.target,
          leaseUntil: null,
          firedAt: null,
        });
      }
    }
  }
  for (const effect of plan.effects) store.insertEffect(effect.record);
  for (const write of plan.writes) {
    // A void-typed callback can still be async; its writes would land after the commit.
    assertSynchronous(write(store.database) as unknown, "A db.write() callback");
  }
  return saved;
}
