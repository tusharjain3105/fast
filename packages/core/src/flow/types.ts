import type { Database } from "bun:sqlite";

import type { StandardSchemaV1 } from "../socket/standard-schema";
import type { Duration } from "./duration";
import type { FlowHandle } from "./handle";

export type FlowData = Record<string, unknown>;

/** Who may send an event: the browser (`"page"`) or server code only (`"server"`). */
export type FlowSender = "page" | "server";

/** A per-function key: whatever the app passes to `start()` or `send()`, such as `{ orderId }`. */
export type PerFunction = (key: never) => string;

export type PerOption = "visitor" | "user" | PerFunction;

/** The value an event can be set to, or a handler can return, to drop the event without error. */
export interface FlowIgnore {
  readonly __flowIgnore: true;
}

// What a handler decides. Task 2's step applies it.
export type StepDecision<S extends string = string> =
  | { readonly kind: "to"; readonly state: S; readonly patch: FlowData | undefined }
  | {
      readonly kind: "fail";
      readonly errors: Readonly<Record<string, string>>;
      readonly patch: FlowData | undefined;
    }
  | { readonly kind: "ignore" };

export interface FlowRunInfo<S extends string> {
  readonly id: string;
  readonly state: S;
}

/** App writes that commit inside the step's transaction; `bun:sqlite` cannot await there. */
export interface FlowDbAccess {
  write(fn: (tx: Database) => void): void;
}

/** What an effect receives beside its args. `key` is stable across retries of the same effect. */
export interface EffectContext {
  readonly key: string;
  readonly run: { readonly id: string; readonly flow: string };
  /** 1 on the first try. */
  readonly attempt: number;
}

/** An effect named on the flow: JSON args in, any outside call out. */
export type EffectFunction<A = never> = (args: A, context: EffectContext) => unknown;

/** Effect args by name: what `effect(name, args)` takes. Inferred from the `effects` option. */
export type EffectArgsMap = Readonly<Record<string, unknown>>;

/** No effects declared: `effect()` accepts no name. */
export type NoEffects = Readonly<Record<never, never>>;

/**
 * The `effects` option, mapped from the args each name takes. A mapped type rather than a
 * plain generic so each function's `context` parameter is typed without an annotation.
 */
export type EffectsOption<EF> = { readonly [K in keyof EF]: EffectFunction<EF[K]> };

/** `effect(name, args)`: queues a declared effect; args are optional when the function's are. */
export type QueueEffect<EF> = <K extends keyof EF & string>(
  name: K,
  ...args: undefined extends EF[K] ? [args?: EF[K]] : [args: EF[K]]
) => void;

export interface EnterArgs<S extends string, D, EF = NoEffects> {
  readonly data: Readonly<D>;
  readonly key: unknown;
  readonly run: FlowRunInfo<S>;
  readonly actor: unknown;
  readonly request: Request | undefined;
  readonly session: unknown;
  readonly db: FlowDbAccess;
  readonly effect: QueueEffect<EF>;
  /**
   * Starts a run of another flow with this step: saved in the same commit, dropped with
   * a refused or rolled-back step, and a no-op when that key already has a live run.
   */
  start(other: AnyFlow, input?: FlowData, options?: StartOptions): Promise<void>;
  /**
   * A single-use link that applies `event` (a server-only event) to this run, for an
   * email. Absolute; the token is saved with this step, hashed, and holds no run id.
   */
  link(event: string, options: LinkOptions): string;
}

/** What a link does when it is opened in a browser other than the run's (PRD-150 FR6). */
export type LinkOtherDevice = "continue-here" | "code" | "approve";

export interface LinkOptions {
  /** How long the link works. Default `"15m"`. */
  readonly expires?: Duration;
  readonly otherDevice: LinkOtherDevice;
}

// Distributes over a union input, so each variant's fields are keys.
type InputFields<I> = I extends object ? keyof I & string : never;

