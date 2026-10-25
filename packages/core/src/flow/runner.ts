// The runner (PRD-149 FR4): fires due timers, expires idle runs and runs queued effects.
// The database is the truth: rows are claimed with a lease so several processes can
// share one file, and memory only decides when to look next.

import { createFlowEngine } from "./engine";
import type { FlowEngine } from "./engine";
import { listFlows, resolveEffect } from "./registry";
import type { StepCommit } from "./step";
import type { EffectRecord, FlowStore, TimerRecord } from "./store";

const DEFAULT_POLL_MS = 5000;
const DEFAULT_LEASE_MS = 30_000;
// Rows claimed per query; a backlog drains over back-to-back ticks.
const CLAIM_LIMIT = 100;

/** The first retry of a failed effect waits this long, doubling after each failure. */
export const EFFECT_RETRY_FIRST_MS = 1000;
/** The longest wait between two tries. */
export const EFFECT_RETRY_MAX_MS = 3_600_000;
/** An effect whose next try would fall later than this after it was queued is `failed`. */
export const EFFECT_GIVE_UP_MS = 86_400_000;

/** The wait after the `attempts`-th failed try: 1 s, 2 s, 4 s ... capped at 1 h. */
export function effectRetryDelay(attempts: number): number {
  return Math.min(EFFECT_RETRY_FIRST_MS * 2 ** Math.max(0, attempts - 1), EFFECT_RETRY_MAX_MS);
}

export interface FlowRunnerOptions {
  /** The store, or a loader called once on first use. */
  readonly store: FlowStore | (() => Promise<FlowStore>);
  readonly now?: () => number;
  /** The safety-net poll when nothing is due sooner. */
  readonly pollMs?: number;
  /** How long a claimed row stays with this runner before another may take it. */
  readonly leaseMs?: number;
  /** A timer or effect that threw in a way the runner cannot record on the row. */
  readonly onError?: (error: unknown, what: string) => void;
}

export interface TickResult {
  readonly expired: number;
  readonly timers: number;
  /** Effects tried this tick, whether they succeeded or not. */
  readonly effects: number;
}

export interface FlowRunner {
  /** The engine whose commits wake this runner; install it with `_setFlowEngine()`. */
  readonly engine: FlowEngine;
  /** Fires everything overdue, then keeps watching. */
  start(): Promise<void>;
  /** Stops watching, waits for the tick in progress and releases its leases. */
  stop(): Promise<void>;
  /** One pass over everything due now. Tests drive the runner with this and a fake clock. */
  tick(): Promise<TickResult>;
}

function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function reportToConsole(error: unknown, what: string): void {
  console.error(`[flows] ${what}:`, error);
}

