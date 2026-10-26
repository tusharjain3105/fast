import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createFlowRunner,
  createSqliteFlowStore,
  flow,
  flowSchemaProblem,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import type { StepCommit } from "../../src/flow/step";

// PRD-151 task 2: what an operator does to a run from Studio or `fast flows`: cancel
// it, retry an effect, advance its clock in dev. Each is recorded in the run's history.

const MINUTE = 60_000;

let store: FlowStore;
let clock: number;
let engine: FlowEngine;
let commits: StepCommit[];
let calls: string[];
let failing: boolean;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  commits = [];
  calls = [];
  failing = false;
  engine = createFlowEngine({ store, now: () => clock, onCommit: (c) => commits.push(c) });
  _setFlowEngine(engine);
});

afterEach(() => _setFlowEngine(null));

function signup() {
  return flow("signup", {
    per: ({ email }: { email: string }) => email,
    idle: "1d",
    initial: "email",
    effects: {
      sendCode: ({ email }: { email: string }) => {
        calls.push(`sendCode:${email}`);
        if (failing) throw new Error("mail provider is down");
      },
      nudge: () => undefined,
    },
    states: {
      email: { on: { submit: "code" } },
      code: {
        enter: ({ data, effect }) => effect("sendCode", { email: String(data.email) }),
        on: { verify: "done" },
        after: { "10m": "email", "1h": { effect: "nudge" } },
      },
      done: { final: true },
    },
  });
}

function order() {
  return flow("order", {
    per: ({ id }: { id: string }) => id,
    initial: "open",
    effects: { releaseStock: () => undefined },
    states: {
      open: { on: { cancel: "cancelled" }, after: { "1h": "open" } },
      cancelled: {
        enter: ({ effect }) => effect("releaseStock"),
        on: { paid: "refunded" },
      },
      refunded: { final: true },
    },
  });
}

async function inCode(): Promise<string> {
  const run = await signup().start({ email: "ada@x" });
  await engine.send(signup(), { id: run.id }, "submit");
  return run.id;
}

// ---------------------------------------------------------------------------
// cancel(): the built-in cancelled state (E1)
// ---------------------------------------------------------------------------

describe("engine.cancel(): ends a run in cancelled", () => {
  it("moves the run to cancelled, ends it, cancels its timers, records the actor", async () => {
    const id = await inCode();
    expect(store.listTimers(id)).toHaveLength(2);
    clock += MINUTE;
    const result = await engine.cancel(id, { actor: "studio" });
    expect(result).toMatchObject({ applied: true, runId: id, state: "cancelled" });
    expect(store.getRun(id)).toMatchObject({ state: "cancelled", endedAt: clock, idleAt: null });
    expect(store.listTimers(id)).toEqual([]);
    const last = store.listEvents(id).at(-1);
    expect(last).toMatchObject({ name: "$cancel", actor: "studio", sender: "server", at: clock });
    expect(last?.result).toMatchObject({ applied: true, state: "cancelled" });
  });

  it("leaves queued effects to finish", async () => {
    const id = await inCode();
    const [queued] = store.listEffects(id);
    await engine.cancel(id, { actor: "cli" });
    expect(store.getEffect(queued?.id ?? "")).toMatchObject({ status: "queued" });
  });

  it("an ended run or an unknown id is refused, and nothing is written", async () => {
    const id = await inCode();
    await engine.cancel(id);
    const events = store.listEvents(id).length;
    expect(await engine.cancel(id)).toMatchObject({ applied: false, reason: "ended" });
    expect(store.listEvents(id)).toHaveLength(events);
    expect(await engine.cancel("run_nope")).toMatchObject({ applied: false, reason: "missing" });
  });

  it("a flow's own cancelled state: entered as a step, its enter runs, the run stays live", async () => {
    const definition = order();
    const run = await definition.start({ id: "o1" });
    const result = await engine.cancel(run.id, { actor: "studio" });
    expect(result).toMatchObject({ applied: true, state: "cancelled" });
    expect(store.getRun(run.id)).toMatchObject({ state: "cancelled", endedAt: null });
    expect(store.listEffects(run.id).map((e) => e.name)).toEqual(["releaseStock"]);
    expect(store.listTimers(run.id)).toEqual([]);
    // The late payment still finds its way to the refund.
    expect(await definition.send({ id: run.id }, "paid")).toMatchObject({ state: "refunded" });
  });
});

// ---------------------------------------------------------------------------
// retryEffect()
// ---------------------------------------------------------------------------