/**
 * `fail()`'s errors: keyed by the event's input fields, since the page reads them as
 * `run.errors.<field>`. Any key for an event without an input schema.
 */
export type FailErrors<I> = unknown extends I
  ? Readonly<Record<string, string>>
  : { readonly [K in InputFields<I>]?: string };

export interface HandleArgs<S extends string, D, I, EF = NoEffects> extends EnterArgs<S, D, EF> {
  readonly input: I;
  to(state: S, patch?: Partial<D>): StepDecision<S>;
  fail(errors: FailErrors<I>, patch?: Partial<D>): StepDecision<S>;
  ignore(): StepDecision<S>;
}

export type HandleFunction<S extends string, D, I, EF = NoEffects> = (
  args: HandleArgs<S, D, I, EF>,
) => StepDecision<S> | Promise<StepDecision<S>>;

export type EnterFunction<S extends string, D, EF = NoEffects> = (
  args: EnterArgs<S, D, EF>,
) => void | Promise<void>;

export interface RateLimitOption {
  readonly window: Duration;
  readonly max: number;
}

export interface EventOptions<S extends string, D, I, EF = NoEffects> {
  readonly input?: StandardSchemaV1<unknown, I>;
  readonly handle: HandleFunction<S, D, I, EF> | S | FlowIgnore;
  readonly from?: FlowSender;
  /** Stored now; enforced once PRD-146 lands. */
  readonly rateLimit?: RateLimitOption;
  readonly cooldown?: Duration;
  /**
   * Input field names stored as `"[masked]"` in history, at any depth and in any case,
   * besides `password`, `code`, `otp`, `token` and the flow's own `secret`.
   */
  readonly secret?: readonly string[];
}

/** An event: options with a handler, a state name to move to, or `ignore`. */
export type EventSpec<S extends string, D, I, EF = NoEffects> =
  S | FlowIgnore | EventOptions<S, D, I, EF>;

/**
 * An effect-only timer: calls the named effect with the run's data at fire time. The name
 * is checked when the flow is defined, not by the type: naming the flow's effects here
 * fixes their inference before the effect functions are read, untyping their context.
 */
export interface TimerEffect {
  readonly effect: string;
}

export interface StateOptions<S extends string, D, E, EF = NoEffects> {
  readonly on?: { readonly [K in keyof E]: EventSpec<S, D, E[K], EF> };
  readonly enter?: EnterFunction<S, D, EF>;
  readonly after?: { readonly [key: Duration]: S | TimerEffect };
  readonly final?: boolean;
  /** On a final state: where the page goes when the run reaches it. */
  readonly redirect?: string;
  /** The page title and the announcement when the page moves to this step. */
  readonly title?: string;
  /**
   * The component `run.Screen` renders for this step, given `{ run }`. Imported from
   * another file: the flow file stays on the server, and the browser imports the screen.
   */
  readonly screen?: (props: { readonly run: never }) => unknown;
}

export interface ViewArgs<D> {
  readonly data: Readonly<D>;
  /** The run's current state; the flow's `initial` before the run exists. */
  readonly state: string;
  readonly [extra: string]: unknown;
}

export interface AccessArgs<D> {
  readonly data: Readonly<D>;
  readonly session: unknown;
}

/** Options shared by `flow()` and `flow.steps()`. `PO` and `F` only carry types for pages. */
export interface FlowBaseOptions<
  S extends string,
  D,
  DI,
  FE,
  EF = NoEffects,
  V = null,
  PO = unknown,
  F extends FlowSender = FlowSender,
