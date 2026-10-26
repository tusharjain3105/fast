import { beforeEach, describe, expect, it } from "bun:test";

import { describeFlow, flow, ignore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";

beforeEach(() => _resetFlowRegistry());

// ---------------------------------------------------------------------------
// PRD-151 task 1: the graph a definition can tell without running code
// ---------------------------------------------------------------------------

function signup() {
  return flow("signup", {
    idle: "30m",
    initial: "email",
    effects: { sendCode: () => undefined, nudge: () => undefined },
    on: { reset: "email" },
    states: {
      email: {
        on: {
          submit: { from: "page", handle: ({ to }) => to("code") },
          noise: ignore,
        },
      },
      code: {
        on: { verify: "done", resend: { handle: "code", cooldown: "30s" } },
        after: { "10m": "email", "1h": { effect: "nudge" } },
      },
      done: { final: true },
    },
  });
}

describe("describeFlow(): states", () => {
  it("lists declared states first, then built-in expired and cancelled, marking initial and final", () => {
    const graph = describeFlow(signup());
    expect(graph.name).toBe("signup");
    expect(graph.initial).toBe("email");
    expect(graph.states.map((state) => state.name)).toEqual([
      "email",
      "code",
      "done",
      "expired",
      "cancelled",
    ]);
    expect(graph.states[0]).toMatchObject({ initial: true, final: false, builtIn: false });
    expect(graph.states[2]).toMatchObject({ initial: false, final: true, builtIn: false });
    expect(graph.states[3]).toMatchObject({ final: true, builtIn: true });
    expect(graph.states[4]).toMatchObject({ final: true, builtIn: true });
  });

  it("without idle: cancelled is built in, expired is not", () => {
    const plain = flow("plain", { initial: "a", states: { a: {} } });
    expect(describeFlow(plain).states.map((state) => state.name)).toEqual(["a", "cancelled"]);
  });
});

describe("describeFlow(): events and timers", () => {
  it("events: a target when the definition names one, null when a handler decides", () => {
    const [email, code] = describeFlow(signup()).states;
    expect(email.events).toEqual([
      { name: "submit", kind: "handler", target: null, from: "page" },
      { name: "noise", kind: "ignore", target: null, from: "server" },
    ]);
    expect(code.events).toEqual([
      { name: "verify", kind: "target", target: "done", from: "server" },
      { name: "resend", kind: "target", target: "code", from: "server" },
    ]);
  });

  it("timers: state targets and effect-only timers, with their durations", () => {
    const code = describeFlow(signup()).states[1];
    expect(code.timers).toEqual([
      { after: "10m", ms: 600_000, target: { state: "email" } },
      { after: "1h", ms: 3_600_000, target: { effect: "nudge" } },
    ]);
  });

  it("flow-wide events are listed apart from the states", () => {
    expect(describeFlow(signup()).events).toEqual([
      { name: "reset", kind: "target", target: "email", from: "server" },
    ]);
  });

  it("edges: every statically known move, from events, flow-wide events and timers", () => {
    const edges = describeFlow(signup()).edges;
    expect(edges).toContainEqual({ from: "code", to: "done", label: "verify", kind: "event" });
    expect(edges).toContainEqual({ from: "code", to: "email", label: "after 10m", kind: "timer" });
    expect(edges).toContainEqual({ from: "code", to: "code", label: "resend", kind: "event" });
    // A flow-wide event leaves every non-final state, but not the state it targets.
    expect(edges).toContainEqual({ from: "code", to: "email", label: "reset", kind: "any" });
    expect(edges.some((edge) => edge.from === "email" && edge.label === "reset")).toBe(false);
    expect(edges.some((edge) => edge.from === "done")).toBe(false);
    // Handler events have no edge: only the code knows where they go.
    expect(edges.some((edge) => edge.label === "submit")).toBe(false);
  });
});

describe("flow(): the built-in cancelled state", () => {
  it("every flow has a final built-in cancelled state", () => {
    const plain = flow("plain", { initial: "a", states: { a: {} } });
    expect(plain._compiled.states.cancelled).toMatchObject({ final: true, builtIn: true });
  });

  it("a flow that declares its own cancelled keeps it, final or not", () => {
    const order = flow("order", {
      initial: "open",
      states: {
        open: { on: { cancel: "cancelled" } },
        cancelled: { on: { paid: "refunded" } },
        refunded: { final: true },
      },
    });
    expect(order._compiled.states.cancelled).toMatchObject({ final: false, builtIn: false });
    expect(describeFlow(order).states.map((state) => state.name)).toEqual([
      "open",
      "cancelled",
      "refunded",
    ]);
  });
});
