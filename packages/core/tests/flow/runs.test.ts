import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  ignore,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { currentVersion } from "../../src/flow/version";
import { objectSchema } from "./helpers";

const MINUTE = 60_000;

let store: FlowStore;
let clock: number;
let engine: FlowEngine;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
});

afterEach(() => _setFlowEngine(null));

async function rejection(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (failure) {
    expect(isFlowError(failure)).toBe(true);
    return failure as { code: string; message: string };
  }
  throw new Error("expected a rejection");
}

// Return types are inferred on purpose: they carry each flow's state and data types.
function loginFlow() {
  return flow("login", {
    data: objectSchema<{ attempts: number; accountId?: string }>({ defaults: { attempts: 0 } }),
    idle: "30m",
    initial: "identify",
    on: { reset: "identify" },
    states: {
      identify: {
        on: { submit: { handle: ({ to }) => to("otp") }, noise: ignore },
        after: { "10m": "identify" },
      },
      otp: { on: { verify: "done" } },
      done: { final: true },
    },
  });
}

function orderFlow() {
  return flow("order", {
    data: objectSchema<{ orderId: string; total: number }>({ required: ["orderId", "total"] }),
    per: ({ orderId }: { orderId: string }) => orderId,
    initial: "checkout",
    states: { checkout: { on: { pay: "paid" } }, paid: { final: true } },
  });
}

function onboardingFlow() {
  return flow("onboarding", {
    data: objectSchema<{ userId: string }>({ required: ["userId"] }),
    per: "user",
    initial: "welcome",
    states: { welcome: {} },
  });
}

// ---------------------------------------------------------------------------
// Task 1: start() creates runs
// ---------------------------------------------------------------------------

describe("flow.start(): run creation", () => {
  it("creates a run in the initial state with schema defaults and an opaque id", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    expect(run.id).toMatch(/^run_[0-9A-Za-z]{22}$/);
    expect(run).toMatchObject({
      flow: "login",
      key: "v1",
      state: "identify",
      data: { attempts: 0 },
      rev: 1,
      version: currentVersion(login),
      createdAt: clock,
      updatedAt: clock,
      idleAt: clock + 30 * MINUTE,
      endedAt: null,
    });
    expect(store.getRun(run.id)).toEqual(run);
  });

  it("records the start in the run's history", async () => {
    const run = await loginFlow().start({}, { key: { visitor: "v1" }, actor: "admin" });
    expect(store.listEvents(run.id)).toEqual([
      {
        runId: run.id,
        eventId: "$start",
        name: "$start",
        input: null,
        result: { applied: true, state: "identify", runId: run.id },
        actor: "admin",
        sender: "server",
        at: clock,
      },
    ]);
  });

  it("a key with a live run: returns that run and creates nothing", async () => {
    const login = loginFlow();
    const first = await login.start({}, { key: { visitor: "v1" } });
    const second = await login.start({ attempts: 3 }, { key: { visitor: "v1" } });
    expect(second).toEqual(first);
  });

  it("a key whose run ended: starts a new run", async () => {
    const login = loginFlow();
    const first = await login.start({}, { key: { visitor: "v1" } });
    store.updateRun({ ...first, state: "done", rev: 2, endedAt: clock }, 1);
    const second = await login.start({}, { key: { visitor: "v1" } });
    expect(second.id).not.toBe(first.id);
    expect(second.state).toBe("identify");
  });

  it("different keys get different runs", async () => {
    const login = loginFlow();
    const a = await login.start({}, { key: { visitor: "v1" } });
    const b = await login.start({}, { key: { visitor: "v2" } });
    expect(a.id).not.toBe(b.id);
  });

  it("data that fails the schema: rejects with its issues and saves nothing", async () => {
    const order = orderFlow();
    const failure = await rejection(order.start({ orderId: "1042" } as never));
    expect(failure.code).toBe("FLOW_DATA");
    expect(failure.message).toContain('flow "order"');
    expect(failure.message).toContain("total is required");
    expect(store.findLiveRun("order", "1042")).toBeNull();
  });

  it("a flow without a data schema keeps the input as data", async () => {
    const plain = flow("plain", { initial: "a", states: { a: {} } });
    const run = await plain.start({ note: "hi" }, { key: { visitor: "v1" } });
    expect(run.data).toEqual({ note: "hi" });
  });
});

// ---------------------------------------------------------------------------
// Task 1: per keys and run ids
// ---------------------------------------------------------------------------

