import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { MemoryAdapter } from "../../../cache/src/adapters/memory";
import { RedisAdapter } from "../../../cache/src/adapters/redis";
import { type Cache, createCache } from "../../../cache/src/cache";
import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { handleFlowEvent } from "../../src/flow/endpoint";
import {
  _setFlowLiveRecheckTimeout,
  FLOW_LIVE_RECHECK_MS,
  handleFlowLive,
} from "../../src/flow/live";
import {
  _flowLiveListenerCount,
  _setFlowLiveBridge,
  FLOW_LIVE_CHANNEL,
  type FlowLiveBridge,
} from "../../src/flow/live-bus";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import { _responseSetCookies, _runWithResponseCookies } from "../../src/server/cookie";
import { objectSchema } from "./helpers";

// PRD-150 task 3 (FR5): GET /_fast/flow/<name> streams a run's changes to every open page
// of it. Subscribing is authorized as an event is; pushes carry rev and no errors.

let restoreDom = false;
beforeAll(() => {
  restoreDom = GlobalRegistrator.isRegistered;
  if (restoreDom) void GlobalRegistrator.unregister();
});
afterAll(() => {
  if (restoreDom) GlobalRegistrator.register();
});

let store: FlowStore;
let clock: number;
let engine: FlowEngine;
const open: (() => void)[] = [];

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
});

afterEach(async () => {
  for (const close of open.splice(0)) close();
  await _setFlowLiveBridge(null);
  _setFlowEngine(null);
});

function wizardFlow() {
  return flow("wizard", {
    from: "page",
    initial: "start",
    view: ({ data }) => ({ bumps: typeof data.bumps === "number" ? data.bumps : 0 }),
    states: {
      start: { on: { begin: "details" } },
      details: {
        on: {
          bump: {
            handle: ({ data, to }) =>
              to("details", { bumps: (typeof data.bumps === "number" ? data.bumps : 0) + 1 }),
          },
          hook: { from: "server", handle: "review" },
          next: "review",
        },
      },
      review: { on: { back: "details" } },
    },
  });
}

function onboardingFlow() {
  return flow("onboarding", {
    per: "user",
    from: "page",
    initial: "welcome",
    states: {
      welcome: { on: { next: "profile" } },
      profile: { on: { done: "finished" } },
      finished: { final: true },
    },
  });
}

function orderFlow() {
  return flow("order", {
    data: objectSchema<{ orderId: string; owner: string }>({ required: ["orderId", "owner"] }),
    per: ({ orderId }: { orderId: string }) => orderId,
    access: ({ data, session }) =>
      Object.is((session as { userId?: string } | null)?.userId, data.owner),
    initial: "checkout",
    states: {
      checkout: { on: { pay: { from: "page", handle: "paid" } } },
      paid: { final: true },
    },
  });
}

interface Message {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

interface Stream {
  readonly status: number;
  readonly type: string | null;
  readonly text: string;
  /** The next message, or null when none arrives within `ms`. */
  next(ms?: number): Promise<Message | null>;
  /** True once the server ended the stream. */
  ended(): boolean;
  close(): void;
}

// Read on every request, so a test can sign the user out mid-stream.
interface Who {
  readonly cookie?: string;
  user?: unknown;
  session?: unknown;
}

function withContext(who: Who) {
  return <T>(req: Request, fn: () => Promise<T>): Promise<T> =>
    serverStorage.run(
      { ...createRequestContext(req), user: who.user ?? null, session: who.session ?? null },
      fn,
    );
}

async function subscribe(path: string, who: Who = {}): Promise<Stream> {
  const controller = new AbortController();
  const headers = new Headers({ Accept: "text/event-stream" });
  if (who.cookie) headers.set("Cookie", who.cookie);
  const request = new Request(`http://localhost${path}`, { headers, signal: controller.signal });
  const response = await handleFlowLive(request, { withContext: withContext(who) });
  const type = response.headers.get("content-type");
  if (!type?.includes("text/event-stream")) {
    return {
      status: response.status,
      type,
      text: await response.text(),
      next: async () => null,
      ended: () => true,
      close: () => undefined,
    };
  }
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let closed = false;
  let done = false;
  let reading: ReturnType<typeof reader.read> | null = null;
  const close = (): void => {
    if (closed) return;
    closed = true;
    controller.abort();
    void reader.cancel().catch(() => undefined);
  };
  open.push(close);
  async function next(ms = 200): Promise<Message | null> {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const lines = block.split("\n");
        const event = lines.find((line) => line.startsWith("event: "))?.slice(7);
        const data = lines.find((line) => line.startsWith("data: "))?.slice(6);
        if (event === undefined || data === undefined) continue;
        return { event, data: JSON.parse(data) as Record<string, unknown> };
      }
      // A read that timed out stays pending: the next call takes its chunk.
      reading ??= reader.read();
      const chunk = await Promise.race([reading, Bun.sleep(ms).then(() => "timeout" as const)]);
      if (chunk === "timeout") return null;
      reading = null;
      if (chunk.done) {
        done = true;
        return null;
      }
      buffer += decoder.decode(chunk.value);
    }
  }
  return { status: response.status, type, text: "", next, ended: () => done, close };
}

