import { beforeEach, describe, expect, it } from "bun:test";

import { flow, ignore, isFlowError } from "../../src/flow";
import { _resetFlowRegistry, lookupFlow } from "../../src/flow/registry";
import { defineElsewhere } from "./fixtures/other-site.flow";
import { objectSchema } from "./helpers";

beforeEach(() => _resetFlowRegistry());

function definitionError(define: () => unknown): string {
  try {
    define();
  } catch (failure) {
    expect(isFlowError(failure)).toBe(true);
    expect((failure as { code: string }).code).toBe("FLOW_DEFINITION");
    return (failure as Error).message;
  }
  throw new Error("expected the definition to throw");
}

// Shapes TypeScript would reject, built at runtime so the runtime check is what is tested.
function loose(value: unknown): never {
  return value as never;
}

// ---------------------------------------------------------------------------
// Task 1: a valid definition
// ---------------------------------------------------------------------------

describe("flow(): a valid definition", () => {
  it("returns a definition with its name, initial state and defaults", () => {
    const login = flow("login", {
      initial: "identify",
      states: {
        identify: { on: { submit: { handle: ({ to }) => to("done") } } },
        done: { final: true },
      },
    });
    expect(login.name).toBe("login");
    expect(login.initial).toBe("identify");
    expect(login._compiled.per).toBe("visitor");
    expect(login._compiled.from).toBe("server");
    expect(login._compiled.idleMs).toBeNull();
    expect(login._compiled.retainMs).toBe(30 * 24 * 3_600_000);
    expect(Object.keys(login._compiled.states)).toEqual(["identify", "done", "cancelled"]);
  });

  it("compiles events: handler, state-name shorthand, handle as a state name, and ignore", () => {
    const order = flow("order", {
      from: "page",
      initial: "checkout",
      on: { finished: "closed" },
      states: {
        checkout: {
          on: {
            pay: { handle: ({ to }) => to("closed") },
            back: "checkout",
            later: { cooldown: "30s", handle: "checkout", from: "server" },
            paid: ignore,
          },
        },
        closed: { final: true },
      },
    });
    const events = order._compiled.states.checkout.on;
    expect(events.pay.kind).toBe("handler");
    expect(events.pay.from).toBe("page");
    expect(events.back).toMatchObject({ kind: "target", target: "checkout", from: "page" });
    expect(events.later).toMatchObject({ kind: "target", target: "checkout", cooldownMs: 30_000 });
    expect(events.later.from).toBe("server");
    expect(events.paid.kind).toBe("ignore");
    expect(order._compiled.on.finished).toMatchObject({ kind: "target", target: "closed" });
  });

  it("compiles after: transition timers and effect-only timers in milliseconds", () => {
    const seller = flow("seller", {
      initial: "review",
      effects: { escalate: () => undefined },
      states: {
        review: { after: { "48h": { effect: "escalate" }, "7d": "closed" } },
        closed: { final: true },
      },
    });
    expect(seller._compiled.states.review.timers).toEqual([
      { after: "48h", ms: 172_800_000, target: { effect: "escalate" } },
      { after: "7d", ms: 604_800_000, target: { state: "closed" } },
    ]);
  });

  it("stores rateLimit without behaviour", () => {
    const login = flow("login", {
      initial: "a",
      states: { a: { on: { submit: { rateLimit: { window: "1m", max: 10 }, handle: "a" } } } },
    });
    expect(login._compiled.states.a.on.submit.rateLimit).toEqual({ windowMs: 60_000, max: 10 });
  });

  it("idle: adds a built-in final expired state", () => {
    const login = flow("login", { idle: "30m", initial: "a", states: { a: {} } });
    expect(login._compiled.idleMs).toBe(1_800_000);
    expect(login._compiled.states.expired).toMatchObject({ final: true, builtIn: true });
  });

  it("without idle: no expired state is added", () => {
    const login = flow("login", { initial: "a", states: { a: {} } });
    expect(login._compiled.states.expired).toBeUndefined();
  });

  it("registers the flow by name", () => {
    const login = flow("login", { initial: "a", states: { a: {} } });
    expect(lookupFlow("login")).toBe(login);
    expect(lookupFlow("missing")).toBeNull();
  });

  it("the same file defining the name again replaces it (a dev re-import)", () => {
    flow("login", { initial: "a", states: { a: {} } });
    const second = flow("login", { initial: "b", states: { b: {} } });
    expect(lookupFlow("login")).toBe(second);
  });
});

