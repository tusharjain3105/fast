// PRD-150 FR1: flow.use() in a page's server render. A render cannot await, so the run
// is read from the open store synchronously (bun:sqlite is synchronous anyway): no
// loading value, and the first paint is the run's real step.

import { _scopedRenderIds } from "../reactivity/env";
import { type FastServerContext, serverStorage } from "../server/context";
import { _csrfCookieName, CSRF_COOKIE } from "../server/csrf";
import { error, redirectError } from "../server/http-error";
import { _isPrebuild } from "../ssr/prebuild";
import { defaultFlowEngine, expireRun, isIdle } from "./engine";
import { flowError } from "./errors";
import { noteFlowForms, takeFlowMessage } from "./forms";
import { createFlowHandle, type FlowHandle, type FlowScreen } from "./handle";
import { isRunId } from "./ids";
import { resolveRunRef } from "./keys";
import { hashHandoffSecret, sameHash } from "./link";
import {
  FINISHED_ELSEWHERE_NOTICE,
  flowCookieName,
  type FlowPage,
  type FlowPageTimer,
  flowPayloadKey,
  flowStepPath,
} from "./payload-key";
import { claimFlowStep, noteFlowTitle } from "./steps";
import type { FlowStore, RunRecord } from "./store";
import type { AnyFlow, CompiledEvent, CompiledFlow, FlowData } from "./types";

