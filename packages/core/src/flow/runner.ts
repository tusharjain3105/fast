// The runner (PRD-149 FR4): fires due timers, expires idle runs and runs queued effects.
// The database is the truth: rows are claimed with a lease so several processes can
// share one file, and memory only decides when to look next.

import { runInEffectScope } from "./effect-scope";
import { createFlowEngine } from "./engine";
import type { FlowEngine } from "./engine";
import { LINK_GRACE_MS } from "./link";
import { registryFlows } from "./registry";
import type { FlowResolver } from "./registry";
import type { StepCommit } from "./step";
import type { EffectRecord, FlowStore, RetryPolicy, TimerRecord } from "./store";

const DEFAULT_POLL_MS = 5000;
const DEFAULT_LEASE_MS = 30_000;
// Rows claimed per query; a backlog drains over back-to-back ticks.
const CLAIM_LIMIT = 100;
/** How often ended runs past their flow's `retain` lose their history (FR7). */
export const RETENTION_SWEEP_MS = 3_600_000;
// Runs erased per flow per sweep; a backlog drains over later sweeps.
const PURGE_LIMIT = 500;

/** The first retry of a failed effect or timer waits this long, doubling after each failure. */
export const EFFECT_RETRY_FIRST_MS = 1000;
/** The longest wait between two tries. */
export const EFFECT_RETRY_MAX_MS = 3_600_000;
/** A row whose next try would fall later than this after its first try is `failed`. */
export const EFFECT_GIVE_UP_MS = 86_400_000;

/** The wait after the `attempts`-th failed try: 1 s, 2 s, 4 s ... capped at 1 h. */
export function effectRetryDelay(attempts: number): number {
  return Math.min(EFFECT_RETRY_FIRST_MS * 2 ** Math.max(0, attempts - 1), EFFECT_RETRY_MAX_MS);
}

const RETRY: RetryPolicy = { delay: effectRetryDelay, giveUpMs: EFFECT_GIVE_UP_MS };

export interface FlowRunnerOptions {
  /** The store, or a loader called once on first use. */
  readonly store: FlowStore | (() => Promise<FlowStore>);
  readonly now?: () => number;
  /** The safety-net poll when nothing is due sooner. */
  readonly pollMs?: number;
  /** How long a claimed row stays with this runner before another may take it. */
  readonly leaseMs?: number;
  /** How often a running effect's lease is renewed. Default a third of `leaseMs`. */
  readonly renewMs?: number;
  /** Something the runner cannot record on a row: a lost lease, a store error. */
  readonly onError?: (error: unknown, what: string) => void;
  /** Where definitions are looked up. Default: the process registry. */
  readonly flows?: FlowResolver;
}

export interface TickResult {
  readonly expired: number;
  /** Ended runs whose history retention deleted this tick. */
  readonly purged: number;
  /** Timers claimed and started this tick. */
  readonly timers: number;
  /** Effects claimed and started this tick. */
  readonly effects: number;
}

export interface FlowRunner {
  /** The engine whose commits wake this runner; install it with `_setFlowEngine()`. */
  readonly engine: FlowEngine;
  /** Claims and starts everything overdue, then keeps watching. Never waits on an effect. */
  start(): Promise<void>;
  /** Stops watching and waits for the timers and effects already started to finish. */
  stop(): Promise<void>;
  /**
   * One pass: expires idle runs, then claims what is due and starts it. Resolves once
   * started, not finished; `settle()` waits for the work itself.
   */
  tick(): Promise<TickResult>;
  /** Resolves when every timer and effect this runner started has finished. */
  settle(): Promise<void>;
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
  const renewMs = options.renewMs ?? Math.max(1, Math.floor(leaseMs / 3));
  const report = options.onError ?? reportToConsole;
  const flows = options.flows ?? registryFlows;
  let lastSweepAt: number | null = null;

  let started = false;
  let stopping = false;
  let wakeHandle: ReturnType<typeof setTimeout> | null = null;
  let scheduleQueued = false;
  let chain: Promise<unknown> = Promise.resolve();
  // Work runs detached from the tick, so a hung effect never holds up the next claim.
  const inFlight = new Set<Promise<void>>();

  const engine = createFlowEngine({ store: options.store, now: clock, onCommit, flows });

  function flowNames(): string[] {
    return flows.list().map((flow) => flow.name);
  }

  // Each flow's own `retain`: ended runs older than it keep only their stub.
  function sweepHistory(store: FlowStore): number {
    const now = clock();
    if (lastSweepAt !== null && now - lastSweepAt < RETENTION_SWEEP_MS) return 0;
    lastSweepAt = now;
    let purged = 0;
    for (const flow of flows.list()) {
      purged += store.purgeEndedRuns(flow.name, now - flow._compiled.retainMs, now, PURGE_LIMIT);
    }
    // Used and expired links, kept a day so a late click still explains itself.
    store.purgeLinks(now - LINK_GRACE_MS);
    return purged;
  }

  function detach(work: Promise<void>, what: string): void {
    const tracked = work
      .catch((error: unknown) => report(error, what))
      .finally(() => {
        inFlight.delete(tracked);
        requestSchedule();
      });
    inFlight.add(tracked);
  }

