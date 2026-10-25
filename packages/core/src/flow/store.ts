// The store behind the engine. Every method is synchronous so a whole step can run
// inside one `bun:sqlite` transaction, which cannot await. SQLite is the only
// implementation in v1; the interface keeps Postgres open.

import type { Database } from "bun:sqlite";

import type { FlowData } from "./types";

/** A transaction function's return type: a Promise is refused, because the commit cannot await. */
export type Synchronous<T> = T extends PromiseLike<unknown> ? never : T;

/** Throws when a function that must be synchronous returned a Promise; call inside the transaction. */
export function assertSynchronous(value: unknown, what: string): void {
  if (typeof (value as { then?: unknown } | null)?.then !== "function") return;
  // The Promise runs on after the rollback; swallow its outcome so it is not reported twice.
  (value as PromiseLike<unknown>).then(undefined, () => undefined);
  throw new Error(
    `${what} must be synchronous: bun:sqlite transactions cannot await, so a returned Promise ` +
      "would run after the commit. Do async work before the step, in the handler or enter.",
  );
}

export interface RunRecord {
  readonly id: string;
  readonly flow: string;
  readonly version: string;
  /** The resolved per key: a visitor id, a user id, or what the per function returned. */
  readonly key: string;
  readonly state: string;
  readonly data: FlowData;
  readonly rev: number;
  readonly idleAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
}

/** `page` and `server` are callers; `timer` is a fired timer. */
export type EventSenderKind = "page" | "server" | "timer";

export interface EventRecord {
  readonly runId: string;
  readonly eventId: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: unknown;
  readonly actor: string | null;
  readonly sender: EventSenderKind;
  readonly at: number;
}

export type TimerTarget = { readonly state: string } | { readonly effect: string };

export interface TimerRecord {
  readonly id: string;
  readonly runId: string;
  /** The run's rev when it entered the state that started this timer. */
  readonly stateEntry: number;
  readonly dueAt: number;
  readonly target: TimerTarget;
  readonly leaseUntil: number | null;
  readonly firedAt: number | null;
}

export type EffectStatus = "queued" | "done" | "failed";

export interface EffectRecord {
  readonly id: string;
  readonly runId: string;
  readonly step: number;
  readonly name: string;
  readonly key: string;
  readonly status: EffectStatus;
  readonly attempts: number;
  readonly nextAt: number;
  readonly leaseUntil: number | null;
  readonly lastError: string | null;
}

export interface FlowStore {
  readonly kind: "sqlite";
  /**
   * Runs `fn` in one write transaction; nested calls join it. A throw rolls it all back,
   * and so does a returned Promise, which throws.
   */
  transaction<T>(fn: () => Synchronous<T>): T;
  /** The database the transaction writes to; `db.write()` callbacks receive it. */
  readonly database: Database;

  getRun(id: string): RunRecord | null;
  findLiveRun(flow: string, key: string): RunRecord | null;
  /** False when the flow and key already have a live run. */
  insertRun(run: RunRecord): boolean;
  /** Writes `run` only while the stored rev is `expectedRev`; false on a conflict. */
  updateRun(run: RunRecord, expectedRev: number): boolean;
  listIdleRuns(now: number, limit: number): RunRecord[];

  getEvent(runId: string, eventId: string): EventRecord | null;
  insertEvent(event: EventRecord): void;
  listEvents(runId: string): EventRecord[];
  /** When the run last recorded an event with this name, for `cooldown`. */
  lastEventAt(runId: string, name: string): number | null;

  insertTimer(timer: TimerRecord): void;
  listTimers(runId: string): TimerRecord[];
  /** Cancels every timer of the run; returns how many. */
  deleteTimers(runId: string): number;

  insertEffect(effect: EffectRecord): void;
  listEffects(runId: string): EffectRecord[];

  close(): void;
}
