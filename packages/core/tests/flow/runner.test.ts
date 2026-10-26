import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  _setFlowEngine,
  createFlowRunner,
  createSqliteFlowStore,
  EFFECT_GIVE_UP_MS,
  effectRetryDelay,
  flow,
  isFlowError,
} from "../../src/flow";
import type { FlowRunner, FlowStore, TickResult } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { objectSchema } from "./helpers";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

let db: Database;
let store: FlowStore;
let clock: number;
let runner: FlowRunner;

function newRunner(on: FlowStore = store): FlowRunner {
  return createFlowRunner({ store: on, now: () => clock, onError: () => undefined });
}

beforeEach(() => {
  _resetFlowRegistry();
  db = new Database(":memory:");
  store = createSqliteFlowStore(db);
  clock = 1_000_000;
  runner = newRunner();
  _setFlowEngine(runner.engine);
});

afterEach(async () => {
  await runner.stop();
  _setFlowEngine(null);
});

const visitor = { visitor: "v1" };

// One tick, then wait for the timers and effects it started.
async function pass(on: FlowRunner = runner): Promise<TickResult> {
  const result = await on.tick();
  await on.settle();
  return result;
}

// Ticks until nothing more is due now: a fired timer's effects are claimed on the next tick.
async function drain(on: FlowRunner = runner): Promise<void> {
  for (let round = 0; round < 10; round++) {
    const result = await pass(on);
    if (result.timers + result.effects === 0) return;
  }
}

interface Sent {
  name: string;
  args: unknown;
  key: string;
  attempt: number;
  flow: string;
}

// Return type inferred on purpose: it carries the flow's state and data types.
function otpFlow(sent: Sent[], options: { failSend?: () => boolean } = {}) {
  return flow("otp", {
    data: objectSchema<{ accountId: string; attempts: number }>({
      defaults: { accountId: "ada", attempts: 0 },
    }),
    idle: "30m",
    initial: "code",
    effects: {
      sendCode: ({ accountId }: { accountId: string }, { key, attempt, run }) => {
        sent.push({ name: "sendCode", args: { accountId }, key, attempt, flow: run.flow });
        if (options.failSend?.() ?? false) throw new Error("smtp down");
      },
      remind: (data: { accountId: string }, { key, attempt, run }) => {
        sent.push({ name: "remind", args: data, key, attempt, flow: run.flow });
      },
    },
    states: {
      code: {
        enter: ({ data, effect }) => effect("sendCode", { accountId: data.accountId }),
        after: { "10m": "start", "5m": { effect: "remind" } },
        on: {
          verify: { handle: ({ to }) => to("done") },
          wrong: {
            handle: ({ fail, data }) => fail({ code: "no" }, { attempts: data.attempts + 1 }),
          },
        },
      },
      start: { on: { again: "code" } },
      done: { final: true },
    },
  });
}

async function rejection(run: () => unknown): Promise<{ code: string; message: string }> {
  try {
    await run();
  } catch (failure) {
    expect(isFlowError(failure)).toBe(true);
    return failure as { code: string; message: string };
  }
  throw new Error("expected a FlowError");
}

// ---------------------------------------------------------------------------
// Task 3: named effects
// ---------------------------------------------------------------------------