  async function fire(store: FlowStore, timer: TimerRecord): Promise<void> {
    const lease = timer.leaseUntil ?? 0;
    try {
      const outcome = await engine.fireTimer(timer);
      if (Object.is(outcome, "conflict") || Object.is(outcome, "unknown-flow")) {
        store.releaseLease("timer", timer.id, lease);
      }
    } catch (error) {
      // Backs off like an effect, so a broken enter hook is neither a hot loop nor forever.
      const now = clock();
      const retryAt = now + effectRetryDelay(timer.attempts);
      const giveUp = retryAt - (timer.firstAttemptAt ?? now) > EFFECT_GIVE_UP_MS;
      const kept = store.failTimer({
        id: timer.id,
        leaseUntil: lease,
        retryAt: giveUp ? null : retryAt,
        now,
        lastError: message(error),
      });
      if (!kept) report(error, `timer ${timer.id} of run ${timer.runId} (lease lost)`);
    }
  }

  // Keeps the lease ahead of the clock while the effect runs; a takeover ends it.
  function holdLease(
    store: FlowStore,
    effect: EffectRecord,
  ): { current(): number; release(): void } {
    let lease = effect.leaseUntil ?? 0;
    const renew = setInterval(() => {
      const next = Math.max(lease, clock() + leaseMs);
      if (store.renewLease("effect", effect.id, lease, next)) {
        lease = next;
        return;
      }
      clearInterval(renew);
      report(
        new Error("another runner took the effect over"),
        `effect ${effect.id} of run ${effect.runId} (lease lost)`,
      );
    }, renewMs);
    renew.unref?.();
    return { current: () => lease, release: () => clearInterval(renew) };
  }

  async function runEffect(store: FlowStore, effect: EffectRecord): Promise<void> {
    // Counted when claimed, so a try the process died during still counts.
    const attempt = effect.attempts;
    const run = store.getRun(effect.runId);
    const held = holdLease(store, effect);
    let failure: unknown = null;
    try {
      // The run's pinned version: an effect queued by v1 code runs v1's function.
      const fn = run === null ? null : await flows.loadEffect(run.flow, run.version, effect.name);
      if (run === null) {
        failure = new Error(`run ${effect.runId} no longer exists`);
      } else if (fn === null) {
        failure = new Error(`flow "${run.flow}" declares no effect "${effect.name}"`);
      } else {
        const call = fn as (args: unknown, context: unknown) => unknown;
        const scope = { runId: run.id, flow: run.flow, effect: effect.name, key: effect.key };
        await runInEffectScope(scope, () =>
          call(effect.args, { key: effect.key, run: { id: run.id, flow: run.flow }, attempt }),
        );
      }
    } catch (error) {
      failure = error ?? new Error("effect threw");
    } finally {
      held.release();
    }

    const now = clock();
    const retryAt = now + effectRetryDelay(attempt);
    const giveUp = retryAt - (effect.firstAttemptAt ?? now) > EFFECT_GIVE_UP_MS;
    const status = failure === null ? "done" : giveUp ? "failed" : "queued";
    const written = store.finishEffect({
      id: effect.id,
      leaseUntil: held.current(),
      status,
      attempts: attempt,
      nextAt: Object.is(status, "queued") ? retryAt : now,
      lastError: failure === null ? effect.lastError : message(failure),
    });
    if (!written) {
      report(
        new Error(`effect finished as ${status} after its lease was lost; not recorded`),
        `effect ${effect.id} of run ${effect.runId} (lease lost)`,
      );
    }
  }

  async function tickOnce(): Promise<TickResult> {
    if (stopping) return { expired: 0, purged: 0, timers: 0, effects: 0 };
    const store = await engine.store();
    const names = flowNames();
    const expired = await engine.expireIdle();
    const purged = sweepHistory(store);

    const claim = { flows: names, leaseMs, limit: CLAIM_LIMIT, retry: RETRY };
    const timers = store.claimTimers({ ...claim, now: clock() });
    for (const timer of timers) {
      detach(fire(store, timer), `timer ${timer.id} of run ${timer.runId}`);
    }
    const effects = store.claimEffects({ ...claim, now: clock() });
    for (const effect of effects) {
      detach(runEffect(store, effect), `effect ${effect.id} of run ${effect.runId}`);
    }
    return { expired, purged, timers: timers.length, effects: effects.length };
  }

  function tick(): Promise<TickResult> {
    // Claims run one after another, never interleaved.
    const next = chain.then(tickOnce);
    chain = next.catch(() => undefined);
    return next;
  }

  async function settle(): Promise<void> {
    while (inFlight.size > 0) await Promise.all(inFlight);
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

  // A burst of commits or finished effects asks the database once, not once each.
  function requestSchedule(): void {
    if (!started || scheduleQueued) return;
    scheduleQueued = true;
    queueMicrotask(() => {
      scheduleQueued = false;
      void scheduleNext().catch((error: unknown) => report(error, "schedule"));
    });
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
    requestSchedule();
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
    await settle();
    stopping = false;
  }

  return { engine, start, stop, tick, settle };
}
