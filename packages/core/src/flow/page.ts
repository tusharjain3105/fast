// PRD-150 FR1: flow.use() in a page's server render. A render cannot await, so the run
// is read from the open store synchronously (bun:sqlite is synchronous anyway): no
// loading value, and the first paint is the run's real step.

import { _scopedRenderIds } from "../reactivity/env";
import { serverStorage, type FastServerContext } from "../server/context";
import { error } from "../server/http-error";
import { _isPrebuild } from "../ssr/prebuild";
import { defaultFlowEngine, expireRun, isIdle } from "./engine";
import { flowError } from "./errors";
import { isRunId } from "./ids";
import { resolveRunRef } from "./keys";
import { flowCookieName, type FlowPage, type FlowPageTimer, flowPayloadKey } from "./payload-key";
import type { FlowStore, RunRecord } from "./store";
import type { AnyFlow, CompiledEvent, CompiledFlow, FlowData } from "./types";

function isThenable(value: unknown): boolean {
  return (
    (typeof value === "object" || typeof value === "function") &&
    !Object.is(value, null) &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function pageError(flow: CompiledFlow, message: string): Error {
  return flowError("FLOW_PAGE", flow.name, `flow "${flow.name}": ${message}`);
}

/**
 * The signed-in user's id for `per: "user"`: `Fast.server.user.id`, which the app's
 * root middleware sets with the session. Null when nobody is signed in.
 */
export function pageUserKey(context: FastServerContext): string | null {
  const user = context.user;
  if (typeof user !== "object" || Object.is(user, null)) return null;
  const id: unknown = (user as { id?: unknown }).id;
  if (typeof id === "string" && id.length > 0) return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

// The run a key names: the live one, else the most recent that ended and is not erased,
// so a finished run shows its final state until retention removes it.
function latestRun(store: FlowStore, flow: string, key: string): RunRecord | null {
  const live = store.findLiveRun(flow, key);
  if (!Object.is(live, null)) return live;
  let latest: RunRecord | null = null;
  for (const run of store.listRunsByKey(flow, key)) {
    if (!Object.is(run.erasedAt, null)) continue;
    if (Object.is(latest, null) || run.createdAt > (latest as RunRecord).createdAt) latest = run;
  }
  return latest;
}

function runById(store: FlowStore, flow: string, id: string): RunRecord | null {
  const run = store.getRun(id);
  if (Object.is(run, null) || !Object.is(run?.flow, flow) || !Object.is(run?.erasedAt, null)) {
    return null;
  }
  return run;
}

// A visit past the idle time ends the run as `expired`, as the next event would.
function current(store: FlowStore, run: RunRecord, now: number): RunRecord {
  if (!Object.is(run.endedAt, null) || !isIdle(run, now)) return run;
  return store.transaction(() => expireRun(store, run, now)) ?? store.getRun(run.id) ?? run;
}

// The data a run would start with: the schema's defaults over `{}`.
function initialData(flow: CompiledFlow): FlowData {
  const schema = flow.data;
  if (!schema) return {};
  const result = schema["~standard"].validate({});
  if (isThenable(result)) {
    throw pageError(
      flow,
      "a page renders before the first event, so data's schema must check synchronously",
    );
  }
  const checked = result as { value?: unknown; issues?: unknown };
  if (!Object.is(checked.issues, undefined)) return {};
  return (checked.value ?? {}) as FlowData;
}

function viewOf(flow: CompiledFlow, data: FlowData, state: string): unknown {
  if (Object.is(flow.view, undefined)) return null;
  const view = (flow.view as (args: { data: FlowData; state: string }) => unknown)({ data, state });
  if (isThenable(view))
    throw pageError(flow, "view() must return synchronously: a render cannot wait");
  return view ?? null;
}

function eventSpec(flow: CompiledFlow, state: string, event: string): CompiledEvent | undefined {
  return flow.states[state]?.on[event] ?? flow.on[event];
}

function cooldownsOf(
  flow: CompiledFlow,
  store: FlowStore,
  run: RunRecord,
  now: number,
): Record<string, number> {
  const cooldowns: Record<string, number> = {};
  if (!Object.is(run.endedAt, null)) return cooldowns;
  const names = new Set([
    ...Object.keys(flow.states[run.state]?.on ?? {}),
    ...Object.keys(flow.on),
  ]);
  for (const name of names) {
    const ms = eventSpec(flow, run.state, name)?.cooldownMs;
    if (Object.is(ms, undefined)) continue;
    const last = store.lastEventAt(run.id, name);
    if (!Object.is(last, null) && (last as number) + (ms as number) > now) {
      cooldowns[name] = (last as number) + (ms as number);
    }
  }
  return cooldowns;
}

function timersOf(store: FlowStore, run: RunRecord): FlowPageTimer[] {
  if (!Object.is(run.endedAt, null)) return [];
  const timers: FlowPageTimer[] = [];
  for (const timer of store.listTimers(run.id)) {
    // Effect-only timers are server work; their names are not the page's business.
    if (!Object.is(timer.firedAt, null) || !("state" in timer.target)) continue;
    timers.push({ to: timer.target.state, dueAt: timer.dueAt });
  }
  return timers.sort((a, b) => a.dueAt - b.dueAt);
}

// A key or { id } from a page: only what access() allows, and a 404 for everything
// else, so a page cannot learn whether a run exists.
function keyedRun(
  flow: CompiledFlow,
  store: FlowStore,
  key: unknown,
  context: FastServerContext,
): RunRecord {
  const resolved = resolveRunRef(flow, key);
  const run =
    resolved.kind === "id"
      ? runById(store, flow.name, resolved.id)
      : latestRun(store, flow.name, resolved.key);
  if (!run || !flow.access) throw error(404);
  const allowed = (flow.access as (args: { data: unknown; session: unknown }) => unknown)({
    data: run.data,
    session: context.session,
  });
  if (isThenable(allowed)) {
    throw pageError(
      flow,
      "access() must answer synchronously when a page calls use(): a render cannot wait",
    );
  }
  if (!Object.is(allowed, true)) throw error(404);
  return run;
}

function implicitRun(
  flow: CompiledFlow,
  store: FlowStore,
  context: FastServerContext,
  visitorRun: string | undefined,
): RunRecord | null {
  if (Object.is(flow.per, "visitor")) {
    return isRunId(visitorRun) ? runById(store, flow.name, visitorRun) : null;
  }
  if (Object.is(flow.per, "user")) {
    const user = pageUserKey(context);
    if (!user) {
      throw pageError(
        flow,
        'per: "user" needs a signed-in user (Fast.server.user.id); guard the route so nobody signed out reaches use()',
      );
    }
    return latestRun(store, flow.name, user);
  }
  throw pageError(flow, "its per function keys each run, so a page passes the key: use({ ... })");
}

/** What `flow.use(key?)` returns in a server render, recorded in the page's hydration state. */
export function useFlowPage(definition: AnyFlow, key: unknown): FlowPage {
  const flow = definition._compiled;
  if (_isPrebuild()) {
    throw flowError(
      "FLOW_PREBUILT",
      flow.name,
      `flow "${flow.name}": a pre-built page cannot use a flow, since its run depends on the visitor. ` +
        `Render the page per request (renderMode "ssr"), or put the flow in a <Dynamic> hole of a "ppr" page.`,
    );
  }
  const context = serverStorage.getStore();
  if (context === undefined)
    throw pageError(flow, "use() reads the request, so call it while a page renders");
  // Every use() is a request read, whatever the per mode or access() reads: a cached
  // static or ISR fill must never hand one visitor's run to the next. Reading the run
  // cookie through the request's own jar is what records it (and BYPASSes the fill).
  const visitorRun = context.cookies.get(flowCookieName(flow.name));
  const engine = defaultFlowEngine();
  const store = engine.openedStore();
  if (!store) {
    throw pageError(
      flow,
      "the flow store is not open; fast dev and fast start open it when flows/ has a flow",
    );
  }
  const now = engine.now();
  const found = Object.is(key, undefined)
    ? implicitRun(flow, store, context, visitorRun)
    : keyedRun(flow, store, key, context);
  const run = found ? current(store, found, now) : null;

  const state = run?.state ?? flow.initial;
  const page: FlowPage = Object.freeze({
    state,
    view: viewOf(flow, run?.data ?? initialData(flow), state),
    errors: Object.freeze({}),
    rev: run?.rev ?? 0,
    id: run?.id ?? null,
    cooldowns: Object.freeze(run ? cooldownsOf(flow, store, run, now) : {}),
    timers: Object.freeze(run ? timersOf(store, run) : []),
    now,
  });
  // Only a render ships state to the browser; a call from a handler just reads.
  const ids = _scopedRenderIds();
  if (ids) ids.registry[flowPayloadKey(flow.name, key)] = page;
  return page;
}
