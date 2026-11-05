import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { GlobalRegistrator } from "@happy-dom/global-registrator";

import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
  isFlowError,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { handleFlowEvent } from "../../src/flow/endpoint";
import {
  _setFlowLinkOrigin,
  describeDevice,
  hashLinkToken,
  LINK_GRACE_MS,
  linkCode,
} from "../../src/flow/link";
import { type FlowLinkPageProps, handleFlowLink } from "../../src/flow/link-endpoint";
import { handleFlowLive } from "../../src/flow/live";
import { FINISHED_ELSEWHERE_NOTICE } from "../../src/flow/payload-key";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import { _responseSetCookies, _runWithResponseCookies } from "../../src/server/cookie";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { objectSchema } from "./helpers";

// PRD-150 task 4 (FR6): link(event, { expires, otherDevice }) in a step. A random token,
// stored hashed; a GET never applies the event; one click applies it once; another device
// continues here, gets a code, or approves; used and expired links explain themselves.

let restoreDom = false;
beforeAll(() => {
  restoreDom = GlobalRegistrator.isRegistered;
  if (restoreDom) void GlobalRegistrator.unregister();
});
afterAll(() => {
  if (restoreDom) GlobalRegistrator.register();
});

const CSRF = "b".repeat(43);
const LAPTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36";
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1";

let store: FlowStore;
let clock: number;
let engine: FlowEngine;
let links: string[];

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  engine = createFlowEngine({ store, now: () => clock });
  _setFlowEngine(engine);
  links = [];
});

afterEach(() => {
  _setFlowEngine(null);
  _setFlowLinkOrigin(null);
});

interface Session {
  signedIn?: boolean;
}

function codeSchema(): StandardSchemaV1<unknown, { code: string }> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        const code = (value as { code?: unknown } | null)?.code;
        if (typeof code === "string") return { value: { code } };
        return { issues: [{ message: "Enter the code", path: ["code"] }] };
      },
    },
  };
}

function approvedSchema(): StandardSchemaV1<unknown, { approved: boolean }> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        const approved = (value as { approved?: unknown } | null)?.approved;
        if (typeof approved === "boolean") return { value: { approved } };
        return { issues: [{ message: "approved must be a boolean" }] };
      },
    },
  };
}

type Mode = "continue-here" | "code" | "approve";

function loginFlow(mode: Mode = "continue-here", options: { place?: string } = {}) {
  return flow("login", {
    data: objectSchema<{ email?: string }>({}),
    from: "page",
    initial: "identify",
    view: ({ data }) => ({
      identifier: data.email ?? null,
      ...(options.place ? { place: options.place } : {}),
    }),
    states: {
      identify: {
        on: { submit: { handle: ({ to }) => to("otp", { email: "ada@example.com" }) } },
      },
      otp: {
        enter: ({ link }) => {
          links.push(link("viaLink", { otherDevice: mode }));
        },
        on: {
          verify: {
            input: codeSchema(),
            handle: ({ input, to, fail }) =>
              Object.is(input.code, "111111") ? to("done") : fail({ code: "That code is wrong" }),
          },
          viaLink: {
            from: "server",
            input: Object.is(mode, "approve") ? approvedSchema() : undefined,
            handle: ({ session, input, to }) => {
              if (Object.is(mode, "approve")) {
                return to((input as { approved: boolean }).approved ? "done" : "locked");
              }
              if (session) (session as Session).signedIn = true;
              return to("done");
            },
          },
        },
      },
      locked: { final: true },
      done: { final: true, redirect: "/app" },
    },
  });
}

interface Who {
  cookie?: string;
  session?: Session;
  agent?: string;
}

function withContext(who: Who) {
  return <T>(req: Request, fn: () => Promise<T>): Promise<T> =>
    serverStorage.run(
      { ...createRequestContext(req), user: null, session: who.session ?? null },
      fn,
    );
}

interface Answer {
  status: number;
  text: string;
  body: Record<string, unknown>;
  cookies: string[];
  location: string | null;
  headers: Headers;
}

async function call(
  request: Request,
  run: (request: Request) => Promise<Response>,
): Promise<Answer> {
  const box = { request, jar: undefined };
  const response = await _runWithResponseCookies(box, () => run(request));
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // HTML: the assertion reads `text`.
  }
  return {
    status: response.status,
    text,
    body,
    cookies: _responseSetCookies(box),
    location: response.headers.get("location"),
    headers: response.headers,
  };
}

