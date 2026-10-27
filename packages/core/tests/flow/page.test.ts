import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { h } from "../../src/dom/h";
import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
  flowPayloadKey,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import type { CookieAPI } from "../../src/server/cookie";
import { isHttpError } from "../../src/server/http-error";
import { _runPrebuild } from "../../src/ssr/prebuild";
import { renderToString } from "../../src/ssr/render";
import { buildStaticPages } from "../../src/ssr/static";
import { objectSchema } from "./helpers";

// PRD-150 task 1 (FR1): use() in a server render resolves the run, renders its real
// state and puts { state, view, errors, rev, id, cooldowns, timers } in the payload.

const MINUTE = 60_000;

let store: FlowStore;
let clock: number;
let engine: FlowEngine;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
});

afterEach(() => _setFlowEngine(null));

// Return types are inferred on purpose: they carry each flow's state and view types.
function loginFlow() {
  return flow("login", {
    data: objectSchema<{ email?: string; attempts: number; secret?: string }>({
      defaults: { attempts: 0 },
    }),
    from: "page",
    idle: "30m",
    initial: "identify",
    view: ({ data }) => ({ email: data.email ?? null }),
    states: {
      identify: {
        on: {
          submit: {
            handle: ({ input, to }) =>
              to("otp", { email: (input as { email: string }).email, secret: "s3cret" }),
          },
        },
      },
      otp: {
        after: { "10m": "identify" },
        on: {
          verify: { handle: ({ fail }) => fail({ code: "That code is not right" }) },
          resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
          finish: "done",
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
    states: {
      welcome: { on: { next: "profile" } },
      profile: {},
    },
  });
}

function orderFlow(access?: (args: { data: { owner: string }; session: unknown }) => boolean) {
  return flow("order", {
    data: objectSchema<{ orderId: string; owner: string }>({ required: ["orderId", "owner"] }),
    per: ({ orderId }: { orderId: string }) => orderId,
    initial: "checkout",
    ...(Object.is(access, undefined) ? {} : { access }),
    states: {
      checkout: { on: { pay: "paid" } },
      paid: { final: true },
    },
  });
}

interface Rendered {
  html: string;
  state: Record<string, unknown>;
}

async function render(
  component: () => Node,
  ctx: Parameters<typeof renderToString>[1] = {},
): Promise<Rendered> {
  const html = await renderToString(component, ctx);
  const json = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  return { html, state: JSON.parse(json?.[1] ?? "{}") as Record<string, unknown> };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the render to fail");
}

function recordingCookies(): { cookies: CookieAPI; written: string[] } {
  const written: string[] = [];
  return {
    written,
    cookies: {
      get: () => undefined,
      set: (name) => void written.push(name),
      delete: (name) => void written.push(name),
    },
  };
}

function rowCount(): number {
  return store.listRuns("login", {}).length;
}

// ---------------------------------------------------------------------------
// per: "visitor": the run id in the fast-flow-<name> cookie
// ---------------------------------------------------------------------------

describe("use(): per visitor", () => {
  it("no cookie: initial state, the view of the default data, and no row created", async () => {
    const login = loginFlow();
    const page = await render(() => h("p", { id: "s" }, login.use().state));
    expect(page.html).toContain(">identify</p>");
    expect(page.state[flowPayloadKey("login")]).toEqual({
      state: "identify",
      view: { email: null },
      errors: {},
      rev: 0,
      started: 0,
      id: null,
      cooldowns: {},
      timers: [],
      now: clock,
      events: ["submit"],
      title: null,
      redirect: null,
    });
    expect(rowCount()).toBe(0);
  });

  it("the cookie names a run: its current state, view, rev, timers and cooldowns", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "ada@example.com" });
    clock += 5_000;
    await login.send({ id: started.id }, "resend");
    const run = await engine.find(login, { id: started.id });

    const page = await render(() => h("p", null, login.use().state), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(page.html).toContain(">otp</p>");
    expect(page.state[flowPayloadKey("login")]).toEqual({
      state: "otp",
      view: { email: "ada@example.com" },
      errors: {},
      rev: run?.rev,
      started: run?.createdAt,
      id: null,
      cooldowns: { resend: clock + 30_000 },
      timers: [{ to: "identify", dueAt: clock + 10 * MINUTE }],
      now: clock,
      events: ["verify", "resend", "finish"],
      title: null,
      redirect: null,
    });
  });

  it("9a: a visitor's run id is nowhere in the page, only in its HttpOnly cookie", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    const page = await render(() => h("p", null, login.use().id ?? "none"), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(page.html).toContain(">none</p>");
    expect(page.html).not.toContain(started.id);
  });

  it("the server's handle renders event() as the endpoint URL and can() from the state", async () => {
    const login = loginFlow();
    const page = await render(() => {
      const run = login.use();
      return h(
        "form",
        { action: run.event("submit") },
        String(run.can("submit")),
        String(run.can("verify")),
      );
    });
    expect(page.html).toContain('action="/_fast/flow/login/submit"');
    expect(page.html).toContain("truefalse");
  });

  it("the payload holds the view only: data never reaches the page", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "ada@example.com" });
    const page = await render(() => h("p", null, login.use().state), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(page.html).not.toContain("s3cret");
    expect(page.html).not.toContain("attempts");
  });

  it("a cookie naming another flow's run, a missing run or junk renders initial", async () => {
    const login = loginFlow();
    const order = orderFlow();
    const other = await order.start({ orderId: "o1", owner: "u1" });
    for (const value of [other.id, "run_doesnotexist000000000000", "not a run id"]) {
      const page = await render(() => h("p", null, login.use().state), {
        cookies: { [flowCookieName("login")]: value },
      });
      expect(page.html).toContain(">identify</p>");
    }
    expect(rowCount()).toBe(0);
  });

  it("an ended run shows its final state until it is cleaned up", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "a@example.com" });
    await login.send({ id: started.id }, "finish");
    const cookies = { [flowCookieName("login")]: started.id };
    expect((await render(() => h("p", null, login.use().state), { cookies })).html).toContain(
      ">done</p>",
    );
    await login.erase({ id: started.id });
    expect((await render(() => h("p", null, login.use().state), { cookies })).html).toContain(
      ">identify</p>",
    );
  });

  it("a final state offers the start events, so a returning visitor can begin again", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "a@example.com" });
    await login.send({ id: started.id }, "finish");
    const page = await render(() => h("p", null, login.use().state), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(page.state[flowPayloadKey("login")]).toMatchObject({
      state: "done",
      events: ["submit"],
    });
  });

  it("over https the run is read from the __Host- cookie only", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "a@example.com" });
    const request = new Request("https://example.com/login");
    const secure = await render(() => h("p", null, login.use().state), {
      request,
      cookies: { [`__Host-${flowCookieName("login")}`]: started.id },
    });
    expect(secure.html).toContain(">otp</p>");
    const planted = await render(() => h("p", null, login.use().state), {
      request,
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(planted.html).toContain(">identify</p>");
  });

  it("idle too long: expired, saved as the engine would", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    clock += 31 * MINUTE;
    const page = await render(() => h("p", null, login.use().state), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect(page.html).toContain(">expired</p>");
    expect((await engine.find(login, { id: started.id }))?.state).toBe("expired");
  });

  it("errors are empty on a render: fail() errors answer the event that caused them", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: started.id }, "submit", { email: "a@example.com" });
    await login.send({ id: started.id }, "verify", { code: "1" });
    const page = await render(() => h("p", null, login.use().state), {
      cookies: { [flowCookieName("login")]: started.id },
    });
    expect((page.state[flowPayloadKey("login")] as { errors: unknown }).errors).toEqual({});
  });

  it("two components reading the same run share one payload entry", async () => {
    const login = loginFlow();
    const page = await render(() =>
      h("div", null, h("p", null, login.use().state), h("p", null, login.use().state)),
    );
    expect(Object.keys(page.state).filter((key) => key.startsWith("flow:"))).toEqual([
      flowPayloadKey("login"),
    ]);
  });
});

