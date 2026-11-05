// flow() and flow.steps(): compile the options into a CompiledFlow, checking at
// definition time everything that can be read without running code.

import { _callerLocation } from "../reactivity/shared-state";
import type { StandardSchemaV1 } from "../socket/standard-schema";
import { parseDuration } from "./duration";
import { CANCELLED_STATE, defaultFlowEngine, EXPIRED_STATE } from "./engine";
import { flowError } from "./errors";
import type { FlowHandle } from "./handle";
import { secretFields } from "./mask";
import { useFlowPage } from "./page";
import { lookupFlow, registerFlow } from "./registry";
import type {
  AnyEffect,
  AnyEnter,
  AnyFlow,
  AnyHandle,
  BuiltInState,
  CompiledEvent,
  CompiledFlow,
  CompiledState,
  CompiledTimer,
  ErasedRun,
  FlowData,
  FlowDefinition,
  FlowIgnore,
  FlowOptions,
  FlowPageEvents,
  FlowSender,
  NoEffects,
  PageEventMap,
  PerOption,
  RunDetails,
  RunSnapshot,
  StatePageEvents,
  StepItem,
  StepsOptions,
} from "./types";

/** Set an event to `ignore` to drop it in that state without an error. */
export const ignore: FlowIgnore = Object.freeze({ __flowIgnore: true as const });

const NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const DEFAULT_RETAIN = "30d";
const DURATION_HINT = "(such as 30s, 10m, 1h, 3d)";

