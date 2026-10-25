import type { Database } from "bun:sqlite";

import type { StandardSchemaV1 } from "../socket/standard-schema";
import type { Duration } from "./duration";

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
  start(other: AnyFlow, input?: FlowData): Promise<void>;
}

export interface HandleArgs<S extends string, D, I, EF = NoEffects> extends EnterArgs<S, D, EF> {
  readonly input: I;
  to(state: S, patch?: Partial<D>): StepDecision<S>;
  fail(errors: Readonly<Record<string, string>>, patch?: Partial<D>): StepDecision<S>;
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
}

/** An event: options with a handler, a state name to move to, or `ignore`. */
export type EventSpec<S extends string, D, I, EF = NoEffects> =
  | S
  | FlowIgnore
  | EventOptions<S, D, I, EF>;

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
  readonly redirect?: string;
  readonly title?: string;
}

export interface ViewArgs<D> {
  readonly data: Readonly<D>;
  readonly [extra: string]: unknown;
}

export interface AccessArgs<D> {
  readonly data: Readonly<D>;
  readonly session: unknown;
}

/** Options shared by `flow()` and `flow.steps()`. */
export interface FlowBaseOptions<S extends string, D, DI, FE, EF = NoEffects> {
  readonly data?: StandardSchemaV1<DI, D>;
  /** Outside calls, named once; queued with `effect(name, args)` and run after the step commits. */
  readonly effects?: EffectsOption<EF>;
  readonly per?: PerOption;
  readonly from?: FlowSender;
  readonly idle?: Duration;
  readonly view?: (args: ViewArgs<D>) => unknown;
  readonly access?: (args: AccessArgs<D>) => boolean | Promise<boolean>;
  readonly on?: { readonly [K in keyof FE]: EventSpec<S, D, FE[K], EF> };
  readonly external?: readonly string[];
  readonly migrate?: Readonly<Record<string, S>>;
  readonly retain?: Duration;
}

export interface FlowOptions<
  S extends string,
  T,
  D,
  DI,
  FE,
  EF = NoEffects,
> extends FlowBaseOptions<S, D, DI, FE, EF> {
  readonly initial: NoInfer<S>;
  // State names (S) come from the keys alone and event inputs (T) from each state's
  // events. Split so a flow whose every state has inline handlers still infers S:
  // TypeScript cannot read keys out of the reverse-mapped T before typing those handlers.
  readonly states: { readonly [K in S]: unknown } & {
    readonly [K in keyof T]: StateOptions<S, D, T[K], EF>;
  };
}

export type StepItem<D, EF = NoEffects> = EnterFunction<string, D, EF> | Duration;

export interface StepsOptions<D, DI, FE, EF = NoEffects> extends FlowBaseOptions<
  string,
  D,
  DI,
  FE,
  EF
> {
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
}

export interface CompiledFlow {
  readonly name: string;
  readonly initial: string;
  readonly per: PerOption;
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
  /** Where the flow was defined, so a second file reusing the name is caught. */
  readonly site: string | null;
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
}

export interface StartOptions {
  /** The run's key. Required for `per: "visitor"` and `"user"`; a per function reads the input otherwise. */
  readonly key?: RunRef;
  readonly actor?: string;
}

export interface FlowDefinition<S extends string = string, D = FlowData, DI = FlowData> {
  readonly name: string;
  readonly initial: S;
  readonly _compiled: CompiledFlow;
  /** Starts a run for the key, or returns the live run it already has. */
  start(input?: DI, options?: StartOptions): Promise<RunSnapshot<S, D>>;
}

// Accepts any definition regardless of its state and data types.
export interface AnyFlow {
  readonly name: string;
  readonly _compiled: CompiledFlow;
}