> {
  readonly data?: StandardSchemaV1<DI, D>;
  /** Outside calls, named once; queued with `effect(name, args)` and run after the step commits. */
  readonly effects?: EffectsOption<EF>;
  readonly per?: PerOption;
  /**
   * With `per: "user"`: the data field holding the user id, so `start({ userId })` keys
   * the run by it. Without it, `start()` takes the key explicitly.
   */
  readonly userKey?: NoInfer<keyof D & string>;
  /** False runs every run on the latest code instead of the version it started on. */
  readonly pin?: boolean;
  readonly from?: F;
  readonly idle?: Duration;
  /** What a page may see of the run. Nothing else of `data` reaches the browser. */
  readonly view?: (args: ViewArgs<D>) => V;
  /** Each state gets a path under the page (`/login/otp`); a request for another step redirects. */
  readonly urls?: boolean;
  /** The page the flow lives on, where a link lands; default: the page that sent the event. */
  readonly page?: string;
  readonly access?: (args: AccessArgs<D>) => boolean | Promise<boolean>;
  readonly on?: { readonly [K in keyof FE]: EventSpec<S, D, FE[K], EF> } & PO;
  readonly external?: readonly string[];
  readonly migrate?: Readonly<Record<string, S>>;
  /** How long an ended run keeps its history before only a stub is left. Default 30 days. */
  readonly retain?: Duration;
  /**
   * Input field names every event stores as `"[masked]"` in history, at any depth and
   * in any case. `password`, `code`, `otp` and `token` are always masked.
   */
  readonly secret?: readonly string[];
}

export interface FlowOptions<
  S extends string,
  T,
  D,
  DI,
  FE,
  EF = NoEffects,
  V = null,
  P = unknown,
  PO = unknown,
  F extends FlowSender = FlowSender,
> extends FlowBaseOptions<S, D, DI, FE, EF, V, PO, F> {
  readonly initial: NoInfer<S>;
  // State names (S) come from the keys alone and event inputs (T) from each state's
  // events. Split so a flow whose every state has inline handlers still infers S:
  // TypeScript cannot read keys out of the reverse-mapped T before typing those handlers.
  // P reads each event's spec as written, for its `from` (PRD-150 page events).
  readonly states: { readonly [K in S]: unknown } & {
    readonly [K in keyof T]: StateOptions<S, D, T[K], EF>;
  } & { readonly [K in keyof P]: { readonly on?: P[K]; readonly [option: string]: unknown } };
}

// ---------------------------------------------------------------------------
// The events a page may send (PRD-150): marked from "page", or the flow's from
// ---------------------------------------------------------------------------

type SenderOf<X, F> = X extends FlowIgnore
  ? "ignore"
  : X extends { readonly from: infer G }
    ? G
    : F;

// Read from the spec as written: its schema's output, or unknown with no schema.
type SpecInput<X> = X extends { readonly input: StandardSchemaV1<infer _In, infer Out> }
  ? Out
  : unknown;

type PagePair<X, E, F> =
  SenderOf<X, F> extends "page" ? { readonly name: E; readonly input: SpecInput<X> } : never;

/** `{ name, input }` for each page event of each state, read from the specs as written. */
export type StatePageEvents<P, F> = {
  [K in keyof P]: { [E in keyof P[K]]: PagePair<P[K][E], E, F> }[keyof P[K]];
}[keyof P];

/** `{ name, input }` for each page event of the flow-level `on`. */
export type FlowPageEvents<PO, F> = { [E in keyof PO]: PagePair<PO[E], E, F> }[keyof PO];

type InputOf<Pairs, N> = Pairs extends { readonly name: N; readonly input: infer I } ? I : never;

/** Event name to input, for every page event; one name in several states takes any of their inputs. */
export type PageEventMap<Pairs> = {
  [N in Pairs extends { readonly name: infer X } ? X & string : never]: InputOf<Pairs, N>;
};

export type StepItem<D, EF = NoEffects> = EnterFunction<string, D, EF> | Duration;

export interface StepsOptions<
  D,
  DI,
  FE,
  EF = NoEffects,
  V = null,
  PO = unknown,
  F extends FlowSender = FlowSender,
> extends FlowBaseOptions<string, D, DI, FE, EF, V, PO, F> {
  /** An event that ends the run from any step. */
  readonly until?: string;
}

// ---------------------------------------------------------------------------
// The compiled definition: what the engine, the runner and Studio read
// ---------------------------------------------------------------------------