// ---------------------------------------------------------------------------
// per: "user": the signed-in user's id
// ---------------------------------------------------------------------------

describe("use(): per user", () => {
  it("reads the run of Fast.server.user.id", async () => {
    const onboarding = onboardingFlow();
    const started = await onboarding.start({}, { key: { user: "u1" } });
    await onboarding.send({ id: started.id }, "next");
    const page = await render(() => h("p", null, onboarding.use().state), {
      user: { id: "u1" },
    });
    expect(page.html).toContain(">profile</p>");
    const other = await render(() => h("p", null, onboarding.use().state), {
      user: { id: "u2" },
    });
    expect(other.html).toContain(">welcome</p>");
    expect(store.listRuns("onboarding", {}).length).toBe(1);
  });

  it("10a: nobody signed in renders initial with no run; the first event answers 401", async () => {
    const onboarding = onboardingFlow();
    const page = await render(() => h("p", null, onboarding.use().state));
    expect(page.html).toContain(">welcome</p>");
    expect(page.state[flowPayloadKey("onboarding")]).toMatchObject({
      state: "welcome",
      id: null,
      rev: 0,
    });
    expect(store.listRuns("onboarding", {}).length).toBe(0);
  });

  it("a user's run id may be on the page: the session, not the id, opens it", async () => {
    const onboarding = onboardingFlow();
    const started = await onboarding.start({}, { key: { user: "u1" } });
    const page = await render(() => h("a", { href: onboarding.use().event("next") }), {
      user: { id: "u1" },
    });
    expect(page.state[flowPayloadKey("onboarding")]).toMatchObject({ id: started.id });
    // The session finds the run; only a keyed use() names it in the event URL.
    expect(page.html).toContain('href="/_fast/flow/onboarding/next"');
  });
});