function headersFor(who: Who, extra: Record<string, string> = {}): Headers {
  const headers = new Headers({ "User-Agent": who.agent ?? LAPTOP, ...extra });
  const cookies = [who.cookie, `fast-csrf=${CSRF}`].filter(Boolean);
  headers.set("Cookie", cookies.join("; "));
  return headers;
}

let nextId = 0;
function eventId(): string {
  nextId += 1;
  return `ev_link${String(nextId).padStart(19, "0")}`;
}

/** The laptop: types the email, the run reaches otp and link() makes the link. Returns its cookie. */
async function startOnLaptop(flowName = "login"): Promise<string> {
  const request = new Request(`http://localhost/_fast/flow/${flowName}/submit`, {
    method: "POST",
    headers: headersFor({}, { "Content-Type": "application/json", "X-Fast-Page": "/login" }),
    body: JSON.stringify({ eventId: eventId(), state: "identify", input: {} }),
  });
  const sent = await call(request, (req) => handleFlowEvent(req, { withContext: withContext({}) }));
  expect(sent.body.state).toBe("otp");
  const line = sent.cookies.find((entry) => entry.startsWith(`${flowCookieName(flowName)}=`));
  return (line as string).split(";")[0];
}

function pathOf(link: string): string {
  return new URL(link).pathname;
}

function open(link: string, who: Who = {}, renderPage?: (props: FlowLinkPageProps) => string) {
  const request = new Request(`http://localhost${pathOf(link)}`, { headers: headersFor(who) });
  return call(request, (req) => handleFlowLink(req, { withContext: withContext(who), renderPage }));
}

function click(link: string, who: Who = {}, fields: Record<string, string> = {}) {
  const request = new Request(`http://localhost${pathOf(link)}`, {
    method: "POST",
    headers: headersFor(who, { "Content-Type": "application/x-www-form-urlencoded" }),
    body: new URLSearchParams({ _csrf: CSRF, ...fields }),
  });
  return call(request, (req) => handleFlowLink(req, { withContext: withContext(who) }));
}

function event(path: string, json: unknown, who: Who) {
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers: headersFor(who, { "Content-Type": "application/json" }),
    body: JSON.stringify(json),
  });
  return call(request, (req) => handleFlowEvent(req, { withContext: withContext(who) }));
}

function runOf(cookie: string): string {
  return cookie.split("=")[1] as string;
}

// ---------------------------------------------------------------------------
// Task 4: the token
// ---------------------------------------------------------------------------