export type AnyHandle = (args: never) => unknown;
export type AnyEnter = (args: never) => void | Promise<void>;
export type AnyEffect = (args: never, context: EffectContext) => unknown;

export interface CompiledEvent {
  readonly name: string;
  readonly kind: "handler" | "target" | "ignore";
  readonly handle: AnyHandle | undefined;
  readonly target: string | undefined;
  readonly input: StandardSchemaV1<unknown, unknown> | undefined;
  readonly from: FlowSender;
  readonly cooldownMs: number | undefined;
  readonly rateLimit: { readonly windowMs: number; readonly max: number } | undefined;
  /** Lower-cased input field names masked in history: the defaults, the flow's and the event's. */
  readonly secret: ReadonlySet<string>;
}

export interface CompiledTimer {
  readonly after: string;
  readonly ms: number;
  readonly target: { readonly state: string } | { readonly effect: string };
}

export interface CompiledState {
  readonly name: string;
  readonly final: boolean;
  readonly builtIn: boolean;
  readonly on: Readonly<Record<string, CompiledEvent>>;
  readonly enter: AnyEnter | undefined;
  readonly timers: readonly CompiledTimer[];
  readonly redirect: string | undefined;
  readonly title: string;
  /** The title the flow set, null when it is the state's name. */
  readonly pageTitle: string | null;
  readonly screen: ((props: never) => unknown) | undefined;
}