// ---------------------------------------------------------------------------
// A passed key or { id }: access() decides, else 404
// ---------------------------------------------------------------------------

describe("use(key): access()", () => {
  const owns = ({ data, session }: { data: { owner: string }; session: unknown }): boolean =>
    Object.is((session as { userId?: string } | null)?.userId, data.owner);

  it("access() allows: the run's state", async () => {
    const order = orderFlow(owns);
    await order.start({ orderId: "o1", owner: "u1" });
    const page = await render(() => h("p", null, order.use({ orderId: "o1" }).state), {
      session: { userId: "u1" },
    });
    expect(page.html).toContain(">checkout</p>");
    expect(page.state[flowPayloadKey("order", { orderId: "o1" })]).toMatchObject({
      state: "checkout",
    });
  });

  it("access() refuses: 404", async () => {
    const order = orderFlow(owns);
    await order.start({ orderId: "o1", owner: "u1" });
    const error = await failure(
      render(() => h("p", null, order.use({ orderId: "o1" }).state), {
        session: { userId: "u2" },
      }),
    );
    expect(isHttpError(error)).toBe(true);
    expect((error as { status: number }).status).toBe(404);
  });

  it("no access() on the flow: a page cannot open a keyed run, 404", async () => {
    const order = orderFlow();
    await order.start({ orderId: "o1", owner: "u1" });
    const error = await failure(render(() => h("p", null, order.use({ orderId: "o1" }).state)));
    expect((error as { status: number }).status).toBe(404);
  });

  it("a key with no run: 404, and nothing created", async () => {
    const order = orderFlow(owns);
    const error = await failure(
      render(() => h("p", null, order.use({ orderId: "nope" }).state), {
        session: { userId: "u1" },
      }),
    );
    expect((error as { status: number }).status).toBe(404);
    expect(store.listRuns("order", {}).length).toBe(0);
  });

  it("use({ id }): a run id alone grants nothing", async () => {
    const login = loginFlow();
    const started = await login.start({}, { key: { visitor: "v1" } });
    const error = await failure(render(() => h("p", null, login.use({ id: started.id }).state)));
    expect((error as { status: number }).status).toBe(404);
  });

  it("use({ id }) on a visitor's run: 404 even when access() allows everything (9a)", async () => {
    const open = flow("open", {
      access: () => true,
      initial: "a",
      states: { a: {} },
    });
    const started = await open.start({}, { key: { visitor: "v1" } });
    const error = await failure(render(() => h("p", null, open.use({ id: started.id }).state)));
    expect((error as { status: number }).status).toBe(404);
  });

  it("use(key) on a visitor flow, the key naming the cookie's run: rendered with no id, sent by cookie", async () => {
    const open = flow("open", {
      from: "page",
      access: () => true,
      initial: "a",
      states: { a: { on: { go: "a" } } },
    });
    const started = await open.start({}, { key: { visitor: "v1" } });
    const page = await render(() => h("p", null, open.use({ visitor: "v1" }).event("go")), {
      cookies: { [flowCookieName("open")]: started.id },
    });
    const payload = page.state[flowPayloadKey("open", { visitor: "v1" })] as { id: unknown };
    expect(payload.id).toBeNull();
    expect(page.html).not.toContain(started.id);
    // No ?run=: the event goes the cookie's way.
    expect(page.html).toContain(">/_fast/flow/open/go</p>");
  });

  it("use(key) on a visitor flow, the key naming a run the cookie does not: 404", async () => {
    const open = flow("open", {
      access: () => true,
      initial: "a",
      states: { a: {} },
    });
    const theirs = await open.start({}, { key: { visitor: "v1" } });
    const mine = await open.start({}, { key: { visitor: "v2" } });
    for (const cookies of [{}, { [flowCookieName("open")]: mine.id }]) {
      const error = await failure(
        render(() => h("p", null, open.use({ visitor: "v1" }).state), { cookies }),
      );
      expect((error as { status: number }).status).toBe(404);
    }
    expect(theirs.id).not.toBe(mine.id);
  });

  it("use({ id }) with access() allowing it: the run", async () => {
    const order = orderFlow(owns);
    const run = await order.start({ orderId: "o1", owner: "u1" });
    const page = await render(() => h("p", null, order.use({ id: run.id }).state), {
      session: { userId: "u1" },
    });
    expect(page.html).toContain(">checkout</p>");
    const refused = await failure(
      render(() => h("p", null, order.use({ id: run.id }).state), { session: { userId: "u9" } }),
    );
    expect((refused as { status: number }).status).toBe(404);
  });

  it("a per function flow with no key: use() throws", async () => {
    const order = orderFlow(owns);
    const error = await failure(render(() => h("p", null, order.use().state)));
    expect(isFlowError(error)).toBe(true);
    expect((error as Error).message).toContain("use({");
  });

  it("access() answering with a promise: use() throws, a render cannot wait", async () => {
    const order = flow("asyncorder", {
      per: ({ orderId }: { orderId: string }) => orderId,
      initial: "checkout",
      access: async () => true,
      states: { checkout: {} },
    });
    await order.start({}, { key: { orderId: "o1" } });
    const error = await failure(render(() => h("p", null, order.use({ orderId: "o1" }).state)));
    expect(isFlowError(error)).toBe(true);
    expect((error as Error).message).toContain("access()");
  });
});