describe("link(): the token", () => {
  it("an absolute URL whose token is random, with no run, user or event id in it", async () => {
    // Each value checked is 15 or more characters of the token's own alphabet: a random
    // 32-character token holds one by chance with odds under 1 in 10^25, so only a
    // token built from it would, and the check cannot flake.
    const email = "adalovelace1815@example.com";
    flow("signInByEmailLink", {
      data: objectSchema<{ email?: string }>({}),
      from: "page",
      initial: "identify",
      view: ({ data }) => ({ identifier: data.email ?? null }),
      states: {
        identify: { on: { submit: { handle: ({ to }) => to("otp", { email }) } } },
        otp: {
          enter: ({ link }) => {
            links.push(link("openedTheEmailLink", { otherDevice: "continue-here" }));
          },
          on: { openedTheEmailLink: { from: "server", handle: ({ to }) => to("done") } },
        },
        done: { final: true },
      },
    });
    const cookie = await startOnLaptop("signInByEmailLink");
    await startOnLaptop("signInByEmailLink");
    expect(links).toHaveLength(2);
    const [first, second] = links as [string, string];
    expect(first).toMatch(/^http:\/\/localhost\/_fast\/link\/[0-9A-Za-z]{32}$/);
    expect(first).not.toBe(second);
    const token = pathOf(first).split("/").pop() as string;
    const run = runOf(cookie).replace(/^run_/, "");
    expect(run).toMatch(/^[0-9A-Za-z]{22}$/);
    for (const text of [run, "signInByEmailLink", "openedTheEmailLink", "adalovelace1815"])
      expect(token).not.toContain(text);
  });

  it("stored hashed: the token itself is nowhere in the database", async () => {
    loginFlow();
    await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const row = store.getLink(hashLinkToken(token));
    expect(row).toMatchObject({ flow: "login", event: "viaLink", mode: "continue-here" });
    const dump = JSON.stringify(store.database.query("SELECT * FROM fast_flow_links").all());
    expect(dump).not.toContain(token);
  });

  it("expires in 15 minutes by default, or when expires says", async () => {
    loginFlow();
    await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    expect(store.getLink(hashLinkToken(token))?.expiresAt).toBe(clock + 15 * 60_000);
  });

  it("server.origin wins over the request's host", async () => {
    _setFlowLinkOrigin("https://example.com/");
    loginFlow();
    await startOnLaptop();
    expect(links[0]).toMatch(/^https:\/\/example\.com\/_fast\/link\//);
  });

  it("refuses an event a page may send, an unknown event and a missing otherDevice", async () => {
    for (const [name, options] of [
      ["verify", { otherDevice: "code" }],
      ["nope", { otherDevice: "code" }],
      ["viaLink", {}],
    ] as const) {
      _resetFlowRegistry();
      const thrown: unknown[] = [];
      const login = flow("login", {
        from: "page",
        initial: "a",
        states: {
          a: {
            enter: ({ link }) => {
              try {
                link(name, options as never);
              } catch (error) {
                thrown.push(error);
              }
            },
            on: { verify: "a", viaLink: { from: "server", handle: "a" } },
          },
        },
      });
      await login.start({}, { key: { visitor: `v-${name}` } }).catch(() => undefined);
      expect(thrown).toHaveLength(1);
      expect(isFlowError(thrown[0]) && thrown[0].code).toBe("FLOW_LINK");
    }
  });

  it("with no request and no server.origin: a clear error, not a relative URL", async () => {
    let thrown: unknown = null;
    const login = flow("login", {
      initial: "a",
      states: {
        a: {
          enter: ({ link }) => {
            try {
              link("go", { otherDevice: "continue-here" });
            } catch (error) {
              thrown = error;
            }
          },
          on: { go: "a" },
        },
      },
    });
    await login.start({}, { key: { visitor: "v" } });
    expect(String(thrown)).toContain("server.origin");
  });

  it("a step that rolls back saves no link", async () => {
    const login = flow("login", {
      initial: "a",
      states: {
        a: {
          enter: ({ link }) => {
            links.push(link("go", { otherDevice: "continue-here" }));
            throw new Error("boom");
          },
          on: { go: "a" },
        },
      },
    });
    _setFlowLinkOrigin("https://example.com");
    await expect(login.start({}, { key: { visitor: "v" } })).rejects.toThrow("boom");
    expect(store.database.query("SELECT COUNT(*) AS n FROM fast_flow_links").get()).toEqual({
      n: 0,
    });
  });

  it("describeDevice(): browser and system from the User-Agent, null when neither is known", () => {
    expect(describeDevice(LAPTOP)).toBe("Chrome on macOS");
    expect(describeDevice(PHONE)).toBe("Safari on iOS");
    expect(describeDevice("curl/8.0")).toBeNull();
    expect(describeDevice(null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 4: opening and clicking
// ---------------------------------------------------------------------------

describe("handleFlowLink(): GET never applies the event", () => {
  it("a scanner's GET shows a confirm page and leaves the run and the link as they were", async () => {
    loginFlow();
    const cookie = await startOnLaptop();
    const page = await open(links[0] as string);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.text).toContain('method="post"');
    expect(page.text).toContain('name="_csrf"');
    expect(store.getRun(runOf(cookie))?.state).toBe("otp");
    const again = await open(links[0] as string, { cookie });
    expect(again.text).toContain('method="post"');
    expect(store.getRun(runOf(cookie))?.state).toBe("otp");
  });

  it("a POST without the CSRF token applies nothing", async () => {
    loginFlow();
    const cookie = await startOnLaptop();
    const request = new Request(`http://localhost${pathOf(links[0] as string)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
      body: "",
    });
    const sent = await call(request, (req) =>
      handleFlowLink(req, { withContext: withContext({ cookie }) }),
    );
    expect(sent.status).toBe(403);
    expect(store.getRun(runOf(cookie))?.state).toBe("otp");
  });
});

describe("handleFlowLink(): the same browser", () => {
  it("the button applies the event and lands where typing the code would (a final redirect)", async () => {
    loginFlow();
    const cookie = await startOnLaptop();
    const session: Session = {};
    const sent = await click(links[0] as string, { cookie, session });
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/app");
    expect(store.getRun(runOf(cookie))?.state).toBe("done");
    expect(session.signedIn).toBe(true);
  });

  it("a second click applies nothing and shows the first result", async () => {
    loginFlow();
    const cookie = await startOnLaptop();
    await click(links[0] as string, { cookie });
    const events = store.listEvents(runOf(cookie)).length;
    const again = await click(links[0] as string, { cookie });
    expect(again.status).toBe(303);
    const page = await open(links[0] as string, { cookie });
    expect(page.text).toContain("already used this link");
    expect(store.listEvents(runOf(cookie)).length).toBe(events);
  });

  it("a non-final step lands on the flow's page, recorded with the token", async () => {
    flow("login", {
      from: "page",
      initial: "identify",
      states: {
        identify: { on: { submit: "otp" } },
        otp: {
          enter: ({ link }) => {
            links.push(link("viaLink", { otherDevice: "continue-here" }));
          },
          on: { viaLink: { from: "server", handle: "profile" } },
        },
        profile: {},
      },
    });
    const cookie = await startOnLaptop();
    const sent = await click(links[0] as string, { cookie });
    expect(sent.location).toBe("/login");
  });
});

describe("handleFlowLink(): expired and unknown links", () => {
  it("after its expiry: a page that says so, offers to start again, and keeps the identifier", async () => {
    loginFlow();
    await startOnLaptop();
    clock += 15 * 60_000;
    const page = await open(links[0] as string);
    expect(page.status).toBe(410);
    expect(page.text).toContain("expired");
    expect(page.text).toContain('href="/login"');
    expect(page.text).toContain("ada@example.com");
    const sent = await click(links[0] as string);
    expect(sent.status).toBe(303);
  });

  it("an unknown or malformed token: the expired page, never a bare 404", async () => {
    loginFlow();
    for (const path of ["/_fast/link/" + "x".repeat(32), "/_fast/link/short"]) {
      const page = await open(`http://localhost${path}`);
      expect(page.status).toBe(410);
      expect(page.text).toContain("<h1");
    }
  });

  it("used links are deleted after the grace period, and with the run's erasure", async () => {
    const login = loginFlow();
    const cookie = await startOnLaptop();
    await click(links[0] as string, { cookie });
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    // The runner purges with now - LINK_GRACE_MS: a used link stays for the grace period.
    expect(store.purgeLinks(clock)).toBe(0);
    expect(store.purgeLinks(clock + 1)).toBe(1);
    expect(store.getLink(hashLinkToken(token))).toBeNull();
    expect(LINK_GRACE_MS).toBeGreaterThan(0);

    const second = await startOnLaptop();
    const other = pathOf(links[1] as string)
      .split("/")
      .pop() as string;
    expect(store.getLink(hashLinkToken(other))).not.toBeNull();
    await login.erase({ id: runOf(second) });
    expect(store.getLink(hashLinkToken(other))).toBeNull();
  });
});

describe("handleFlowLink(): another device, continue-here", () => {
  it("signs in the clicking device, gives it the run, and never the starting one", async () => {
    loginFlow();
    const laptop = await startOnLaptop();
    const laptopSession: Session = {};
    const phoneSession: Session = {};
    const page = await open(links[0] as string, { agent: PHONE, session: phoneSession });
    expect(page.text).toContain('method="post"');
    const sent = await click(links[0] as string, { agent: PHONE, session: phoneSession });
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/app");
    expect(phoneSession.signedIn).toBe(true);
    expect(laptopSession.signedIn).toBeUndefined();
    const phoneCookie = sent.cookies.find((line) => line.startsWith(`${flowCookieName("login")}=`));
    const value = (phoneCookie as string).split(";")[0].split("=")[1] as string;
    expect(value.startsWith(`${runOf(laptop)}.`)).toBe(true);
    expect(phoneCookie).toContain("HttpOnly");

    // The phone's cookie reaches the run's final step.
    const phone = await event(
      "/_fast/flow/login/submit",
      { eventId: eventId(), state: "identify" },
      { cookie: `${flowCookieName("login")}=${value}` },
    );
    expect(phone.status).toBe(409);
    expect(phone.body).toMatchObject({ state: "done" });

    // The laptop's plain cookie shows the first step, the notice, and may start again.
    const stale = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: "111111" } },
      { cookie: laptop, session: laptopSession },
    );
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      state: "identify",
      notice: FINISHED_ELSEWHERE_NOTICE,
      events: ["submit"],
      view: { identifier: null },
    });
    expect(stale.body).not.toHaveProperty("redirect", "/app");
    expect(laptopSession.signedIn).toBeUndefined();
  });

  it("the starting tab's live stream pushes the notice, not the final step", async () => {
    loginFlow();
    const laptop = await startOnLaptop();
    const controller = new AbortController();
    const request = new Request("http://localhost/_fast/flow/login", {
      headers: { Cookie: laptop, Accept: "text/event-stream" },
      signal: controller.signal,
    });
    const response = await handleFlowLive(request, {
      withContext: withContext({ cookie: laptop }),
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = "";
    const first = await reader.read();
    text += decoder.decode(first.value);
    expect(text).toContain('"state":"otp"');
    await click(links[0] as string, { agent: PHONE, session: {} });
    let pushed = "";
    for (let i = 0; i < 20 && !pushed.includes(FINISHED_ELSEWHERE_NOTICE); i++) {
      const next = await Promise.race([reader.read(), Bun.sleep(200).then(() => null)]);
      if (next?.done) break;
      if (next) pushed += decoder.decode(next.value);
    }
    controller.abort();
    void reader.cancel().catch(() => undefined);
    expect(pushed).toContain(FINISHED_ELSEWHERE_NOTICE);
    expect(pushed).toContain('"state":"identify"');
    expect(pushed).not.toContain('"state":"done"');
  });
});

describe("handleFlowLink(): another device, code", () => {
  it("shows a 6-digit code and applies nothing; the starting device types it in its code field", async () => {
    loginFlow("code");
    const laptop = await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const page = await open(links[0] as string, { agent: PHONE });
    expect(page.status).toBe(200);
    expect(page.text).toContain(linkCode(token));
    expect(page.text).not.toContain('method="post"');
    expect(store.getRun(runOf(laptop))?.state).toBe("otp");

    const session: Session = {};
    const typed = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: linkCode(token) } },
      { cookie: laptop, session },
    );
    expect(typed.status).toBe(200);
    expect(typed.body).toMatchObject({ applied: true, state: "done" });
    // The starting device typed the code: it is the one the link's event signs in.
    expect(session.signedIn).toBe(true);
    expect((await open(links[0] as string, { agent: PHONE })).text).toContain("already used");
  });

  it("the app's own code still works, and five wrong codes use the link up", async () => {
    loginFlow("code");
    const laptop = await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const wrong = linkCode(token) === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) {
      const sent = await event(
        "/_fast/flow/login/verify",
        { eventId: eventId(), state: "otp", input: { code: wrong } },
        { cookie: laptop },
      );
      expect(sent.body).toMatchObject({ state: "otp", errors: { code: "That code is wrong" } });
    }
    const late = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: linkCode(token) } },
      { cookie: laptop },
    );
    expect(late.body).toMatchObject({ state: "otp" });
    expect((await open(links[0] as string, { agent: PHONE })).status).toBe(410);
    const own = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: "111111" } },
      { cookie: laptop },
    );
    expect(own.body).toMatchObject({ applied: true, state: "done" });
  });

  it("opened in the starting browser it applies on the button, as any link does", async () => {
    loginFlow("code");
    const laptop = await startOnLaptop();
    expect((await open(links[0] as string, { cookie: laptop })).text).toContain('method="post"');
    await click(links[0] as string, { cookie: laptop });
    expect(store.getRun(runOf(laptop))?.state).toBe("done");
  });
});

