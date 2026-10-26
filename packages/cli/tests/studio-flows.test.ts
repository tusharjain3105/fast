import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  describeFlow,
  flow,
  type FlowEngine,
  type FlowStore,
} from "../../core/src/flow";
import { _resetFlowRegistry, listFlows } from "../../core/src/flow/registry";
import { createStudioHandler } from "../src/studio";
import { createStudioFlows, type StudioFlowsProvider } from "../src/studio/flows";
import { layoutFlowGraph } from "../src/studio/ui/flow-graph";

let store: FlowStore;
let engine: FlowEngine;
let clock: number;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
});

afterEach(() => _setFlowEngine(null));

function signup() {
  return flow("signup", {
    per: ({ email }: { email: string }) => email,
    initial: "email",
    effects: { sendCode: () => undefined, nudge: () => undefined },
    states: {
      email: { on: { submit: { handle: ({ to }) => to("code") } } },
      code: {
        on: { verify: "done", back: "email" },
        after: { "10m": "email", "1h": { effect: "nudge" } },
      },
      done: { final: true },
    },
  });
}

function provider(): StudioFlowsProvider {
  return createStudioFlows({ engine: () => engine, flows: listFlows });
}

async function getJson(handler: ReturnType<typeof createStudioHandler>, path: string) {
  const res = (await handler(new Request(`http://localhost:3000/__studio${path}`))) as Response;
  return { status: res.status, body: res.status === 200 ? await res.json() : null };
}

// ---------------------------------------------------------------------------
// Task 1: the Flows panel is there only when the app has flows
// ---------------------------------------------------------------------------

describe("Studio Flows: the off switch", () => {
  it("no flows: the shell offers no Flows view and /api/flows is not found", async () => {
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const shell = await (
      (await handler(new Request("http://localhost:3000/__studio"))) as Response
    ).text();
    expect(shell).not.toContain('data-views="flows');
    expect((await getJson(handler, "/api/flows")).status).toBe(404);
  });

  it("with a flow: the shell lists the Flows view", async () => {
    signup();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const shell = await (
      (await handler(new Request("http://localhost:3000/__studio"))) as Response
    ).text();
    expect(shell).toContain('data-views="flows"');
  });

  it("no provider at all (Studio without the flow runtime): no Flows view", async () => {
    signup();
    const handler = createStudioHandler({ enabled: true });
    const shell = await (
      (await handler(new Request("http://localhost:3000/__studio"))) as Response
    ).text();
    expect(shell).toContain('data-views=""');
    expect((await getJson(handler, "/api/flows")).status).toBe(404);
  });
});

describe("Studio Flows: GET /api/flows", () => {
  it("each flow's graph and how many live runs sit in each state", async () => {
    const definition = signup();
    await definition.start({ email: "a@x" });
    await definition.start({ email: "b@x" });
    const third = await definition.start({ email: "c@x" });
    await definition.send({ id: third.id }, "submit");
    const ended = await definition.start({ email: "d@x" });
    await definition.send({ id: ended.id }, "submit");
    await definition.send({ id: ended.id }, "verify");

    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { status, body } = await getJson(handler, "/api/flows");
    expect(status).toBe(200);
    expect(body.flows).toHaveLength(1);
    const overview = body.flows[0];
    expect(overview.name).toBe("signup");
    expect(overview.graph).toEqual(JSON.parse(JSON.stringify(describeFlow(definition))));
    expect(overview.counts).toEqual({ email: 2, code: 1 });
    expect(overview.live).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the drawing
// ---------------------------------------------------------------------------

describe("layoutFlowGraph(): states in declaration order, moves as arcs", () => {
  it("a box per state, left to right, with its live count", () => {
    const layout = layoutFlowGraph(describeFlow(signup()), { email: 2, code: 1 });
    expect(layout.boxes.map((box) => box.name)).toEqual(["email", "code", "done", "cancelled"]);
    const xs = layout.boxes.map((box) => box.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(layout.boxes.map((box) => box.count)).toEqual([2, 1, 0, 0]);
    expect(layout.boxes[0]).toMatchObject({ initial: true, final: false });
    expect(layout.boxes[3]).toMatchObject({ builtIn: true, final: true });
  });

  it("forward moves arc above, backward ones below; timers are dashed", () => {
    const layout = layoutFlowGraph(describeFlow(signup()), {});
    const verify = layout.arcs.find((arc) => arc.label === "verify");
    const back = layout.arcs.find((arc) => arc.label === "back");
    const timer = layout.arcs.find((arc) => arc.label === "after 10m");
    expect(verify).toMatchObject({ from: "code", to: "done", above: true, dashed: false });
    expect(back).toMatchObject({ from: "code", to: "email", above: false, dashed: false });
    expect(timer).toMatchObject({ above: false, dashed: true });
    // Two arcs between the same states never sit on the same curve.
    expect(back?.d).not.toBe(timer?.d);
  });

  it("what has no arc is written in the box: handler events and effect-only timers", () => {
    const layout = layoutFlowGraph(describeFlow(signup()), {});
    expect(layout.boxes[0].lines).toContain("submit: decided in code");
    expect(layout.boxes[1].lines).toContain("after 1h: nudge()");
  });

  it("the drawing covers every box and arc label", () => {
    const layout = layoutFlowGraph(describeFlow(signup()), {});
    for (const box of layout.boxes) {
      expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
      expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
    }
    for (const arc of layout.arcs) {
      expect(arc.labelY).toBeGreaterThan(0);
      expect(arc.labelY).toBeLessThan(layout.height);
    }
  });
});