export function createFlowRunner(options: FlowRunnerOptions): FlowRunner {
  const clock = options.now ?? Date.now;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const report = options.onError ?? reportToConsole;

  let started = false;
  let stopping = false;
  let wakeHandle: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<unknown> = Promise.resolve();

  const engine = createFlowEngine({ store: options.store, now: clock, onCommit });

  function flowNames(): string[] {
    return listFlows().map((flow) => flow.name);
  }

  async function fire(store: FlowStore, timer: TimerRecord): Promise<boolean> {
    try {
      const outcome = await engine.fireTimer(timer);
      if (Object.is(outcome, "conflict") || Object.is(outcome, "unknown-flow")) {
        store.releaseLease("timer", timer.id, timer.leaseUntil ?? 0);
      }
      return Object.is(outcome, "fired");
    } catch (error) {
      // The lease is kept, so the timer is tried again once it lapses rather than at once.
      report(error, `timer ${timer.id} of run ${timer.runId}`);
      return false;
    }
  }

  async function runEffect(store: FlowStore, effect: EffectRecord): Promise<void> {
    const lease = effect.leaseUntil ?? 0;
    const attempt = effect.attempts + 1;
    const run = store.getRun(effect.runId);
    let failure: unknown = null;
    const fn = run === null ? null : resolveEffect(run.flow, run.version, effect.name);
    if (run === null) {
      failure = new Error(`run ${effect.runId} no longer exists`);
    } else if (fn === null) {
      failure = new Error(`flow "${run.flow}" declares no effect "${effect.name}"`);
    } else {
      try {
        await (fn as (args: unknown, context: unknown) => unknown)(effect.args, {
          key: effect.key,
          run: { id: run.id, flow: run.flow },
          attempt,
        });
      } catch (error) {
        failure = error ?? new Error("effect threw");
      }
    }
    const now = clock();
    if (failure === null) {
      store.finishEffect({
        id: effect.id,
        leaseUntil: lease,
        status: "done",
        attempts: attempt,
        nextAt: now,
        lastError: effect.lastError,
      });
      return;
    }
    const retryAt = now + effectRetryDelay(attempt);
    const giveUp = retryAt - effect.createdAt > EFFECT_GIVE_UP_MS;
    store.finishEffect({
      id: effect.id,
      leaseUntil: lease,
      status: giveUp ? "failed" : "queued",
      attempts: attempt,
      nextAt: giveUp ? now : retryAt,
      lastError: message(failure),
    });
  }

  async function tickOnce(): Promise<TickResult> {
    const store = await engine.store();
    const flows = flowNames();
    const expired = await engine.expireIdle();

    let timers = 0;
    let now = clock();
    const dueTimers = store.claimTimers({
      flows,
      now,
      leaseUntil: now + leaseMs,
      limit: CLAIM_LIMIT,
    });
    for (const [index, timer] of dueTimers.entries()) {
      if (stopping) {
        for (const left of dueTimers.slice(index)) {
          store.releaseLease("timer", left.id, left.leaseUntil ?? 0);
        }
        break;
      }
      if (await fire(store, timer)) timers += 1;
    }

    // Claimed after the timers, so effects their steps queued run in this same tick.
    now = clock();
    const dueEffects = stopping
      ? []
      : store.claimEffects({ flows, now, leaseUntil: now + leaseMs, limit: CLAIM_LIMIT });
    await Promise.all(
      dueEffects.map((effect) =>
        runEffect(store, effect).catch((error: unknown) => {
          report(error, `effect ${effect.id} of run ${effect.runId}`);
        }),
      ),
    );
    return { expired, timers, effects: dueEffects.length };
  }

  function tick(): Promise<TickResult> {
    // Ticks run one after another, never interleaved, so one row is never taken twice here.
    const next = chain.then(tickOnce);
    chain = next.catch(() => undefined);
    return next;
  }

  function wakeIn(delay: number): void {
    if (!started) return;
    if (wakeHandle !== null) clearTimeout(wakeHandle);
    wakeHandle = setTimeout(() => {
      wakeHandle = null;
      void loop();
    }, delay);
    // The server keeps the process alive; the runner alone should not.
    wakeHandle.unref?.();
  }

  async function scheduleNext(): Promise<void> {
    if (!started) return;
    const store = await engine.store();
    const due = store.nextDueAt(flowNames());
    const wait = due === null ? pollMs : Math.min(pollMs, Math.max(0, due - clock()));
    wakeIn(wait);
  }

  async function loop(): Promise<void> {
    if (!started) return;
    try {
      await tick();
    } catch (error) {
      report(error, "tick");
    }
    await scheduleNext().catch((error: unknown) => report(error, "schedule"));
  }

  function onCommit(commit: StepCommit): void {
    if (!started) return;
    if (commit.effects.length > 0) {
      wakeIn(0);
      return;
    }
    // New timers may be due sooner than the wake already set.
    void scheduleNext().catch((error: unknown) => report(error, "schedule"));
  }

  async function start(): Promise<void> {
    if (started) return;
    started = true;
    stopping = false;
    await loop();
  }

  async function stop(): Promise<void> {
    started = false;
    stopping = true;
    if (wakeHandle !== null) clearTimeout(wakeHandle);
    wakeHandle = null;
    await chain;
    stopping = false;
  }

  return { engine, start, stop, tick };
}