export function isThenable(value: unknown): boolean {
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
 * The visitor-run cookie for `request`: `__Host-fast-flow-<name>`, Secure, in production
 * or over https, so a sibling subdomain cannot plant one; the plain name over http in
 * development. The same rule as the CSRF cookie's.
 */
export function flowCookieFor(
  flow: string,
  request: Request,
): { readonly name: string; readonly secure: boolean } {
  const secure = Object.is(_csrfCookieName(request), CSRF_COOKIE);
  return { name: secure ? `__Host-${flowCookieName(flow)}` : flowCookieName(flow), secure };
}

/**
 * What a visitor's cookie reaches. The value is the run id; a device a link moved the run
 * to holds `<run id>.<secret>`. Once a link moved the run, a plain cookie (the device that
 * started it) is `handedOff`: it sees the first step with a notice, never the run's own.
 */
export interface VisitorRun {
  readonly run: RunRecord | null;
  readonly handedOff: boolean;
}

export function visitorRunOf(
  store: FlowStore,
  flow: string,
  value: string | undefined,
): VisitorRun {
  if (typeof value !== "string") return { run: null, handedOff: false };
  const dot = value.indexOf(".");
  const id = dot < 0 ? value : value.slice(0, dot);
  if (!isRunId(id)) return { run: null, handedOff: false };
  const run = runById(store, flow, id);
  if (!run) return { run: null, handedOff: false };
  const handoffs = store.listHandoffs(run.id);
  if (dot < 0) return { run, handedOff: handoffs.length > 0 };
  const secret = hashHandoffSecret(run.id, value.slice(dot + 1));
  return handoffs.some((hash) => sameHash(hash, secret))
    ? { run, handedOff: false }
    : { run: null, handedOff: false };
}

/** The starting device's view of a run a link finished elsewhere: the first step, a notice. */
export function handedOffPayload(
  flow: CompiledFlow,
  store: FlowStore,
  run: RunRecord,
  now: number,
): FlowPage {
  const fresh = runPayload(flow, store, null, now, { showId: false, restartable: true });
  return Object.freeze({
    ...fresh,
    rev: run.rev,
    started: run.createdAt,
    notice: FINISHED_ELSEWHERE_NOTICE,
  });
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
export function latestRun(store: FlowStore, flow: string, key: string): RunRecord | null {
  const live = store.findLiveRun(flow, key);
  if (!Object.is(live, null)) return live;
  let latest: RunRecord | null = null;
  for (const run of store.listRunsByKey(flow, key)) {
    if (!Object.is(run.erasedAt, null)) continue;
    if (Object.is(latest, null) || run.createdAt > (latest as RunRecord).createdAt) latest = run;
  }
  return latest;
}

export function runById(store: FlowStore, flow: string, id: string): RunRecord | null {
  const run = store.getRun(id);
  if (Object.is(run, null) || !Object.is(run?.flow, flow) || !Object.is(run?.erasedAt, null)) {
    return null;
  }
  return run;
}

// A visit past the idle time ends the run as `expired`, as the next event would.
export function currentRun(store: FlowStore, run: RunRecord, now: number): RunRecord {
  if (!Object.is(run.endedAt, null) || !isIdle(run, now)) return run;
  return store.transaction(() => expireRun(store, run, now)) ?? store.getRun(run.id) ?? run;
}

// The data a run would start with: the schema's defaults over `{}`.
export function initialData(flow: CompiledFlow): FlowData {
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

export function viewOf(flow: CompiledFlow, data: FlowData, state: string): unknown {
  if (Object.is(flow.view, undefined)) return null;
  const view = (flow.view as (args: { data: FlowData; state: string }) => unknown)({ data, state });
  if (isThenable(view))
    throw pageError(flow, "view() must return synchronously: a render cannot wait");
  return view ?? null;
}

export function eventSpec(
  flow: CompiledFlow,
  state: string,
  event: string,
): CompiledEvent | undefined {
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

/** The events `state` accepts from a page, in the order the flow lists them. */
export function pageEvents(flow: CompiledFlow, state: string): string[] {
  const names = new Set([...Object.keys(flow.states[state]?.on ?? {}), ...Object.keys(flow.on)]);
  return [...names].filter((name) => {
    const spec = eventSpec(flow, state, name);
    return Object.is(spec?.from, "page") && !Object.is(spec?.kind, "ignore");
  });
}

/**
 * What a page sees of `run` (null: none yet), for a render or an event's answer.
 * `showId` is false for a visitor's run, whose id stays in its HttpOnly cookie (9a).
 * `restartable` is a visitor's or a user's own run: once it ended, the page may send the
 * initial state's events to start a new one. A keyed run's first event is server-only.
 */
export function runPayload(
  flow: CompiledFlow,
  store: FlowStore,
  run: RunRecord | null,
  now: number,
  options: { readonly showId: boolean; readonly restartable: boolean },
): FlowPage {
  const state = run?.state ?? flow.initial;
  const ended = !Object.is(run?.endedAt ?? null, null);
  const shown = flow.states[state];
  return Object.freeze({
    state,
    view: viewOf(flow, run?.data ?? initialData(flow), state),
    errors: Object.freeze({}),
    rev: run?.rev ?? 0,
    started: run?.createdAt ?? 0,
    id: options.showId ? (run?.id ?? null) : null,
    cooldowns: Object.freeze(run ? cooldownsOf(flow, store, run, now) : {}),
    timers: Object.freeze(run ? timersOf(store, run) : []),
    now,
    events: Object.freeze(
      ended ? (options.restartable ? pageEvents(flow, flow.initial) : []) : pageEvents(flow, state),
    ),
    title: shown?.pageTitle ?? null,
    redirect: shown?.final ? (shown.redirect ?? null) : null,
  });
}

/** Whether a page may name a run of `flow` by its id: never a visitor's, whose cookie is its only key (9a). */
export function openableById(flow: CompiledFlow): boolean {
  return !Object.is(flow.per, "visitor");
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
      ? openableById(flow)
        ? runById(store, flow.name, resolved.id)
        : null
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
  visitorRun: VisitorRun,
): RunRecord | null {
  if (Object.is(flow.per, "visitor")) return visitorRun.run;
  if (Object.is(flow.per, "user")) {
    // Nobody signed in: the flow's initial step, and the first event answers 401 (10a).
    const user = pageUserKey(context);
    return user ? latestRun(store, flow.name, user) : null;
  }
  throw pageError(flow, "its per function keys each run, so a page passes the key: use({ ... })");
}

// `urls: true`: the page answers only at its current step's path; any other redirects there.
function withStepUrl(context: FastServerContext, page: FlowPage): FlowPage {
  const url = new URL(context.request.url);
  const step = claimFlowStep(context.request);
  const base = step?.base ?? (url.pathname.replace(/\/+$/, "") || "/");
  if (!step || !Object.is(step.step, page.state)) {
    throw redirectError(`${flowStepPath(base, page.state)}${url.search}`);
  }
  return Object.freeze({ ...page, urlBase: base });
}

/** Each state's `screen`, in the flow's order: what run.Screen switches between. */
export function screensOf(flow: CompiledFlow): Record<string, FlowScreen> {
  const screens: Record<string, FlowScreen> = {};
  for (const state of Object.values(flow.states)) {
    if (state.screen) screens[state.name] = state.screen as unknown as FlowScreen;
  }
  return screens;
}

/** What `flow.use(key?)` returns in a server render; its payload goes in the hydration state. */
export function useFlowPage(definition: AnyFlow, key: unknown): FlowHandle {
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
  const visitorCookie = context.cookies.get(flowCookieFor(flow.name, context.request).name);
  const engine = defaultFlowEngine();
  const store = engine.openedStore();
  if (!store) {
    throw pageError(
      flow,
      "the flow store is not open; fast dev and fast start open it when flows/ has a flow",
    );
  }
  const now = engine.now();
  const visitor = Object.is(flow.per, "visitor");
  const visitorRun: VisitorRun = visitor
    ? visitorRunOf(store, flow.name, visitorCookie)
    : { run: null, handedOff: false };
  const found = Object.is(key, undefined)
    ? implicitRun(flow, store, context, visitorRun)
    : keyedRun(flow, store, key, context);
  // A visitor's run is reached by its cookie alone (9a): a key naming any other run is 404,
  // and the page's events and stream take the cookie's way, with no id in the page.
  if (visitor && found && !Object.is(found.id, visitorRun.run?.id)) throw error(404);
  const run = found ? currentRun(store, found, now) : null;
  const implicit = Object.is(key, undefined);
  const rendered =
    run && visitorRun.handedOff
      ? handedOffPayload(flow, store, run, now)
      : runPayload(flow, store, run, now, {
          showId: !visitor,
          restartable: implicit || visitor,
        });
  const ids = _scopedRenderIds();
  const shown = flow.urls && ids ? withStepUrl(context, rendered) : rendered;
  // What a native form post left for this render (11a), read once and cleared.
  const message = takeFlowMessage(context, flow.name, shown.state);
  const page: FlowPage = Object.is(message, null) ? shown : Object.freeze({ ...shown, ...message });
  // Only a render ships state to the browser; a call from a handler just reads.
  if (ids) {
    if (!Object.is(page.title ?? null, null)) noteFlowTitle(context.request, page.title as string);
    ids.registry[flowPayloadKey(flow.name, key)] = page;
    noteFlowForms(flow.name, implicit ? null : page.id, page.state);
  }
  return createFlowHandle(flow.name, page, {
    live: false,
    keyed: !implicit,
    screens: screensOf(flow),
  });
}
