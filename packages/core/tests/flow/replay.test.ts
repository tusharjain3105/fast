import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";

import { createFlowEngine, createSqliteFlowStore, flow } from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";

let store: FlowStore;
let engine: FlowEngine;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  engine = createFlowEngine({ store, now: () => 1_000_000 });
});

function orderFlow() {
  return flow("order", {
    per: ({ orderId }: { orderId: string }) => orderId,
    initial: "open",
    states: {
      open: { on: { close: "closed", note: "open" } },
      closed: { final: true },
    },
  });
}

const key = { orderId: "o1" };

describe("send(): a repeated event id", () => {
  it("a first send is not a duplicate; its repeat is, with the stored result", async () => {
    const order = orderFlow();
    const first = await engine.send(order, key, "note", undefined, { eventId: "e1" });
    expect(first.duplicate).toBeUndefined();
    const again = await engine.send(order, key, "note", undefined, { eventId: "e1" });
    expect(again).toEqual({ ...first, duplicate: true });
  });

  it("the id that ended run 1, resent while run 2 is live: run 1's result, run 2 unchanged", async () => {
    const order = orderFlow();
    const ended = await engine.send(order, key, "close", undefined, { eventId: "e1" });
    expect(ended).toMatchObject({ applied: true, state: "closed" });
    const second = await engine.start(order, {}, { key });
    expect(second.id).not.toBe(ended.runId);

    const replay = await engine.send(order, key, "close", undefined, { eventId: "e1" });
    expect(replay).toEqual({ ...ended, duplicate: true });
    expect(store.getRun(second.id)).toEqual(second);
    expect(store.listEvents(second.id).map((event) => event.eventId)).toEqual(["$start"]);
  });

  it("after the run ended and no run is live: the stored result", async () => {
    const order = orderFlow();
    const ended = await engine.send(order, key, "close", undefined, { eventId: "e1" });
    expect(await engine.send(order, key, "close", undefined, { eventId: "e1" })).toEqual({
      ...ended,
      duplicate: true,
    });
  });

  it("a new id on the new run applies to it", async () => {
    const order = orderFlow();
    await engine.send(order, key, "close", undefined, { eventId: "e1" });
    const second = await engine.start(order, {}, { key });
    const fresh = await engine.send(order, key, "close", undefined, { eventId: "e2" });
    expect(fresh).toMatchObject({ applied: true, runId: second.id });
    expect(fresh.duplicate).toBeUndefined();
  });

  it("the same id on another key is not a replay", async () => {
    const order = orderFlow();
    await engine.send(order, key, "close", undefined, { eventId: "e1" });
    const other = await engine.send(order, { orderId: "o2" }, "close", undefined, {
      eventId: "e1",
    });
    expect(other).toMatchObject({ applied: true });
    expect(other.duplicate).toBeUndefined();
  });
});
