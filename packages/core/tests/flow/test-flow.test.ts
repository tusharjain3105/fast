import { beforeEach, describe, expect, it } from "bun:test";

import { _setFlowEngine, defaultFlowEngine, flow } from "../../src/flow";
import { _resetFlowRegistry, listFlows } from "../../src/flow/registry";
import { testFlow } from "../../src/testing";
import { isNumber, shape } from "./helpers";

beforeEach(() => _resetFlowRegistry());

function counter(calls: string[] = []) {
  return flow("counter", {
    data: shape<{ count: number }>({ count: isNumber }, { count: 0 }),
    initial: "idle",
    effects: {
      bump: ({ count }: { count: number }): void => {
        calls.push(`bump:${count}`);
      },
      tick: (): void => {
        calls.push("tick");
      },
    },
    states: {
      idle: {
        on: {
          add: { handle: ({ data, to }) => to("counting", { count: data.count + 1 }) },
        },
      },
      counting: {
        enter: ({ data, effect }) => effect("bump", { count: data.count }),
        after: { "1m": { effect: "tick" }, "5m": "idle" },
        on: { add: { handle: ({ data, to }) => to("counting", { count: data.count + 1 }) } },
      },
    },
  });
}

describe("testFlow(): the harness", () => {
  it("before any event: the initial state, no run, no effects", () => {
    const t = testFlow(counter());
    expect(t.state).toBe("idle");
    expect(t.history).toEqual([]);
    expect(t.effects.names()).toEqual([]);
    expect(() => t.run).toThrow(/no run yet/);
  });

  it("send: the result, state, data, run id and history", async () => {
    const t = testFlow(counter());
    const result = await t.send("add");
    expect(result).toMatchObject({ applied: true, state: "counting" });
    expect(t.run.id).toBe(result.runId ?? "");
    expect(t.data).toEqual({ count: 1 });
    expect(t.history.map((entry) => entry.name)).toEqual(["$start", "add"]);
  });

  it("record (default): effects are recorded with name and args, not called", async () => {
    const calls: string[] = [];
    const t = testFlow(counter(calls));
    await t.send("add");
    await t.send("add");
    expect(calls).toEqual([]);
    expect(t.effects.calls().map((call) => [call.name, call.args])).toEqual([
      ["bump", { count: 1 }],
      ["bump", { count: 2 }],
    ]);
    expect(await t.effects.run("bump")).toHaveLength(2);
    expect(calls).toEqual(["bump:1", "bump:2"]);
    // Each recorded call runs once through run().
    expect(await t.effects.run("bump")).toEqual([]);
  });

  it("effects.run() of a name never recorded throws", async () => {
    const t = testFlow(counter());
    await expect(t.effects.run("tick")).rejects.toThrow(/no recorded effect "tick"/);
  });

  it("run: effects are called after the step commits", async () => {
    const calls: string[] = [];
    const t = testFlow(counter(calls), { effects: "run" });
    await t.send("add");
    expect(calls).toEqual(["bump:1"]);
    expect(t.effects.names()).toEqual(["bump"]);
  });

  it("advance: due timers fire in order on the fake clock", async () => {
    const calls: string[] = [];
    const t = testFlow(counter(calls), { effects: "run", now: 5_000 });
    expect(t.now).toBe(5_000);
    await t.send("add");
    await t.advance("30s");
    expect(calls).toEqual(["bump:1"]);
    await t.advance("10m");
    expect(calls).toEqual(["bump:1", "tick"]);
    expect(t.state).toBe("idle");
    expect(t.now).toBe(5_000 + 30_000 + 600_000);
    const timers = t.history.filter((entry) => Object.is(entry.name, "$timer"));
    expect(timers.map((entry) => entry.at)).toEqual([5_000 + 60_000, 5_000 + 300_000]);
  });

  it("advance takes milliseconds as well as a duration", async () => {
    const t = testFlow(counter());
    await t.send("add");
    await t.advance(300_000);
    expect(t.state).toBe("idle");
    expect(() => t.advance("soon" as "1m")).toThrow(/not a duration/);
  });

  it("a timer step that throws fails advance() with its message", async () => {
    const broken = flow("broken", {
      initial: "a",
      states: {
        a: { after: { "1m": "b" } },
        b: {
          enter: () => {
            throw new Error("enter broke");
          },
        },
      },
    });
    const t = testFlow(broken);
    await t.start();
    await expect(t.advance("1m")).rejects.toThrow(/enter broke/);
  });

  it("a per function flow needs a key or data", () => {
    const order = flow("order", {
      per: ({ orderId }: { orderId: string }) => orderId,
      initial: "a",
      states: { a: {} },
    });
    expect(() => testFlow(order)).toThrow(/pass key/);
    expect(testFlow(order, { key: { orderId: "o1" } }).key).toEqual({ orderId: "o1" });
  });

  it("leaves the default engine and the registry alone, and works after a registry reset", async () => {
    const before = defaultFlowEngine();
    const definition = counter();
    _resetFlowRegistry();
    const t = testFlow(definition);
    await t.send("add");
    await t.advance("5m");
    expect(t.state).toBe("idle");
    expect(defaultFlowEngine()).toBe(before);
    expect(listFlows()).toEqual([]);
    _setFlowEngine(null);
  });

  it("two harnesses do not share runs", async () => {
    const definition = counter();
    const a = testFlow(definition);
    const b = testFlow(definition);
    await a.send("add");
    expect(b.state).toBe("idle");
    expect(await b.server.list()).toEqual([]);
  });

  // Asserted on the store itself: a listing of the working directory races other test files.
  it("writes nothing to disk: the store is in memory", async () => {
    const t = testFlow(counter());
    await t.send("add");
    await t.advance("10m");
    expect(t.database.filename).toBe(":memory:");
    t.close();
  });
});