let nextId = 0;
function eventId(): string {
  nextId += 1;
  return `ev_live${String(nextId).padStart(19, "0")}`;
}

async function post(
  path: string,
  body: unknown,
  who: Who = {},
): Promise<{ status: number; cookies: string[]; body: Record<string, unknown> }> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (who.cookie) headers.set("Cookie", who.cookie);
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const box = { request, jar: undefined };
  const response = await _runWithResponseCookies(box, () =>
    handleFlowEvent(request, { withContext: withContext(who) }),
  );
  return {
    status: response.status,
    cookies: _responseSetCookies(box),
    body: (await response.json()) as Record<string, unknown>,
  };
}

/** A visitor's run, made by the page's first event; returns its Cookie header. */
async function visitorRun(): Promise<string> {
  const sent = await post("/_fast/flow/wizard/begin", { eventId: eventId(), state: "start" });
  const line = sent.cookies.find((entry) => entry.startsWith(`${flowCookieName("wizard")}=`));
  return (line as string).split(";")[0];
}

function runIdOf(cookie: string): string {
  return cookie.split("=")[1];
}

// ---------------------------------------------------------------------------
// Task 3: what a subscription gets first
// ---------------------------------------------------------------------------

describe("handleFlowLive(): per visitor", () => {
  it("the cookie's run: an event stream whose first message is the run now, without errors or id", async () => {
    wizardFlow();
    const cookie = await visitorRun();
    const stream = await subscribe("/_fast/flow/wizard", { cookie });
    expect(stream.status).toBe(200);
    expect(stream.type).toContain("text/event-stream");
    const first = await stream.next();
    expect(first?.event).toBe("flow");
    expect(first?.data).toMatchObject({ state: "details", rev: 2, view: { bumps: 0 }, id: null });
    expect(first?.data).not.toHaveProperty("errors");
    expect(typeof first?.data.now).toBe("number");
    expect(typeof first?.data.started).toBe("number");
    expect(JSON.stringify(first?.data)).not.toContain(runIdOf(cookie));
  });

  it("no run yet (no cookie, or one naming no run): idle, and the stream ends", async () => {
    wizardFlow();
    for (const cookie of [undefined, `${flowCookieName("wizard")}=run_0000000000000000000000`]) {
      const stream = await subscribe("/_fast/flow/wizard", { cookie });
      expect(stream.status).toBe(200);
      expect((await stream.next())?.event).toBe("idle");
      expect(await stream.next()).toBeNull();
    }
  });

  it("9a: a visitor's run id in ?run= grants nothing: 404", async () => {
    wizardFlow();
    const cookie = await visitorRun();
    const stream = await subscribe(`/_fast/flow/wizard?run=${runIdOf(cookie)}`);
    expect(stream.status).toBe(404);
  });

  it("an unknown flow: the endpoint's 404", async () => {
    wizardFlow();
    const stream = await subscribe("/_fast/flow/nope");
    expect(stream.status).toBe(404);
    expect(stream.type).toContain("application/problem+json");
  });

  it("a POST to the stream's path is 405", async () => {
    wizardFlow();
    const response = await handleFlowLive(
      new Request("http://localhost/_fast/flow/wizard", { method: "POST" }),
      { withContext: withContext({}) },
    );
    expect(response.status).toBe(405);
  });
});