describe("engine.retryEffect(): runs a failed effect again", () => {
  async function failedEffect(): Promise<{ runId: string; effectId: string }> {
    const runId = await inCode();
    const [effect] = store.listEffects(runId);
    store.database
      .query(
        "UPDATE fast_flow_effects SET status = 'failed', attempts = 9, last_error = 'down', first_attempt_at = 1 WHERE id = ?",
      )
      .run(effect?.id ?? "");
    return { runId, effectId: effect?.id ?? "" };
  }

  it("by name: queues it now with its tries reset, recorded as $retry, and wakes the runner", async () => {
    const { runId, effectId } = await failedEffect();
    clock += MINUTE;
    commits = [];
    const result = await engine.retryEffect(runId, "sendCode", { actor: "studio" });
    expect(result).toMatchObject({ applied: true, runId, effects: [effectId] });
    expect(store.getEffect(effectId)).toMatchObject({
      status: "queued",
      attempts: 0,
      nextAt: clock,
      firstAttemptAt: null,
      leaseUntil: null,
    });
    const last = store.listEvents(runId).at(-1);
    expect(last).toMatchObject({ name: "$retry", actor: "studio" });
    expect(last?.input).toEqual({ effect: "sendCode", ids: [effectId] });
    expect(commits.at(-1)?.effects.map((e) => e.id)).toEqual([effectId]);
  });

  it("by id, and the runner then runs it", async () => {
    const { runId, effectId } = await failedEffect();
    const runner = createFlowRunner({ store, now: () => clock });
    await runner.engine.retryEffect(runId, effectId, { actor: "cli" });
    await runner.tick();
    await runner.settle();
    expect(store.getEffect(effectId)).toMatchObject({ status: "done", attempts: 1 });
    expect(calls).toEqual(["sendCode:ada@x"]);
  });

  it("an effect still backing off after an error is tried now", async () => {
    const runId = await inCode();
    const [effect] = store.listEffects(runId);
    store.database
      .query(
        "UPDATE fast_flow_effects SET attempts = 3, next_at = ?, last_error = 'down' WHERE id = ?",
      )
      .run(clock + 3_600_000, effect?.id ?? "");
    const result = await engine.retryEffect(runId, "sendCode");
    expect(result.applied).toBe(true);
    expect(store.getEffect(effect?.id ?? "")).toMatchObject({ status: "queued", nextAt: clock });
  });

  it("a done, untried or unknown effect is refused, naming what can be retried", async () => {
    const runId = await inCode();
    const untried = await engine.retryEffect(runId, "sendCode");
    expect(untried).toMatchObject({ applied: false, reason: "no-effect" });
    expect(untried.message).toContain("sendCode");
    expect(await engine.retryEffect(runId, "nope")).toMatchObject({ reason: "no-effect" });
    expect(await engine.retryEffect("run_nope", "sendCode")).toMatchObject({ reason: "missing" });
  });

  it("an ended run's failed effect can still be retried", async () => {
    const { runId, effectId } = await failedEffect();
    await engine.cancel(runId);
    expect(await engine.retryEffect(runId, effectId)).toMatchObject({ applied: true });
  });
});

// ---------------------------------------------------------------------------
// advance(): dev only (E2)
// ---------------------------------------------------------------------------

