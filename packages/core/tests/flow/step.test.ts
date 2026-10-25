import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  ignore,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore, StepCommit } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { commitStep } from "../../src/flow/step";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { objectSchema } from "./helpers";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

let db: Database;
let store: FlowStore;
let clock: number;
let engine: FlowEngine;
let commits: StepCommit[];

beforeEach(() => {
  _resetFlowRegistry();
  db = new Database(":memory:");
  store = createSqliteFlowStore(db);
  clock = 1_000_000;
  commits = [];
  engine = createFlowEngine({
    store,
    now: () => clock,
    onCommit: (commit) => commits.push(commit),
  });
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

type LoginData = {
  attempts: number;
  accountId?: string;
};

// A data schema that refuses more than five attempts, so a handler can produce bad data.
function loginData(): StandardSchemaV1<Partial<LoginData>, LoginData> {
  const base = objectSchema<LoginData>({ defaults: { attempts: 0 } });
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        const result = base["~standard"].validate(value) as { value?: LoginData };
        if (result.value === undefined) return { issues: [{ message: "expected an object" }] };
        if (typeof result.value.attempts !== "number" || result.value.attempts > 5) {
          return { issues: [{ message: "attempts must be a number up to 5" }] };
        }
        return { value: result.value };
      },
    },
  };
}

interface Trace {
  handled: string[];
  entered: string[];
}

// Return type inferred on purpose: it carries the flow's state and data types.
function loginFlow(trace: Trace = { handled: [], entered: [] }) {
  return flow("login", {
    data: loginData(),
    idle: "30m",
    initial: "identify",
    on: { reset: "identify" },
    effects: {
      hello: () => "hi",
      "send-code": ({ accountId }: { accountId: string }, { key }) => [accountId, key],
      remind: () => "remind",
      welcome: () => "welcome",
    },
    states: {
      identify: {
        enter: ({ effect }) => {
          trace.entered.push("identify");
          effect("hello");
        },
        after: { "10m": "identify" },
        on: {
          submit: {
            input: objectSchema<{ identifier: string; remember: boolean }>({
              required: ["identifier"],
              defaults: { remember: false },
            }),
            handle: ({ input, to, fail }) => {
              trace.handled.push("submit");
              if (input.identifier.length < 3) return fail({ identifier: "Too short" });
              return to("otp", { accountId: input.identifier });
            },
          },
          noise: ignore,
        },
      },
      otp: {
        enter: ({ data, effect }) => {
          trace.entered.push("otp");
          effect("send-code", { accountId: data.accountId ?? "" });
        },
        after: { "10m": "identify", "5m": { effect: "remind" } },
        on: {
          verify: {
            input: objectSchema<{ code: string }>({ required: ["code"] }),
            handle: ({ input, data, to, fail }) => {
              trace.handled.push("verify");
              if (input.code === "123456") return to("done");
              return fail({ code: "That code is not right" }, { attempts: data.attempts + 1 });
            },
          },
          resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
          skip: { handle: ({ ignore: drop }) => drop() },
          back: "identify",
        },
      },
      done: {
        final: true,
        enter: ({ effect }) => {
          trace.entered.push("done");
          effect("welcome");
        },
      },
    },
  });
}

const visitor = { visitor: "v1" };

// ---------------------------------------------------------------------------
// Task 2: which events apply
// ---------------------------------------------------------------------------

