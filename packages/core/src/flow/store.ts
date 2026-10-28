// The store behind the engine. Every method is synchronous so a whole step can run
// inside one `bun:sqlite` transaction, which cannot await. SQLite is the only
// implementation in v1; the interface keeps Postgres open.

import type { Database } from "bun:sqlite";

import type { EventSenderKind, FlowData, LinkOtherDevice, ListQuery } from "./types";

export type { EventSenderKind } from "./types";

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
  readonly erasedAt: number | null;
}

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
  /** Also holds a timer whose step threw until its next try. */
  readonly leaseUntil: number | null;
  readonly firedAt: number | null;
  /** Tries so far, counted when claimed. */
  readonly attempts: number;
  /** When it was first tried; retries give up a fixed time after this. */
  readonly firstAttemptAt: number | null;
  readonly lastError: string | null;
  /** Set when its step kept throwing past the retry limit; it never fires after that. */
  readonly failedAt: number | null;
}

export type EffectStatus = "queued" | "done" | "failed";

export interface EffectRecord {
  readonly id: string;
  readonly runId: string;
  readonly step: number;
  readonly name: string;
  /** The JSON args `effect(name, args)` passed; undefined when it passed none. */
  readonly args: unknown;
  readonly key: string;
  readonly status: EffectStatus;
  readonly attempts: number;
  readonly nextAt: number;
  readonly leaseUntil: number | null;
  readonly lastError: string | null;
  /** When the step queued it. */
  readonly createdAt: number;
  /** When it was first tried; retries give up a fixed time after this, not after queueing. */
  readonly firstAttemptAt: number | null;
}

/** The outcome of one try of an effect, written only while the runner still holds its lease. */
export interface EffectAttempt {
  readonly id: string;
  readonly leaseUntil: number;
  readonly status: EffectStatus;
  readonly attempts: number;
  readonly nextAt: number;
  readonly lastError: string | null;
}

/** A timer whose step threw: held until `retryAt`, or failed for good. */
export interface TimerFailure {
  readonly id: string;
  readonly leaseUntil: number;
  /** Null gives up: the timer is marked failed at `now`. */
  readonly retryAt: number | null;
  readonly now: number;
  readonly lastError: string;
}

/** How a link was used: in the run's browser, on another device, by its code, or used up. */
export type LinkUse = "same" | "other" | "code" | "burned";

/** What a link's first use answered, shown again on every later click. */
export interface LinkResult {
  readonly state: string;
  readonly applied: boolean;
  /** An approve link's answer. */
  readonly approved?: boolean;
}

/** A `link()` token (PRD-150 FR6). Only its SHA-256 is stored; the URL holds the token. */
export interface LinkRecord {
  readonly hash: string;
  readonly flow: string;
  readonly runId: string;
  readonly event: string;
  readonly mode: LinkOtherDevice;
  /** The page the run lives on, where the link lands. */
  readonly page: string;
  /** The browser and system that asked, read from the step's User-Agent. */
  readonly device: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
  /** For `otherDevice: "code"`: the hash of its 6-digit code. */
  readonly codeHash: string | null;
  readonly codeTries: number;
  readonly usedAt: number | null;
  readonly usedBy: LinkUse | null;
  readonly result: LinkResult | null;
}

/** One bundled version of a flow's code (PRD-149 FR6). `code` is null once deleted after retirement. */
export interface VersionRecord {
  readonly flow: string;
  readonly version: string;
  readonly code: string | null;
  readonly createdAt: number;
  readonly retiredAt: number | null;
}

/** How many live runs of a flow sit in one state on one version. */
export interface LiveRunGroup {
  readonly flow: string;
  readonly version: string;
  readonly state: string;
  readonly count: number;
}

/** How claims count tries, so a process that dies mid-try still backs off and gives up. */
export interface RetryPolicy {
  /** The wait after the `attempts`-th try. */
  delay(attempts: number): number;
  /** A row first tried longer ago than this is failed instead of claimed again. */
  readonly giveUpMs: number;
}

/**
 * Due rows the runner may take: of these flows, due by `now`, unleased or with a lapsed
 * lease. Each claimed row's attempts go up by one, and its lease covers at least the
 * retry wait, so a crash during the try retries on the same schedule as a throw.
 */
export interface ClaimQuery {
  readonly flows: readonly string[];
  readonly now: number;
  readonly leaseMs: number;
  readonly limit: number;
  readonly retry: RetryPolicy;
}

/** Studio's and `fast flows`'s run search (PRD-151 FR2). */
export interface RunSearch {
  readonly flow?: string;
  readonly state?: string;
  /** A run id or its start, a key or part of one, or text in the run's data. */
  readonly text?: string;
  readonly live?: boolean;
  /** Default 50, at most 1000. */
  readonly limit?: number;
}