describe("effect(): named effects", () => {
  it("saves the name and JSON args in the effect row", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({ accountId: "ada" }, { key: visitor });
    expect(store.listEffects(run.id)).toEqual([
      expect.objectContaining({
        name: "sendCode",
        args: { accountId: "ada" },
        key: `run:${run.id}:1:sendCode`,
        status: "queued",
        createdAt: clock,
      }),
    ]);
  });

  it("an unknown effect name throws FLOW_EFFECT, nothing saved", async () => {
    const loose = flow("loose", {
      initial: "a",
      effects: { known: () => undefined },
      states: { a: { enter: ({ effect }) => effect("unknown" as "known") } },
    });
    const failure = await rejection(() => loose.start({}, { key: visitor }));
    expect(failure.code).toBe("FLOW_EFFECT");
    expect(failure.message).toContain('"unknown"');
    expect(failure.message).toContain("known");
    expect(store.findLiveRun("loose", "v1")).toBeNull();
  });

  it("non-JSON args throw FLOW_EFFECT naming the field", async () => {
    for (const [args, named] of [
      [{ at: new Date(0) }, "args.at"],
      [{ fn: () => 1 }, "args.fn"],
      [{ n: Number.NaN }, "args.n"],
      [{ big: 1n }, "args.big"],
      [[1, undefined], "args[1]"],
      [new Map(), "Map"],
    ] as const) {
      _resetFlowRegistry();
      const bad = flow("bad", {
        initial: "a",
        effects: { go: (_args: unknown) => undefined },
        states: { a: { enter: ({ effect }) => effect("go", args) } },
      });
      const failure = await rejection(() => bad.start({}, { key: visitor }));
      expect(failure.code).toBe("FLOW_EFFECT");
      expect(failure.message).toContain(named);
    }
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    _resetFlowRegistry();
    const loop = flow("loop", {
      initial: "a",
      effects: { go: (_args: unknown) => undefined },
      states: { a: { enter: ({ effect }) => effect("go", cyclic) } },
    });
    expect((await rejection(() => loop.start({}, { key: visitor }))).code).toBe("FLOW_EFFECT");
  });

  it("args are copied when queued: a later change does not reach the row", async () => {
    const shared = { list: [1] };
    const copying = flow("copying", {
      initial: "a",
      effects: { go: (_args: { list: number[] }) => undefined },
      states: {
        a: {
          enter: ({ effect }) => {
            effect("go", shared);
            shared.list.push(2);
          },
        },
      },
    });
    const run = await copying.start({}, { key: visitor });
    expect(store.listEffects(run.id)[0]?.args).toEqual({ list: [1] });
  });

  it("definition: an effect-only timer naming an undeclared effect throws", () => {
    const define = (): unknown =>
      flow("timed", {
        initial: "a",
        effects: { nudge: () => undefined },
        states: { a: { after: { "48h": { effect: "escalate" } } } },
      });
    expect(define).toThrow(/state "a".*"escalate"/);
  });

  it("definition: effects must be functions", () => {
    expect(() =>
      flow("broken", {
        initial: "a",
        effects: { nudge: "send" as never },
        states: { a: {} },
      }),
    ).toThrow(/effect "nudge" must be a function/);
  });
});

// ---------------------------------------------------------------------------
// Task 3: timers
// ---------------------------------------------------------------------------