describe("send(): which events apply", () => {
  it("no run and an event that cannot create one: missing, nothing saved", async () => {
    const login = loginFlow();
    const result = await engine.send(login, visitor, "verify", { code: "1" });
    expect(result).toEqual({ applied: false, state: "identify", reason: "missing", runId: null });
    expect(store.findLiveRun("login", "v1")).toBeNull();
  });

  it("a first event the initial state accepts: creates the run and applies", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const result = await engine.send(login, visitor, "submit", { identifier: "ada" });
    expect(result).toMatchObject({ applied: true, state: "otp" });
    expect(result.runId).toMatch(/^run_/);
    expect(trace.entered).toEqual(["identify", "otp"]);

    const run = store.getRun(result.runId as string);
    expect(run).toMatchObject({
      state: "otp",
      rev: 2,
      data: { attempts: 0, accountId: "ada" },
      createdAt: clock,
    });
    expect(store.listEvents(run?.id as string).map((event) => event.name)).toEqual([
      "$start",
      "submit",
    ]);
    // The initial state's enter ran at creation (step 1); otp's at the event (step 2).
    expect(store.listEffects(run?.id as string).map((effect) => effect.key)).toEqual([
      `run:${run?.id}:1:hello`,
      `run:${run?.id}:2:send-code`,
    ]);
  });

  it("an event the current state does not accept: refused with the current state", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: visitor });
    const result = await engine.send(login, visitor, "verify", { code: "1" });
    expect(result).toEqual({
      applied: false,
      state: "identify",
      reason: "not-allowed",
      runId: run.id,
    });
    expect(store.getRun(run.id)?.rev).toBe(1);
    expect(store.listEvents(run.id)).toHaveLength(1);
  });

  it("an event no state knows: not-allowed", async () => {
    const login = loginFlow();
    await login.start({}, { key: visitor });
    expect((await engine.send(login, visitor, "nope")).reason).toBe("not-allowed");
  });

  it("a flow-level event applies in any state", async () => {
    const login = loginFlow();
    await engine.send(login, visitor, "submit", { identifier: "ada" });
    const result = await engine.send(login, visitor, "reset");
    expect(result).toMatchObject({ applied: true, state: "identify" });
  });

  it("an event set to ignore: ignored, nothing saved", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: visitor });
    const result = await engine.send(login, visitor, "noise");
    expect(result).toEqual({ applied: false, state: "identify", reason: "ignored", runId: run.id });
    expect(store.getRun(run.id)?.rev).toBe(1);
  });

  it("a handler returning ignore(): ignored, its effects and writes dropped", async () => {
    const login = loginFlow();
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const before = store.getRun(sent.runId as string);
    const effects = store.listEffects(sent.runId as string).length;
    const result = await engine.send(login, visitor, "skip");
    expect(result).toEqual({ applied: false, state: "otp", reason: "ignored", runId: sent.runId });
    expect(store.getRun(sent.runId as string)).toEqual(before);
    expect(store.listEffects(sent.runId as string)).toHaveLength(effects);
  });

  it("an ended run addressed by id: refused as ended", async () => {
    const login = loginFlow();
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    await engine.send(login, visitor, "verify", { code: "123456" });
    const result = await engine.send(login, { id: sent.runId as string }, "reset");
    expect(result).toEqual({ applied: false, state: "done", reason: "ended", runId: sent.runId });
  });

  it("the event shorthand moves to the named state", async () => {
    const login = loginFlow();
    await engine.send(login, visitor, "submit", { identifier: "ada" });
    expect(await engine.send(login, visitor, "back")).toMatchObject({
      applied: true,
      state: "identify",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: event ids apply once
// ---------------------------------------------------------------------------

describe("send(): event ids", () => {
  it("a recorded event id returns the identical stored result and runs nothing", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    await engine.send(login, visitor, "submit", { identifier: "ada" });
    const first = await engine.send(login, visitor, "verify", { code: "1" }, { eventId: "e9" });
    const rev = store.getRun(first.runId as string)?.rev;
    const again = await engine.send(login, visitor, "verify", { code: "1" }, { eventId: "e9" });
    expect(again).toEqual({ ...first, duplicate: true });
    expect(first).toEqual({
      applied: true,
      state: "otp",
      runId: first.runId,
      errors: { code: "That code is not right" },
    });
    expect(trace.handled).toEqual(["submit", "verify"]);
    expect(store.getRun(first.runId as string)?.rev).toBe(rev);
  });

  it("a retried first event finds the run it created", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const first = await engine.send(
      login,
      visitor,
      "submit",
      { identifier: "ada" },
      { eventId: "e1" },
    );
    const again = await engine.send(
      login,
      visitor,
      "submit",
      { identifier: "ada" },
      { eventId: "e1" },
    );
    expect(again).toEqual({ ...first, duplicate: true });
    expect(trace.handled).toEqual(["submit"]);
  });

  it("a reserved $ event id on an existing run: invalid, nothing saved", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: visitor });
    const result = await engine.send(
      login,
      visitor,
      "submit",
      { identifier: "ada" },
      { eventId: "$start" },
    );
    expect(result).toEqual({
      applied: false,
      state: "identify",
      reason: "invalid",
      runId: run.id,
      issues: ["event ids starting with $ or timer: are kept for the engine"],
    });
    expect(store.getRun(run.id)?.rev).toBe(1);
    expect(store.listEvents(run.id)).toHaveLength(1);
  });

  it("a reserved $ event id on a first event: invalid, no run created", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const result = await engine.send(
      login,
      visitor,
      "submit",
      { identifier: "ada" },
      { eventId: "$idle:3" },
    );
    expect(result).toMatchObject({
      applied: false,
      state: "identify",
      reason: "invalid",
      runId: null,
    });
    expect(store.findLiveRun("login", "v1")).toBeNull();
    expect(trace).toEqual({ handled: [], entered: [] });
  });

  it("the id is checked before the state: a stale retry still gets its result", async () => {
    const login = loginFlow();
    const first = await engine.send(
      login,
      visitor,
      "submit",
      { identifier: "ada" },
      { eventId: "e1" },
    );
    await engine.send(login, visitor, "back");
    const again = await engine.send(
      login,
      { id: first.runId as string },
      "submit",
      {},
      { eventId: "e1" },
    );
    expect(again).toEqual({ ...first, duplicate: true });
  });
});

