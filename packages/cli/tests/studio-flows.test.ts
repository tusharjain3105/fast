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
        enter: ({ effect }) => effect("sendCode"),
        on: {
          verify: "done",
          back: "email",
          check: {
            handle: ({ input, to, fail }) =>
              (input as { code?: string }).code === "1" ? to("done") : fail({ code: "wrong" }),
          },
        },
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

async function postJson(
  handler: ReturnType<typeof createStudioHandler>,
  path: string,
  body: unknown = {},
) {
  const res = (await handler(
    new Request(`http://localhost:3000/__studio${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  )) as Response;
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

// ---------------------------------------------------------------------------
// Task 2: search, a run's timeline and the actions
// ---------------------------------------------------------------------------

describe("Studio Flows: search", () => {
  it("by run id, key or data; by flow and state from the graph", async () => {
    const definition = signup();
    const a = await definition.start({ email: "ada@example.com" });
    clock += 1;
    const b = await definition.start({ email: "grace@example.com" });
    await definition.send({ id: b.id }, "submit");
    const handler = createStudioHandler({ enabled: true, flows: provider() });

    const byKey = await getJson(handler, "/api/flows/runs?q=grace");
    expect(byKey.body.map((r: { id: string }) => r.id)).toEqual([b.id]);
    const byId = await getJson(handler, `/api/flows/runs?q=${a.id}`);
    expect(byId.body).toMatchObject([{ id: a.id, flow: "signup", state: "email" }]);
    const inCode = await getJson(handler, "/api/flows/runs?flow=signup&state=code");
    expect(inCode.body.map((r: { id: string }) => r.id)).toEqual([b.id]);
  });
});

describe("Studio Flows: a run's timeline", () => {
  it("events with masked inputs and the states they moved between, effects, pending timers", async () => {
    const definition = signup();
    const run = await definition.start({ email: "ada@x" });
    await definition.send({ id: run.id }, "submit");
    await definition.send({ id: run.id }, "check", { code: "0", password: "hunter2" });
    const handler = createStudioHandler({ enabled: true, flows: provider() });

    const { status, body } = await getJson(handler, `/api/flows/runs/${run.id}`);
    expect(status).toBe(200);
    expect(body.run).toMatchObject({ id: run.id, state: "code", key: "ada@x" });
    const events = body.entries.filter((e: { kind: string }) => e.kind === "event");
    expect(events.map((e: { name: string }) => e.name)).toEqual(["$start", "submit", "check"]);
    expect(events[1]).toMatchObject({ from: "email", to: "code", applied: true });
    expect(events[2]).toMatchObject({
      from: "code",
      to: "code",
      input: { code: "[masked]", password: "[masked]" },
      errors: { code: "wrong" },
    });
    const effects = body.entries.filter((e: { kind: string }) => e.kind === "effect");
    expect(effects).toMatchObject([{ name: "sendCode", status: "queued", attempts: 0 }]);
    expect(body.timers).toMatchObject([
      { dueAt: clock + 600_000, target: { state: "email" }, status: "pending" },
      { dueAt: clock + 3_600_000, target: { effect: "nudge" }, status: "pending" },
    ]);
    expect(body.accepts).toEqual(["verify", "back", "check"]);
  });

  it("an unknown run: 404", async () => {
    signup();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    expect((await getJson(handler, "/api/flows/runs/run_nope")).status).toBe(404);
  });

  it("a malformed run id: 400 with a JSON error", async () => {
    signup();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const res = (await handler(
      new Request("http://localhost:3000/__studio/api/flows/runs/%E0%A4%A"),
    )) as Response;
    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toContain("run id");
  });

  it("a GET whose provider throws: 500 with a JSON error", async () => {
    signup();
    const failing: StudioFlowsProvider = {
      ...provider(),
      overview: () => Promise.reject(new Error("store gone")),
      search: () => {
        throw new Error("store gone");
      },
    };
    const handler = createStudioHandler({ enabled: true, flows: failing });
    for (const path of ["/api/flows", "/api/flows/runs?q=a"]) {
      const res = (await handler(new Request(`http://localhost:3000/__studio${path}`))) as Response;
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "store gone" });
    }
  });
});

