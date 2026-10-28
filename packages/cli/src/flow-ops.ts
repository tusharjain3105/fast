// PRD-151: what Studio's Flows panel and `fast flows` both read and do. One
// implementation, so the panel and the terminal never disagree about a run.
//
// Type-only imports from the engine: this module is loaded by Studio in every dev
// server, and an app without flows must not load the engine.

import type {
  AnyFlow,
  FailingEffect,
  FlowEngine,
  FlowGraph,
  FlowStore,
  RunRecord,
  RunSearch,
} from "../../core/src/flow";
// mask.ts imports nothing of the engine, so Studio may load it in any dev server.
import { DEFAULT_SECRET_FIELDS, maskSecrets, secretFields } from "../../core/src/flow/mask";

export interface FlowOverview {
  readonly name: string;
  /** Null when the store has runs of a flow this process has no definition for. */
  readonly graph: FlowGraph | null;
  /** Live runs per state, summed over versions. */
  readonly counts: Readonly<Record<string, number>>;
  readonly live: number;
}

/**
 * Every defined flow, plus any flow the store has live runs of, with the number of
 * live runs in each state. `describe` is the engine's describeFlow, passed in so this
 * module stays free of runtime engine imports.
 */
export function flowsOverview(
  store: FlowStore,
  definitions: readonly AnyFlow[],
  describe: (flow: AnyFlow) => FlowGraph,
): FlowOverview[] {
  const counts = new Map<string, Record<string, number>>();
  for (const group of store.liveRunGroups()) {
    const byState = counts.get(group.flow) ?? {};
    byState[group.state] = (byState[group.state] ?? 0) + group.count;
    counts.set(group.flow, byState);
  }
  const names = new Set([...definitions.map((flow) => flow.name), ...counts.keys()]);
  return [...names].sort().map((name) => {
    const definition = definitions.find((flow) => Object.is(flow.name, name));
    const byState = counts.get(name) ?? {};
    return {
      name,
      graph: definition === undefined ? null : describe(definition),
      counts: byState,
      live: Object.values(byState).reduce((sum, count) => sum + count, 0),
    };
  });
}

// ---------------------------------------------------------------------------
// Runs: search and timeline (FR2)
// ---------------------------------------------------------------------------

export interface RunSummary {
  readonly id: string;
  readonly flow: string;
  readonly key: string;
  readonly state: string;
  readonly version: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
}

function summary(run: RunRecord): RunSummary {
  return {
    id: run.id,
    flow: run.flow,
    key: run.key,
    state: run.state,
    version: run.version,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    endedAt: run.endedAt,
  };
}

const DEFAULT_SECRETS = secretFields();

/**
 * Field names masked when a run is shown: the flow's own and every event's `secret`,
 * plus the defaults. Stored data and effect args stay as they are: effects need them.
 */
export function displaySecrets(definition: AnyFlow | null): ReadonlySet<string> {
  if (definition === null) return DEFAULT_SECRETS;
  const compiled = definition._compiled;
  const names = new Set([...DEFAULT_SECRET_FIELDS, ...compiled.secret]);
  const events = [
    ...Object.values(compiled.on),
    ...Object.values(compiled.states).flatMap((s) => Object.values(s.on)),
  ];
  for (const event of events) for (const name of event.secret) names.add(name);
  return names;
}

/**
 * The store matches text in a run's raw data; a run found only through a secret field
 * (a pin, a token) is dropped here, so a search never reveals what display masks.
 */
export function searchRuns(
  store: FlowStore,
  query: RunSearch,
  lookup: (flow: string) => AnyFlow | null = () => null,
): RunSummary[] {
  const text = query.text?.trim().toLowerCase() ?? "";
  return store
    .searchRuns(query)
    .filter((run) => {
      if (text === "") return true;
      if (run.id.toLowerCase().startsWith(text) || run.key.toLowerCase().includes(text))
        return true;
      const shown = JSON.stringify(maskSecrets(run.data, displaySecrets(lookup(run.flow))));
      return shown.toLowerCase().includes(text);
    })
    .map(summary);
}

/** Failed and retrying effects with their args masked for display. */
export function failingEffects(
  store: FlowStore,
  lookup: (flow: string) => AnyFlow | null,
  limit: number,
): FailingEffect[] {
  return store.listFailingEffects({ limit }).map((effect) => ({
    ...effect,
    args: maskSecrets(effect.args, displaySecrets(lookup(effect.flow))),
  }));
}

/** One line of a run's story: an event (and the state change it made) or an effect. */
export type TimelineEntry =
  | {
      readonly kind: "event";
      readonly at: number;
      readonly eventId: string;
      readonly name: string;
      /** As the step saved it: secrets already masked. */
      readonly input: unknown;
      readonly actor: string | null;
      readonly sender: string;
      readonly applied: boolean;
      /** The state before; null for the run's first event. */
      readonly from: string | null;
      readonly to: string;
      readonly errors: Readonly<Record<string, string>> | null;
    }
  | {
      readonly kind: "effect";
      readonly at: number;
      readonly id: string;
      readonly name: string;
      readonly args: unknown;
      readonly key: string;
      readonly status: string;
      readonly attempts: number;
      readonly nextAt: number;
      readonly lastError: string | null;
    };

export interface TimelineTimer {
  readonly id: string;
  readonly dueAt: number;
  readonly target: { readonly state: string } | { readonly effect: string };
  /** `pending`: will fire. `fired`: an effect-only timer that fired and stays listed. */
  readonly status: "pending" | "fired" | "failed";
  readonly attempts: number;
  readonly lastError: string | null;
}