// ---------------------------------------------------------------------------
// Task 2: who sends, cooldown, input
// ---------------------------------------------------------------------------

describe("send(): sender, cooldown and input", () => {
  function pageFlow() {
    return flow("checkout", {
      initial: "cart",
      states: {
        cart: {
          on: {
            pay: { from: "page", handle: ({ to }) => to("paying") },
            paid: "closed",
          },
        },
        paying: { on: { paid: "closed" } },
        closed: { final: true },
      },
    });
  }

  it("from a page: a server-only event is refused", async () => {
    const checkout = pageFlow();
    const run = await checkout.start({}, { key: visitor });
    const result = await engine.send(checkout, visitor, "paid", undefined, { sender: "page" });
    expect(result).toEqual({ applied: false, state: "cart", reason: "server-only", runId: run.id });
  });

  it("from a page: a server-only event set to ignore is refused as server-only", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: visitor });
    const result = await engine.send(login, visitor, "noise", undefined, { sender: "page" });
    expect(result).toEqual({
      applied: false,
      state: "identify",
      reason: "server-only",
      runId: run.id,
    });
  });

  it("from a page: an event marked from page applies and the sender is recorded", async () => {
    const checkout = pageFlow();
    const run = await checkout.start({}, { key: visitor });
    const result = await engine.send(checkout, visitor, "pay", undefined, {
      sender: "page",
      eventId: "p1",
    });
    expect(result.applied).toBe(true);
    expect(store.getEvent(run.id, "p1")?.sender).toBe("page");
  });

  it("from the server: any event applies", async () => {
    const checkout = pageFlow();
    await checkout.start({}, { key: visitor });
    expect((await engine.send(checkout, visitor, "paid")).applied).toBe(true);
  });

  it("flow-level from page covers every event", async () => {
    const open = flow("open", {
      from: "page",
      initial: "a",
      states: { a: { on: { go: "b" } }, b: {} },
    });
    await open.start({}, { key: visitor });
    expect((await engine.send(open, visitor, "go", undefined, { sender: "page" })).applied).toBe(
      true,
    );
  });

  it("cooldown: a repeat inside the window is refused, after it applies", async () => {
    const login = loginFlow();
    await engine.send(login, visitor, "submit", { identifier: "ada" });
    expect((await engine.send(login, visitor, "resend")).applied).toBe(true);
    clock += 29 * SECOND;
    expect(await engine.send(login, visitor, "resend")).toMatchObject({
      applied: false,
      state: "otp",
      reason: "cooldown",
    });
    clock += 1 * SECOND;
    expect((await engine.send(login, visitor, "resend")).applied).toBe(true);
  });

  it("input failing its schema: issues returned, handler not run, nothing saved", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const run = await login.start({}, { key: visitor });
    const result = await engine.send(login, visitor, "submit", {});
    expect(result).toEqual({
      applied: false,
      state: "identify",
      reason: "invalid",
      runId: run.id,
      issues: ["identifier is required"],
    });
    expect(trace.handled).toEqual([]);
    expect(store.getRun(run.id)?.rev).toBe(1);
  });

  it("input failing its schema on a first event: no run created", async () => {
    const login = loginFlow();
    const result = await engine.send(login, visitor, "submit", {});
    expect(result).toMatchObject({ applied: false, reason: "invalid", runId: null });
    expect(store.findLiveRun("login", "v1")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: the handler
// ---------------------------------------------------------------------------

describe("send(): the handler", () => {
  it("receives input, data, key, run, actor, request and session", async () => {
    const seen: unknown[] = [];
    const probe = flow("probe", {
      data: objectSchema<{ n: number }>({ defaults: { n: 1 } }),
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              input: objectSchema<{ x: number; y: number }>({ defaults: { y: 2 } }),
              handle: ({ input, data, key, run, actor, request, session, to }) => {
                seen.push({ input, data, key, run, actor, url: request?.url, session });
                return to("b");
              },
            },
          },
        },
        b: {},
      },
    });
    const started = await probe.start({}, { key: visitor });
    await engine.send(
      probe,
      visitor,
      "go",
      { x: 1 },
      {
        actor: "admin",
        request: new Request("http://localhost/login"),
        session: { user: "u1" },
      },
    );
    expect(seen).toEqual([
      {
        input: { x: 1, y: 2 },
        data: { n: 1 },
        key: "v1",
        run: { id: started.id, state: "a" },
        actor: "admin",
        url: "http://localhost/login",
        session: { user: "u1" },
      },
    ]);
    expect(store.listEvents(started.id).at(-1)).toMatchObject({
      name: "go",
      input: { x: 1, y: 2 },
      actor: "admin",
      sender: "server",
      result: { applied: true, state: "b", runId: started.id },
    });
  });

  it("fail(): saves the patch and the errors, keeps the state and its timers", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const timers = store.listTimers(sent.runId as string);
    const result = await engine.send(login, visitor, "verify", { code: "0" });
    expect(result).toEqual({
      applied: true,
      state: "otp",
      runId: sent.runId,
      errors: { code: "That code is not right" },
    });
    expect(store.getRun(sent.runId as string)).toMatchObject({
      state: "otp",
      rev: 3,
      data: { attempts: 1 },
    });
    expect(store.listTimers(sent.runId as string)).toEqual(timers);
    expect(trace.entered).toEqual(["identify", "otp"]);
  });

  it("fail() on a first event: creates the run in the initial state with its timers", async () => {
    const login = loginFlow();
    const result = await engine.send(login, visitor, "submit", { identifier: "ab" });
    const runId = result.runId as string;
    expect(result).toEqual({
      applied: true,
      state: "identify",
      runId,
      errors: { identifier: "Too short" },
    });
    expect(store.getRun(runId)).toMatchObject({ state: "identify", rev: 2, endedAt: null });
    expect(store.listTimers(runId)).toEqual([
      expect.objectContaining({ dueAt: clock + 10 * MINUTE, target: { state: "identify" } }),
    ]);
    expect(store.listEffects(runId).map((effect) => effect.key)).toEqual([`run:${runId}:1:hello`]);
  });

  it("a data patch the data schema rejects: throws naming the flow, nothing saved", async () => {
    const login = loginFlow();
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    for (let i = 0; i < 5; i++) await engine.send(login, visitor, "verify", { code: "0" });
    const before = store.getRun(sent.runId as string);
    const failure = await rejection(engine.send(login, visitor, "verify", { code: "0" }));
    expect(failure.code).toBe("FLOW_DATA");
    expect(failure.message).toContain('flow "login"');
    expect(failure.message).toContain("attempts must be a number up to 5");
    expect(store.getRun(sent.runId as string)).toEqual(before);
  });

  it("a handler that returns no decision: throws, nothing saved", async () => {
    const broken = flow("broken", {
      initial: "a",
      states: { a: { on: { go: { handle: (() => undefined) as never } } } },
    });
    const run = await broken.start({}, { key: visitor });
    const failure = await rejection(engine.send(broken, visitor, "go"));
    expect(failure.code).toBe("FLOW_HANDLER");
    expect(failure.message).toContain('event "go"');
    expect(store.getRun(run.id)?.rev).toBe(1);
  });

  it("to() an unknown state: throws naming it", async () => {
    const broken = flow("broken", {
      initial: "a",
      states: { a: { on: { go: { handle: ({ to }) => to("nowhere" as "a") } } } },
    });
    await broken.start({}, { key: visitor });
    const failure = await rejection(engine.send(broken, visitor, "go"));
    expect(failure.code).toBe("FLOW_HANDLER");
    expect(failure.message).toContain('"nowhere"');
  });

  it("a handler that throws: the error propagates, nothing saved", async () => {
    const broken = flow("broken", {
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              handle: () => {
                throw new Error("lookup failed");
              },
            },
          },
        },
      },
    });
    const run = await broken.start({}, { key: visitor });
    await expect(engine.send(broken, visitor, "go")).rejects.toThrow("lookup failed");
    expect(store.getRun(run.id)?.rev).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 2: entering a state: enter, timers, effects, final, idle
