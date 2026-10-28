import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { objectSchema } from "./helpers";

// PRD-149 task 4: the server API (FR5) and userKey (D3).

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
function orderFlow() {
  return flow("order", {
    data: objectSchema<{ orderId: string; email?: string }>({ required: ["orderId"] }),
    per: ({ orderId }: { orderId: string }) => orderId,
    initial: "checkout",
    effects: { receipt: (_args: { orderId: string }) => undefined },
    states: {
      checkout: {
        on: {
          pay: {
            handle: ({ to, effect, data }) => {
              effect("receipt", { orderId: data.orderId });
              return to("paid");
            },
          },
          cancel: "cancelled",
        },
        after: { "1h": "cancelled" },
      },
      paid: { on: { ship: "shipped" } },
      shipped: { final: true },
      cancelled: { final: true },
    },
  });
}

function onboardingFlow() {
  return flow("onboarding", {
    data: objectSchema<{ userId: string }>({ required: ["userId"] }),
    per: "user",
    userKey: "userId",
    initial: "welcome",
    on: { finished: "done" },
    states: { welcome: { after: { "1h": "nudge" } }, nudge: {}, done: { final: true } },
  });
}

// ---------------------------------------------------------------------------
// Task 4: start, send, get
// ---------------------------------------------------------------------------

describe("flow.send(): the server API", () => {
  it("by per key and by { id }: returns { applied, state, reason, runId }", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "1042" });
    const byKey = await order.send({ orderId: "1042" }, "pay", undefined, { eventId: "e1" });
    expect(byKey).toEqual({ applied: true, state: "paid", runId: run.id });
    const byId = await order.send({ id: run.id }, "ship");
    expect(byId).toEqual({ applied: true, state: "shipped", runId: run.id });
    const refused = await order.send({ id: run.id }, "pay");
    expect(refused).toEqual({ applied: false, state: "shipped", reason: "ended", runId: run.id });
  });

  it("a refused event does not throw", async () => {
    const order = orderFlow();
    await order.start({ orderId: "1" });
    const result = await order.send({ orderId: "1" }, "ship");
    expect(result).toMatchObject({ applied: false, reason: "not-allowed", state: "checkout" });
  });
});

describe("flow.get(): one run", () => {
  it("state, data, version, timers, effects and history, by key or { id }", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "7", email: "a@b.c" }, { actor: "admin" });
    await order.send({ orderId: "7" }, "pay", { card: "visa" }, { eventId: "e1" });
    const byKey = await order.get({ orderId: "7" });
    const byId = await order.get({ id: run.id });
    expect(byId).toEqual(byKey);
    if (byKey === null || byKey.erased) throw new Error("expected a run");
    expect(byKey.state).toBe("paid");
    expect(byKey.data).toEqual({ orderId: "7", email: "a@b.c" });
    expect(byKey.version).toBe("unversioned");
    expect(byKey.timers).toEqual([]);
    expect(byKey.effects.map((effect) => [effect.name, effect.args, effect.status])).toEqual([
      ["receipt", { orderId: "7" }, "queued"],
    ]);
    expect(byKey.history.map((entry) => [entry.name, entry.input, entry.actor])).toEqual([
      ["$start", null, "admin"],
      ["pay", { card: "visa" }, null],
    ]);
  });

  it("lists pending timers with their due time", async () => {
    const order = orderFlow();
    await order.start({ orderId: "8" });
    const details = await order.get({ orderId: "8" });
    if (details === null || details.erased) throw new Error("expected a run");
    expect(details.timers).toHaveLength(1);
    expect(details.timers[0]).toMatchObject({
      dueAt: clock + 60 * MINUTE,
      target: { state: "cancelled" },
    });
  });

  it("no run: null, and nothing is created", async () => {
    const order = orderFlow();
    expect(await order.get({ orderId: "none" })).toBeNull();
    expect(await order.list()).toEqual([]);
  });

  it("an ended run: not found by key, found by { id }", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "9" });
    await order.send({ id: run.id }, "cancel");
    expect(await order.get({ orderId: "9" })).toBeNull();
    expect(await order.get({ id: run.id })).toMatchObject({ state: "cancelled", erased: false });
  });
});