// The options as they arrive at runtime: the types are not trusted here.
interface RawFlowOptions {
  readonly data?: unknown;
  readonly effects?: unknown;
  readonly per?: unknown;
  readonly userKey?: unknown;
  readonly pin?: unknown;
  readonly from?: unknown;
  readonly idle?: unknown;
  readonly view?: unknown;
  readonly access?: unknown;
  readonly on?: unknown;
  readonly external?: unknown;
  readonly migrate?: unknown;
  readonly retain?: unknown;
  readonly secret?: unknown;
  readonly initial?: unknown;
  readonly states?: unknown;
  readonly urls?: unknown;
  readonly page?: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIgnore(value: unknown): value is FlowIgnore {
  return isObject(value) && Object.is(value.__flowIgnore, true);
}

function isStandardSchema(value: unknown): value is StandardSchemaV1<unknown, unknown> {
  return (
    isObject(value) &&
    isObject(value["~standard"]) &&
    typeof value["~standard"].validate === "function"
  );
}

function definingSite(): string | null {
  const location = _callerLocation(new Error().stack);
  return location === null ? null : location.replace(/:\d+:\d+$/, "");
}

function compileFlow(name: string, options: RawFlowOptions, site: string | null): CompiledFlow {
  function fail(where: string, message: string): never {
    throw flowError("FLOW_DEFINITION", String(name), `flow "${String(name)}"${where}: ${message}`);
  }

  function duration(where: string, label: string, value: unknown): number {
    const ms = typeof value === "string" ? parseDuration(value) : null;
    if (ms === null)
      fail(where, `${label} ${JSON.stringify(value)} is not a duration ${DURATION_HINT}`);
    return ms;
  }

  if (typeof name !== "string" || !NAME.test(name)) {
    fail("", "the name must start with a letter and use only letters, digits, - and _");
  }

  if (!isObject(options.states) || Object.keys(options.states).length === 0) {
    fail("", "states must name at least one state");
  }
  const rawStates = options.states;

  const idleMs = options.idle === undefined ? null : duration("", "idle", options.idle);
  if (idleMs !== null && idleMs <= 0) fail("", "idle must be longer than 0");
  if (idleMs !== null && Object.hasOwn(rawStates, EXPIRED_STATE)) {
    fail(
      `, state "${EXPIRED_STATE}"`,
      `"${EXPIRED_STATE}" is built in when idle is set; rename this state`,
    );
  }
  const retainMs = duration("", "retain", options.retain ?? DEFAULT_RETAIN);

  function secretList(where: string, value: unknown): string[] {
    if (value === undefined) return [];
    if (
      !Array.isArray(value) ||
      !value.every((field) => typeof field === "string" && field.length > 0)
    ) {
      fail(where, "secret must be a list of field names");
    }
    return value as string[];
  }
  const flowSecret = secretList("", options.secret);
  const flowSecretFields = secretFields(flowSecret);

  const stateNames = new Set(Object.keys(rawStates));
  if (idleMs !== null) stateNames.add(EXPIRED_STATE);
  stateNames.add(CANCELLED_STATE);

  if (typeof options.initial !== "string" || !stateNames.has(options.initial)) {
    fail("", `initial ${JSON.stringify(options.initial)} is not a state`);
  }
  const initial = options.initial;

  const per = options.per ?? "visitor";
  if (per !== "visitor" && per !== "user" && typeof per !== "function") {
    fail("", 'per must be "visitor", "user" or a function');
  }

  const userKey = options.userKey ?? null;
  if (userKey !== null && (typeof userKey !== "string" || userKey.length === 0)) {
    fail("", "userKey must name a field of data");
  }
  if (userKey !== null && per !== "user") {
    fail(
      "",
      `userKey needs per: "user"; with per ${typeof per === "function" ? "a function" : `"${String(per)}"`} the key comes from elsewhere`,
    );
  }
  if (options.pin !== undefined && typeof options.pin !== "boolean") {
    fail("", "pin must be true or false");
  }

  const flowFrom = options.from ?? "server";
  if (flowFrom !== "page" && flowFrom !== "server") fail("", 'from must be "page" or "server"');

  if (options.data !== undefined && !isStandardSchema(options.data)) {
    fail("", "data must be a Standard Schema (Zod, Valibot, ArkType...)");
  }
  for (const field of ["view", "access"] as const) {
    if (options[field] !== undefined && typeof options[field] !== "function") {
      fail("", `${field} must be a function`);
    }
  }

  const rawEffects = options.effects ?? {};
  if (!isObject(rawEffects)) fail("", "effects must be an object of named functions");
  const effects: Record<string, AnyEffect> = {};
  for (const [effectName, fn] of Object.entries(rawEffects)) {
    if (typeof fn !== "function") fail("", `effect "${effectName}" must be a function`);
    effects[effectName] = fn as AnyEffect;
  }

  function stateTarget(where: string, target: string): string {
    if (!stateNames.has(target)) fail(where, `${JSON.stringify(target)} is not a state`);
    return target;
  }

  function compileEvent(stateWhere: string, eventName: string, spec: unknown): CompiledEvent {
    const where = `${stateWhere}, event "${eventName}"`;
    if (eventName.startsWith("$"))
      fail(where, "event names starting with $ are kept for the engine");
    const base = {
      name: eventName,
      handle: undefined,
      target: undefined,
      input: undefined,
      from: flowFrom as FlowSender,
      cooldownMs: undefined,
      rateLimit: undefined,
      secret: flowSecretFields,
    };
    if (isIgnore(spec)) return { ...base, kind: "ignore" };
    if (typeof spec === "string")
      return { ...base, kind: "target", target: stateTarget(where, spec) };
    if (!isObject(spec)) fail(where, "must be a state name, ignore, or { handle }");

    const from = spec.from ?? flowFrom;
    if (from !== "page" && from !== "server") fail(where, 'from must be "page" or "server"');
    if (spec.input !== undefined && !isStandardSchema(spec.input)) {
      fail(where, "input must be a Standard Schema");
    }
    const cooldownMs =
      spec.cooldown === undefined ? undefined : duration(where, "cooldown", spec.cooldown);
    let rateLimit: CompiledEvent["rateLimit"];
    if (spec.rateLimit !== undefined) {
      const limit = spec.rateLimit;
      if (!isObject(limit) || !Number.isInteger(limit.max) || (limit.max as number) < 1) {
        fail(where, "rateLimit must be { window, max } with max a positive whole number");
      }
      rateLimit = {
        windowMs: duration(where, "rateLimit window", limit.window),
        max: limit.max as number,
      };
    }
    const eventSecret = secretList(where, spec.secret);
    const secret = eventSecret.length === 0 ? base.secret : secretFields(flowSecret, eventSecret);
    const checked = {
      ...base,
      input: spec.input,
      from: from as FlowSender,
      cooldownMs,
      rateLimit,
      secret,
    };

    const handle = spec.handle;
    if (typeof handle === "function")
      return { ...checked, kind: "handler", handle: handle as AnyHandle };
    if (typeof handle === "string")
      return { ...checked, kind: "target", target: stateTarget(where, handle) };
    if (isIgnore(handle)) return { ...checked, kind: "ignore" };
    return fail(where, "needs handle: a function, a state name or ignore");
  }

  function compileEvents(stateWhere: string, on: unknown): Record<string, CompiledEvent> {
    if (on === undefined) return {};
    if (!isObject(on)) fail(stateWhere, "on must be an object of events");
    const events: Record<string, CompiledEvent> = {};
    for (const [eventName, spec] of Object.entries(on)) {
      events[eventName] = compileEvent(stateWhere, eventName, spec);
    }
    return events;
  }

  function compileTimers(where: string, after: unknown): CompiledTimer[] {
    if (after === undefined) return [];
    if (!isObject(after)) fail(where, "after must be an object of durations");
    return Object.entries(after).map(([key, target]) => {
      const ms = duration(where, "after key", key);
      if (typeof target === "string") {
        return { after: key, ms, target: { state: stateTarget(where, target) } };
      }
      if (isObject(target) && typeof target.effect === "string" && target.effect.length > 0) {
        if (!Object.hasOwn(effects, target.effect)) {
          fail(
            where,
            `after "${key}" names effect "${target.effect}", which effects does not declare`,
          );
        }
        return { after: key, ms, target: { effect: target.effect } };
      }
      return fail(where, `after "${key}" must name a state or be { effect: "name" }`);
    });
  }

  const states: Record<string, CompiledState> = {};
  for (const [stateName, raw] of Object.entries(rawStates)) {
    const where = `, state "${stateName}"`;
    if (!isObject(raw)) fail(where, "must be an object");
    if (raw.enter !== undefined && typeof raw.enter !== "function")
      fail(where, "enter must be a function");
    if (raw.redirect !== undefined && typeof raw.redirect !== "string") {
      fail(where, "redirect must be a path");
    }
    if (raw.title !== undefined && typeof raw.title !== "string") fail(where, "title must be text");
    if (raw.screen !== undefined && typeof raw.screen !== "function") {
      fail(where, "screen must be a component");
    }
    states[stateName] = {
      name: stateName,
      final: Object.is(raw.final, true),
      builtIn: false,
      on: compileEvents(where, raw.on),
      enter: raw.enter as AnyEnter | undefined,
      timers: compileTimers(where, raw.after),
      redirect: raw.redirect as string | undefined,
      title: (raw.title as string | undefined) ?? stateName,
      pageTitle: (raw.title as string | undefined) ?? null,
      screen: raw.screen as CompiledState["screen"],
    };
  }
  if (idleMs !== null) states[EXPIRED_STATE] = builtInState(EXPIRED_STATE);
  // Studio and `fast flows cancel` end runs here. A flow's own `cancelled` wins, so an
  // order that refunds a late payment from its cancelled state keeps doing so.
  if (!Object.hasOwn(states, CANCELLED_STATE))
    states[CANCELLED_STATE] = builtInState(CANCELLED_STATE);

  const on = compileEvents("", options.on);

  const external = options.external ?? [];
  if (!Array.isArray(external) || !external.every((event) => typeof event === "string")) {
    fail("", "external must be a list of event names");
  }
  for (const state of Object.values(states)) {
    if (state.final) continue;
    for (const event of external as string[]) {
      if (state.on[event] === undefined && on[event] === undefined) {
        fail(
          `, state "${state.name}"`,
          `external event "${event}" must be handled or set to ignore`,
        );
      }
    }
  }

  if (options.urls !== undefined && typeof options.urls !== "boolean") {
    fail("", "urls must be true or false");
  }
  if (
    options.page !== undefined &&
    (typeof options.page !== "string" ||
      !options.page.startsWith("/") ||
      options.page.startsWith("//"))
  ) {
    fail("", 'page must be a path on this site, such as "/login"');
  }

  const migrate = options.migrate ?? {};
  if (!isObject(migrate)) fail("", "migrate must map old state names to states");
  for (const [from, to] of Object.entries(migrate)) {
    if (typeof to !== "string") fail("", `migrate "${from}" must name a state`);
    stateTarget(`, migrate "${from}"`, to);
  }

  return {
    name,
    initial,
    per: per as PerOption,
    userKey: userKey as string | null,
    pin: options.pin !== false,
    from: flowFrom,
    idleMs,
    retainMs,
    data: options.data as StandardSchemaV1<unknown, unknown> | undefined,
    view: options.view as CompiledFlow["view"],
    access: options.access as CompiledFlow["access"],
    on,
    external: [...(external as string[])],
    effects,
    migrate: migrate as Record<string, string>,
    states,
    secret: flowSecretFields,
    site,
    urls: options.urls === true,
    page: (options.page as string | undefined) ?? null,
  };
}

function builtInState(name: string): CompiledState {
  return {
    name,
    final: true,
    builtIn: true,
    on: {},
    enter: undefined,
    timers: [],
    redirect: undefined,
    title: name,
    pageTitle: null,
    screen: undefined,
  };
}

function defineFlow<S extends string, D, DI, V, PE>(
  name: string,
  options: RawFlowOptions,
  site: string | null,
): FlowDefinition<S, D, DI, V, PE> {
  const compiled = compileFlow(name, options, site);
  // The definition registered under this name now: `fast dev` re-imports an edited flow
  // file, so a route holding the first copy must reach the new one, and a pinned
  // version's bundled copy of another flow must start runs on that flow's latest code.
  function latest(): AnyFlow {
    return lookupFlow(compiled.name) ?? definition;
  }
  const definition: FlowDefinition<S, D, DI, V, PE> = {
    name: compiled.name,
    initial: compiled.initial as S,
    _compiled: compiled,
    async start(input, startOptions) {
      const run = await defaultFlowEngine().start(latest(), input, startOptions);
      return run as RunSnapshot<S | BuiltInState, D>;
    },
    send(ref, event, input, sendOptions) {
      return defaultFlowEngine().send(latest(), ref, event, input, sendOptions);
    },
    async get(ref) {
      return (await defaultFlowEngine().get(latest(), ref)) as
        | RunDetails<S | BuiltInState, D>
        | ErasedRun
        | null;
    },
    async list(query) {
      return (await defaultFlowEngine().list(latest(), query)) as RunSnapshot<
        S | BuiltInState,
        D
      >[];
    },
    erase(ref) {
      return defaultFlowEngine().erase(latest(), ref);
    },
    use(key) {
      return useFlowPage(latest(), key) as unknown as FlowHandle<S | BuiltInState, V, PE>;
    },
  };
  registerFlow(definition);
  return definition;
}

/** Defines a flow: states, the events each accepts, timers and effects. */
export function flow<
  S extends string,
  T,
  D = FlowData,
  DI = FlowData,
  FE = Record<string, never>,
  EF = NoEffects,
  V = null,
  P = unknown,
  PO = unknown,
  F extends FlowSender = "server",
>(
  name: string,
  options: FlowOptions<S, T, D, DI, FE, EF, V, P, PO, F>,
): FlowDefinition<S, D, DI, V, PageEventMap<StatePageEvents<P, F> | FlowPageEvents<PO, F>>> {
  return defineFlow(name, options as RawFlowOptions, definingSite());
}

/**
 * Compiles a linear list of functions and durations into states `step1`, `step2`, ...
 * Functions next to each other share a state and run in order on entering it; a
 * duration moves to the next state. The last step is final, or a trailing duration
 * leads to a final `done`, which `until` also reaches from any step.
 */
function steps<
  D = FlowData,
  DI = FlowData,
  FE = Record<string, never>,
  EF = NoEffects,
  V = null,
  PO = unknown,
  F extends FlowSender = "server",
>(
  name: string,
  options: StepsOptions<D, DI, FE, EF, V, PO, F>,
  list: readonly StepItem<D, EF>[],
): FlowDefinition<string, D, DI, V, PageEventMap<FlowPageEvents<PO, F>>> {
  const raw = options as RawFlowOptions & { readonly until?: unknown };
  function fail(message: string): never {
    throw flowError("FLOW_DEFINITION", String(name), `flow "${String(name)}": ${message}`);
  }
  if (raw.states !== undefined || raw.initial !== undefined) {
    fail("flow.steps() takes no states or initial; the list is the states");
  }
  if (!Array.isArray(list) || list.length === 0) fail("flow.steps() needs at least one step");

  const groups: { fns: AnyEnter[]; wait: string | undefined }[] = [{ fns: [], wait: undefined }];
  list.forEach((item: unknown, index) => {
    const current = groups[groups.length - 1];
    if (typeof item === "function") {
      if (current.wait !== undefined) groups.push({ fns: [item as AnyEnter], wait: undefined });
      else current.fns.push(item as AnyEnter);
      return;
    }
    if (typeof item !== "string") fail(`step ${index + 1} must be a function or a duration`);
    if (parseDuration(item) === null) {
      fail(`step ${index + 1}: ${JSON.stringify(item)} is not a duration ${DURATION_HINT}`);
    }
    if (current.wait !== undefined) groups.push({ fns: [], wait: item });
    else current.wait = item;
  });

  const until = raw.until;
  if (until !== undefined && (typeof until !== "string" || until.length === 0)) {
    fail("until must be an event name");
  }
  const last = groups.length - 1;
  const needsDone = until !== undefined || groups[last].wait !== undefined;

  const states: Record<string, unknown> = {};
  groups.forEach((group, index) => {
    const next = index < last ? `step${index + 2}` : "done";
    const fns = group.fns;
    states[`step${index + 1}`] = {
      enter:
        fns.length === 0
          ? undefined
          : async (args: never): Promise<void> => {
              for (const fn of fns) await fn(args);
            },
      after: group.wait === undefined ? undefined : { [group.wait]: next },
      final: index === last && group.wait === undefined,
    };
  });
  if (needsDone) states.done = { final: true };

  let on = raw.on;
  if (until !== undefined) {
    if (isObject(on) && Object.hasOwn(on, until)) fail(`until "${until}" is also listed in on`);
    on = { ...(isObject(on) ? on : {}), [until]: "done" };
  }

  return defineFlow(name, { ...raw, on, initial: "step1", states }, definingSite());
}

flow.steps = steps;