describe("Studio Flows: actions, each recorded with the actor studio", () => {
  async function inCode(): Promise<string> {
    const definition = signup();
    const run = await definition.start({ email: "ada@x" });
    await definition.send({ id: run.id }, "submit");
    return run.id;
  }

  function lastEvent(id: string) {
    return store.listEvents(id).at(-1);
  }

  it("cancel: the run ends in cancelled", async () => {
    const id = await inCode();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await postJson(handler, `/api/flows/runs/${id}/cancel`);
    expect(body).toMatchObject({ applied: true, state: "cancelled" });
    expect(lastEvent(id)).toMatchObject({ name: "$cancel", actor: "studio" });
  });

  it("send: a server event with JSON input", async () => {
    const id = await inCode();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await postJson(handler, `/api/flows/runs/${id}/send`, {
      event: "check",
      input: { code: "1" },
    });
    expect(body).toMatchObject({ applied: true, state: "done" });
    expect(lastEvent(id)).toMatchObject({ name: "check", actor: "studio", sender: "server" });
  });

  it("send: a refused event says why", async () => {
    const id = await inCode();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await postJson(handler, `/api/flows/runs/${id}/send`, { event: "submit" });
    expect(body).toMatchObject({ applied: false, reason: "not-allowed" });
    expect(body.message).toContain("not-allowed");
  });

  it("retry: a failed effect is queued again", async () => {
    const id = await inCode();
    const [effect] = store.listEffects(id);
    store.database
      .query("UPDATE fast_flow_effects SET status = 'failed', last_error = 'down' WHERE id = ?")
      .run(effect?.id ?? "");
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await postJson(handler, `/api/flows/runs/${id}/retry`, { effect: "sendCode" });
    expect(body).toMatchObject({ applied: true, effects: [effect?.id] });
    expect(lastEvent(id)).toMatchObject({ name: "$retry", actor: "studio" });
  });

  it("advance: moves the run's timers earlier", async () => {
    const id = await inCode();
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await postJson(handler, `/api/flows/runs/${id}/advance`, { by: "10m" });
    expect(body).toMatchObject({ applied: true, timers: 2 });
    expect(store.listTimers(id)[0]?.dueAt).toBe(clock);
    expect(lastEvent(id)).toMatchObject({ name: "$advance", actor: "studio" });
  });
});

// ---------------------------------------------------------------------------
// Review fixes: secrets never shown, writes only from Studio's own origin
// ---------------------------------------------------------------------------

describe("Studio Flows: secrets in data and effect args are masked on display", () => {
  function vault() {
    return flow("vault", {
      per: ({ email }: { email: string }) => email,
      initial: "open",
      secret: ["pin"],
      effects: { remember: () => undefined },
      states: {
        open: {
          enter: ({ data, effect }) => effect("remember", { email: data.email, otp: "991122" }),
        },
      },
    });
  }

  it("the timeline masks run data and effect args; the store keeps the real values", async () => {
    const run = await vault().start({ email: "ada@x", pin: "4321", profile: { token: "t0k" } });
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    const { body } = await getJson(handler, `/api/flows/runs/${run.id}`);
    expect(body.run.data).toEqual({
      email: "ada@x",
      pin: "[masked]",
      profile: { token: "[masked]" },
    });
    const effect = body.entries.find((e: { kind: string }) => e.kind === "effect");
    expect(effect.args).toEqual({ email: "ada@x", otp: "[masked]" });
    expect(store.getRun(run.id)?.data).toMatchObject({ pin: "4321" });
    expect(store.listEffects(run.id)[0]?.args).toEqual({ email: "ada@x", otp: "991122" });
  });

  it("search never matches on a secret field's value", async () => {
    const run = await vault().start({ email: "ada@x", pin: "4321" });
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    expect((await getJson(handler, "/api/flows/runs?q=4321")).body).toEqual([]);
    const byEmail = (await getJson(handler, "/api/flows/runs?q=ada@x")).body;
    expect(byEmail.map((r: { id: string }) => r.id)).toEqual([run.id]);
  });
});

describe("Studio: writes only from Studio's own origin", () => {
  it("a POST from another origin is refused; same origin and no origin are allowed", async () => {
    const id = (await signup().start({ email: "ada@x" })).id;
    const handler = createStudioHandler({ enabled: true, flows: provider() });
    function post(origin: string | null): Promise<Response> {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (origin !== null) headers.Origin = origin;
      return handler(
        new Request(`http://localhost:3000/__studio/api/flows/runs/${id}/advance`, {
          method: "POST",
          headers,
          body: JSON.stringify({ by: "1m" }),
        }),
      ) as Promise<Response>;
    }
    expect((await post("http://evil.example")).status).toBe(403);
    expect((await post("http://localhost:3001")).status).toBe(403);
    expect(store.listEvents(id).some((e) => e.name === "$advance")).toBe(false);
    expect((await post("http://localhost:3000")).status).toBe(200);
    expect((await post(null)).status).toBe(200);
  });
});