export interface RunTimeline {
  readonly run: RunSummary & {
    readonly data: unknown;
    readonly rev: number;
    readonly idleAt: number | null;
  };
  /** Oldest first. */
  readonly entries: readonly TimelineEntry[];
  readonly timers: readonly TimelineTimer[];
  /** Events the run's current state accepts, for Send; empty without its definition. */
  readonly accepts: readonly string[];
}

function eventResult(result: unknown): {
  applied: boolean;
  state: string | null;
  errors: Record<string, string> | null;
} {
  const value = (typeof result === "object" && result !== null ? result : {}) as {
    applied?: unknown;
    state?: unknown;
    errors?: unknown;
  };
  return {
    applied: value.applied === true,
    state: typeof value.state === "string" ? value.state : null,
    errors:
      typeof value.errors === "object" && value.errors !== null
        ? (value.errors as Record<string, string>)
        : null,
  };
}

/** The run's history, effects and timers, in the order they happened; null when gone. */
export function runTimeline(
  store: FlowStore,
  runId: string,
  definition: AnyFlow | null,
): RunTimeline | null {
  const run = store.getRun(runId);
  if (run === null || run.erasedAt !== null) return null;
  const secrets = displaySecrets(definition);
  const entries: TimelineEntry[] = [];
  let state: string | null = null;
  for (const event of store.listEvents(run.id)) {
    const result = eventResult(event.result);
    const to: string = result.state ?? state ?? run.state;
    entries.push({
      kind: "event",
      at: event.at,
      eventId: event.eventId,
      name: event.name,
      input: maskSecrets(event.input, secrets),
      actor: event.actor,
      sender: event.sender,
      applied: result.applied,
      from: state,
      to,
      errors: result.errors,
    });
    state = to;
  }
  for (const effect of store.listEffects(run.id)) {
    entries.push({
      kind: "effect",
      at: effect.createdAt,
      id: effect.id,
      name: effect.name,
      args: maskSecrets(effect.args, secrets),
      key: effect.key,
      status: effect.status,
      attempts: effect.attempts,
      nextAt: effect.nextAt,
      lastError: effect.lastError,
    });
  }
  // Stable: an effect queued by a step comes right after that step's event.
  entries.sort((a, b) => a.at - b.at);
  const timers = store.listTimers(run.id).map((timer): TimelineTimer => ({
    id: timer.id,
    dueAt: timer.dueAt,
    target: timer.target,
    status: timer.failedAt !== null ? "failed" : timer.firedAt !== null ? "fired" : "pending",
    attempts: timer.attempts,
    lastError: timer.lastError,
  }));
  return {
    run: {
      ...summary(run),
      data: maskSecrets(run.data, secrets),
      rev: run.rev,
      idleAt: run.idleAt,
    },
    entries,
    timers,
    accepts:
      run.endedAt === null && definition !== null ? acceptedEvents(definition, run.state) : [],
  };
}

function acceptedEvents(flow: AnyFlow, state: string): string[] {
  const compiled = flow._compiled;
  // The state's own events first; a flow-wide event of the same name is shadowed by it.
  const own = Object.values(compiled.states[state]?.on ?? {});
  const shared = Object.values(compiled.on).filter(
    (event) => !own.some((o) => Object.is(o.name, event.name)),
  );
  return [...own, ...shared]
    .filter((event) => !Object.is(event.kind, "ignore"))
    .map((event) => event.name);
}

// ---------------------------------------------------------------------------
// Actions (FR3): each recorded in the run's history with the actor
// ---------------------------------------------------------------------------

export interface ActionResult {
  readonly applied: boolean;
  readonly runId: string;
  readonly state: string | null;
  readonly reason?: string;
  readonly message?: string;
  readonly effects?: readonly string[];
  readonly timers?: number;
  readonly errors?: Readonly<Record<string, string>>;
}

export interface ActionContext {
  readonly engine: FlowEngine;
  /** The definition a run's flow name resolves to; null when this process has none. */
  readonly lookup: (flow: string) => AnyFlow | null;
  readonly actor: "studio" | "cli";
}

export function cancelRun(context: ActionContext, runId: string): Promise<ActionResult> {
  return context.engine.cancel(runId, { actor: context.actor });
}

export function retryRunEffect(
  context: ActionContext,
  runId: string,
  effect: string,
): Promise<ActionResult> {
  return context.engine.retryEffect(runId, effect, { actor: context.actor });
}

export function advanceRun(
  context: ActionContext,
  runId: string,
  by: string,
): Promise<ActionResult> {
  return context.engine.advance(runId, by, { actor: context.actor });
}

/** Sends a server event to the run, as server code would, recorded with the actor. */
export async function sendRunEvent(
  context: ActionContext,
  runId: string,
  event: string,
  input: unknown,
): Promise<ActionResult> {
  const store = await context.engine.store();
  const run = store.getRun(runId);
  if (run === null || run.erasedAt !== null) {
    return { applied: false, runId, state: null, reason: "missing", message: `no run ${runId}` };
  }
  const definition = context.lookup(run.flow);
  if (definition === null) {
    return {
      applied: false,
      runId,
      state: run.state,
      reason: "no-definition",
      message: `flow "${run.flow}" is not defined in this app, so its handlers cannot run here`,
    };
  }
  const result = await context.engine.send(definition, { id: runId }, event, input, {
    actor: context.actor,
    sender: "server",
  });
  const issues = result.issues === undefined ? "" : `: ${result.issues.join("; ")}`;
  return {
    applied: result.applied,
    runId,
    state: result.state,
    reason: result.reason,
    message: result.applied
      ? undefined
      : `"${event}" was not applied (${result.reason ?? "refused"})${issues}`,
    errors: result.errors,
  };
}
