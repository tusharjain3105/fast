// The pieces of one step (PRD-149 FR3): what the handler and enter hooks collect while
// they run outside the transaction, and the commit that saves it all at once.

import type { Database } from "bun:sqlite";

import { flowError } from "./errors";
import { randomBase62 } from "./ids";
import { createLink } from "./link";
import { assertSynchronous } from "./store";
import type { EffectRecord, EventRecord, FlowStore, LinkRecord, RunRecord } from "./store";
import type {
  AnyFlow,
  CompiledFlow,
  EffectArgsMap,
  EnterArgs,
  FlowData,
  FlowDbAccess,
  HandleArgs,
  LinkOptions,
  RunRef,
  StartOptions,
  StepDecision,
} from "./types";

/**
 * What a committed step hands on: the saved run and the effect rows it queued. The
 * runner resolves each function by name, so a row saved before a crash runs the same way.
 */
export interface StepCommit {
  readonly run: RunRecord;
  readonly effects: readonly EffectRecord[];
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Why `value` would not come back the same from JSON, or null when it would. */
export function jsonProblem(
  value: unknown,
  path = "args",
  seen = new Set<object>(),
): string | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? null : `${path} is ${String(value)}, which JSON cannot hold`;
  }
  if (typeof value !== "object") return `${path} is a ${typeof value}, which JSON cannot hold`;
  if (seen.has(value)) return `${path} refers back to itself`;
  if (!Array.isArray(value) && !isPlainObject(value)) {
    const kind = (value as { constructor?: { name?: string } }).constructor?.name ?? "object";
    return `${path} is a ${kind}; pass plain objects, arrays, strings, numbers and booleans`;
  }
  seen.add(value);
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index): [string, unknown] => [`${path}[${index}]`, item])
    : Object.entries(value).map(([key, item]): [string, unknown] => [`${path}.${key}`, item]);
  for (const [where, item] of entries) {
    // An undefined field is dropped by JSON, which an optional field means anyway.
    if (item === undefined && !Array.isArray(value)) continue;
    const problem = jsonProblem(item, where, seen);
    if (problem !== null) return problem;
  }
  seen.delete(value);
  return null;
}

/** What the caller of a send passes through to handlers and enter hooks. */
export interface StepCaller {
  readonly actor: string | undefined;
  readonly request: Request | undefined;
  readonly session: unknown;
  /** The page the event came from, where a link made in this step lands. */
  readonly page?: string;
}

/** A `start(otherFlow, input)` call made inside a step, saved with the step's commit. */
export interface QueuedStart {
  readonly flow: AnyFlow;
  readonly input: unknown;
  readonly key: RunRef | undefined;
}

/** Effects and `db.write()` callbacks gathered by one step's handler and enter hooks. */
export interface StepCollector {
  readonly effects: EffectRecord[];
  readonly writes: ((tx: Database) => void)[];
  readonly starts: QueuedStart[];
  readonly links: LinkRecord[];
  queueStart(other: unknown, input: unknown, options: StartOptions | undefined): void;
  readonly db: FlowDbAccess;
  effectsFor(runId: string, step: number, now: number): (name: string, args?: unknown) => void;
  linksFor(
    runId: string,
    now: number,
    caller: StepCaller,
  ): (event: string, options: LinkOptions) => string;
  /** After the commit: later `effect()` or `db.write()` calls would be lost, so they throw. */
  close(): void;
}