// ---------------------------------------------------------------------------
// Task 1: definition-time errors name the flow and the state
// ---------------------------------------------------------------------------

describe("flow(): definition errors", () => {
  it("a name that is empty or not a plain identifier", () => {
    expect(definitionError(() => flow("", { initial: "a", states: { a: {} } }))).toContain("name");
    expect(definitionError(() => flow("log in", { initial: "a", states: { a: {} } }))).toContain(
      'flow "log in"',
    );
  });

  it("a name already defined in another file", () => {
    defineElsewhere("shared");
    const message = definitionError(() => flow("shared", { initial: "a", states: { a: {} } }));
    expect(message).toContain('flow "shared"');
    expect(message).toContain("other-site.flow.ts");
  });

  it("no states", () => {
    expect(definitionError(() => flow("x", loose({ initial: "a", states: {} })))).toContain(
      'flow "x"',
    );
  });

  it("initial that names no state", () => {
    const message = definitionError(() => flow("x", loose({ initial: "nope", states: { a: {} } })));
    expect(message).toContain('flow "x"');
    expect(message).toContain('"nope"');
  });

  it("an event shorthand that names no state", () => {
    const message = definitionError(() =>
      flow("x", loose({ initial: "a", states: { a: { on: { go: "nowhere" } } } })),
    );
    expect(message).toContain('state "a"');
    expect(message).toContain('event "go"');
    expect(message).toContain('"nowhere"');
  });

  it("an event handle string that names no state", () => {
    const message = definitionError(() =>
      flow("x", loose({ initial: "a", states: { a: { on: { go: { handle: "nowhere" } } } } })),
    );
    expect(message).toContain('event "go"');
  });

  it("an event object without handle", () => {
    const message = definitionError(() =>
      flow("x", loose({ initial: "a", states: { a: { on: { go: { cooldown: "1s" } } } } })),
    );
    expect(message).toContain('event "go"');
    expect(message).toContain("handle");
  });

  it("an event name starting with $, kept for engine events", () => {
    expect(
      definitionError(() => flow("x", { initial: "a", states: { a: { on: { $start: "a" } } } })),
    ).toContain('event "$start"');
  });

  it("an after key that is not a duration", () => {
    const message = definitionError(() =>
      flow("x", loose({ initial: "a", states: { a: { after: { "10x": "a" } } } })),
    );
    expect(message).toContain('state "a"');
    expect(message).toContain('"10x"');
  });

  it("an after target that names no state", () => {
    expect(
      definitionError(() =>
        flow("x", loose({ initial: "a", states: { a: { after: { "1h": "nowhere" } } } })),
      ),
    ).toContain('"nowhere"');
  });

  it("an effect-only timer without an effect name", () => {
    expect(
      definitionError(() =>
        flow("x", loose({ initial: "a", states: { a: { after: { "1h": { effect: "" } } } } })),
      ),
    ).toContain('state "a"');
  });

  it("a flow-level on target that names no state", () => {
    const message = definitionError(() =>
      flow("x", loose({ initial: "a", on: { finished: "done" }, states: { a: {} } })),
    );
    expect(message).toContain('event "finished"');
  });

  it("an external event a non-final state neither handles nor ignores", () => {
    const message = definitionError(() =>
      flow("order", {
        initial: "checkout",
        external: ["paid"],
        states: {
          checkout: { on: { paid: ignore } },
          paying: { on: { other: "checkout" } },
          closed: { final: true },
        },
      }),
    );
    expect(message).toContain('flow "order"');
    expect(message).toContain('state "paying"');
    expect(message).toContain('"paid"');
  });

  it("external: a flow-level on counts as handled and final states are exempt", () => {
    expect(() =>
      flow("order", {
        initial: "checkout",
        external: ["cancel", "paid"],
        on: { cancel: "closed" },
        states: { checkout: { on: { paid: "closed" } }, closed: { final: true } },
      }),
    ).not.toThrow();
  });

  it("a migrate target that names no state", () => {
    expect(
      definitionError(() =>
        flow("x", loose({ initial: "a", migrate: { old: "nowhere" }, states: { a: {} } })),
      ),
    ).toContain('"nowhere"');
  });

  it("idle, retain, cooldown and rateLimit windows that are not durations", () => {
    expect(
      definitionError(() => flow("x", loose({ idle: "soon", initial: "a", states: { a: {} } }))),
    ).toContain("idle");
    expect(
      definitionError(() => flow("x", loose({ retain: "1y", initial: "a", states: { a: {} } }))),
    ).toContain("retain");
    expect(
      definitionError(() =>
        flow(
          "x",
          loose({ initial: "a", states: { a: { on: { e: { cooldown: "x", handle: "a" } } } } }),
        ),
      ),
    ).toContain("cooldown");
    expect(
      definitionError(() =>
        flow(
          "x",
          loose({
            initial: "a",
            states: { a: { on: { e: { rateLimit: { window: "x", max: 1 }, handle: "a" } } } },
          }),
        ),
      ),
    ).toContain("rateLimit");
  });

  it("per that is not visitor, user or a function", () => {
    expect(
      definitionError(() => flow("x", loose({ per: "tenant", initial: "a", states: { a: {} } }))),
    ).toContain("per");
  });

  it("from that is not page or server", () => {
    expect(
      definitionError(() => flow("x", loose({ from: "browser", initial: "a", states: { a: {} } }))),
    ).toContain("from");
  });

  it("a state named expired when idle is set", () => {
    expect(
      definitionError(() =>
        flow("x", { idle: "1h", initial: "a", states: { a: {}, expired: {} } }),
      ),
    ).toContain('"expired"');
  });

  it("data that is not a Standard Schema", () => {
    expect(
      definitionError(() => flow("x", loose({ data: {}, initial: "a", states: { a: {} } }))),
    ).toContain("data");
  });

  it("a data schema is accepted", () => {
    expect(() =>
      flow("x", { data: objectSchema<{ n: number }>({}), initial: "a", states: { a: {} } }),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 1: flow.steps() compiles to the same states
// ---------------------------------------------------------------------------

describe("flow.steps(): linear schedules", () => {
  it("compiles functions and durations into states with transition timers", () => {
    const calls: string[] = [];
    const onboarding = flow.steps("onboarding", { per: "user", until: "finished" }, [
      () => void calls.push("welcome"),
      "1h",
      () => void calls.push("nudge"),
      () => void calls.push("tip"),
      "3d",
      () => void calls.push("follow-up"),
    ]);
    const { states, on, initial } = onboarding._compiled;
    expect(initial).toBe("step1");
    expect(Object.keys(states)).toEqual(["step1", "step2", "step3", "done", "cancelled"]);
    expect(states.step1.timers).toEqual([
      { after: "1h", ms: 3_600_000, target: { state: "step2" } },
    ]);
    expect(states.step2.timers).toEqual([
      { after: "3d", ms: 259_200_000, target: { state: "step3" } },
    ]);
    expect(states.step3.final).toBe(true);
    expect(states.done.final).toBe(true);
    expect(on.finished).toMatchObject({ kind: "target", target: "done" });
  });

  it("runs a state's functions in order on enter", async () => {
    const calls: string[] = [];
    const schedule = flow.steps("schedule", {}, [
      () => void calls.push("a"),
      async () => {
        await Promise.resolve();
        calls.push("b");
      },
      "1h",
      () => void calls.push("c"),
    ]);
    await schedule._compiled.states.step1.enter?.(loose({}));
    expect(calls).toEqual(["a", "b"]);
  });

  it("a trailing duration waits, then ends in done", () => {
    const schedule = flow.steps("schedule", {}, [() => undefined, "1d"]);
    const { states } = schedule._compiled;
    expect(states.step1.timers).toEqual([
      { after: "1d", ms: 86_400_000, target: { state: "done" } },
    ]);
    expect(states.step1.final).toBe(false);
    expect(states.done.final).toBe(true);
  });

  it("errors: an empty list, a bad item, states given, and until clashing with on", () => {
    expect(definitionError(() => flow.steps("s", {}, []))).toContain('flow "s"');
    expect(definitionError(() => flow.steps("s", {}, loose([42])))).toContain("step 1");
    expect(definitionError(() => flow.steps("s", {}, loose(["soon"])))).toContain('"soon"');
    expect(
      definitionError(() => flow.steps("s", loose({ states: {} }), [() => undefined])),
    ).toContain("states");
    expect(
      definitionError(() =>
        flow.steps("s", { until: "stop", on: { stop: "done" } }, [() => undefined]),
      ),
    ).toContain('"stop"');
  });
});