// ---------------------------------------------------------------------------

describe("send(): entering the target state", () => {
  it("runs enter after the handler with the merged data; effects are queued rows", async () => {
    const login = loginFlow();
    const result = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const runId = result.runId as string;
    expect(store.listEffects(runId)).toEqual([
      expect.objectContaining({ step: 1, name: "hello" }),
      {
        id: expect.stringMatching(/^eff_/),
        runId,
        step: 2,
        name: "send-code",
        args: { accountId: "ada" },
        key: `run:${runId}:2:send-code`,
        status: "queued",
        attempts: 0,
        nextAt: clock,
        leaseUntil: null,
        lastError: null,
        createdAt: clock,
        firstAttemptAt: null,
      },
    ]);
    // The rows are handed on after commit; the runner resolves each function by name.
    const queued = commits.at(-1)?.effects.find((effect) => effect.name === "send-code");
    expect(queued?.args).toEqual({ accountId: "ada" });
  });

  it("replaces the old state's timers with the new state's", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: visitor });
    expect(store.listTimers(run.id)).toEqual([
      expect.objectContaining({
        stateEntry: 1,
        dueAt: clock + 10 * MINUTE,
        target: { state: "identify" },
      }),
    ]);
    clock += MINUTE;
    await engine.send(login, visitor, "submit", { identifier: "ada" });
    expect(store.listTimers(run.id)).toEqual([
      {
        id: expect.stringMatching(/^tmr_/),
        runId: run.id,
        stateEntry: 2,
        dueAt: clock + 5 * MINUTE,
        target: { effect: "remind" },
        leaseUntil: null,
        firedAt: null,
        attempts: 0,
        firstAttemptAt: null,
        lastError: null,
        failedAt: null,
      },
      expect.objectContaining({
        stateEntry: 2,
        dueAt: clock + 10 * MINUTE,
        target: { state: "identify" },
      }),
    ]);
  });

  it("re-entering the same state runs enter again and resets its timers", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const runId = sent.runId as string;
    const before = store.listTimers(runId);
    clock += MINUTE;
    await engine.send(login, visitor, "resend");
    expect(trace.entered).toEqual(["identify", "otp", "otp"]);
    const after = store.listTimers(runId);
    expect(after).toHaveLength(2);
    expect(after.map((timer) => timer.id)).not.toContain(before[0].id);
    expect(after.map((timer) => timer.dueAt)).toEqual(before.map((timer) => timer.dueAt + MINUTE));
    expect(after.every((timer) => timer.stateEntry === 3)).toBe(true);
    expect(store.listEffects(runId).map((effect) => effect.key)).toContain(
      `run:${runId}:3:send-code`,
    );
  });

  it("a final state ends the run, cancels its timers and frees the key", async () => {
    const login = loginFlow();
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const runId = sent.runId as string;
    const result = await engine.send(login, visitor, "verify", { code: "123456" });
    expect(result).toEqual({ applied: true, state: "done", runId });
    expect(store.getRun(runId)).toMatchObject({ state: "done", endedAt: clock, idleAt: null });
    expect(store.listTimers(runId)).toEqual([]);
    expect(store.listEffects(runId).at(-1)?.name).toBe("welcome");
    expect(store.findLiveRun("login", "v1")).toBeNull();
  });

  it("each step resets the idle clock", async () => {
    const login = loginFlow();
    const sent = await engine.send(login, visitor, "submit", { identifier: "ada" });
    clock += 20 * MINUTE;
    await engine.send(login, visitor, "back");
    expect(store.getRun(sent.runId as string)?.idleAt).toBe(clock + 30 * MINUTE);
  });
});

