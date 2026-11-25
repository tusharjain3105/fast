import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
  flowMessageCookieName,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { handleFlowEvent } from "../../src/flow/endpoint";
import { _resetFlowRegistry } from "../../src/flow/registry";
import type { MiddlewareEntry } from "../../src/middleware/types";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import { _responseSetCookies, _runWithResponseCookies } from "../../src/server/cookie";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { isString, objectSchema, shape } from "./helpers";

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
  location: string | null;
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
  readonly origin?: string;
  readonly middleware?: readonly MiddlewareEntry[];
  readonly headers?: Readonly<Record<string, string>>;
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
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  const request = new Request(`${options.origin ?? "http://localhost"}${path}`, {
    method: options.method ?? "POST",
    headers,
    body,
  });
  const box = { request, jar: undefined };
  const response = await _runWithResponseCookies(box, () =>
    handleFlowEvent(request, {
      middleware: options.middleware
        ? { entries: options.middleware, routesDir: "/app/routes" }
        : undefined,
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
    location: response.headers.get("location"),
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
  return `ev_test${String(nextId).padStart(19, "0")}`;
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

  it("over https, and in production: the __Host- cookie, Secure, read back the same way", async () => {
    loginFlow();
    const json = { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } };
    const sent = await post("/_fast/flow/login/submit", { json, origin: "https://example.com" });
    const line = sent.cookies.find((cookie) => cookie.startsWith("__Host-fast-flow-login="));
    expect(line).toContain("Secure");
    expect(line).toContain("Path=/");
    expect(line).not.toContain("Domain");
    const runId = cookieValue(sent.cookies, "__Host-fast-flow-login") as string;
    const next = await post("/_fast/flow/login/back", {
      json: { eventId: eventId(), state: "otp" },
      origin: "https://example.com",
      cookie: `__Host-fast-flow-login=${runId}`,
    });
    expect(next.body).toMatchObject({ applied: true, state: "identify" });
    // A plain-named cookie a sibling subdomain could plant is not read over https.
    const planted = await post("/_fast/flow/login/back", {
      json: { eventId: eventId(), state: "identify" },
      origin: "https://example.com",
      cookie: `fast-flow-login=${runId}`,
    });
    expect(planted.status).toBe(409);

    const before = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "production";
    try {
      const prod = await post("/_fast/flow/login/submit", {
        json: { eventId: eventId(), state: "identify", input: { email: "x@example.com" } },
      });
      expect(prod.cookies.some((cookie) => cookie.startsWith("__Host-fast-flow-login="))).toBe(
        true,
      );
    } finally {
      Bun.env.NODE_ENV = before;
    }
  });

  it("in development over http: the plain name, not Secure", async () => {
    loginFlow();
    const sent = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } },
    });
    const line = sent.cookies.find((cookie) => cookie.startsWith("fast-flow-login=")) ?? "";
    expect(line).not.toContain("Secure");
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
    // The final state offers the flow's start events, to begin again.
    expect(sent.body).toMatchObject({ applied: true, state: "done", events: ["submit"] });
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

  it("a replay in the same millisecond as the next step still grants nothing", async () => {
    loginFlow();
    const json = { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } };
    const first = await post("/_fast/flow/login/submit", { json });
    const runId = cookieValue(first.cookies, flowCookieName("login")) as string;
    // The clock does not move: updatedAt is the same, only rev tells the steps apart.
    await post("/_fast/flow/login/resend", {
      json: { eventId: eventId(), state: "otp" },
      cookie: `${flowCookieName("login")}=${runId}`,
    });
    const replay = await post("/_fast/flow/login/submit", { json });
    expect(replay.status).toBe(409);
    expect(replay.cookies).toEqual([]);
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

  it("a final state offers the start events; sending one from it starts a new run", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "a@example.com" });
    const cookie = `${flowCookieName("login")}=${run.id}`;
    const done = await post("/_fast/flow/login/verify", {
      json: { eventId: eventId(), state: "otp" },
      cookie,
    });
    expect(done.body).toMatchObject({ state: "done", events: ["submit"] });
    const again = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "done", input: { email: "b@example.com" } },
      cookie,
    });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ state: "otp", view: { email: "b@example.com" } });
    expect(cookieValue(again.cookies, flowCookieName("login"))).not.toBe(run.id);
  });

  it("an ended run behind the cookie: an event of the initial state starts a new run", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "a@example.com" });
    await login.send({ id: run.id }, "verify");
    const sent = await post("/_fast/flow/login/submit", {
      // A native form carries no state shown, so there is no stale check to pass.
      json: { eventId: eventId(), input: { email: "b@example.com" } },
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

  it("a server-only event, an unknown event and an unknown flow: the same 404", async () => {
    loginFlow();
    const answers = await Promise.all(
      ["login/webhook", "login/nonsense", "nope/submit"].map((path) =>
        post(`/_fast/flow/${path}`, { json: { eventId: eventId() } }),
      ),
    );
    for (const sent of answers) {
      expect(sent.status).toBe(404);
      expect(sent.type).toContain("application/problem+json");
      expect(sent.text).toBe(answers[0].text);
    }
    expect(store.listRuns("login", {}).length).toBe(0);
  });

  it("the flow's middleware runs before any name is looked up: its 401 wins over a bad name", async () => {
    loginFlow();
    const guard: MiddlewareEntry = {
      prefix: "",
      filePath: "/app/routes/_middleware.ts",
      middleware: async () => new Response("Sign in", { status: 401 }),
    };
    for (const path of ["nope/submit", "login/webhook", "login/submit"]) {
      const sent = await post(`/_fast/flow/${path}`, { raw: "{broken", middleware: [guard] });
      expect(sent.status).toBe(401);
    }
  });

  it("a GET is 405", async () => {
    loginFlow();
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
    // 22 characters at least: about 128 bits when random.
    const short = await post("/_fast/flow/login/submit", {
      json: { eventId: "ev_" + "a".repeat(18), input: { email: "ada@example.com" } },
    });
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ issues: [{ path: ["eventId"] }] });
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

  it("a server-only event on a run the session cannot open: the same 404", async () => {
    const order = orderFlow();
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const sent = await post(`/_fast/flow/order/refund?run=${run.id}`, {
      json: { eventId: eventId() },
      session: { userId: "u2" },
    });
    expect(sent.status).toBe(404);
  });

  it("access() that throws: a hidden 500, nothing applied", async () => {
    const order = flow("risky", {
      per: ({ orderId }: { orderId: string }) => orderId,
      access: () => {
        throw new Error("session store down: token abc123");
      },
      initial: "checkout",
      states: {
        checkout: { on: { pay: { from: "page", handle: "paid" } } },
        paid: { final: true },
      },
    });
    const run = await order.start({ orderId: "o1" });
    const request = new Request(`http://localhost/_fast/flow/risky/pay?run=${run.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: eventId(), state: "checkout" }),
    });
    const response = await handleFlowEvent(request, { hideErrors: true });
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("abc123");
    expect(store.getRun(run.id)?.state).toBe("checkout");
  });

  it("a keyed run's first event is server-only: the page cannot create one", async () => {
    orderFlow();
    const sent = await post("/_fast/flow/order/pay", {
      json: { eventId: eventId(), state: "checkout", input: { card: "4242" } },
      session: { userId: "u1" },
    });
    expect(sent.status).toBe(404);
    expect(store.listRuns("order", {}).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 3: forms without JavaScript (FR4): a native post answers 303 to its page
// ---------------------------------------------------------------------------

const NATIVE = { "Sec-Fetch-Dest": "document", Accept: "text/html" };

function nativePost(
  path: string,
  fields: Record<string, string>,
  options: { cookie?: string; origin?: string; user?: unknown; csrf?: boolean } = {},
): Promise<Sent> {
  const withCsrf = options.csrf ?? true;
  const cookies = [withCsrf ? `fast-csrf=${CSRF}` : "", options.cookie ?? ""].filter(Boolean);
  return post(path, {
    form: { ...(withCsrf ? { _csrf: CSRF } : {}), ...fields },
    cookie: cookies.join("; ") || undefined,
    headers: NATIVE,
    origin: options.origin,
    user: options.user,
  });
}

interface Message {
  state?: string;
  errors?: Record<string, string>;
  notice?: string;
  error?: string;
}

function messageOf(sent: Sent, name = flowMessageCookieName("login")): Message | undefined {
  const value = cookieValue(sent.cookies, name);
  if (Object.is(value, undefined) || Object.is(value, "")) return undefined;
  return JSON.parse(decodeURIComponent(value as string)) as Message;
}

describe("handleFlowEvent(): a native form post (no JavaScript)", () => {
  it("applied: 303 to the return path, the visitor cookie set, no message", async () => {
    loginFlow();
    const sent = await nativePost("/_fast/flow/login/submit", {
      email: "ada@example.com",
      _event: eventId(),
      _state: "identify",
      _return: "/login?from=home",
    });
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/login?from=home");
    expect(sent.text).toBe("");
    const runId = cookieValue(sent.cookies, flowCookieName("login"));
    expect(runId).toMatch(/^run_/);
    expect(store.getRun(runId as string)?.state).toBe("otp");
    expect(messageOf(sent)).toBeUndefined();
  });

  it("the return path is a same-origin path only; anything else is /", async () => {
    loginFlow();
    const cases: [string, string][] = [
      ["//evil.example/x", "/"],
      ["https://evil.example/", "/"],
      ["/\\evil.example", "/"],
      ["javascript:alert(1)", "/"],
      ["login", "/"],
      ["/a\nb", "/"],
      ["", "/"],
      ["/..//evil.example", "/"],
      ["/a/..//evil.example", "/"],
      ["/%2e%2e//evil.example", "/"],
      ["/ok/path?q=1#frag", "/ok/path?q=1"],
    ];
    for (const [given, expected] of cases) {
      const sent = await nativePost("/_fast/flow/login/submit", {
        email: "nope",
        _event: eventId(),
        _state: "identify",
        _return: given,
      });
      expect(sent.status).toBe(303);
      expect(sent.location).toBe(expected);
    }
    const missing = await nativePost("/_fast/flow/login/submit", {
      email: "nope",
      _event: eventId(),
      _state: "identify",
    });
    expect(missing.location).toBe("/");
  });

  it("input errors: 303, and the field errors in a one-time HttpOnly cookie for that flow", async () => {
    loginFlow();
    const sent = await nativePost("/_fast/flow/login/submit", {
      wrong: "hunter2-typed-value",
      _event: eventId(),
      _state: "identify",
      _return: "/login",
    });
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/login");
    expect(messageOf(sent)).toEqual({ state: "identify", errors: { email: "Expected a string" } });
    const line = sent.cookies.find((cookie) =>
      cookie.startsWith(`${flowMessageCookieName("login")}=`),
    );
    expect(line).toContain("HttpOnly");
    expect(line).toContain("SameSite=Lax");
    expect(line).toContain("Path=/");
    expect(line).toContain("Max-Age=60");
    expect(line).not.toContain("Secure");
    // Never the input typed, and no run was created to name.
    expect(line).not.toContain("hunter2");
    expect(store.listRuns("login", {}).length).toBe(0);
    expect(cookieValue(sent.cookies, flowCookieName("login"))).toBeUndefined();
  });

  it("fail() errors: applied, 303, the errors in the message; the run id is never in it", async () => {
    loginFlow();
    const sent = await nativePost("/_fast/flow/login/submit", {
      email: "nope",
      _event: eventId(),
      _state: "identify",
      _return: "/login",
    });
    expect(sent.status).toBe(303);
    const runId = cookieValue(sent.cookies, flowCookieName("login")) as string;
    expect(messageOf(sent)).toEqual({ state: "identify", errors: { email: "Not an email" } });
    const line = sent.cookies.find((cookie) =>
      cookie.startsWith(`${flowMessageCookieName("login")}=`),
    );
    expect(line).not.toContain(runId);
    expect(line).not.toContain("nope");
  });

  it("over https: the message cookie is __Host- and Secure", async () => {
    loginFlow();
    const sent = await nativePost(
      "/_fast/flow/login/submit",
      { _event: eventId(), _state: "identify", _return: "/login" },
      { origin: "https://example.com", cookie: `__Host-fast-csrf=${CSRF}` },
    );
    const name = `__Host-${flowMessageCookieName("login")}`;
    const line = sent.cookies.find((cookie) => cookie.startsWith(`${name}=`));
    expect(line).toContain("Secure");
    expect(messageOf(sent, name)?.errors).toEqual({ email: "Expected a string" });
  });

  it("a stale tab: 303 with the notice", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
    const sent = await nativePost(
      "/_fast/flow/login/submit",
      { email: "x@example.com", _event: eventId(), _state: "identify", _return: "/login" },
      { cookie: `${flowCookieName("login")}=${run.id}` },
    );
    expect(sent.status).toBe(303);
    expect(messageOf(sent)).toEqual({ state: "otp", notice: "This step was already completed" });
  });

  it("no CSRF token: 303 to /, the form's fields unread and no cookie written", async () => {
    loginFlow();
    const noToken = await nativePost(
      "/_fast/flow/login/submit",
      { email: "ada@example.com", _event: eventId(), _return: "/login" },
      { csrf: false, cookie: `${flowMessageCookieName("login")}=${encodeURIComponent("{}")}` },
    );
    expect(noToken.status).toBe(303);
    expect(noToken.location).toBe("/");
    expect(noToken.cookies).toEqual([]);
    expect(store.listRuns("login", {}).length).toBe(0);
  });

  it("an unknown flow: 303, and no message cookie under its name", async () => {
    loginFlow();
    const sent = await nativePost("/_fast/flow/ghost/x", { _event: eventId(), _return: "/login" });
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/login");
    expect(sent.cookies.filter((line) => !line.startsWith("fast-csrf="))).toEqual([]);
  });

  it("refusals are 303 too: an unknown event, nobody signed in", async () => {
    loginFlow();
    onboardingFlow();
    const unknown = await nativePost("/_fast/flow/login/nope", {
      _event: eventId(),
      _return: "/login",
    });
    expect(unknown.status).toBe(303);
    expect(messageOf(unknown)).toEqual({ error: "refused" });

    const signedOut = await nativePost("/_fast/flow/onboarding/next", {
      _event: eventId(),
      _state: "welcome",
      _return: "/welcome",
    });
    expect(signedOut.status).toBe(303);
    expect(messageOf(signedOut, flowMessageCookieName("onboarding"))).toEqual({
      error: "unauthorized",
    });
    expect(store.listRuns("onboarding", {}).length).toBe(0);
  });

  it("the same rendered form submitted twice: applied once, both 303", async () => {
    loginFlow();
    const id = eventId();
    const fields = { email: "ada@example.com", _event: id, _state: "identify", _return: "/login" };
    const first = await nativePost("/_fast/flow/login/submit", fields);
    const runId = cookieValue(first.cookies, flowCookieName("login")) as string;
    const again = await nativePost("/_fast/flow/login/submit", fields, {
      cookie: `${flowCookieName("login")}=${runId}`,
    });
    expect(again.status).toBe(303);
    expect(again.location).toBe("/login");
    expect(messageOf(again)).toBeUndefined();
    expect(sentCodes).toBe(1);
    expect(store.getRun(runId)?.rev).toBe(2);
    // Resubmitted without the cookie (the first answer was lost): still the one run.
    const lost = await nativePost("/_fast/flow/login/submit", fields);
    expect(lost.status).toBe(303);
    expect(store.listRuns("login", {}).length).toBe(1);
    expect(sentCodes).toBe(1);
  });

  it("errors too large for a cookie are cut to fit, never sent whole", async () => {
    flow("big", {
      from: "page",
      initial: "form",
      states: {
        form: {
          on: {
            send: {
              handle: ({ fail }) =>
                fail(
                  Object.fromEntries(
                    Array.from({ length: 50 }, (_, i) => [`field${i}`, "x".repeat(200)]),
                  ),
                ),
            },
          },
        },
      },
    });
    const sent = await nativePost("/_fast/flow/big/send", {
      _event: eventId(),
      _state: "form",
      _return: "/big",
    });
    expect(sent.status).toBe(303);
    const line = sent.cookies.find((cookie) =>
      cookie.startsWith(`${flowMessageCookieName("big")}=`),
    );
    const value = (line as string).split(";")[0].split("=")[1];
    expect(value.length).toBeLessThanOrEqual(2048);
    const message = messageOf(sent, flowMessageCookieName("big")) as Message;
    expect(Object.keys(message.errors ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(message.errors ?? {}).length).toBeLessThan(50);
  });

  it("a bare form post (curl, a server's fetch: no Sec-Fetch-Dest, no Accept naming html) gets JSON", async () => {
    loginFlow();
    const variants: Record<string, string>[] = [
      {},
      { Accept: "*/*" },
      { Accept: "application/json" },
    ];
    for (const headers of variants) {
      const sent = await post("/_fast/flow/login/submit", {
        form: { _csrf: CSRF, _event: eventId(), _state: "identify", email: "ada@example.com" },
        cookie: `fast-csrf=${CSRF}`,
        headers,
      });
      expect(sent.status).toBe(200);
      expect(sent.body).toMatchObject({ applied: true, state: "otp" });
    }
    const html = await post("/_fast/flow/login/submit", {
      form: { _csrf: CSRF, _event: eventId(), _state: "identify", _return: "/x" },
      cookie: `fast-csrf=${CSRF}`,
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    expect(html.status).toBe(303);
  });

  it("a form body asking for JSON, or a JSON body, keeps the JSON answers", async () => {
    loginFlow();
    const json = await post("/_fast/flow/login/submit", {
      json: { eventId: eventId(), state: "identify", input: { email: "ada@example.com" } },
      headers: NATIVE,
    });
    expect(json.status).toBe(200);
    expect(json.body).toMatchObject({ applied: true, state: "otp" });
    const fetched = await post("/_fast/flow/login/submit", {
      form: { _csrf: CSRF, _event: eventId(), _state: "identify", _return: "/x" },
      cookie: `fast-csrf=${CSRF}`,
      headers: { "Sec-Fetch-Dest": "empty", Accept: "*/*" },
    });
    expect(fetched.status).toBe(422);
  });

  it("a final server error: 303, and the message says server-error", async () => {
    strictFlow();
    const sent = await nativePost("/_fast/flow/strict/submit", {
      email: "a@b.c",
      _event: eventId(),
      _state: "welcome",
      _return: "/strict",
    });
    expect(sent.status).toBe(303);
    expect(messageOf(sent, flowMessageCookieName("strict"))).toEqual({ error: "server-error" });
  });
});

// ---------------------------------------------------------------------------
// Final errors: a step that fails the same way every time is not worth a resend
// ---------------------------------------------------------------------------

function looksLikeEmail(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && value.includes("@"));
}

function strictFlow() {
  return flow("strict", {
    data: shape<{ email?: string }>({ email: looksLikeEmail }),
    from: "page",
    initial: "welcome",
    states: {
      welcome: {
        on: {
          // The user report: a fail() patch that breaks the data schema.
          submit: {
            input: emailSchema(),
            handle: ({ fail }) => fail({ email: "User does not exist" }, { email: "nobody" }),
          },
          // A handler that returns something that is not a decision.
          vague: { handle: () => undefined as never },
          crash: {
            handle: () => {
              throw new Error("the auth service is down: secret-token");
            },
          },
          busy: {
            handle: () => {
              throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
            },
          },
        },
      },
    },
  });
}

async function postStrict(
  event: string,
  options: { hideErrors: boolean; logged?: string[] },
): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const request = new Request(`http://localhost/_fast/flow/strict/${event}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId: eventId(), state: "welcome", input: { email: "a@b.c" } }),
  });
  const response = await _runWithResponseCookies({ request, jar: undefined }, () =>
    handleFlowEvent(request, {
      hideErrors: options.hideErrors,
      onError: (describe) => options.logged?.push(describe),
      withContext: (req, fn) =>
        serverStorage.run({ ...createRequestContext(req), user: null, session: null }, fn),
    }),
  );
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as Record<string, unknown>, text };
}

describe("handleFlowEvent(): final errors", () => {
  it("a patch breaking the data schema: 500 with retry: false, the code, flow, state and event", async () => {
    strictFlow();
    const logged: string[] = [];
    const sent = await postStrict("submit", { hideErrors: false, logged });
    expect(sent.status).toBe(500);
    expect(sent.body).toMatchObject({
      retry: false,
      code: "FLOW_DATA",
      flow: "strict",
      state: "welcome",
      event: "submit",
    });
    expect(String(sent.body.detail)).toContain("data does not match its schema");
    expect(String(sent.body.detail)).toContain('state "welcome", event "submit"');
    expect(logged).toEqual(['flow strict.submit in state "welcome"']);
    // The failed step never committed: no run was created.
    expect(store.listRuns("strict", {})).toHaveLength(0);
  });

  it("hidden errors (production): still final, with nothing of the reason", async () => {
    strictFlow();
    const sent = await postStrict("submit", { hideErrors: true });
    expect(sent.status).toBe(500);
    expect(sent.body.retry).toBe(false);
    expect(sent.body.requestId).toBeString();
    for (const leak of ["code", "detail", "state"]) expect(sent.body[leak]).toBeUndefined();
  });

  it("a handler returning no decision (a FlowError) is final in production too", async () => {
    strictFlow();
    expect((await postStrict("vague", { hideErrors: true })).body.retry).toBe(false);
    const dev = await postStrict("vague", { hideErrors: false });
    expect(dev.body).toMatchObject({ retry: false, code: "FLOW_HANDLER" });
  });

  it("a plain thrown Error: final in development, transient (resent) in production", async () => {
    strictFlow();
    const dev = await postStrict("crash", { hideErrors: false });
    expect(dev.status).toBe(500);
    expect(dev.body.retry).toBe(false);
    expect(dev.body.code).toBeUndefined();
    const prod = await postStrict("crash", { hideErrors: true });
    expect(prod.status).toBe(500);
    expect(prod.body.retry).toBeUndefined();
    expect(prod.text).not.toContain("secret-token");
  });

  it("a busy or locked database is transient everywhere", async () => {
    strictFlow();
    for (const hideErrors of [false, true]) {
      const sent = await postStrict("busy", { hideErrors });
      expect(sent.status).toBe(500);
      expect(sent.body.retry).toBeUndefined();
    }
  });
});