export interface CompiledFlow {
  readonly name: string;
  readonly initial: string;
  readonly per: PerOption;
  /** The data field `start()` reads a `per: "user"` key from, or null. */
  readonly userKey: string | null;
  /** False: runs ignore their pinned version and run on the latest definition. */
  readonly pin: boolean;
  readonly from: FlowSender;
  readonly idleMs: number | null;
  readonly retainMs: number;
  readonly data: StandardSchemaV1<unknown, unknown> | undefined;
  readonly view: ((args: never) => unknown) | undefined;
  readonly access: ((args: never) => boolean | Promise<boolean>) | undefined;
  readonly on: Readonly<Record<string, CompiledEvent>>;
  readonly external: readonly string[];
  readonly effects: Readonly<Record<string, AnyEffect>>;
  readonly migrate: Readonly<Record<string, string>>;
  readonly states: Readonly<Record<string, CompiledState>>;
  /** Lower-cased field names the flow masks: the defaults and its own `secret`. */
  readonly secret: ReadonlySet<string>;
  /** Where the flow was defined, so a second file reusing the name is caught. */
  readonly site: string | null;
  readonly urls: boolean;
  readonly page: string | null;
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** Addresses a run: its per key (`{ visitor }`, `{ user }`, or the per function's input) or `{ id }`. */
export type RunRef = object;

export interface RunSnapshot<S extends string = string, D = FlowData> {
  readonly id: string;
  readonly flow: string;
  readonly version: string;
  readonly key: string;
  readonly state: S;
  readonly data: D;
  readonly rev: number;
  readonly idleAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
  /** Set once `erase()` removed the run's data. */
  readonly erasedAt: number | null;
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
  /**
   * The event id was already applied: this is that first result, replayed, and nothing
   * changed now. Absent on a first send.
   */
  readonly duplicate?: true;
}

/** `page` and `server` are callers; `timer` is a fired timer. */
export type EventSenderKind = "page" | "server" | "timer";

export interface SendOptions {
  /** One per user action; a repeat returns the first result. Generated when absent. */
  readonly eventId?: string;
  readonly actor?: string;
  /** Who sent it. `page` is refused for events not marked `from: "page"`. Default `server`. */
  readonly sender?: EventSenderKind;
  readonly request?: Request;
  readonly session?: unknown;
  /** The page the event was sent from, where a link made in this step lands. */
  readonly page?: string;
}

/** One entry of a run's history. Inputs are as the step saved them. */
export interface RunHistoryEntry {
  readonly eventId: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: unknown;
  readonly actor: string | null;
  readonly sender: EventSenderKind;
  readonly at: number;
}

export interface RunTimer {
  readonly id: string;
  readonly dueAt: number;
  readonly target: { readonly state: string } | { readonly effect: string };
  readonly firedAt: number | null;
  readonly failedAt: number | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

export interface RunEffect {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
  readonly key: string;
  readonly status: "queued" | "done" | "failed";
  readonly attempts: number;
  readonly nextAt: number;
  readonly lastError: string | null;
}

/** `flow.get()`: the run, its pending and fired timers, its effects and its history. */
export interface RunDetails<S extends string = string, D = FlowData> extends RunSnapshot<S, D> {
  readonly erased: false;
  readonly timers: readonly RunTimer[];
  readonly effects: readonly RunEffect[];
  readonly history: readonly RunHistoryEntry[];
}

/** What `erase()` leaves of a run. */
export interface ErasedRun {
  readonly erased: true;
  readonly id: string;
  readonly flow: string;
  readonly erasedAt: number;
}

/** `flow.list()`: filters on the (flow, state) index, newest first by default. */
export interface ListQuery<S extends string = string> {
  readonly state?: S | readonly S[];
  /** True: live runs only. False: ended runs only. Unset: both. */
  readonly live?: boolean;
  /** Only runs pinned to this version. */
  readonly version?: string;
  /** `newest` and `oldest` by creation, `updated` by last step, latest first. */
  readonly order?: "newest" | "oldest" | "updated";
  /** Default 50, at most 1000. */
  readonly limit?: number;
  readonly offset?: number;
}

export interface StartOptions {
  /** The run's key. Required for `per: "visitor"` and `"user"`; a per function reads the input otherwise. */
  readonly key?: RunRef;
  readonly actor?: string;
}

/**
 * States a flow has without declaring them: `expired`, reached through `idle`, and
 * `cancelled`, where an operator's cancel ends a run (unless the flow declares its own).
 */
export type BuiltInState = "expired" | "cancelled";

export interface FlowDefinition<
  S extends string = string,
  D = FlowData,
  DI = FlowData,
  V = unknown,
  PE = Readonly<Record<string, unknown>>,
> {
  readonly name: string;
  readonly initial: S;
  readonly _compiled: CompiledFlow;
  /** Starts a run for the key, or returns the live run it already has. */
  start(input?: DI, options?: StartOptions): Promise<RunSnapshot<S | BuiltInState, D>>;
  /** Applies one event to the run the key or `{ id }` names. Never throws for a refused event. */
  send(ref: RunRef, event: string, input?: unknown, options?: SendOptions): Promise<SendResult>;
  /** The live run for a key, or any run by `{ id }`; an erased run is its stub. A read never creates. */
  get(ref: RunRef): Promise<RunDetails<S | BuiltInState, D> | ErasedRun | null>;
  list(query?: ListQuery<S | BuiltInState>): Promise<RunSnapshot<S | BuiltInState, D>[]>;
  /**
   * Deletes the data, event inputs, timers and effects of the run `{ id }` names, or of
   * every run (live or ended) of a key, keeping a stub `{ id, flow, erasedAt }` for each.
   */
  erase(ref: RunRef): Promise<ErasedRun[]>;
  /**
   * A page's handle to the run this visitor sees. In the server render it is read
   * synchronously: no key reads the visitor cookie (`per: "visitor"`) or the signed-in
   * user (`per: "user"`); with no run yet it is `initial` and nothing is created. A key or
   * `{ id }` opens that run only when `access()` allows it, else the page answers 404.
   * In the browser it is reactive and sends the page's events (`PE`) to the endpoint.
   */
  use(key?: RunRef): FlowHandle<S | BuiltInState, V, PE>;
}

// Accepts any definition regardless of its state and data types.
export interface AnyFlow {
  readonly name: string;
  readonly _compiled: CompiledFlow;
}