describe("per: run keys", () => {
  it("per function: the key comes from the start input", async () => {
    const run = await orderFlow().start({ orderId: "1042", total: 10 });
    expect(run.key).toBe("1042");
  });

  it("per function: an explicit key wins", async () => {
    const run = await orderFlow().start(
      { orderId: "1042", total: 10 },
      { key: { orderId: "other" } },
    );
    expect(run.key).toBe("other");
  });

  it("per user: the key is { user }", async () => {
    const run = await onboardingFlow().start({ userId: "u1" }, { key: { user: "u1" } });
    expect(run.key).toBe("u1");
  });

  it("per user or visitor without a key: rejects naming the shape", async () => {
    const failure = await rejection(onboardingFlow().start({ userId: "u1" }));
    expect(failure.code).toBe("FLOW_KEY");
    expect(failure.message).toContain('flow "onboarding"');
    expect(failure.message).toContain("{ user: string }");
  });

  it("a key of the wrong shape: rejects", async () => {
    const failure = await rejection(
      onboardingFlow().start({ userId: "u1" }, { key: { visitor: "v1" } as never }),
    );
    expect(failure.code).toBe("FLOW_KEY");
  });

  it("a per function that returns no string: rejects", async () => {
    const broken = flow("broken", {
      per: () => "",
      initial: "a",
      states: { a: {} },
    });
    expect((await rejection(broken.start({}))).code).toBe("FLOW_KEY");
  });

  it("find(): by key and by { id }, the same run", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "1042", total: 10 });
    expect((await engine.find(order, { orderId: "1042" }))?.id).toBe(run.id);
    expect((await engine.find(order, { id: run.id }))?.id).toBe(run.id);
  });

  it("find(): an { id } that is not a run id is a per key", async () => {
    const byId = flow("by-id", {
      per: ({ id }: { id: string }) => id,
      initial: "a",
      states: { a: {} },
    });
    const run = await byId.start({ id: "1042" });
    expect((await engine.find(byId, { id: "1042" }))?.id).toBe(run.id);
  });

  it("find(): an { id } of another flow's run is not found", async () => {
    const run = await orderFlow().start({ orderId: "1042", total: 10 });
    expect(await engine.find(loginFlow(), { id: run.id })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 1: a read never creates; a first event can
// ---------------------------------------------------------------------------

describe("runs: created by start() or a first event, never by a read", () => {
  it("find(): an unknown key returns null and creates nothing", async () => {
    const login = loginFlow();
    expect(await engine.find(login, { visitor: "v1" })).toBeNull();
    expect(store.findLiveRun("login", "v1")).toBeNull();
  });

  it("draftForEvent(): an event the initial state accepts drafts an unsaved run", async () => {
    const login = loginFlow();
    const draft = await engine.draftForEvent(login, { visitor: "v1" }, "submit");
    expect(draft.kind).toBe("new");
    if (draft.kind !== "new") return;
    expect(draft.run).toMatchObject({
      flow: "login",
      key: "v1",
      state: "identify",
      data: { attempts: 0 },
      rev: 0,
      version: currentVersion(login),
    });
    expect(draft.run.id).toMatch(/^run_[0-9A-Za-z]{22}$/);
    expect(await engine.find(login, { visitor: "v1" })).toBeNull();

    // The step (task 2) inserts the draft inside its own transaction.
    expect(store.insertRun({ ...draft.run, rev: 1 })).toBe(true);
    expect((await engine.find(login, { visitor: "v1" }))?.id).toBe(draft.run.id);
  });

  it("draftForEvent(): a flow-level event also creates", async () => {
    const draft = await engine.draftForEvent(loginFlow(), { visitor: "v1" }, "reset");
    expect(draft.kind).toBe("new");
  });

  it("draftForEvent(): an event the initial state does not accept, or ignores, creates nothing", async () => {
    const login = loginFlow();
    expect(await engine.draftForEvent(login, { visitor: "v1" }, "verify")).toEqual({
      kind: "missing",
    });
    expect(await engine.draftForEvent(login, { visitor: "v1" }, "noise")).toEqual({
      kind: "missing",
    });
  });

  it("draftForEvent(): an unknown { id } creates nothing", async () => {
    expect(
      await engine.draftForEvent(loginFlow(), { id: "run_aaaaaaaaaaaaaaaaaaaaaa" }, "submit"),
    ).toEqual({ kind: "missing" });
  });

  it("draftForEvent(): an existing run is returned as found", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    expect(await engine.draftForEvent(login, { visitor: "v1" }, "verify")).toEqual({
      kind: "found",
      run,
    });
    expect(await engine.draftForEvent(login, { id: run.id }, "verify")).toEqual({
      kind: "found",
      run,
    });
  });

  it("draftForEvent(): data the schema needs and an event cannot give rejects", async () => {
    const failure = await rejection(engine.draftForEvent(orderFlow(), { orderId: "1" }, "pay"));
    expect(failure.code).toBe("FLOW_DATA");
  });
});

// ---------------------------------------------------------------------------
// Task 1: idle moves an untouched run to expired
// ---------------------------------------------------------------------------

describe("idle: the built-in expired state", () => {
  it("expireIdle(): moves untouched runs to expired, ends them and cancels timers", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    store.insertTimer({
      id: "tmr_1",
      runId: run.id,
      stateEntry: 1,
      dueAt: clock + 10 * MINUTE,
      target: { state: "identify" },
      leaseUntil: null,
      firedAt: null,
      attempts: 0,
      firstAttemptAt: null,
      lastError: null,
      failedAt: null,
    });

    clock += 29 * MINUTE;
    expect(await engine.expireIdle()).toBe(0);
    clock += 1 * MINUTE;
    expect(await engine.expireIdle()).toBe(1);

    expect(store.getRun(run.id)).toMatchObject({
      state: "expired",
      rev: 2,
      endedAt: clock,
      idleAt: null,
      updatedAt: clock,
    });
    expect(store.listTimers(run.id)).toEqual([]);
    expect(store.listEvents(run.id).at(-1)).toMatchObject({
      eventId: "$idle:1",
      name: "$idle",
      result: { applied: true, state: "expired", runId: run.id },
      sender: "server",
    });
  });

  it("expireIdle(): idle runs of a flow this process lacks do not starve a defined flow's", async () => {
    const login = loginFlow();
    for (let index = 0; index < 150; index++) {
      store.insertRun({
        id: `run_ghost${String(index).padStart(17, "0")}`,
        flow: "ghost",
        version: "v1",
        key: `ghost-${index}`,
        state: "waiting",
        data: {},
        rev: 1,
        idleAt: clock - 1,
        createdAt: clock - 10,
        updatedAt: clock - 10,
        endedAt: null,
        erasedAt: null,
      });
    }
    const run = await login.start({}, { key: { visitor: "v1" } });
    clock += 30 * MINUTE;
    expect(await engine.expireIdle()).toBe(1);
    expect(store.getRun(run.id)).toMatchObject({ state: "expired" });
  });

  it("a flow without idle never expires", async () => {
    const plain = flow("plain", { initial: "a", states: { a: {} } });
    const run = await plain.start({}, { key: { visitor: "v1" } });
    expect(run.idleAt).toBeNull();
    clock += 365 * 24 * 60 * MINUTE;
    expect(await engine.expireIdle()).toBe(0);
  });

  it("start() on a key whose run went idle: expires it and starts a new run", async () => {
    const login = loginFlow();
    const first = await login.start({}, { key: { visitor: "v1" } });
    clock += 31 * MINUTE;
    const second = await login.start({}, { key: { visitor: "v1" } });
    expect(second.id).not.toBe(first.id);
    expect(store.getRun(first.id)?.state).toBe("expired");
  });

  it("draftForEvent() on a key whose run went idle: expires it and drafts a new run", async () => {
    const login = loginFlow();
    const first = await login.start({}, { key: { visitor: "v1" } });
    clock += 31 * MINUTE;
    const draft = await engine.draftForEvent(login, { visitor: "v1" }, "submit");
    expect(draft.kind).toBe("new");
    expect(store.getRun(first.id)?.state).toBe("expired");
  });
});

// ---------------------------------------------------------------------------
// Task 1: the store is opened on first use, not at definition
// ---------------------------------------------------------------------------

describe("createFlowEngine(): lazy store", () => {
  it("defining a flow does not open the store; the first run does", async () => {
    let opened = 0;
    const lazy = createFlowEngine({
      store: async () => {
        opened += 1;
        return createSqliteFlowStore(new Database(":memory:"));
      },
      now: () => clock,
    });
    _setFlowEngine(lazy);
    const login = loginFlow();
    expect(opened).toBe(0);
    await login.start({}, { key: { visitor: "v1" } });
    await login.start({}, { key: { visitor: "v2" } });
    expect(opened).toBe(1);
  });
});