export function createStepCollector(flow: CompiledFlow): StepCollector {
  const flowName = flow.name;
  const effects: EffectRecord[] = [];
  // How many times each name was queued per step, so a repeat gets its own key.
  const queuedCounts = new Map<string, number>();
  const writes: ((tx: Database) => void)[] = [];
  const starts: QueuedStart[] = [];
  const links: LinkRecord[] = [];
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
    starts,
    links,
    linksFor(runId, now, caller) {
      return (event, options) => {
        ensureOpen("link()");
        const made = createLink(
          { flow, runId, now, request: caller.request, page: caller.page },
          event,
          options,
        );
        links.push(made.record);
        return made.url;
      };
    },
    queueStart(other, input, options) {
      ensureOpen("start()");
      const target = other as Partial<AnyFlow> | null;
      if (typeof target?.name !== "string" || typeof target._compiled !== "object") {
        throw flowError(
          "FLOW_HANDLER",
          flowName,
          `flow "${flowName}": start() takes a flow definition, the value flow() returned`,
        );
      }
      starts.push({ flow: target as AnyFlow, input, key: options?.key });
    },
    db: {
      write(fn) {
        ensureOpen("db.write()");
        writes.push(fn);
      },
    },
    effectsFor(runId, step, now) {
      return (name, args) => {
        ensureOpen(`effect("${name}")`);
        if (typeof name !== "string" || !Object.hasOwn(flow.effects, name)) {
          const known = Object.keys(flow.effects);
          throw flowError(
            "FLOW_EFFECT",
            flowName,
            `flow "${flowName}": effect(${JSON.stringify(name)}) is not declared in effects` +
              (known.length === 0 ? "" : ` (declared: ${known.join(", ")})`),
          );
        }
        // Checked now, not when the row is read back: a restart must call it with these args.
        const problem = args === undefined ? null : jsonProblem(args);
        if (problem !== null) {
          throw flowError(
            "FLOW_EFFECT",
            flowName,
            `flow "${flowName}": effect("${name}") args must be JSON: ${problem}`,
          );
        }
        const countKey = `${step}:${name}`;
        const count = (queuedCounts.get(countKey) ?? 0) + 1;
        queuedCounts.set(countKey, count);
        const key = `run:${runId}:${step}:${name}`;
        effects.push({
          id: `eff_${randomBase62(22)}`,
          runId,
          step,
          name,
          args: args === undefined ? undefined : (JSON.parse(JSON.stringify(args)) as unknown),
          // The first keeps the plain key; a provider deduping on it must not drop the second.
          key: count === 1 ? key : `${key}:${count}`,
          status: "queued",
          attempts: 0,
          nextAt: now,
          leaseUntil: null,
          lastError: null,
          createdAt: now,
          firstAttemptAt: null,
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

function enterArgs(context: EnterContext): EnterArgs<string, FlowData, EffectArgsMap> {
  const { run, caller, collector } = context;
  return {
    data: context.data,
    key: run.key,
    run: { id: run.id, state: context.state },
    actor: caller.actor,
    request: caller.request,
    session: caller.session,
    db: collector.db,
    effect: collector.effectsFor(run.id, context.step, context.now),
    start: async (other: AnyFlow, input?: FlowData, options?: StartOptions): Promise<void> => {
      collector.queueStart(other, input, options);
    },
    link: collector.linksFor(run.id, context.now, caller),
  };
}

/** Runs the state's `enter`, if any. Its effects and writes land in the collector. */
export async function runEnter(context: EnterContext): Promise<void> {
  const enter = context.flow.states[context.state]?.enter;
  if (enter === undefined) return;
  await (enter as (args: EnterArgs<string, FlowData, EffectArgsMap>) => void | Promise<void>)(
    enterArgs(context),
  );
}

const warnedFailKeys = new Set<string>();

/** Test seam: forgets which fail() keys were warned about. */
export function _resetFailKeyWarnings(): void {
  warnedFailKeys.clear();
}

// The object fields a schema declares, read from Zod's `shape` or Valibot's `entries`;
// null when the schema does not say (Standard Schema has no field list).
function declaredFields(schema: unknown): readonly string[] | null {
  if (typeof schema !== "object" || Object.is(schema, null)) return null;
  const { shape, entries } = schema as { shape?: unknown; entries?: unknown };
  const fields = shape ?? entries;
  if (typeof fields !== "object" || Object.is(fields, null)) return null;
  return Object.keys(fields as object);
}

/**
 * Dev only: a `fail()` key that is not one of the event's input fields never reaches
 * `run.errors.<field>` on the page, so say so once per flow, event and key.
 */
function warnUnknownFailKeys(
  flow: CompiledFlow,
  state: string,
  event: string,
  errors: unknown,
): void {
  if (Object.is(Bun.env.NODE_ENV, "production")) return;
  if (typeof errors !== "object" || Object.is(errors, null)) return;
  const spec = flow.states[state]?.on[event] ?? flow.on[event];
  const fields = declaredFields(spec?.input);
  if (Object.is(fields, null)) return;
  const known = fields as readonly string[];
  for (const key of Object.keys(errors as object)) {
    const seen = `${flow.name}\u0000${event}\u0000${key}`;
    if (known.includes(key) || warnedFailKeys.has(seen)) continue;
    warnedFailKeys.add(seen);
    console.warn(
      `[flows] flow "${flow.name}", event "${event}": fail() error "${key}" is not a field ` +
        `of the event's input (${known.join(", ")}), so run.errors never shows it. ` +
        `Key it by an input field.`,
    );
  }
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
  const args: HandleArgs<string, FlowData, unknown, EffectArgsMap> = {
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
    fail: (errors, patch) => {
      warnUnknownFailKeys(flow, context.state, event, errors);
      return { kind: "fail", errors: errors as Readonly<Record<string, string>>, patch };
    },
    ignore: () => ({ kind: "ignore" }),
  };
  const decision: unknown = await (
    handle as (args: HandleArgs<string, FlowData, unknown, EffectArgsMap>) => unknown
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
 * `firedTimer` is the effect-only timer this step fired, marked so it fires once.
 */
export interface StepPlan {
  readonly create: { readonly run: RunRecord; readonly event: EventRecord } | null;
  readonly update: {
    readonly run: RunRecord;
    readonly expectedRev: number;
    readonly event: EventRecord;
  } | null;
  readonly enter: string | null;
  readonly effects: readonly EffectRecord[];
  readonly writes: readonly ((tx: Database) => void)[];
  readonly firedTimer?: string;
  /** Links the step's hooks made, saved with it. */
  readonly links?: readonly LinkRecord[];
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
          attempts: 0,
          firstAttemptAt: null,
          lastError: null,
          failedAt: null,
        });
      }
    }
  }
  if (plan.firedTimer !== undefined) store.markTimerFired(plan.firedTimer, now);
  for (const effect of plan.effects) store.insertEffect(effect);
  for (const link of plan.links ?? []) store.insertLink(link);
  for (const write of plan.writes) {
    // A void-typed callback can still be async; its writes would land after the commit.
    assertSynchronous(write(store.database) as unknown, "A db.write() callback");
  }
  return saved;
}