// ---------------------------------------------------------------------------
// Prebuilt pages and the off switch
// ---------------------------------------------------------------------------

describe("use(): prebuilt pages and the off switch", () => {
  it("a prebuilt page (no request behind it) cannot use a flow", async () => {
    const login = loginFlow();
    const error = await failure(_runPrebuild(() => render(() => h("p", null, login.use().state))));
    expect(isFlowError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("FLOW_PREBUILT");
  });

  it("buildStaticPages(): a page that uses a flow fails the export", async () => {
    const login = loginFlow();
    const outputDir = mkdtempSync(join(tmpdir(), "fast-flow-export-"));
    try {
      const error = await failure(
        buildStaticPages(
          [{ path: "/login", render: "static", page: () => h("p", null, login.use().state) }],
          { outputDir },
        ),
      );
      expect((error as { code: string }).code).toBe("FLOW_PREBUILT");
      expect((error as Error).message).toContain('renderMode "ssr"');
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  });

  it("a page without use(): no flow payload and no cookie written", async () => {
    loginFlow();
    const { cookies, written } = recordingCookies();
    const page = await render(() => h("p", null, "plain"), { cookies });
    expect(page.state).toEqual({});
    expect(written).toEqual([]);
  });

  it("use() itself writes no cookie: the first event creates the run", async () => {
    const login = loginFlow();
    const { cookies, written } = recordingCookies();
    await render(() => h("p", null, login.use().state), { cookies });
    expect(written).toEqual([]);
  });
});
