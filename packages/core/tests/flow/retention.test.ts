import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  createFlowRunner,
  createSqliteFlowStore,
  flow,
  isFlowError,
  maskSecrets,
} from "../../src/flow";
import type { FlowEngine, FlowRunner, FlowStore } from "../../src/flow";
import { _setFlowLinkOrigin } from "../../src/flow/link";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { testFlow } from "../../src/testing";
import { isAny, isString, shape } from "./helpers";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const visitor = { visitor: "v1" };

let store: FlowStore;
let clock: number;
let engine: FlowEngine;
let runner: FlowRunner;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  runner = createFlowRunner({ store, now: () => clock, onError: () => undefined });
  engine = runner.engine;
});

afterEach(async () => {
  await runner.stop();
});

function signUp(options: { retain?: "1d" | "90d"; secret?: readonly string[] } = {}) {
  return flow("signup", {
    initial: "form",
    retain: options.retain,
    secret: options.secret,
    states: {
      form: {
        on: {
          submit: {
            input: shape<Record<string, unknown>>({ email: isString, profile: isAny }),
            handle: ({ to }) => to("done"),
          },
          note: { handle: ({ to }) => to("form") },
        },
      },
      done: { final: true },
    },
  });
}

// ---------------------------------------------------------------------------
// Masking (FR7)
// ---------------------------------------------------------------------------

describe("flow history: masking", () => {
  it("password, code, otp and token are stored as [masked], at any depth and any case", async () => {
    const signup = signUp();
    const input = {
      email: "ada@example.com",
      Password: "hunter22",
      profile: { OTP: "123456", nested: [{ token: "tok_1", code: 42 }], name: "Ada" },
    };
    await engine.send(signup, visitor, "submit", input, { eventId: "e1" });
    const event = store.getEvent(await runId(signup), "e1");
    expect(event?.input).toEqual({
      email: "ada@example.com",
      Password: "[masked]",
      profile: { OTP: "[masked]", nested: [{ token: "[masked]", code: "[masked]" }], name: "Ada" },
    });
  });

  it("the handler and enter still receive the real input", async () => {
    let seen: unknown = null;
    const signup = flow("signup", {
      initial: "form",
      states: {
        form: {
          on: {
            submit: {
              handle: ({ input, to }) => {
                seen = input;
                return to("form");
              },
            },
          },
        },
      },
    });
    await engine.send(signup, visitor, "submit", { password: "hunter22" });
    expect(seen).toEqual({ password: "hunter22" });
  });

  it("secret on the flow and on an event masks those field names too", async () => {
    const flowLevel = signUp({ secret: ["ssn"] });
    await engine.send(flowLevel, visitor, "submit", {
      email: "a@example.com",
      profile: { SSN: "123-45-6789" },
    });
    const run = await engine.find(flowLevel, visitor);
    expect(run).toBeNull();
    const [ended] = store.listRunsByKey("signup", "v1");
    const history = store.listEvents(ended?.id ?? "");
    expect(history.find((entry) => Object.is(entry.name, "submit"))?.input).toEqual({
      email: "a@example.com",
      profile: { SSN: "[masked]" },
    });

    _resetFlowRegistry();
    const eventLevel = flow("pin-change", {
      initial: "form",
      states: {
        form: {
          on: { change: { secret: ["pin", "newPin"], handle: ({ to }) => to("form") } },
        },
      },
    });
    await engine.send(eventLevel, visitor, "change", { pin: "1234", newPin: "9999", note: "x" });
    const live = await engine.get(eventLevel, visitor);
    const change = live !== null && !live.erased ? live.history.at(-1) : undefined;
    expect(change?.input).toEqual({ pin: "[masked]", newPin: "[masked]", note: "x" });
  });

  it("an own __proto__ field is copied as data, masked inside, and the prototype is untouched", () => {
    const input = JSON.parse('{"__proto__": {"password": "hunter22"}, "name": "Ada"}') as object;
    const masked = maskSecrets(input) as Record<string, unknown>;
    expect(Object.getPrototypeOf(masked)).toBe(Object.prototype);
    expect(Object.hasOwn(masked, "__proto__")).toBe(true);
    expect(JSON.stringify(masked)).toBe('{"__proto__":{"password":"[masked]"},"name":"Ada"}');
  });

  it("secret must be a list of field names", () => {
    expect(() =>
      flow("bad", {
        initial: "a",
        // @ts-expect-error a string is not a list
        secret: "pin",
        states: { a: {} },
      }),
    ).toThrow(/secret must be a list of field names/);
    try {
      flow("bad2", { initial: "a", states: { a: { on: { x: { secret: [""], handle: "a" } } } } });
      throw new Error("expected a throw");
    } catch (error) {
      expect(isFlowError(error)).toBe(true);
    }
  });

  it("a repeat of a masked event gets the stored result, which never held the input", async () => {
    const signup = signUp();
    const first = await engine.send(
      signup,
      visitor,
      "note",
      { token: "tok_secret" },
      { eventId: "n1" },
    );
    const again = await engine.send(
      signup,
      visitor,
      "note",
      { token: "tok_other" },
      { eventId: "n1" },
    );
    expect(again).toEqual({ ...first, duplicate: true });
    const rows = store.database.query("SELECT input, result FROM fast_flow_events").all();
    expect(JSON.stringify(rows)).not.toContain("tok_secret");
  });
});

async function runId(signupFlow: ReturnType<typeof signUp>): Promise<string> {
  const [run] = store.listRunsByKey(signupFlow.name, "v1");
  return run?.id ?? "";
}

// ---------------------------------------------------------------------------
// Retention (FR7)
// ---------------------------------------------------------------------------