describe("runner: timers", () => {
  it("a transition timer fires when due and moves the state, recorded as timer:<id>", async () => {
    const sent: Sent[] = [];
    const otp = otpFlow(sent);
    const run = await otp.start({}, { key: visitor });
    const transition = store.listTimers(run.id).find((timer) => "state" in timer.target);

    clock += 10 * MINUTE - 1;
    await drain();
    expect(store.getRun(run.id)?.state).toBe("code");

    clock += 1;
    const result = await pass();
    expect(result.timers).toBeGreaterThanOrEqual(1);
    // rev 2 was the 5m effect-only timer.
    expect(store.getRun(run.id)).toMatchObject({ state: "start", rev: 3 });
    const fired = store.getEvent(run.id, `timer:${transition?.id}`);
    expect(fired).toMatchObject({ name: "$timer", sender: "timer" });
    // Leaving `code` cancelled its timers.
    expect(store.listTimers(run.id)).toEqual([]);
  });

  it("leaving the state cancels its timers: nothing fires later", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    await runner.engine.send(otp, visitor, "verify");
    clock += HOUR;
    const result = await pass();
    expect(result.timers).toBe(0);
    expect(store.getRun(run.id)?.state).toBe("done");
  });

  it("fail() keeps the state, so its timers stay and still fire", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    await runner.engine.send(otp, visitor, "wrong");
    clock += 10 * MINUTE;
    await drain();
    expect(store.getRun(run.id)?.state).toBe("start");
  });

  it("an effect-only timer runs its effect with the run's data at fire time and keeps the state", async () => {
    const sent: Sent[] = [];
    const otp = otpFlow(sent);
    const run = await otp.start({}, { key: visitor });
    await drain();
    await runner.engine.send(otp, visitor, "wrong");

    clock += 5 * MINUTE;
    await drain();
    const reminder = sent.find((entry) => entry.name === "remind");
    expect(reminder?.args).toEqual({ accountId: "ada", attempts: 1 });
    expect(store.getRun(run.id)?.state).toBe("code");
    const effectTimer = store.listTimers(run.id).find((timer) => "effect" in timer.target);
    expect(effectTimer?.firedAt).toBe(clock);

    // Fired once: a later tick does not run it again.
    clock += MINUTE;
    await drain();
    expect(sent.filter((entry) => entry.name === "remind")).toHaveLength(1);
  });

  it("a timer fired twice applies once: the second is stale", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    const timer = store.listTimers(run.id).find((row) => "state" in row.target);
    if (timer === undefined) throw new Error("no timer");
    clock += 10 * MINUTE;
    expect(await runner.engine.fireTimer(timer)).toBe("fired");
    expect(await runner.engine.fireTimer(timer)).toBe("stale");
    expect(store.getRun(run.id)?.rev).toBe(2);
  });

  it("a timer step leaves the idle clock where the last event set it", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    const idleAt = store.getRun(run.id)?.idleAt;
    clock += 10 * MINUTE;
    await drain();
    expect(store.getRun(run.id)?.idleAt).toBe(idleAt ?? -1);
  });

  it("idle: the runner moves an untouched run to expired and cancels its timers", async () => {
    const quiet = flow("quiet", {
      idle: "30m",
      initial: "waiting",
      states: { waiting: { after: { "2h": "late" } }, late: {} },
    });
    const run = await quiet.start({}, { key: visitor });
    clock += 30 * MINUTE;
    const result = await pass();
    expect(result.expired).toBe(1);
    expect(store.getRun(run.id)).toMatchObject({ state: "expired", endedAt: clock });
    expect(store.listTimers(run.id)).toEqual([]);
  });

  it("an overdue timer fires on runner start", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    // The server was down for an hour.
    clock += 11 * MINUTE;
    const restarted = newRunner();
    await restarted.start();
    expect(store.getRun(run.id)?.state).toBe("start");
    await restarted.stop();
  });

  it("a timer of a flow this process does not define is left alone", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    _resetFlowRegistry();
    clock += HOUR;
    const result = await pass();
    expect(result).toEqual({ expired: 0, purged: 0, timers: 0, effects: 0 });
    expect(store.getRun(run.id)?.state).toBe("code");
    expect(store.listTimers(run.id).every((timer) => timer.leaseUntil === null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 3: effects
// ---------------------------------------------------------------------------

describe("runner: effects", () => {
  it("runs a queued effect after commit with its key, args and attempt; status done", async () => {
    const sent: Sent[] = [];
    const otp = otpFlow(sent);
    const run = await otp.start({ accountId: "grace" }, { key: visitor });
    expect(sent).toEqual([]);
    const result = await pass();
    expect(result.effects).toBe(1);
    expect(sent).toEqual([
      {
        name: "sendCode",
        args: { accountId: "grace" },
        key: `run:${run.id}:1:sendCode`,
        attempt: 1,
        flow: "otp",
      },
    ]);
    expect(store.listEffects(run.id)[0]).toMatchObject({
      status: "done",
      attempts: 1,
      leaseUntil: null,
    });
    await drain();
    expect(sent).toHaveLength(1);
  });

  it("retries with backoff 1s, 2s, 4s ... capped at 1h, then failed after 24h", async () => {
    const sent: Sent[] = [];
    const otp = otpFlow(sent, { failSend: () => true });
    const run = await otp.start({}, { key: visitor });
    const queuedAt = clock;
    const tries: number[] = [];
    for (let guard = 0; guard < 200; guard++) {
      const row = store.listEffects(run.id)[0];
      if (row === undefined || row.status !== "queued") break;
      clock = Math.max(clock, row.nextAt);
      await drain();
      tries.push(clock);
    }
    const waits = tries.slice(1).map((at, index) => (at - (tries[index] ?? 0)) / SECOND);
    expect(waits.slice(0, 13)).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 3600]);
    expect(waits.slice(12).every((wait) => wait === 3600)).toBe(true);

    const row = store.listEffects(run.id)[0];
    expect(row).toMatchObject({ status: "failed", lastError: "smtp down", leaseUntil: null });
    expect(row?.attempts).toBe(tries.length);
    expect((tries.at(-1) ?? 0) - queuedAt).toBeLessThanOrEqual(EFFECT_GIVE_UP_MS);
    expect((tries.at(-1) ?? 0) + effectRetryDelay(tries.length) - queuedAt).toBeGreaterThan(
      EFFECT_GIVE_UP_MS,
    );
    const codes = sent.filter((entry) => entry.name === "sendCode");
    expect(codes.map((entry) => entry.attempt)).toEqual(tries.map((_, index) => index + 1));
    // A failed effect is never tried again by the runner.
    clock += 2 * EFFECT_GIVE_UP_MS;
    await drain();
    expect(sent.filter((entry) => entry.name === "sendCode")).toHaveLength(tries.length);
  });

  it("saves the last error and retries the next time it is due", async () => {
    let failing = true;
    const sent: Sent[] = [];
    const otp = otpFlow(sent, { failSend: () => failing });
    const run = await otp.start({}, { key: visitor });
    await drain();
    expect(store.listEffects(run.id)[0]).toMatchObject({
      status: "queued",
      attempts: 1,
      nextAt: clock + SECOND,
      lastError: "smtp down",
    });
    failing = false;
    clock += SECOND;
    await drain();
    expect(store.listEffects(run.id)[0]).toMatchObject({ status: "done", attempts: 2 });
    expect(sent.map((entry) => entry.key)).toEqual([
      `run:${run.id}:1:sendCode`,
      `run:${run.id}:1:sendCode`,
    ]);
  });

  it("a failing effect never blocks the run: events still apply", async () => {
    const otp = otpFlow([], { failSend: () => true });
    const run = await otp.start({}, { key: visitor });
    await drain();
    const result = await runner.engine.send(otp, visitor, "verify");
    expect(result).toEqual({ applied: true, state: "done", runId: run.id });
  });

  it("an effect whose name the flow no longer declares backs off like a failure", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    _resetFlowRegistry();
    flow("otp", { initial: "code", states: { code: {} } });
    await drain();
    expect(store.listEffects(run.id)[0]).toMatchObject({
      status: "queued",
      attempts: 1,
      lastError: 'flow "otp" declares no effect "sendCode"',
    });
  });

  it("a crash after queueing: a new runner and a fresh registry run it with the saved args", async () => {
    const before: Sent[] = [];
    const otp = otpFlow(before);
    const run = await otp.start({ accountId: "lin" }, { key: visitor });
    // The first process claimed the effect and died before running it.
    expect(
      store.claimEffects({
        flows: ["otp"],
        now: clock,
        leaseMs: 30 * SECOND,
        limit: 10,
        retry: { delay: effectRetryDelay, giveUpMs: EFFECT_GIVE_UP_MS },
      }),
    ).toHaveLength(1);

    _resetFlowRegistry();
    const after: Sent[] = [];
    otpFlow(after);
    const reopened = createSqliteFlowStore(db);
    const second = newRunner(reopened);
    await drain(second);
    expect(after).toEqual([]);

    clock += 30 * SECOND;
    await drain(second);
    expect(after).toEqual([
      // The try the first process died during counts.
      expect.objectContaining({ name: "sendCode", args: { accountId: "lin" }, attempt: 2 }),
    ]);
    expect(before).toEqual([]);
    expect(reopened.getEffect(store.listEffects(run.id)[0]?.id ?? "")?.status).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// Task 3: the runner's lifecycle
// ---------------------------------------------------------------------------

describe("runner: start, wake and stop", () => {
  it("wakes after a commit that queued an effect, without waiting for the poll", async () => {
    const sent: Sent[] = [];
    const otp = otpFlow(sent);
    const slow = createFlowRunner({ store, now: () => clock, pollMs: 60_000 });
    _setFlowEngine(slow.engine);
    await slow.start();
    await otp.start({}, { key: visitor });
    for (let wait = 0; wait < 50 && sent.length === 0; wait++) await Bun.sleep(5);
    expect(sent.map((entry) => entry.name)).toEqual(["sendCode"]);
    await slow.stop();
  });

  it("wakes in-process for the next due row", async () => {
    const realStart = Date.now();
    const fired: string[] = [];
    const soon = flow("soon", {
      initial: "a",
      effects: { ping: () => fired.push("ping") },
      states: { a: { after: { "50ms": { effect: "ping" } } } },
    });
    const live = createFlowRunner({ store, pollMs: 60_000 });
    _setFlowEngine(live.engine);
    await live.start();
    await soon.start({}, { key: visitor });
    for (let wait = 0; wait < 100 && fired.length === 0; wait++) await Bun.sleep(5);
    expect(fired).toEqual(["ping"]);
    expect(Date.now() - realStart).toBeLessThan(2000);
    await live.stop();
  });

  it("stop() waits for started work, leaving no lease behind", async () => {
    const otp = otpFlow([]);
    for (let index = 0; index < 3; index++) {
      await otp.start({}, { key: { visitor: `v${index}` } });
    }
    clock += 10 * MINUTE;
    const halting = newRunner();
    _setFlowEngine(halting.engine);
    await halting.tick();
    await halting.stop();
    const leased = db
      .query("SELECT COUNT(*) AS n FROM fast_flow_effects WHERE lease_until IS NOT NULL")
      .get() as { n: number };
    expect(leased.n).toBe(0);
    expect(store.listTimers(store.findLiveRun("otp", "v0")?.id ?? "")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 3 review: hung effects, lease renewal, crash loops, failing timers, keys
// ---------------------------------------------------------------------------

interface Gate {
  readonly wait: Promise<void>;
  open(): void;
}

function gate(): Gate {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function until(check: () => boolean, ms = 1000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await Bun.sleep(2);
  expect(check()).toBe(true);
}

const RETRY = { delay: effectRetryDelay, giveUpMs: EFFECT_GIVE_UP_MS };

describe("runner: work that hangs or outlives its lease", () => {
  it("a never-resolving effect: start() resolves and a timer still fires", async () => {
    const hang = gate();
    const stuck = flow("stuck", {
      initial: "a",
      effects: { forever: () => hang.wait },
      states: { a: { enter: ({ effect }) => effect("forever"), after: { "1m": "b" } }, b: {} },
    });
    const run = await stuck.start({}, { key: visitor });
    const errors: unknown[] = [];
    const live = createFlowRunner({
      store,
      now: () => clock,
      pollMs: 60_000,
      renewMs: 2,
      onError: (error) => errors.push(error),
    });
    _setFlowEngine(live.engine);
    const started = await Promise.race([live.start().then(() => "started"), Bun.sleep(500)]);
    expect(started).toBe("started");
    expect(store.listEffects(run.id)[0]?.leaseUntil).not.toBeNull();

    // Renewed past the jump below, so the hung effect is not claimed a second time.
    await Bun.sleep(10);
    clock += MINUTE;
    await Bun.sleep(10);
    await live.tick();
    await until(() => store.getRun(run.id)?.state === "b");
    hang.open();
    await live.stop();
    expect(store.listEffects(run.id)[0]).toMatchObject({ status: "done", attempts: 1 });
    expect(errors).toEqual([]);
  });

  it("renews the lease while an effect runs, so another runner never takes it over", async () => {
    const hang = gate();
    let calls = 0;
    const slow = flow("slow", {
      initial: "a",
      effects: {
        work: async () => {
          calls += 1;
          await hang.wait;
        },
      },
      states: { a: { enter: ({ effect }) => effect("work") } },
    });
    const run = await slow.start({}, { key: visitor });
    const holder = createFlowRunner({ store, now: () => clock, renewMs: 2 });
    const other = newRunner(createSqliteFlowStore(db));
    await holder.tick();
    await until(() => calls === 1);

    for (let step = 0; step < 4; step++) {
      clock += 20 * SECOND;
      // Long enough for a renewal at the new clock.
      await Bun.sleep(15);
      expect((await other.tick()).effects).toBe(0);
    }
    hang.open();
    await holder.settle();
    expect(calls).toBe(1);
    expect(store.listEffects(run.id)[0]).toMatchObject({ status: "done", attempts: 1 });
  });

  it("a lapsed lease is taken over; the first runner's late finish is reported, not written", async () => {
    const hang = gate();
    let calls = 0;
    const slow = flow("slow", {
      initial: "a",
      effects: {
        work: async () => {
          calls += 1;
          if (calls === 1) await hang.wait;
        },
      },
      states: { a: { enter: ({ effect }) => effect("work") } },
    });
    const run = await slow.start({}, { key: visitor });
    const errors: string[] = [];
    // A renewal period longer than the test: the holder as good as stopped renewing.
    const holder = createFlowRunner({
      store,
      now: () => clock,
      renewMs: 3_600_000,
      onError: (_error, what) => errors.push(what),
    });
    await holder.tick();
    await until(() => calls === 1);

    clock += 31 * SECOND;
    const other = newRunner(createSqliteFlowStore(db));
    expect((await pass(other)).effects).toBe(1);
    expect(calls).toBe(2);
    expect(store.listEffects(run.id)[0]).toMatchObject({ status: "done", attempts: 2 });

    hang.open();
    await holder.settle();
    expect(errors).toEqual([expect.stringContaining("lease lost")]);
    expect(store.listEffects(run.id)[0]).toMatchObject({ status: "done", attempts: 2 });
  });

  it("an effect whose process dies on every try still backs off and ends failed after 24h", async () => {
    const otp = otpFlow([]);
    const run = await otp.start({}, { key: visitor });
    const firstTry = clock;
    const waits: number[] = [];
    for (let guard = 0; guard < 500; guard++) {
      const claimed = store.claimEffects({
        flows: ["otp"],
        now: clock,
        leaseMs: 30 * SECOND,
        limit: 10,
        retry: RETRY,
      });
      if (claimed.length === 0) break;
      // The process dies holding the lease; the next try waits for it to lapse.
      const leaseUntil = claimed[0]?.leaseUntil ?? clock;
      waits.push((leaseUntil - clock) / SECOND);
      clock = leaseUntil;
    }
    expect(waits.slice(0, 7)).toEqual([30, 30, 30, 30, 30, 32, 64]);
    expect(waits.slice(-3)).toEqual([3600, 3600, 3600]);
    const row = store.listEffects(run.id)[0];
    expect(row).toMatchObject({ status: "failed", leaseUntil: null, firstAttemptAt: firstTry });
    expect(row?.lastError).toContain("gave up");
    expect(clock - firstTry).toBeGreaterThan(EFFECT_GIVE_UP_MS);
    expect(clock - firstTry).toBeLessThan(EFFECT_GIVE_UP_MS + 2 * HOUR);
  });

  it("a timer whose step keeps throwing backs off and ends failed, visible on the row", async () => {
    let throws = 0;
    const broken = flow("broken", {
      initial: "a",
      states: {
        a: { after: { "1m": "b" } },
        b: {
          enter: () => {
            throws += 1;
            throw new Error("enter broke");
          },
        },
      },
    });
    const run = await broken.start({}, { key: visitor });
    clock += MINUTE;
    await pass();
    const first = store.listTimers(run.id)[0];
    expect(first).toMatchObject({
      attempts: 1,
      lastError: "enter broke",
      leaseUntil: clock + SECOND,
      failedAt: null,
    });
    // A hot loop would show here: nothing is due until the backoff ends.
    expect((await pass()).timers).toBe(0);

    const firstTry = clock;
    for (let guard = 0; guard < 200; guard++) {
      const timer = store.listTimers(run.id)[0];
      if (timer === undefined || timer.failedAt !== null) break;
      clock = Math.max(clock, timer.leaseUntil ?? clock);
      await pass();
    }
    const failed = store.listTimers(run.id)[0];
    expect(failed).toMatchObject({ lastError: "enter broke", leaseUntil: null });
    expect(failed?.failedAt).toBe(clock);
    expect(clock - firstTry).toBeLessThanOrEqual(EFFECT_GIVE_UP_MS);
    expect(throws).toBe(failed?.attempts ?? -1);
    expect(store.getRun(run.id)?.state).toBe("a");
    clock += 2 * EFFECT_GIVE_UP_MS;
    expect((await pass()).timers).toBe(0);
    expect(store.nextDueAt(["broken"])).toBeNull();
  });
});

describe("effect(): keys", () => {
  it("the same effect queued twice in one step: the second key gets :2", async () => {
    const twice = flow("twice", {
      initial: "a",
      effects: { ping: (_n: number) => undefined, pong: () => undefined },
      states: {
        a: {
          enter: ({ effect }) => {
            effect("ping", 1);
            effect("pong");
            effect("ping", 2);
            effect("ping", 3);
          },
          on: { again: "a" },
        },
      },
    });
    const run = await twice.start({}, { key: visitor });
    await runner.engine.send(twice, visitor, "again");
    expect(store.listEffects(run.id).map((effect) => effect.key)).toEqual([
      `run:${run.id}:1:ping`,
      `run:${run.id}:1:pong`,
      `run:${run.id}:1:ping:2`,
      `run:${run.id}:1:ping:3`,
      `run:${run.id}:2:ping`,
      `run:${run.id}:2:pong`,
      `run:${run.id}:2:ping:2`,
      `run:${run.id}:2:ping:3`,
    ]);
  });
});

describe("store: nextDueAt", () => {
  it("the earliest of unleased due times, leases, and idle times", async () => {
    const otp = otpFlow([]);
    await otp.start({}, { key: visitor });
    // The queued effect is due now.
    expect(store.nextDueAt(["otp"])).toBe(clock);
    store.claimEffects({
      flows: ["otp"],
      now: clock,
      leaseMs: 30 * SECOND,
      limit: 10,
      retry: RETRY,
    });
    // A leased row is due again when its lease ends, before the 5m timer.
    expect(store.nextDueAt(["otp"])).toBe(clock + 30 * SECOND);
    store.database.exec("UPDATE fast_flow_effects SET status = 'done', lease_until = NULL");
    expect(store.nextDueAt(["otp"])).toBe(clock + 5 * MINUTE);
    expect(store.nextDueAt(["other"])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 3: two runners on one SQLite file
// ---------------------------------------------------------------------------

describe("runner: two runners on one file", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fast-flow-runner-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("never run the same effect or timer twice", async () => {
    const file = join(dir, "flows.db");
    const storeA = createSqliteFlowStore(new Database(file));
    const storeB = createSqliteFlowStore(new Database(file));
    const runs: Record<string, number> = {};
    const shared = flow("shared", {
      initial: "a",
      effects: {
        hit: async (_args: unknown, { key }) => {
          runs[key] = (runs[key] ?? 0) + 1;
          await Bun.sleep(1);
        },
      },
      states: {
        a: {
          enter: ({ effect }) => effect("hit"),
          after: { "1m": "b", "30s": { effect: "hit" } },
        },
        b: { enter: ({ effect }) => effect("hit") },
      },
    });
    const a = newRunner(storeA);
    const b = newRunner(storeB);
    _setFlowEngine(a.engine);
    for (let index = 0; index < 40; index++) {
      await shared.start({}, { key: { visitor: `v${index}` } });
    }
    for (let round = 0; round < 4; round++) {
      clock += 30 * SECOND;
      await Promise.all([a.tick(), b.tick(), a.tick(), b.tick()]);
      await Promise.all([a.settle(), b.settle()]);
    }
    // Per run: enter of a, the 30s effect timer, enter of b.
    expect(Object.keys(runs)).toHaveLength(120);
    expect(Object.values(runs).every((count) => count === 1)).toBe(true);
    const timerEvents = storeA.database
      .query("SELECT COUNT(*) AS n FROM fast_flow_events WHERE name = '$timer'")
      .get() as { n: number };
    expect(timerEvents.n).toBe(80);
    const states = storeA.database
      .query("SELECT state, COUNT(*) AS n FROM fast_flow_runs GROUP BY state")
      .all();
    expect(states).toEqual([{ state: "b", n: 40 }]);
    storeA.close();
    storeB.close();
  });
});