describe("handleFlowLink(): another device, approve", () => {
  it("shows the requesting device and time, no place, and posts the answer to the waiting run", async () => {
    loginFlow("approve");
    const laptop = await startOnLaptop();
    const page = await open(links[0] as string, { agent: PHONE });
    expect(page.text).toContain("Chrome on macOS");
    expect(page.text).toContain(new Date(clock).toISOString());
    expect(page.text).toContain('name="approved" value="yes"');
    expect(page.text).toContain('name="approved" value="no"');
    expect(page.text).not.toContain("Place");
    expect(store.getRun(runOf(laptop))?.state).toBe("otp");

    const sent = await click(links[0] as string, { agent: PHONE }, { approved: "no" });
    expect(sent.status).toBe(303);
    expect(store.getRun(runOf(laptop))?.state).toBe("locked");
    expect(sent.cookies.some((line) => line.startsWith(`${flowCookieName("login")}=`))).toBe(false);
    const after = await open(links[0] as string, { agent: PHONE });
    expect(after.text).toContain("already used");
  });

  it("the place shows only when the flow's view gives one", async () => {
    loginFlow("approve", { place: "Pune" });
    await startOnLaptop();
    const page = await open(links[0] as string, { agent: PHONE });
    expect(page.text).toContain("Pune");
  });

  it("in the starting browser it applies as Yes", async () => {
    loginFlow("approve");
    const laptop = await startOnLaptop();
    const page = await open(links[0] as string, { cookie: laptop });
    expect(page.text).not.toContain('value="no"');
    await click(links[0] as string, { cookie: laptop });
    expect(store.getRun(runOf(laptop))?.state).toBe("done");
  });
});