// ---------------------------------------------------------------------------
// Task 4: list
// ---------------------------------------------------------------------------

describe("flow.list(): queries", () => {
  async function seed(): Promise<ReturnType<typeof orderFlow>> {
    const order = orderFlow();
    for (const id of ["a", "b", "c", "d"]) {
      await order.start({ orderId: id });
      clock += MINUTE;
    }
    await order.send({ orderId: "b" }, "pay");
    clock += MINUTE;
    await order.send({ orderId: "c" }, "cancel");
    clock += MINUTE;
    await order.send({ orderId: "a" }, "pay");
    return order;
  }

  it("newest first by default", async () => {
    const order = await seed();
    const runs = await order.list();
    expect(runs.map((run) => run.key)).toEqual(["d", "c", "b", "a"]);
  });

  it("filters by one state or several", async () => {
    const order = await seed();
    expect((await order.list({ state: "paid" })).map((run) => run.key)).toEqual(["b", "a"]);
    const some = await order.list({ state: ["checkout", "cancelled"], order: "oldest" });
    expect(some.map((run) => run.key)).toEqual(["c", "d"]);
  });

  it("order: oldest, and updated (last step first)", async () => {
    const order = await seed();
    expect((await order.list({ order: "oldest" })).map((run) => run.key)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect((await order.list({ order: "updated" })).map((run) => run.key)).toEqual([
      "a",
      "c",
      "b",
      "d",
    ]);
  });

  it("limit and offset page through the runs", async () => {
    const order = await seed();
    expect((await order.list({ limit: 2 })).map((run) => run.key)).toEqual(["d", "c"]);
    expect((await order.list({ limit: 2, offset: 2 })).map((run) => run.key)).toEqual(["b", "a"]);
  });

  it("live: true or false splits running and ended runs", async () => {
    const order = await seed();
    expect((await order.list({ live: false })).map((run) => run.key)).toEqual(["c"]);
    expect((await order.list({ live: true })).map((run) => run.key)).toEqual(["d", "b", "a"]);
  });

  it("only the flow's own runs", async () => {
    const order = await seed();
    const onboarding = onboardingFlow();
    await onboarding.start({ userId: "u1" });
    expect(await order.list()).toHaveLength(4);
    expect(await onboarding.list()).toHaveLength(1);
  });

  it("uses the (flow, state) index", () => {
    const plan = store.database
      .query(
        "EXPLAIN QUERY PLAN SELECT * FROM fast_flow_runs WHERE flow = ? AND erased_at IS NULL AND state IN (?) ORDER BY created_at DESC LIMIT 10",
      )
      .all("order", "paid") as { detail: string }[];
    expect(plan.map((row) => row.detail).join(" ")).toContain("fast_flow_runs_state");
  });
});

// ---------------------------------------------------------------------------
// Task 4: erase
// ---------------------------------------------------------------------------

describe("flow.erase(): data removal", () => {
  it("deletes data, key, event inputs, timers and effects; keeps a stub", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "1", email: "ada@example.com" });
    await order.send({ id: run.id }, "pay", { card: "4242" });
    clock += MINUTE;
    const erased = await order.erase({ id: run.id });
    expect(erased).toEqual([{ erased: true, id: run.id, flow: "order", erasedAt: clock }]);

    expect(await order.get({ id: run.id })).toEqual(erased[0]);
    const row = store.getRun(run.id);
    expect(row?.data).toEqual({});
    expect(row?.key).not.toBe("1");
    expect(row?.endedAt).toBe(clock);
    expect(store.listEvents(run.id)).toEqual([]);
    expect(store.listTimers(run.id)).toEqual([]);
    expect(store.listEffects(run.id)).toEqual([]);
    const dump = JSON.stringify(store.database.query("SELECT * FROM fast_flow_runs").all());
    expect(dump).not.toContain("ada@example.com");
  });

  it("by key: every run the key has had, live or ended", async () => {
    const order = orderFlow();
    const first = await order.start({ orderId: "5" });
    await order.send({ id: first.id }, "cancel");
    const second = await order.start({ orderId: "5" });
    const erased = await order.erase({ orderId: "5" });
    expect(erased.map((stub) => stub.id).sort()).toEqual([first.id, second.id].sort());
    expect(await order.get({ orderId: "5" })).toBeNull();
    expect(await order.list()).toEqual([]);
  });

  it("an erased run takes no more events, and the key starts fresh", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "6" });
    await order.erase({ orderId: "6" });
    expect(await order.send({ id: run.id }, "pay")).toMatchObject({
      applied: false,
      reason: "ended",
    });
    const next = await order.start({ orderId: "6" });
    expect(next.id).not.toBe(run.id);
  });

  it("twice: the same stub, unchanged", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "7" });
    const once = await order.erase({ id: run.id });
    clock += MINUTE;
    expect(await order.erase({ id: run.id })).toEqual(once);
  });

  it("nothing to erase: an empty list", async () => {
    const order = orderFlow();
    expect(await order.erase({ orderId: "none" })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 4: userKey (D3)
// ---------------------------------------------------------------------------

describe("userKey: per user flows started from server code", () => {
  it("start({ userId }) keys the run by that field; send, get and erase take { user }", async () => {
    const onboarding = onboardingFlow();
    const run = await onboarding.start({ userId: "u1" });
    expect(run.key).toBe("u1");
    expect((await onboarding.start({ userId: "u1" })).id).toBe(run.id);
    expect(await onboarding.get({ user: "u1" })).toMatchObject({ id: run.id, state: "welcome" });
    expect(await onboarding.send({ user: "u1" }, "finished")).toMatchObject({
      applied: true,
      state: "done",
    });
    expect(await onboarding.erase({ user: "u1" })).toHaveLength(1);
  });

  it("an explicit key still wins", async () => {
    const onboarding = onboardingFlow();
    const run = await onboarding.start({ userId: "u1" }, { key: { user: "other" } });
    expect(run.key).toBe("other");
  });

  it("data without the field: rejects naming it", async () => {
    const loose = flow("loose", {
      per: "user",
      userKey: "userId",
      initial: "a",
      states: { a: {} },
    });
    const failure = await rejection(loose.start({}));
    expect(failure.code).toBe("FLOW_KEY");
    expect(failure.message).toContain("data.userId");
  });

  it("without userKey: per user needs the key passed", async () => {
    const plain = flow("plain", {
      data: objectSchema<{ userId: string }>({ required: ["userId"] }),
      per: "user",
      initial: "a",
      states: { a: {} },
    });
    const failure = await rejection(plain.start({ userId: "u1" }));
    expect(failure.code).toBe("FLOW_KEY");
  });

  it("userKey with a per other than user: a definition error", () => {
    for (const per of ["visitor", ({ id }: { id: string }) => id] as const) {
      expect(() =>
        flow(`bad-${typeof per}`, { per, userKey: "userId", initial: "a", states: { a: {} } }),
      ).toThrow(/userKey needs per: "user"/);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4: start() of another flow inside a step
// ---------------------------------------------------------------------------

describe("start() inside a handler or enter", () => {
  function loginFlow(options: { refuse?: boolean; throwInWrite?: boolean } = {}) {
    const onboarding = onboardingFlow();
    const login = flow("login", {
      data: objectSchema<{ accountId: string }>({ defaults: { accountId: "ada" } }),
      initial: "otp",
      states: {
        otp: {
          on: {
            verify: {
              handle: async ({ to, start, ignore, db }) => {
                await start(onboarding, { userId: "ada" });
                if (options.throwInWrite === true) {
                  db.write(() => {
                    throw new Error("write failed");
                  });
                }
                return options.refuse === true ? ignore() : to("done");
              },
            },
          },
        },
        done: {
          final: true,
          enter: async ({ data, start }) => {
            await start(onboarding, { userId: `${data.accountId}-from-enter` });
          },
        },
      },
    });
    return { login, onboarding };
  }

  it("queued in the step and committed with it", async () => {
    const { login, onboarding } = loginFlow();
    await login.start({}, { key: { visitor: "v1" } });
    const result = await login.send({ visitor: "v1" }, "verify");
    expect(result).toMatchObject({ applied: true, state: "done" });
    const runs = await onboarding.list({ order: "oldest" });
    expect(runs.map((run) => [run.key, run.state])).toEqual([
      ["ada", "welcome"],
      ["ada-from-enter", "welcome"],
    ]);
    // The started run is a full start: its timers are set.
    expect(store.listTimers(runs[0].id)).toHaveLength(1);
  });

  it("idempotent: a key with a live run gets no second run", async () => {
    const { login, onboarding } = loginFlow();
    const existing = await onboarding.start({ userId: "ada" });
    await login.start({}, { key: { visitor: "v1" } });
    await login.send({ visitor: "v1" }, "verify");
    await login.start({}, { key: { visitor: "v2" } });
    await login.send({ visitor: "v2" }, "verify");
    const ada = await onboarding.list({ state: "welcome" });
    expect(ada.filter((run) => run.key === "ada").map((run) => run.id)).toEqual([existing.id]);
  });

  it("a refused step starts nothing", async () => {
    const { login, onboarding } = loginFlow({ refuse: true });
    await login.start({}, { key: { visitor: "v1" } });
    expect(await login.send({ visitor: "v1" }, "verify")).toMatchObject({ reason: "ignored" });
    expect(await onboarding.list()).toEqual([]);
  });

  it("a step that rolls back rolls the started run back with it", async () => {
    const { login, onboarding } = loginFlow({ throwInWrite: true });
    await login.start({}, { key: { visitor: "v1" } });
    let threw = false;
    try {
      await login.send({ visitor: "v1" }, "verify");
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(await onboarding.list()).toEqual([]);
  });

  it("start() called after the step finished throws", async () => {
    const onboarding = onboardingFlow();
    let late: (() => Promise<void>) | null = null;
    const login = flow("late", {
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              handle: ({ to, start }) => {
                late = () => start(onboarding, { userId: "x" });
                return to("a");
              },
            },
          },
        },
      },
    });
    await login.send({ visitor: "v1" }, "go");
    const call = late as (() => Promise<void>) | null;
    if (call === null) throw new Error("expected the handler to run");
    const failure = await rejection(call());
    expect(failure.code).toBe("FLOW_HANDLER");
  });

  it("start() of something that is not a flow: FLOW_HANDLER", async () => {
    const bad = flow("bad", {
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              handle: async ({ to, start }) => {
                await start({} as never, {});
                return to("a");
              },
            },
          },
        },
      },
    });
    const failure = await rejection(bad.send({ visitor: "v1" }, "go"));
    expect(failure.code).toBe("FLOW_HANDLER");
  });

  it("an enter that starts another flow on start(): both commit together", async () => {
    const onboarding = onboardingFlow();
    const signup = flow("signup", {
      initial: "welcome",
      states: {
        welcome: { enter: ({ start }) => start(onboarding, { userId: "new" }) },
      },
    });
    await signup.start({}, { key: { visitor: "v1" } });
    expect((await onboarding.get({ user: "new" }))?.erased).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: list() refuses bad queries
// ---------------------------------------------------------------------------

describe("flow.list(): bad input", () => {
  it("an unknown order, a NaN or negative limit or offset: FLOW_QUERY naming it", async () => {
    const order = orderFlow();
    await order.start({ orderId: "1" });
    const bad: unknown[] = [
      { order: "constructor" },
      { order: "toString" },
      { limit: Number.NaN },
      { limit: -1 },
      { limit: Infinity },
      { offset: Number.NaN },
      { offset: 1.5 },
      { state: 3 },
    ];
    for (const query of bad) {
      const failure = await rejection(order.list(query as never));
      expect(failure.code).toBe("FLOW_QUERY");
    }
    expect((await rejection(order.list({ order: "constructor" as never }))).message).toContain(
      '"constructor"',
    );
  });

  it("limit above 1000 is capped, 0 returns nothing", async () => {
    const order = orderFlow();
    await order.start({ orderId: "1" });
    expect(await order.list({ limit: 5000 })).toHaveLength(1);
    expect(await order.list({ limit: 0 })).toEqual([]);
  });
});
