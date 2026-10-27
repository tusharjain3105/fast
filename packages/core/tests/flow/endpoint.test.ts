import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { handleFlowEvent } from "../../src/flow/endpoint";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import { _responseSetCookies, _runWithResponseCookies } from "../../src/server/cookie";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { objectSchema, shape, isString } from "./helpers";

// Issues name their field, as Zod's and Valibot's do.
function emailSchema(): StandardSchemaV1<unknown, { email: string }> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        const email = (value as { email?: unknown } | null)?.email;
        if (typeof email === "string") return { value: { email } };
        return { issues: [{ message: "Expected a string", path: ["email"] }] };
      },
    },
  };
}

// PRD-150 task 2 (FR3): POST /_fast/flow/<name>/<event>. CSRF, then from: "page", then
// access(), then the input; the visitor cookie set when the first event creates the run;
// the new state, view and errors, a 409 for a stale tab, or problem+json.

const CSRF = "a".repeat(43);

let store: FlowStore;
let clock: number;
let engine: FlowEngine;
let sentCodes: number;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
  sentCodes = 0;
});

afterEach(() => _setFlowEngine(null));

function loginFlow() {
  return flow("login", {
    data: objectSchema<{ email?: string; attempts: number }>({ defaults: { attempts: 0 } }),
    from: "page",
    initial: "identify",
    view: ({ data }) => ({ email: data.email ?? null }),
    states: {
      identify: {
        on: {
          submit: {
            input: emailSchema(),
            handle: ({ input, to, fail }) =>
              input.email.includes("@")
                ? to("otp", { email: input.email })
                : fail({ email: "Not an email" }),
          },
          webhook: { from: "server", handle: "otp" },
        },
      },
      otp: {
        enter: () => {
          sentCodes += 1;
        },
        on: {
          verify: { handle: ({ to }) => to("done") },
          resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
          back: "identify",
          boom: {
            handle: () => {
              throw new Error("database password is hunter2");
            },
          },
        },
      },
      done: { final: true },
    },
  });
}

function onboardingFlow() {
  return flow("onboarding", {
    per: "user",
    from: "page",
    initial: "welcome",
    states: { welcome: { on: { next: "profile" } }, profile: {} },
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
      checkout: {
        on: {
          pay: { from: "page", input: shape<{ card: string }>({ card: isString }), handle: "paid" },
          refund: "checkout",
        },
      },
      paid: { final: true },
    },
  });
}

interface Sent {
  status: number;
  type: string | null;
  body: Record<string, unknown>;
  text: string;
  cookies: string[];
}

interface PostOptions {
  readonly json?: unknown;
  readonly form?: Record<string, string>;
  readonly raw?: string;
  readonly contentType?: string;
  readonly cookie?: string;
  readonly user?: unknown;
  readonly session?: unknown;
  readonly method?: string;
}

async function post(path: string, options: PostOptions = {}): Promise<Sent> {
  const headers = new Headers();
  let body: BodyInit | undefined;
  if (!Object.is(options.json, undefined)) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  } else if (options.form) {
    body = new URLSearchParams(options.form);
  } else if (!Object.is(options.raw, undefined)) {
    headers.set("Content-Type", options.contentType ?? "application/json");
    body = options.raw;
  }
  if (options.cookie) headers.set("Cookie", options.cookie);
  const request = new Request(`http://localhost${path}`, {
    method: options.method ?? "POST",
    headers,
    body,
  });
  const box = { request, jar: undefined };
  const response = await _runWithResponseCookies(box, () =>
    handleFlowEvent(request, {
      withContext: (req, fn) =>
        serverStorage.run(
          {
            ...createRequestContext(req),
            user: options.user ?? null,
            session: options.session ?? null,
          },
          fn,
        ),
    }),
  );
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Not JSON: the assertion reads `text`.
  }
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: parsed,
    text,
    cookies: _responseSetCookies(box),
  };
}

function cookieValue(cookies: string[], name: string): string | undefined {
  for (const line of cookies) {
    const [pair] = line.split(";");
    const [key, value] = pair.split("=");
    if (Object.is(key.trim(), name)) return value;
  }
  return undefined;
}