describe("handleFlowLink(): the app's own page", () => {
  it("renderPage receives the props and its markup replaces Fast's default", async () => {
    loginFlow("approve", { place: "Pune" });
    await startOnLaptop();
    const seen: FlowLinkPageProps[] = [];
    const page = await open(links[0] as string, { agent: PHONE }, (props) => {
      seen.push(props);
      return `<main id="mine">${props.kind}</main>`;
    });
    expect(page.text).toContain('<main id="mine">approve</main>');
    expect(seen[0]).toMatchObject({
      kind: "approve",
      device: "Chrome on macOS",
      time: clock,
      place: "Pune",
      identifier: "ada@example.com",
    });
    expect(seen[0]?.csrf?.name).toBe("_csrf");
  });
});

// ---------------------------------------------------------------------------
// Task 4: redirect without JavaScript
// ---------------------------------------------------------------------------

describe("redirect on a final state, without JavaScript", () => {
  it("a native form that reaches it answers 303 to the redirect, not back to the page", async () => {
    loginFlow();
    const laptop = await startOnLaptop();
    const request = new Request("http://localhost/_fast/flow/login/verify", {
      method: "POST",
      headers: headersFor(
        { cookie: laptop },
        {
          "Content-Type": "application/x-www-form-urlencoded",
          "Sec-Fetch-Dest": "document",
        },
      ),
      body: new URLSearchParams({
        _csrf: CSRF,
        _event: eventId(),
        _state: "otp",
        _return: "/login",
        code: "111111",
      }),
    });
    const sent = await call(request, (req) =>
      handleFlowEvent(req, { withContext: withContext({ cookie: laptop }) }),
    );
    expect(sent.status).toBe(303);
    expect(sent.location).toBe("/app");
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: single use under concurrent clicks, the origin, forged cookies
// ---------------------------------------------------------------------------

function runCookies(answer: Answer): string[] {
  return answer.cookies.filter((line) => line.startsWith(`${flowCookieName("login")}=`));
}

describe("handleFlowLink(): concurrent clicks claim the link once", () => {
  it("continue-here: two POSTs at once, exactly one applies and sets a cookie", async () => {
    loginFlow();
    const laptop = await startOnLaptop();
    const [a, b] = await Promise.all([
      click(links[0] as string, { agent: PHONE, session: {} }),
      click(links[0] as string, { agent: PHONE, session: {} }),
    ]);
    expect(runCookies(a).length + runCookies(b).length).toBe(1);
    expect(store.listHandoffs(runOf(laptop))).toHaveLength(1);
    const applied = store.listEvents(runOf(laptop)).filter((entry) => entry.name === "viaLink");
    expect(applied).toHaveLength(1);
  });

  it("approve: two answers at once, the first claim wins and the other applies nothing", async () => {
    loginFlow("approve");
    const laptop = await startOnLaptop();
    await Promise.all([
      click(links[0] as string, { agent: PHONE }, { approved: "no" }),
      click(links[0] as string, { agent: PHONE }, { approved: "yes" }),
    ]);
    const answers = store.listEvents(runOf(laptop)).filter((entry) => entry.name === "viaLink");
    expect(answers).toHaveLength(1);
    expect(["locked", "done"]).toContain(store.getRun(runOf(laptop))?.state as string);
  });

  it("code: the right code sent twice at once applies the link's event once", async () => {
    loginFlow("code");
    const laptop = await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const session: Session = {};
    await Promise.all(
      [eventId(), eventId()].map((id) =>
        event(
          "/_fast/flow/login/verify",
          { eventId: id, state: "otp", input: { code: linkCode(token) } },
          { cookie: laptop, session },
        ),
      ),
    );
    const applied = store.listEvents(runOf(laptop)).filter((entry) => entry.name === "viaLink");
    expect(applied).toHaveLength(1);
  });

  it("code: parallel wrong guesses still use the link up after five", async () => {
    loginFlow("code");
    const laptop = await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const right = linkCode(token);
    const wrong = ["000000", "000001", "000002", "000003", "000004", "000005"].filter(
      (code) => code !== right,
    );
    await Promise.all(
      wrong
        .slice(0, 5)
        .map((code) =>
          event(
            "/_fast/flow/login/verify",
            { eventId: eventId(), state: "otp", input: { code } },
            { cookie: laptop },
          ),
        ),
    );
    const late = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: right } },
      { cookie: laptop },
    );
    expect(late.body).toMatchObject({ state: "otp" });
  });
});

describe("visitor cookies after a link moved the run", () => {
  async function handedOff(): Promise<{ laptop: string; phoneValue: string }> {
    loginFlow();
    const laptop = await startOnLaptop();
    const sent = await click(links[0] as string, { agent: PHONE, session: {} });
    const value = (runCookies(sent)[0] as string).split(";")[0].split("=")[1] as string;
    return { laptop, phoneValue: value };
  }

  it("a forged or wrong secret reaches nothing", async () => {
    const { laptop } = await handedOff();
    for (const forged of [
      `${runOf(laptop)}.wrongsecret`,
      `${runOf(laptop)}.`,
      `${runOf(laptop)}..x`,
    ]) {
      const sent = await event(
        "/_fast/flow/login/submit",
        { eventId: eventId(), state: "done" },
        { cookie: `${flowCookieName("login")}=${forged}` },
      );
      // No run behind the cookie: the page shows the first step and a new run starts.
      expect(sent.body.state).not.toBe("done");
    }
  });

  it("the run id alone, after the handoff, shows the first step with the notice", async () => {
    const { laptop } = await handedOff();
    const sent = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: "111111" } },
      { cookie: laptop },
    );
    expect(sent.body).toMatchObject({ state: "identify", notice: FINISHED_ELSEWHERE_NOTICE });
  });
});