describe("engine.advance(): moves a run's pending timers earlier", () => {
  it("shifts unfired timers and the idle time by the duration, recorded as $advance", async () => {
    const id = await inCode();
    const before = store.listTimers(id).map((t) => t.dueAt);
    const idleAt = store.getRun(id)?.idleAt ?? 0;
    const result = await engine.advance(id, "15m", { actor: "studio" });
    expect(result).toMatchObject({ applied: true, timers: 2 });
    expect(store.listTimers(id).map((t) => t.dueAt)).toEqual(
      before.map((due) => due - 15 * MINUTE),
    );
    expect(store.getRun(id)?.idleAt).toBe(idleAt - 15 * MINUTE);
    const last = store.listEvents(id).at(-1);
    expect(last).toMatchObject({ name: "$advance", actor: "studio" });
    expect(last?.input).toEqual({ by: "15m", ms: 15 * MINUTE, timers: 2 });
  });

  it("the runner then fires what is due", async () => {
    const runner = createFlowRunner({ store, now: () => clock });
    _setFlowEngine(runner.engine);
    const id = await inCode();
    await runner.engine.advance(id, "11m");
    await runner.tick();
    await runner.settle();
    expect(store.getRun(id)?.state).toBe("email");
  });

  it("refused: an ended run, a run with nothing pending, a bad duration", async () => {
    const id = await inCode();
    expect(await engine.advance(id, "0s")).toMatchObject({ applied: false, reason: "invalid" });
    const plain = flow("plain", {
      per: ({ k }: { k: string }) => k,
      initial: "a",
      states: { a: {} },
    });
    const idle = await plain.start({ k: "1" });
    expect(await engine.advance(idle.id, "1h")).toMatchObject({
      applied: false,
      reason: "nothing-due",
    });
    await engine.cancel(id);
    expect(await engine.advance(id, "1h")).toMatchObject({ applied: false, reason: "ended" });
  });

  it("NODE_ENV=production: throws, so a production clock is never moved", async () => {
    const id = await inCode();
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await engine.advance(id, "1h");
      throw new Error("expected a throw");
    } catch (failure) {
      expect(isFlowError(failure)).toBe(true);
      expect((failure as Error).message).toContain("development");
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});

// ---------------------------------------------------------------------------
// The store's reads for Studio and the CLI
// ---------------------------------------------------------------------------

describe("store.searchRuns(): by run id, key or data", () => {
  it("finds runs by id, by key, and by text in their data, newest change first", async () => {
    const definition = signup();
    const a = await definition.start({ email: "ada@example.com" });
    clock += 1;
    const b = await definition.start({ email: "grace@example.com", name: "Grace Hopper" });
    expect(store.searchRuns({ text: a.id }).map((r) => r.id)).toEqual([a.id]);
    expect(store.searchRuns({ text: a.id.slice(0, 8) }).map((r) => r.id)).toContain(a.id);
    expect(store.searchRuns({ text: "grace@example.com" }).map((r) => r.id)).toEqual([b.id]);
    expect(store.searchRuns({ text: "Hopper" }).map((r) => r.id)).toEqual([b.id]);
    expect(store.searchRuns({}).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(store.searchRuns({ text: "100%_" })).toEqual([]);
  });

  it("filters by flow and state, and by live", async () => {
    const id = await inCode();
    await order().start({ id: "o1" });
    expect(store.searchRuns({ flow: "signup" }).map((r) => r.id)).toEqual([id]);
    expect(store.searchRuns({ flow: "signup", state: "email" })).toEqual([]);
    expect(store.searchRuns({ state: "code" }).map((r) => r.id)).toEqual([id]);
    await engine.cancel(id);
    expect(store.searchRuns({ flow: "signup", live: true })).toEqual([]);
  });
});

describe("store.listFailingEffects(): failed and retrying effects", () => {
  it("lists failed effects and queued ones that last threw, with their flow", async () => {
    const id = await inCode();
    expect(store.listFailingEffects({})).toEqual([]);
    const [effect] = store.listEffects(id);
    store.database
      .query("UPDATE fast_flow_effects SET status = 'failed', last_error = 'down' WHERE id = ?")
      .run(effect?.id ?? "");
    expect(store.listFailingEffects({})).toMatchObject([
      { id: effect?.id, flow: "signup", name: "sendCode", status: "failed", lastError: "down" },
    ]);
    expect(store.listFailingEffects({ flow: "order" })).toEqual([]);
  });
});

describe("engine.cancel(): a run already in the flow's own cancelled state", () => {
  it("is refused, and nothing is written", async () => {
    const run = await order().start({ id: "o2" });
    await engine.cancel(run.id);
    const events = store.listEvents(run.id).length;
    const again = await engine.cancel(run.id, { actor: "studio" });
    expect(again).toMatchObject({ applied: false, reason: "cancelled", state: "cancelled" });
    expect(again.message).toContain("already cancelled");
    expect(store.listEvents(run.id)).toHaveLength(events);
    expect(store.listEffects(run.id)).toHaveLength(1);
  });
});

describe("createSqliteFlowStore(): migrate false, for a database it must not change", () => {
  it("a current schema opens; an old one is reported, and neither is altered", () => {
    const db = new Database(":memory:");
    createSqliteFlowStore(db, { ownsDatabase: false });
    expect(flowSchemaProblem(db)).toBeNull();
    const old = new Database(":memory:");
    old.exec("CREATE TABLE fast_flow_runs (id TEXT PRIMARY KEY, flow TEXT)");
    expect(flowSchemaProblem(old)).toContain("fast_flow_runs");
    expect(() => createSqliteFlowStore(old, { migrate: false })).toThrow("schema");
    const columns = old.query("PRAGMA table_info(fast_flow_runs)").all();
    expect(columns).toHaveLength(2);
  });
});