// ---------------------------------------------------------------------------
// Task 2: creation runs the initial state's enter and after
// ---------------------------------------------------------------------------

describe("start(): the initial state is entered", () => {
  it("runs the initial enter, queues its effects and adds its timers", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const run = await login.start({}, { key: visitor });
    expect(trace.entered).toEqual(["identify"]);
    expect(store.listEffects(run.id).map((effect) => effect.key)).toEqual([
      `run:${run.id}:1:hello`,
    ]);
    expect(store.listTimers(run.id)).toHaveLength(1);
    expect(commits.at(-1)?.run.id).toBe(run.id);
  });

  it("a key with a live run: enter does not run again", async () => {
    const trace: Trace = { handled: [], entered: [] };
    const login = loginFlow(trace);
    const run = await login.start({}, { key: visitor });
    await login.start({}, { key: visitor });
    expect(trace.entered).toEqual(["identify"]);
    expect(store.listEffects(run.id)).toHaveLength(1);
  });

  it("enter's db.write commits with the start", async () => {
    db.exec("CREATE TABLE audit (note TEXT)");
    const audited = flow("audited", {
      initial: "a",
      states: {
        a: {
          enter: ({ db: access }) =>
            access.write((tx) => {
              tx.query("INSERT INTO audit (note) VALUES ('started')").run();
            }),
        },
      },
    });
    await audited.start({}, { key: visitor });
    expect(db.query("SELECT note FROM audit").all()).toEqual([{ note: "started" }]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the commit: rev conflicts and db.write
// ---------------------------------------------------------------------------

describe("send(): the commit", () => {
  // A handler that bumps the stored rev while it runs, as a concurrent step would.
  function racingFlow(races: number, calls: { count: number }) {
    return flow("racing", {
      initial: "a",
      effects: { arrived: () => "arrived" },
      states: {
        a: {
          on: {
            go: {
              handle: ({ run, to, db: access }) => {
                calls.count += 1;
                access.write((tx) => {
                  tx.query("INSERT INTO audit (note) VALUES ('go')").run();
                });
                if (calls.count <= races) {
                  const stored = store.getRun(run.id);
                  if (stored !== null)
                    store.updateRun({ ...stored, rev: stored.rev + 1 }, stored.rev);
                }
                return to("b");
              },
            },
          },
        },
        b: { enter: ({ effect }) => effect("arrived") },
      },
    });
  }

  beforeEach(() => db.exec("CREATE TABLE audit (note TEXT)"));

  it("a rev conflict: reloads, runs the handler once more and applies", async () => {
    const calls = { count: 0 };
    const racing = racingFlow(1, calls);
    const run = await racing.start({}, { key: visitor });
    const result = await engine.send(racing, visitor, "go");
    expect(result).toEqual({ applied: true, state: "b", runId: run.id });
    expect(calls.count).toBe(2);
    expect(store.getRun(run.id)?.rev).toBe(3);
    expect(db.query("SELECT note FROM audit").all()).toEqual([{ note: "go" }]);
    // The losing pass queued nothing: one effect row, keyed with the rev it committed at.
    expect(store.listEffects(run.id).map((effect) => effect.key)).toEqual([
      `run:${run.id}:3:arrived`,
    ]);
  });

  it("a conflict with the same event id: the loser gets the winner's stored result", async () => {
    let calls = 0;
    const winner = { applied: true, state: "b", runId: "" };
    const duplicate = flow("duplicate", {
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              handle: ({ run, to, db: access }) => {
                calls += 1;
                access.write((tx) => {
                  tx.query("INSERT INTO audit (note) VALUES ('loser')").run();
                });
                // The same event, sent twice, commits first on another request.
                const stored = store.getRun(run.id);
                if (stored !== null) {
                  store.transaction(() => {
                    store.updateRun({ ...stored, state: "b", rev: stored.rev + 1 }, stored.rev);
                    store.insertEvent({
                      runId: run.id,
                      eventId: "dup",
                      name: "go",
                      input: null,
                      result: { ...winner, runId: run.id },
                      actor: null,
                      sender: "server",
                      at: clock,
                    });
                    db.query("INSERT INTO audit (note) VALUES ('winner')").run();
                  });
                }
                return to("b");
              },
            },
          },
        },
        b: {},
      },
    });
    const run = await duplicate.start({}, { key: visitor });
    const result = await engine.send(duplicate, visitor, "go", undefined, { eventId: "dup" });
    expect(result).toEqual({ ...winner, runId: run.id, duplicate: true });
    expect(calls).toBe(1);
    expect(db.query("SELECT note FROM audit").all()).toEqual([{ note: "winner" }]);
    expect(store.listEvents(run.id).filter((event) => event.eventId === "dup")).toHaveLength(1);
  });

  it("a second conflict: reports conflict, saves nothing and runs no db.write", async () => {
    const calls = { count: 0 };
    const racing = racingFlow(2, calls);
    const run = await racing.start({}, { key: visitor });
    const result = await engine.send(racing, visitor, "go", undefined, { eventId: "g1" });
    expect(result).toEqual({ applied: false, state: "a", reason: "conflict", runId: run.id });
    expect(calls.count).toBe(2);
    expect(store.getEvent(run.id, "g1")).toBeNull();
    expect(db.query("SELECT note FROM audit").all()).toEqual([]);
  });

  it("db.write runs inside the commit, with the step", async () => {
    const calls = { count: 0 };
    const racing = racingFlow(0, calls);
    await racing.start({}, { key: visitor });
    await engine.send(racing, visitor, "go");
    expect(db.query("SELECT note FROM audit").all()).toEqual([{ note: "go" }]);
  });

  function writingFlow(write: (tx: Database) => void) {
    return flow("writing", {
      initial: "a",
      effects: { shipped: () => "shipped" },
      states: {
        a: {
          on: {
            go: {
              handle: ({ to, db: access }) => {
                access.write((tx) => {
                  tx.query("INSERT INTO audit (note) VALUES ('first')").run();
                });
                access.write(write);
                return to("b");
              },
            },
          },
        },
        b: {
          enter: ({ effect }) => effect("shipped"),
          after: { "1h": "a" },
        },
      },
    });
  }

  it("a db.write that throws: the whole step rolls back, writes included", async () => {
    const writing = writingFlow(() => {
      throw new Error("stock gone");
    });
    const run = await writing.start({}, { key: visitor });
    await expect(engine.send(writing, visitor, "go", undefined, { eventId: "w1" })).rejects.toThrow(
      "stock gone",
    );
    expect(store.getRun(run.id)).toMatchObject({ state: "a", rev: 1 });
    expect(store.getEvent(run.id, "w1")).toBeNull();
    expect(store.listTimers(run.id)).toEqual([]);
    expect(store.listEffects(run.id)).toEqual([]);
    expect(db.query("SELECT note FROM audit").all()).toEqual([]);
  });

  it("a db.write that throws on a first event: the created run rolls back whole", async () => {
    const creating = flow("creating", {
      initial: "a",
      effects: { hello: () => "hello" },
      states: {
        a: {
          enter: ({ effect }) => effect("hello"),
          after: { "1h": "b" },
          on: {
            go: {
              handle: ({ fail, db: access }) => {
                access.write(() => {
                  throw new Error("stock gone");
                });
                return fail({ stock: "gone" });
              },
            },
          },
        },
        b: {},
      },
    });
    await expect(engine.send(creating, visitor, "go")).rejects.toThrow("stock gone");
    expect(store.findLiveRun("creating", "v1")).toBeNull();
    for (const table of [
      "fast_flow_runs",
      "fast_flow_events",
      "fast_flow_timers",
      "fast_flow_effects",
    ]) {
      expect(db.query(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  it("a db.write that returns a Promise: rejected and rolled back", async () => {
    const writing = writingFlow((async () => undefined) as (tx: Database) => void);
    const run = await writing.start({}, { key: visitor });
    await expect(engine.send(writing, visitor, "go")).rejects.toThrow(/synchronous/);
    expect(store.getRun(run.id)?.state).toBe("a");
    expect(db.query("SELECT note FROM audit").all()).toEqual([]);
  });

  it("commitStep(): a created run whose update conflicts throws, so nothing commits", () => {
    const run = {
      id: "run_aaaaaaaaaaaaaaaaaaaaaa",
      flow: "login",
      version: "v1",
      key: "v1",
      state: "identify",
      data: {},
      rev: 1,
      idleAt: null,
      createdAt: clock,
      updatedAt: clock,
      endedAt: null,
      erasedAt: null,
    };
    const event = {
      runId: run.id,
      eventId: "e1",
      name: "submit",
      input: null,
      result: null,
      actor: null,
      sender: "server" as const,
      at: clock,
    };
    const plan = {
      create: { run, event: { ...event, eventId: "$start" } },
      update: { run: { ...run, rev: 2 }, expectedRev: 7, event },
      enter: null,
      effects: [],
      writes: [],
    };
    const compiled = loginFlow()._compiled;
    expect(() => store.transaction(() => commitStep(store, compiled, plan, clock))).toThrow(
      /changed while it was created/,
    );
    expect(store.getRun(run.id)).toBeNull();
  });

  it("onCommit: called after the commit with the run and its queued effects", async () => {
    const login = loginFlow();
    const result = await engine.send(login, visitor, "submit", { identifier: "ada" });
    const commit = commits.at(-1);
    expect(commit?.run).toEqual(store.getRun(result.runId as string) ?? undefined);
    expect(commit?.effects.map((effect) => effect.name)).toEqual(["hello", "send-code"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: handler and enter run outside the write transaction
// ---------------------------------------------------------------------------

describe("send(): handler and enter hold no write lock", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fast-flow-step-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("another connection can write while the handler and enter run", async () => {
    const file = join(dir, "flows.db");
    const fileStore = createSqliteFlowStore(new Database(file));
    fileStore.database.exec("CREATE TABLE audit (note TEXT)");
    const other = new Database(file);
    // No waiting: a held write lock would fail at once with SQLITE_BUSY.
    other.exec("PRAGMA busy_timeout = 0");
    const writeElsewhere = (note: string): void => {
      other.query("INSERT INTO audit (note) VALUES (?)").run(note);
    };
    // The probe works: inside a write transaction the other connection is refused.
    expect(() => fileStore.transaction(() => writeElsewhere("inside"))).toThrow();
    const locking = flow("locking", {
      initial: "a",
      states: {
        a: {
          on: {
            go: {
              handle: async ({ to }) => {
                writeElsewhere("handler");
                return to("b");
              },
            },
          },
        },
        b: { enter: () => writeElsewhere("enter") },
      },
    });
    const fileEngine = createFlowEngine({ store: fileStore, now: () => clock });
    await fileEngine.send(locking, visitor, "go");
    expect(other.query("SELECT note FROM audit").all()).toEqual([
      { note: "handler" },
      { note: "enter" },
    ]);
    other.close();
    fileStore.close();
  });
});