let nextId = 0;
function eventId(): string {
  nextId += 1;
  return `ev_test${String(nextId).padStart(8, "0")}`;
}

// ---------------------------------------------------------------------------
// Task 2: the visitor cookie and the answer
// ---------------------------------------------------------------------------

describe("handleFlowEvent(): per visitor", () => {
  it("the first event creates the run and sets the HttpOnly visitor cookie", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({
      applied: true,
      state: "otp",
      view: { email: "ada@example.com" },
      errors: {},
      rev: 2,
      events: ["verify", "resend", "back", "boom"],
      now: clock,
    });
    const runId = cookieValue(sent.cookies, flowCookieName("login"));
    expect(runId).toMatch(/^run_/);
    const line = sent.cookies.find((cookie) => cookie.startsWith("fast-flow-login="));
    expect(line).toContain("HttpOnly");
    expect(line).toContain("SameSite=Lax");
    expect(line).toContain("Path=/");
    expect(store.getRun(runId as string)?.state).toBe("otp");
  });

  it("9a: the visitor's run id never appears in an answer", async () => {
    loginFlow();
    const first = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } },
    });
    const runId = cookieValue(first.cookies, flowCookieName("login")) as string;
    expect(first.body.id).toBeNull();
    expect(first.text).not.toContain(runId);
    const cookie = `${flowCookieName("login")}=${runId}`;
    for (const json of [
      { eventId: eventId(), state: "otp", input: null },
      { eventId: eventId(), state: "identify", input: null },
    ]) {
      const sent = await post("/_fast/flow/login/back", { json, cookie });
      expect(sent.text).not.toContain(runId);
    }
  });

  it("the cookie's run takes the next event, and no new cookie is set", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const sent = await post("/_fast/flow/login/verify", {
      json: { eventId: eventId(), state: "otp" },
      cookie: `${flowCookieName("login")}=${run.id}`,
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ applied: true, state: "done", events: [] });
    expect(sent.cookies).toEqual([]);
    expect(store.getRun(run.id)?.state).toBe("done");
  });

  it("the same event id answers the same and applies once (U2)", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    const cookie = `${flowCookieName("login")}=${run.id}`;
    const json = { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } };
    const first = await post("/_fast/flow/login/submit", { json, cookie });
    const again = await post("/_fast/flow/login/submit", { json, cookie });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ applied: true, state: "otp", duplicate: true });
    expect({ ...again.body, duplicate: undefined }).toEqual({
      ...first.body,
      duplicate: undefined,
    });
    expect(sentCodes).toBe(1);
  });

  it("the first event resent without its cookie (the answer was lost) is the same run, re-issued", async () => {
    loginFlow();
    const json = { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } };
    const first = await post("/_fast/flow/login/submit", { json });
    const again = await post("/_fast/flow/login/submit", { json });
    expect(again.body).toMatchObject({ state: "otp", duplicate: true });
    const runId = cookieValue(first.cookies, flowCookieName("login"));
    expect(cookieValue(again.cookies, flowCookieName("login"))).toBe(runId);
    expect(sentCodes).toBe(1);
    expect(store.listRuns("login", {}).length).toBe(1);
  });

  for (const [label, next] of [
    ["moved on", "back"],
    ["ended", "verify"],
  ] as const) {
    it(`once the run ${label}, that first event id grants nothing without the cookie`, async () => {
      loginFlow();
      const json = { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } };
      const first = await post("/_fast/flow/login/submit", { json });
      const runId = cookieValue(first.cookies, flowCookieName("login")) as string;
      clock += 1_000;
      const cookie = `${flowCookieName("login")}=${runId}`;
      await post(`/_fast/flow/login/${next}`, {
        json: { eventId: eventId(), state: "otp" },
        cookie,
      });
      const replay = await post("/_fast/flow/login/submit", { json });
      expect(replay.status).toBe(409);
      expect(replay.cookies).toEqual([]);
      expect(replay.body).toMatchObject({ state: "identify", rev: 0, view: { email: null } });
      expect(replay.text).not.toContain(runId);
    });
  }

  it("an ended run behind the cookie: an event of the initial state starts a new run", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "a@example.com" });
    await login.send({ id: run.id }, "verify");
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "b@example.com" } },
      cookie: `${flowCookieName("login")}=${run.id}`,
    });
    expect(sent.status).toBe(200);
    const next = cookieValue(sent.cookies, flowCookieName("login"));
    expect(next).toMatch(/^run_/);
    expect(next).not.toBe(run.id);
  });

  it("fail(): 200 with the field errors and the state kept", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "nope" } },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({
      applied: true,
      state: "identify",
      errors: { email: "Not an email" },
    });
  });

  it("an event with no input schema takes none: input is passed as sent", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const sent = await post("/_fast/flow/login/back", {
      json: { eventId: eventId(), state: "otp" },
      cookie: `${flowCookieName("login")}=${run.id}`,
    });
    expect(sent.body).toMatchObject({ applied: true, state: "identify" });
  });

  it("a cooldown: 429 with the cooldowns, nothing applied", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const cookie = `${flowCookieName("login")}=${run.id}`;
    await post("/_fast/flow/login/resend", { json: { eventId: eventId(), state: "otp" }, cookie });
    clock += 5_000;
    const sent = await post("/_fast/flow/login/resend", {
      json: { eventId: eventId(), state: "otp" },
      cookie,
    });
    expect(sent.status).toBe(429);
    expect(sent.body).toMatchObject({
      applied: false,
      state: "otp",
      cooldowns: { resend: clock + 25_000 },
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: a stale tab gets 409 with the current state and view (U18)
// ---------------------------------------------------------------------------

describe("handleFlowEvent(): stale tabs", () => {
  it("the state shown is not the run's: 409 with the current state and view, nothing applied", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const before = store.getRun(run.id)?.rev;
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "x@example.com" } },
      cookie: `${flowCookieName("login")}=${run.id}`,
    });
    expect(sent.status).toBe(409);
    expect(sent.body).toMatchObject({
      applied: false,
      state: "otp",
      view: { email: "ada@example.com" },
    });
    expect(store.getRun(run.id)?.rev).toBe(before);
  });

  it("an event the current state does not offer: 409", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/verify", { json: { eventId: eventId() } });
    expect(sent.status).toBe(409);
    expect(sent.body).toMatchObject({ state: "identify", applied: false });
    expect(sent.cookies).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: refusals, in order: CSRF, from, access(), input
// ---------------------------------------------------------------------------

describe("handleFlowEvent(): refusals", () => {
  it("CSRF first: a form body without the token is 403, whatever else is wrong", async () => {
    loginFlow();
    for (const path of [
      "/_fast/flow/login/submit",
      "/_fast/flow/login/webhook",
      "/_fast/flow/nope/x",
    ]) {
      const sent = await post(path, { form: { email: "ada@example.com" } });
      expect(sent.status).toBe(403);
      expect(sent.text).toContain("CSRF");
    }
    expect(store.listRuns("login", {}).length).toBe(0);
  });

  it("a form body with the token is read as the input", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      form: { email: "ada@example.com", _csrf: CSRF, _event: eventId(), _state: "identify" },
      cookie: `fast-csrf=${CSRF}`,
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ state: "otp", view: { email: "ada@example.com" } });
  });

  it("JSON needs no token: a cross-site page cannot send it without a preflight", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), input: { email: "ada@example.com" } },
    });
    expect(sent.status).toBe(200);
  });

  it("an event not marked from: page, or unknown: the same 403", async () => {
    loginFlow();
    const serverOnly = await post("/_fast/flow/login/webhook", { json: { eventId: eventId() } });
    const unknown = await post("/_fast/flow/login/nonsense", { json: { eventId: eventId() } });
    expect(serverOnly.status).toBe(403);
    expect(serverOnly.type).toContain("application/problem+json");
    expect(unknown.status).toBe(403);
    expect(unknown.body).toEqual(serverOnly.body);
    expect(store.listRuns("login", {}).length).toBe(0);
  });

  it("an unknown flow is 404; a GET is 405", async () => {
    loginFlow();
    expect((await post("/_fast/flow/nope/submit", { json: {} })).status).toBe(404);
    expect((await post("/_fast/flow/login/submit", { method: "GET" })).status).toBe(405);
  });

  it("input failing the schema: 422 problem+json with each issue's path, nothing saved", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: 42 } },
    });
    expect(sent.status).toBe(422);
    expect(sent.type).toContain("application/problem+json");
    expect(sent.body).toMatchObject({
      type: "https://fast.dev/errors/validation",
      issues: [{ path: ["email"], message: "Expected a string" }],
    });
    expect(store.listRuns("login", {}).length).toBe(0);
    expect(sent.cookies).toEqual([]);
  });

  it("an unreadable body or a malformed event id: 400 problem+json", async () => {
    loginFlow();
    const broken = await post("/_fast/flow/login/submit", { raw: "{nope" });
    expect(broken.status).toBe(400);
    expect(broken.type).toContain("application/problem+json");
    const badId = await post("/_fast/flow/login/submit", { json: { eventId: "$start" } });
    expect(badId.status).toBe(400);
    const notObject = await post("/_fast/flow/login/submit", { json: [1, 2] });
    expect(notObject.status).toBe(400);
  });

  it("a handler that throws: 500 with a request id, its message hidden", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const request = new Request("http://localhost/_fast/flow/login/boom", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${flowCookieName("login")}=${run.id}`,
      },
      body: JSON.stringify({ eventId: eventId(), state: "otp" }),
    });
    const logged: unknown[] = [];
    const response = await handleFlowEvent(request, {
      hideErrors: true,
      onError: (_describe, error, requestId) => logged.push(error, requestId),
    });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("hunter2");
    const body = JSON.parse(text) as { requestId: string };
    expect(logged[1]).toBe(body.requestId);
  });
});

// ---------------------------------------------------------------------------
// Task 2: per user (10a) and keyed runs with access()
// ---------------------------------------------------------------------------

describe("handleFlowEvent(): per user and keyed runs", () => {
  it("10a: per user with nobody signed in answers 401, and creates nothing", async () => {
    onboardingFlow();
    const sent = await post("/_fast/flow/onboarding/next", {
      json: { eventId: eventId(), state: "welcome" },
    });
    expect(sent.status).toBe(401);
    expect(sent.type).toContain("application/problem+json");
    expect(store.listRuns("onboarding", {}).length).toBe(0);
  });

  it("per user signed in: the user's run, its id in the answer, no cookie", async () => {
    onboardingFlow();
    const sent = await post("/_fast/flow/onboarding/next", {
      json: { eventId: eventId(), state: "welcome" },
      user: { id: "u1" },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ state: "profile" });
    expect(sent.body.id).toMatch(/^run_/);
    expect(sent.cookies).toEqual([]);
    expect(store.findLiveRun("onboarding", "u1")?.state).toBe("profile");
  });

  it("keyed: ?run= and access() allowing it applies the event", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const sent = await post(`/_fast/flow/order/pay?run=${run.id}`, {
      json: { eventId: eventId(), state: "checkout", input: { card: "4242" } },
      session: { userId: "u1" },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ state: "paid", id: run.id });
  });

  it("keyed: access() refusing, an unknown run or no run at all is 404, before the input", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    for (const path of [
      `/_fast/flow/order/pay?run=${run.id}`,
      "/_fast/flow/order/pay?run=run_0000000000000000000000",
      "/_fast/flow/order/pay",
    ]) {
      const sent = await post(path, {
        json: { eventId: eventId(), state: "checkout", input: { card: 1 } },
        session: { userId: "u2" },
      });
      expect(sent.status).toBe(404);
    }
    expect(store.getRun(run.id)?.state).toBe("checkout");
  });

  it("from before access(): a server-only event on a run the session cannot open is 403", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const sent = await post(`/_fast/flow/order/refund?run=${run.id}`, {
      json: { eventId: eventId() },
      session: { userId: "u2" },
    });
    expect(sent.status).toBe(403);
  });
});