describe("the page a link lands on", () => {
  for (const named of ["//evil.example", "/\\evil.example", "https://evil.example/x"]) {
    it(`X-Fast-Page ${JSON.stringify(named)} lands on /`, async () => {
      flow("login", {
        from: "page",
        initial: "identify",
        states: {
          identify: { on: { submit: "otp" } },
          otp: {
            enter: ({ link }) => {
              links.push(link("viaLink", { otherDevice: "continue-here" }));
            },
            on: { viaLink: { from: "server", handle: "profile" } },
          },
          profile: {},
        },
      });
      const request = new Request("http://localhost/_fast/flow/login/submit", {
        method: "POST",
        headers: headersFor({}, { "Content-Type": "application/json", "X-Fast-Page": named }),
        body: JSON.stringify({ eventId: eventId(), state: "identify" }),
      });
      const sent = await call(request, (req) =>
        handleFlowEvent(req, { withContext: withContext({}) }),
      );
      const cookie = runCookies(sent)[0]?.split(";")[0] as string;
      const landed = await click(links[0] as string, { cookie });
      expect(landed.location).toBe("/");
    });
  }

  it("a cross-site Referer lands on /", async () => {
    flow("login", {
      from: "page",
      initial: "identify",
      states: {
        identify: { on: { submit: "otp" } },
        otp: {
          enter: ({ link }) => {
            links.push(link("viaLink", { otherDevice: "continue-here" }));
          },
          on: { viaLink: { from: "server", handle: "profile" } },
        },
        profile: {},
      },
    });
    const request = new Request("http://localhost/_fast/flow/login/submit", {
      method: "POST",
      headers: headersFor(
        {},
        { "Content-Type": "application/json", Referer: "https://evil.example/login" },
      ),
      body: JSON.stringify({ eventId: eventId(), state: "identify" }),
    });
    const sent = await call(request, (req) =>
      handleFlowEvent(req, { withContext: withContext({}) }),
    );
    const cookie = runCookies(sent)[0]?.split(";")[0] as string;
    expect((await click(links[0] as string, { cookie })).location).toBe("/");
  });

  it("a link whose run was erased shows the expired page", async () => {
    const login = loginFlow();
    const laptop = await startOnLaptop();
    await login.erase({ id: runOf(laptop) });
    const page = await open(links[0] as string);
    expect(page.status).toBe(410);
    expect(page.text).toContain("This link has expired");
  });
});