describe("flow history: retention", () => {
  it("default 30 days: an ended run keeps its history until then, then becomes a stub", async () => {
    const signup = signUp();
    await engine.send(signup, visitor, "submit", { email: "a@example.com" });
    const id = await runId(signup);
    clock += 29 * DAY;
    await runner.tick();
    expect(store.listEvents(id).length).toBeGreaterThan(0);

    clock += 2 * DAY;
    await runner.tick();
    expect(store.listEvents(id)).toEqual([]);
    expect(await engine.get(signup, { id })).toEqual({
      erased: true,
      id,
      flow: "signup",
      erasedAt: clock,
    });
    expect(store.getRun(id)).toMatchObject({ data: {}, key: id, erasedAt: clock });
  });

  it("a live run's history is kept however old", async () => {
    const signup = signUp({ retain: "1d" });
    await engine.send(signup, visitor, "note");
    const id = await runId(signup);
    clock += 400 * DAY;
    await runner.tick();
    expect(store.listEvents(id).length).toBeGreaterThan(0);
  });

  it("retain on the flow sets the window; timers and effects go with the events", async () => {
    const reminder = flow("reminder", {
      initial: "a",
      retain: "1d",
      effects: { ping: () => undefined },
      states: {
        a: { enter: ({ effect }) => effect("ping"), on: { finish: "b" } },
        b: { final: true },
      },
    });
    await engine.start(reminder, {}, { key: visitor });
    await runner.tick();
    await runner.settle();
    await engine.send(reminder, visitor, "finish");
    const id = store.listRunsByKey("reminder", "v1")[0]?.id ?? "";
    expect(store.listEffects(id)).toHaveLength(1);
    clock += DAY + HOUR;
    await runner.tick();
    expect(store.listEffects(id)).toEqual([]);
    expect(store.listEvents(id)).toEqual([]);
  });

  it("the sweep runs at most hourly", async () => {
    const signup = signUp({ retain: "1d" });
    await runner.tick();
    await engine.send(signup, visitor, "submit", { email: "a@example.com" });
    const id = await runId(signup);
    clock += DAY + 1;
    await runner.tick();
    expect(store.getRun(id)?.erasedAt).not.toBeNull();

    await engine.send(signup, { visitor: "v2" }, "submit", { email: "b@example.com" });
    const second = store.listRunsByKey("signup", "v2")[0]?.id ?? "";
    clock += DAY + 1;
    await runner.tick();
    expect(store.getRun(second)?.erasedAt).not.toBeNull();
    // A tick within the hour after a sweep does not query again.
    await engine.send(signup, { visitor: "v3" }, "submit", { email: "c@example.com" });
    const third = store.listRunsByKey("signup", "v3")[0]?.id ?? "";
    store.database.run("UPDATE fast_flow_runs SET ended_at = 0 WHERE id = ?", [third]);
    clock += HOUR / 2;
    await runner.tick();
    expect(store.getRun(third)?.erasedAt).toBeNull();
    clock += HOUR;
    await runner.tick();
    expect(store.getRun(third)?.erasedAt).not.toBeNull();
  });

  it("a run with a queued or running effect is kept until the effect is done or failed", async () => {
    const flaky = flow("flaky", {
      initial: "a",
      retain: "1h",
      effects: {
        fail: (): void => {
          throw new Error("provider down");
        },
      },
      states: {
        a: { on: { finish: "b" } },
        b: { final: true, enter: ({ effect }) => effect("fail") },
      },
    });
    await engine.send(flaky, visitor, "finish");
    const id = store.listRunsByKey("flaky", "v1")[0]?.id ?? "";
    for (let hour = 0; hour < 23; hour++) {
      clock += HOUR;
      await runner.tick();
      await runner.settle();
    }
    expect(store.getRun(id)?.erasedAt).toBeNull();
    expect(store.listEffects(id)[0]?.status).toBe("queued");
    for (let hour = 0; hour < 4; hour++) {
      clock += HOUR;
      await runner.tick();
      await runner.settle();
    }
    expect(store.getRun(id)?.erasedAt).not.toBeNull();
  });

  it("an erased run is left as it is", async () => {
    const signup = signUp();
    await engine.send(signup, visitor, "note");
    const [stub] = await engine.erase(signup, visitor);
    clock += 60 * DAY;
    await runner.tick();
    expect(await engine.get(signup, { id: stub?.id ?? "" })).toEqual(stub ?? null);
  });

  it("testFlow: retention runs on the fake clock", async () => {
    const t = testFlow(signUp({ retain: "1d" }));
    await t.send("submit", { email: "a@example.com" });
    const id = t.run.id;
    await t.advance("25h");
    expect(await t.server.get({ id })).toMatchObject({ erased: true });
  });
});

// ---------------------------------------------------------------------------
// PRD-150 task 4: link tokens go a day after they were used or expired
// ---------------------------------------------------------------------------

describe("flow links: retention", () => {
  it("an expired link is purged a day after its expiry, by the runner's sweep", async () => {
    const tokens: string[] = [];
    const login = flow("login", {
      initial: "a",
      states: {
        a: {
          enter: ({ link }) => {
            tokens.push(link("go", { otherDevice: "code", expires: "1m" }));
          },
          on: { go: "a" },
        },
      },
    });
    _setFlowLinkOrigin("https://example.com");
    try {
      await engine.start(login, {}, { key: visitor });
      const count = (): unknown =>
        store.database.query("SELECT COUNT(*) AS n FROM fast_flow_links").get();
      expect(count()).toEqual({ n: 1 });
      clock += DAY;
      await runner.tick();
      expect(count()).toEqual({ n: 1 });
      clock += 2 * 60_000 + 3_600_000;
      await runner.tick();
      expect(count()).toEqual({ n: 0 });
      expect(tokens).toHaveLength(1);
    } finally {
      _setFlowLinkOrigin(null);
    }
  });
});