describe("handleFlowLive(): per user and keyed runs", () => {
  it("per user signed out: idle; signed in: the user's run", async () => {
    onboardingFlow();
    const out = await subscribe("/_fast/flow/onboarding");
    expect((await out.next())?.event).toBe("idle");
    await post(
      "/_fast/flow/onboarding/next",
      { eventId: eventId(), state: "welcome" },
      { user: { id: "u1" } },
    );
    const stream = await subscribe("/_fast/flow/onboarding", { user: { id: "u1" } });
    expect((await stream.next())?.data).toMatchObject({ state: "profile", rev: 2 });
  });

  it("per user: a run another user moves never reaches this user's stream", async () => {
    onboardingFlow();
    const stream = await subscribe("/_fast/flow/onboarding", { user: { id: "u1" } });
    expect((await stream.next())?.data).toMatchObject({ state: "welcome", rev: 0 });
    await post(
      "/_fast/flow/onboarding/next",
      { eventId: eventId(), state: "welcome" },
      { user: { id: "u2" } },
    );
    expect(await stream.next()).toBeNull();
  });

  it("per user: the user's next run reaches the same stream", async () => {
    onboardingFlow();
    const stream = await subscribe("/_fast/flow/onboarding", { user: { id: "u1" } });
    await stream.next();
    await post(
      "/_fast/flow/onboarding/next",
      { eventId: eventId(), state: "welcome" },
      { user: { id: "u1" } },
    );
    expect((await stream.next())?.data).toMatchObject({ state: "profile", rev: 2 });
  });

  it("keyed: ?run= with access() allowing it streams the run", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const stream = await subscribe(`/_fast/flow/order?run=${run.id}`, {
      session: { userId: "u1" },
    });
    expect((await stream.next())?.data).toMatchObject({ state: "checkout", id: run.id });
    await order.send({ id: run.id }, "pay");
    expect((await stream.next())?.data).toMatchObject({ state: "paid" });
  });

  it("keyed: access() refusing, an unknown run or no run at all: the same 404 as the endpoint", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const event = await post(
      `/_fast/flow/order/pay?run=${run.id}`,
      { eventId: eventId() },
      {
        session: { userId: "u2" },
      },
    );
    for (const path of [
      `/_fast/flow/order?run=${run.id}`,
      "/_fast/flow/order?run=run_0000000000000000000000",
      "/_fast/flow/order?run=nonsense",
      "/_fast/flow/order",
    ]) {
      const stream = await subscribe(path, { session: { userId: "u2" } });
      expect(stream.status).toBe(404);
      expect(JSON.parse(stream.text)).toEqual(event.body);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 3: pushes, fan-out and the multi-process seam
// ---------------------------------------------------------------------------

describe("handleFlowLive(): pushes", () => {
  it("fan-out: an event sent from one tab reaches every open stream of the run, with rev", async () => {
    wizardFlow();
    const cookie = await visitorRun();
    const one = await subscribe("/_fast/flow/wizard", { cookie });
    const two = await subscribe("/_fast/flow/wizard", { cookie });
    await one.next();
    await two.next();
    await post("/_fast/flow/wizard/bump", { eventId: eventId(), state: "details" }, { cookie });
    for (const stream of [one, two]) {
      const pushed = await stream.next();
      expect(pushed?.event).toBe("flow");
      expect(pushed?.data).toMatchObject({ state: "details", rev: 3, view: { bumps: 1 } });
      expect(pushed?.data).not.toHaveProperty("errors");
    }
  });

  it("another visitor's run moving pushes nothing to this one", async () => {
    wizardFlow();
    const mine = await visitorRun();
    const theirs = await visitorRun();
    const stream = await subscribe("/_fast/flow/wizard", { cookie: mine });
    await stream.next();
    await post(
      "/_fast/flow/wizard/next",
      { eventId: eventId(), state: "details" },
      { cookie: theirs },
    );
    expect(await stream.next()).toBeNull();
  });

  it("a server-side transition pushes too", async () => {
    const wizard = wizardFlow();
    const cookie = await visitorRun();
    const stream = await subscribe("/_fast/flow/wizard", { cookie });
    await stream.next();
    await wizard.send({ id: runIdOf(cookie) }, "hook");
    expect((await stream.next())?.data).toMatchObject({ state: "review", rev: 3 });
  });

  it("a timer's transition pushes", async () => {
    flow("timed", {
      from: "page",
      initial: "wait",
      states: { wait: { on: { go: "held" } }, held: { after: { "1m": "released" } }, released: {} },
    });
    const sent = await post("/_fast/flow/timed/go", { eventId: eventId(), state: "wait" });
    const cookie = (sent.cookies[0] as string).split(";")[0];
    const stream = await subscribe("/_fast/flow/timed", { cookie });
    expect((await stream.next())?.data).toMatchObject({ state: "held" });
    clock += 60_000;
    const [timer] = store.listTimers(runIdOf(cookie));
    await engine.fireTimer(timer);
    expect((await stream.next())?.data).toMatchObject({ state: "released", timers: [] });
  });

  it("a closed stream stops receiving", async () => {
    wizardFlow();
    const cookie = await visitorRun();
    const stream = await subscribe("/_fast/flow/wizard", { cookie });
    await stream.next();
    expect(_flowLiveListenerCount()).toBe(1);
    stream.close();
    await Bun.sleep(10);
    // Unsubscribed, not just unread.
    expect(_flowLiveListenerCount()).toBe(0);
    await post("/_fast/flow/wizard/next", { eventId: eventId(), state: "details" }, { cookie });
    expect(await stream.next()).toBeNull();
  });

  it("a new run replacing the cookie's ended one tells the old run's streams to reconnect", async () => {
    flow("quiz", {
      from: "page",
      initial: "ask",
      states: { ask: { on: { answer: "done" } }, done: { final: true } },
    });
    const first = await post("/_fast/flow/quiz/answer", { eventId: eventId(), state: "ask" });
    const cookie = (first.cookies[0] as string).split(";")[0];
    const stream = await subscribe("/_fast/flow/quiz", { cookie });
    expect((await stream.next())?.data).toMatchObject({ state: "done" });
    const again = await post(
      "/_fast/flow/quiz/answer",
      { eventId: eventId(), state: "done" },
      { cookie },
    );
    expect(again.status).toBe(200);
    expect((await stream.next())?.event).toBe("moved");
  });
});

describe("live updates across processes: the pub/sub seam", () => {
  function fakeBridge(): FlowLiveBridge & {
    published: { channel: string; payload: unknown }[];
    deliver(payload: unknown): void;
  } {
    const handlers: ((payload: unknown) => void)[] = [];
    const bridge = {
      published: [] as { channel: string; payload: unknown }[],
      async publish(channel: string, payload: unknown) {
        bridge.published.push({ channel, payload });
      },
      async subscribe(channel: string, handler: (payload: unknown) => void) {
        expect(channel).toBe(FLOW_LIVE_CHANNEL);
        handlers.push(handler);
        return async () => {
          handlers.splice(handlers.indexOf(handler), 1);
        };
      },
      deliver(payload: unknown) {
        for (const handler of handlers) handler(payload);
      },
    };
    return bridge;
  }

  it("a change here is published once for the other processes, naming the run and not its data", async () => {
    wizardFlow();
    const bridge = fakeBridge();
    await _setFlowLiveBridge(bridge);
    const cookie = await visitorRun();
    await Promise.resolve();
    expect(bridge.published).toHaveLength(1);
    const [{ channel, payload }] = bridge.published;
    expect(channel).toBe(FLOW_LIVE_CHANNEL);
    expect(payload).toMatchObject({ change: { flow: "wizard", runId: runIdOf(cookie) } });
    expect(JSON.stringify(payload)).not.toContain("bumps");
  });

  it("a change another process published reaches this process's streams; its own echo is ignored", async () => {
    wizardFlow();
    const bridge = fakeBridge();
    await _setFlowLiveBridge(bridge);
    const cookie = await visitorRun();
    const stream = await subscribe("/_fast/flow/wizard", { cookie });
    await stream.next();
    // Our own message coming back over Redis is not a second push.
    bridge.deliver(bridge.published[0]?.payload);
    expect(await stream.next(50)).toBeNull();
    // The other process wrote to the shared store, then published.
    const run = store.getRun(runIdOf(cookie)) as NonNullable<ReturnType<FlowStore["getRun"]>>;
    store.transaction(() => store.updateRun({ ...run, state: "review", rev: 3 }, 2));
    bridge.deliver({
      origin: "another-process",
      change: { flow: "wizard", runId: run.id, key: run.key },
    });
    expect((await stream.next())?.data).toMatchObject({ state: "review", rev: 3 });
  });

  it("garbage on the channel is ignored", async () => {
    wizardFlow();
    const bridge = fakeBridge();
    await _setFlowLiveBridge(bridge);
    expect(() => bridge.deliver("nonsense")).not.toThrow();
    expect(() => bridge.deliver({ origin: "x", change: { runId: 1 } })).not.toThrow();
  });
});

// An @fast/cache instance is the bridge as it is: memory always, Redis when one answers.
const REDIS_URL = process.env.REDIS_TEST_URL ?? "redis://127.0.0.1:6379";

async function redisReachable(): Promise<boolean> {
  try {
    const client = new Bun.RedisClient(REDIS_URL, {
      connectionTimeout: 500,
      autoReconnect: false,
      maxRetries: 0,
    });
    await client.connect();
    client.close();
    return true;
  } catch {
    return false;
  }
}

const hasRedis = await redisReachable();

// Two caches, as two processes would hold: memory ones share one adapter to share a bus.
function memoryPair(): [Cache, Cache] {
  const adapter = new MemoryAdapter();
  return [createCache({ adapter }), createCache({ adapter })];
}

function redisPair(): [Cache, Cache] {
  return [
    createCache({ adapter: new RedisAdapter({ url: REDIS_URL }) }),
    createCache({ adapter: new RedisAdapter({ url: REDIS_URL }) }),
  ];
}

for (const backend of [
  { name: "memory", pair: memoryPair, skip: false },
  { name: "redis", pair: redisPair, skip: !hasRedis },
]) {
  const suite = backend.skip ? describe.skip : describe;
  suite(`flows.pubsub: an @fast/cache on ${backend.name}`, () => {
    it("publishes this process's changes and pushes another process's", async () => {
      wizardFlow();
      const [cache, observer] = backend.pair();
      const seen: unknown[] = [];
      const stopObserving = await observer.subscribe(FLOW_LIVE_CHANNEL, (payload) =>
        seen.push(payload),
      );
      try {
        await _setFlowLiveBridge(cache);
        const cookie = await visitorRun();
        const stream = await subscribe("/_fast/flow/wizard", { cookie });
        await stream.next();
        const run = store.getRun(runIdOf(cookie)) as NonNullable<ReturnType<FlowStore["getRun"]>>;
        await Bun.sleep(50);
        expect(seen).toContainEqual(
          expect.objectContaining({ change: expect.objectContaining({ runId: run.id }) }),
        );
        store.transaction(() => store.updateRun({ ...run, state: "review", rev: 3 }, 2));
        await observer.publish(FLOW_LIVE_CHANNEL, {
          origin: "another-process",
          change: { flow: "wizard", runId: run.id, key: run.key },
        });
        expect((await stream.next(500))?.data).toMatchObject({ state: "review", rev: 3 });
      } finally {
        await _setFlowLiveBridge(null);
        await stopObserving();
        await cache.close();
        await observer.close();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Task 3 review: every push is authorized again, as a new subscription would be
// ---------------------------------------------------------------------------

describe("handleFlowLive(): re-authorized before each push", () => {
  it("keyed: access() refusing mid-stream pushes nothing and ends the stream", async () => {
    let allowed = true;
    const gated = flow("gated", {
      per: ({ id }: { id: string }) => id,
      access: () => allowed,
      initial: "a",
      states: { a: { on: { go: "b" } }, b: {} },
    });
    const run = await gated.start({ id: "g1" });
    const stream = await subscribe(`/_fast/flow/gated?run=${run.id}`);
    expect((await stream.next())?.data).toMatchObject({ state: "a" });
    allowed = false;
    await gated.send({ id: run.id }, "go");
    expect(await stream.next()).toBeNull();
    expect(stream.ended()).toBe(true);
    expect(_flowLiveListenerCount()).toBe(0);
  });

  it("keyed: access() still allowing it: the push goes out", async () => {
    const gated = flow("gated", {
      per: ({ id }: { id: string }) => id,
      access: () => true,
      initial: "a",
      states: { a: { on: { go: "b" } }, b: {} },
    });
    const run = await gated.start({ id: "g1" });
    const stream = await subscribe(`/_fast/flow/gated?run=${run.id}`);
    await stream.next();
    await gated.send({ id: run.id }, "go");
    expect((await stream.next())?.data).toMatchObject({ state: "b" });
  });

  it("per user: the session ending mid-stream pushes nothing and ends the stream", async () => {
    onboardingFlow();
    const who: Who = { user: { id: "u1" } };
    const stream = await subscribe("/_fast/flow/onboarding", who);
    await stream.next();
    who.user = null;
    await post(
      "/_fast/flow/onboarding/next",
      { eventId: eventId(), state: "welcome" },
      { user: { id: "u1" } },
    );
    expect(await stream.next()).toBeNull();
    expect(stream.ended()).toBe(true);
  });

  it("per user: another user signed in on the same stream's request ends it too", async () => {
    onboardingFlow();
    const who: Who = { user: { id: "u1" } };
    const stream = await subscribe("/_fast/flow/onboarding", who);
    await stream.next();
    who.user = { id: "u2" };
    await post(
      "/_fast/flow/onboarding/next",
      { eventId: eventId(), state: "welcome" },
      { user: { id: "u1" } },
    );
    expect(await stream.next()).toBeNull();
    expect(stream.ended()).toBe(true);
  });
});

describe("handleFlowLive(): a re-check that hangs", () => {
  afterEach(() => _setFlowLiveRecheckTimeout(null));

  it("closes the stream after the timeout, with nothing sent", async () => {
    _setFlowLiveRecheckTimeout(50);
    expect(FLOW_LIVE_RECHECK_MS).toBe(5_000);
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    let calls = 0;
    const hanging = <T>(req: Request, fn: () => Promise<T>): Promise<T> => {
      calls += 1;
      // The subscription's own check passes; the app's middleware then hangs.
      if (calls > 1) return new Promise<T>(() => undefined);
      return withContext({ session: { userId: "u1" } })(req, fn);
    };
    const request = new Request(`http://localhost/_fast/flow/order?run=${run.id}`);
    const response = await handleFlowLive(request, { withContext: hanging });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain("event: flow");
    await order.send({ id: run.id }, "pay");
    const rest = await Promise.race([
      reader.read(),
      Bun.sleep(1_000).then(() => "still open" as const),
    ]);
    expect(rest).toEqual({ done: true, value: undefined });
    expect(_flowLiveListenerCount()).toBe(0);
  });
});

describe("handleFlowLive(): a visitor's run is never reached by id", () => {
  function visitorWithAccess() {
    return flow("wizard", {
      from: "page",
      access: () => true,
      initial: "start",
      states: {
        start: { on: { begin: "details" } },
        details: { on: { next: "review" } },
        review: {},
      },
    });
  }

  it("?run= naming a visitor run is 404 even when access() allows everything", async () => {
    visitorWithAccess();
    const cookie = await visitorRun();
    const stream = await subscribe(`/_fast/flow/wizard?run=${runIdOf(cookie)}`);
    expect(stream.status).toBe(404);
  });

  it("the event endpoint answers the same 404 for it", async () => {
    visitorWithAccess();
    const cookie = await visitorRun();
    const sent = await post(`/_fast/flow/wizard/next?run=${runIdOf(cookie)}`, {
      eventId: eventId(),
      state: "details",
    });
    expect(sent.status).toBe(404);
    expect(store.getRun(runIdOf(cookie))?.state).toBe("details");
  });
});

describe("live-bus: a bridge that fails to publish", () => {
  it("is logged, and local streams still get the push", async () => {
    wizardFlow();
    const errors = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await _setFlowLiveBridge({
        publish: () => Promise.reject(new Error("redis down")),
        subscribe: async () => async () => undefined,
      });
      const cookie = await visitorRun();
      const stream = await subscribe("/_fast/flow/wizard", { cookie });
      await stream.next();
      await post("/_fast/flow/wizard/next", { eventId: eventId(), state: "details" }, { cookie });
      expect((await stream.next())?.data).toMatchObject({ state: "review" });
      expect(errors.mock.calls.some((call) => String(call[0]).includes("[flows]"))).toBe(true);
      expect(errors.mock.calls.some((call) => String(call[1]).includes("redis down"))).toBe(true);
    } finally {
      errors.mockRestore();
    }
  });
});