describe("link(): the origin in production", () => {
  it("in production, without server.origin, link() throws rather than trust the Host header", async () => {
    let thrown: unknown = null;
    const login = flow("login", {
      from: "page",
      initial: "identify",
      states: {
        identify: { on: { submit: "otp" } },
        otp: {
          enter: ({ link }) => {
            try {
              link("viaLink", { otherDevice: "continue-here" });
            } catch (error) {
              thrown = error;
            }
          },
          on: { viaLink: { from: "server", handle: "otp" } },
        },
      },
    });
    const before = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "production";
    try {
      await login.send({ visitor: "v" }, "submit", undefined, {
        request: new Request("http://attacker.example/_fast/flow/login/submit"),
      });
    } finally {
      Bun.env.NODE_ENV = before;
    }
    expect(isFlowError(thrown) && thrown.code).toBe("FLOW_LINK");
    expect(String(thrown)).toContain("server.origin");
  });

  it("fast start requires it whatever NODE_ENV says; server.origin satisfies it", async () => {
    let thrown: unknown = null;
    const login = flow("login", {
      initial: "a",
      states: {
        a: {
          enter: ({ link }) => {
            try {
              links.push(link("go", { otherDevice: "code" }));
            } catch (error) {
              thrown = error;
            }
          },
          on: { go: "a" },
        },
      },
    });
    _setFlowLinkOrigin(null, { required: true });
    await login.send({ visitor: "v1" }, "go", undefined, {
      request: new Request("http://attacker.example/x"),
    });
    expect(String(thrown)).toContain("server.origin");
    _setFlowLinkOrigin("https://site.example", { required: true });
    thrown = null;
    await login.send({ visitor: "v2" }, "go", undefined, {
      request: new Request("http://attacker.example/x"),
    });
    expect(thrown).toBeNull();
    expect(links.at(-1)).toMatch(/^https:\/\/site\.example\/_fast\/link\//);
  });

  it("in development it falls back to the request's origin, with one warning", async () => {
    const warnings: unknown[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warnings.push(args.join(" "));
    try {
      loginFlow();
      await startOnLaptop();
      await startOnLaptop();
    } finally {
      console.warn = warn;
    }
    expect(links[0]).toMatch(/^http:\/\/localhost\//);
    expect(warnings.filter((line) => String(line).includes("server.origin"))).toHaveLength(1);
  });
});

describe("a code link whose event throws (task 4 re-review)", () => {
  it("records that it never applied: the link says it no longer works, not already used", async () => {
    flow("login", {
      from: "page",
      initial: "identify",
      states: {
        identify: { on: { submit: "otp" } },
        otp: {
          enter: ({ link }) => {
            links.push(link("viaLink", { otherDevice: "code" }));
          },
          on: {
            verify: { input: codeSchema(), handle: ({ fail }) => fail({ code: "wrong" }) },
            viaLink: {
              from: "server",
              handle: () => {
                throw new Error("the sign-in service is down");
              },
            },
          },
        },
      },
    });
    const laptop = await startOnLaptop();
    const token = pathOf(links[0] as string)
      .split("/")
      .pop() as string;
    const sent = await event(
      "/_fast/flow/login/verify",
      { eventId: eventId(), state: "otp", input: { code: linkCode(token) } },
      { cookie: laptop },
    );
    expect(sent.status).toBe(500);
    const page = await open(links[0] as string, { agent: PHONE });
    expect(page.status).toBe(410);
    expect(page.text).toContain("This link no longer works");
    expect(page.text).not.toContain("already used");
  });
});