/** An effect that failed for good, or is still retrying after an error, with its run's flow. */
export interface FailingEffect extends EffectRecord {
  readonly flow: string;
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
  /** Live runs of these flows whose idle time has passed, oldest first. */
  listIdleRuns(now: number, limit: number, flows: readonly string[]): RunRecord[];
  /** Runs of a flow by the query's filters; erased runs are left out. */
  listRuns(flow: string, query: ListQuery): RunRecord[];
  /** Runs matching a search, latest change first; erased runs are left out. */
  searchRuns(query: RunSearch): RunRecord[];
  /** Every run, live or ended, a flow has had for a key. */
  listRunsByKey(flow: string, key: string): RunRecord[];
  /** Live runs grouped by flow, version and state. */
  liveRunGroups(): LiveRunGroup[];
  /** Live runs of a flow, optionally only those on one version or in one state. */
  listLiveRuns(
    flow: string,
    filter: { readonly version?: string; readonly state?: string },
  ): RunRecord[];
  /**
   * Removes the run's data, key, events, timers and effects and ends it; the row stays
   * as a stub. Call inside a transaction. False when the run does not exist.
   */
  eraseRun(id: string, now: number): boolean;
  /**
   * Retention (FR7): erases, as `eraseRun` does, up to `limit` runs of `flow` that ended
   * at or before `endedBefore` and are not erased yet. A run with a queued effect
   * (waiting, retrying or running) is skipped until it is done or failed. Returns how many.
   */
  purgeEndedRuns(flow: string, endedBefore: number, now: number, limit: number): number;

  /**
   * Saves a flow's latest version: adds it, or, when the row exists with its code
   * deleted or marked retired (a rollback), restores the code and clears the mark.
   * True when anything was written.
   */
  saveLatestVersion(version: VersionRecord): boolean;
  getVersion(flow: string, version: string): VersionRecord | null;
  listVersions(flow?: string): VersionRecord[];
  /**
   * Marks retired the versions of `flow` other than `latest` that no live run uses,
   * clears the mark on any a live run uses again, and deletes the code of versions
   * retired for at least `retainMs`, never `latest`'s. Returns the versions newly
   * retired and those whose code was deleted.
   */
  retireVersions(
    flow: string,
    latest: string,
    now: number,
    retainMs: number,
  ): { readonly retired: string[]; readonly purged: string[] };

  getEvent(runId: string, eventId: string): EventRecord | null;
  insertEvent(event: EventRecord): void;
  listEvents(runId: string): EventRecord[];
  /** When the run last recorded an event with this name, for `cooldown`. */
  lastEventAt(runId: string, name: string): number | null;
  /** The event with this id on the most recently ended run of `flow` and `key`, if any. */
  findEndedRunEvent(flow: string, key: string, eventId: string): EventRecord | null;

  insertTimer(timer: TimerRecord): void;
  listTimers(runId: string): TimerRecord[];
  /** Cancels every timer of the run; returns how many. */
  deleteTimers(runId: string): number;
  /** Moves the run's unfired, unleased timers `ms` earlier (dev clock advance); returns how many. */
  shiftTimers(runId: string, ms: number): number;
  getTimer(id: string): TimerRecord | null;
  deleteTimer(id: string): void;
  /** Effect-only timers stay listed after firing, until the run leaves the state. */
  markTimerFired(id: string, at: number): void;
  /** Leases due, unfired timers in due order; one transaction, so two runners never share one. */
  claimTimers(query: ClaimQuery): TimerRecord[];
  /** False when the lease was lost, so nothing was written. */
  failTimer(failure: TimerFailure): boolean;

  insertEffect(effect: EffectRecord): void;
  listEffects(runId: string): EffectRecord[];
  getEffect(id: string): EffectRecord | null;
  /** Leases due, queued effects in due order. */
  claimEffects(query: ClaimQuery): EffectRecord[];
  /**
   * Queues a failed effect, or one backing off after an error, to run at `now` with its
   * tries reset. False when it is done, untried, running under a lease, or gone.
   */
  retryEffect(id: string, now: number): boolean;
  /** Failed effects and queued ones whose last try threw, newest first. */
  listFailingEffects(query: { readonly flow?: string; readonly limit?: number }): FailingEffect[];
  /** False when the lease was lost (released or taken over), so nothing was written. */
  finishEffect(attempt: EffectAttempt): boolean;

  /** Drops the leases a runner holds, so another process can take the rows at once. */
  releaseLease(kind: "timer" | "effect", id: string, leaseUntil: number): void;
  /** Moves a held lease from `leaseUntil` to `next`; false when another runner has the row. */
  renewLease(kind: "timer" | "effect", id: string, leaseUntil: number, next: number): boolean;
  /** The earliest due time of an unfired timer, a queued effect or an idle run, among these flows. */
  nextDueAt(flows: readonly string[]): number | null;

  insertLink(link: LinkRecord): void;
  getLink(hash: string): LinkRecord | null;
  /** Marks the link used, only if it was not; false when another use came first. */
  useLink(hash: string, at: number, by: LinkUse, result: LinkResult | null): boolean;
  /** Records what a use answered, for a use marked before its event was sent. */
  setLinkResult(hash: string, result: LinkResult): void;
  /** The run's code links that still work at `now`. */
  liveCodeLinks(runId: string, now: number): LinkRecord[];
  /** Counts a wrong code against the link; at `max` the link is used up. Returns the tries. */
  missLinkCode(hash: string, max: number, now: number): number;
  /** Deletes links used or expired before `before`; returns how many. */
  purgeLinks(before: number): number;
  /** Records a device a link moved the run to (its cookie secret, hashed). */
  addHandoff(runId: string, secretHash: string, at: number): void;
  /** Whether the run moved to another device, and if so the secrets that reach it there. */
  listHandoffs(runId: string): string[];
  removeHandoff(runId: string, secretHash: string): void;

  close(): void;
}
