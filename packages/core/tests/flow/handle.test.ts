import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";

import type { FlowPage } from "../../src/flow";
import {
  _resetFlowHandles,
  createFlowHandle,
  REQUEST_TIMEOUT_MS,
  RESEND_DELAYS_MS,
  SLOW_AFTER_MS,
  STALE_NOTICE,
  STREAM_RETRY_MS,
} from "../../src/flow/handle";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";

// PRD-150 task 2 (FR2): the browser's handle to a run. Reactive per field, one event id
// per user action reused on every resend, the slow-network table, a queue per run.

interface Call {
  url: string;
  body: Record<string, unknown>;
  contentType: string | null;
}

type Answer = Response | "network-error" | Promise<Response | "network-error">;

let calls: Call[];
let answer: (call: Call) => Answer;
const realFetch = globalThis.fetch;

function payload(over: Partial<FlowPage> = {}): FlowPage {
  return {
    state: "identify",
    view: { hint: null },
    errors: {},
    rev: 1,
    started: 1,
    id: null,
    cooldowns: {},
    timers: [],
    now: Date.now(),
    events: ["submit", "back"],
    ...over,
  };
}

function json(status: number, body: unknown, type = "application/json"): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": type } });
}

function ok(over: Partial<FlowPage> & { applied?: boolean } = {}): Response {
  return json(200, { applied: true, ...payload(over) });
}

// Lets the fetch mock's promise chain and the handle's queue run.
async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

function login(over: Partial<FlowPage> = {}) {
  return createFlowHandle<string, { hint: string | null }, Record<string, unknown>>(
    "login",
    payload(over),
    { live: true },
  );
}

beforeEach(() => {
  _setSSR(false);
  _resetFlowHandles();
  calls = [];
  answer = () => ok({ state: "otp" });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      contentType: new Headers(init?.headers).get("content-type"),
    };
    calls.push(call);
    const result = await answer(call);
    if (result === "network-error") throw new TypeError("Failed to fetch");
    return result;
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  jest.useRealTimers();
  _resetFlowHandles();
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 2: every field of the handle
// ---------------------------------------------------------------------------

describe("createFlowHandle(): fields", () => {
  it("reads the payload: state, view, errors, rev, id, cooldowns, timers", () => {
    const run = login({ rev: 4, view: { hint: "a@b" } });
    expect(run.state).toBe("identify");
    expect(run.view).toEqual({ hint: "a@b" });
    expect(run.errors).toEqual({});
    expect(run.rev).toBe(4);
    expect(run.id).toBeNull();
    expect(run.cooldowns).toEqual({});
    expect(run.timers).toEqual([]);
  });

  it("starts idle: pending and slow false, no error, no notice, no timer", () => {
    const run = login();
    expect([run.pending, run.slow, run.error, run.notice, run.timeLeft]).toEqual([
      false,
      false,
      null,
      null,
      null,
    ]);
  });

  it("task 3: a render after a native post carries its notice and refusal (11a); the next answer clears them", async () => {
    const run = login({ notice: "This step was already completed", error: "refused" });
    expect(run.notice).toBe("This step was already completed");
    expect(run.error).toBe("refused");
    answer = () => ok({ state: "otp" });
    await run.send("submit");
    expect([run.notice, run.error]).toEqual([null, null]);
  });

  it("event(): the action URL of the endpoint; only a keyed use()'s carries the run id", () => {
    expect(login().event("submit")).toBe("/_fast/flow/login/submit");
    const keyed = createFlowHandle("order", payload({ id: "run_0123456789012345678901" }), {
      live: true,
      keyed: true,
    });
    expect(keyed.event("pay")).toBe("/_fast/flow/order/pay?run=run_0123456789012345678901");
    // A user's run shows its id, but the session finds it: no run in the URL.
    expect(login({ id: "run_0123456789012345678901" }).event("next")).toBe(
      "/_fast/flow/login/next",
    );
  });

  it("a user's run keeps its plain URL once the first event gives it an id", async () => {
    const run = login();
    answer = () => ok({ state: "otp", id: "run_0123456789012345678901" });
    await run.send("submit");
    expect(run.id).toBe("run_0123456789012345678901");
    expect(run.event("verify")).toBe("/_fast/flow/login/verify");
    await run.send("verify");
    expect(calls[1].url).toBe("/_fast/flow/login/verify");
  });

  it("can(): only events the current state offers the page, and not while cooling down", () => {
    const now = Date.now();
    const run = login({ events: ["submit", "resend"], cooldowns: { resend: now + 5_000 }, now });
    expect(run.can("submit")).toBe(true);
    expect(run.can("verify")).toBe(false);
    expect(run.can("resend")).toBe(false);
  });

  it("payload fields cannot be written", () => {
    const run = login();
    expect(() => {
      (run as unknown as { state: string }).state = "otp";
    }).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 2: send() and the answers it can get
// ---------------------------------------------------------------------------

describe("send(): answers", () => {
  it("posts JSON with a fresh event id, the state shown and the input; adopts the answer", async () => {
    const run = login();
    answer = () => ok({ state: "otp", view: { hint: "a@b" }, rev: 2 });
    const sent = run.send("submit", { identifier: "ada" });
    expect(run.pending).toBe(true);
    const result = await sent;
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/_fast/flow/login/submit");
    expect(calls[0].contentType).toBe("application/json");
    expect(calls[0].body).toMatchObject({ state: "identify", input: { identifier: "ada" } });
    // 22+ characters, as the endpoint requires: ev_ and 22 random base62, about 130 bits.
    expect(String(calls[0].body.eventId)).toMatch(/^ev_[A-Za-z0-9]{22}$/);
    expect(result).toEqual({ applied: true, state: "otp", errors: {} });
    expect([run.state, run.view, run.rev, run.pending]).toEqual(["otp", { hint: "a@b" }, 2, false]);
  });

  it("every user action gets its own event id", async () => {
    const run = login();
    answer = () => ok({ state: "identify" });
    await run.send("submit", { identifier: "a" });
    await run.send("submit", { identifier: "b" });
    expect(calls[0].body.eventId).not.toBe(calls[1].body.eventId);
  });

  it("fail() errors arrive with a 200 and are cleared by the next answer", async () => {
    const run = login();
    answer = () => ok({ state: "identify", errors: { identifier: "No account" } });
    const result = await run.send("submit", { identifier: "x" });
    expect(result.errors).toEqual({ identifier: "No account" });
    expect(run.errors).toEqual({ identifier: "No account" });
    answer = () => ok({ state: "otp" });
    await run.send("submit", { identifier: "ada" });
    expect(run.errors).toEqual({});
  });

  it("422 problem+json: field errors by the issue's first path segment, state kept", async () => {
    const run = login();
    answer = () =>
      json(
        422,
        {
          type: "https://fast.dev/errors/validation",
          title: "Invalid input",
          status: 422,
          issues: [
            { path: ["identifier"], message: "Too short" },
            { path: ["identifier"], message: "Second message ignored" },
            { path: [], message: "Whole input" },
          ],
        },
        "application/problem+json",
      );
    const result = await run.send("submit", { identifier: "a" });
    expect(result.applied).toBe(false);
    expect(run.errors).toEqual({ identifier: "Too short", "": "Whole input" });
    expect(run.state).toBe("identify");
    expect(run.error).toBeNull();
  });

  it("409 stale: adopts the current state and view, says so in notice", async () => {
    const run = login();
    answer = () => json(409, { applied: false, ...payload({ state: "otp", rev: 5 }) });
    const result = await run.send("submit", { identifier: "ada" });
    expect(result).toEqual({ applied: false, state: "otp", errors: {} });
    expect([run.state, run.rev, run.notice]).toEqual(["otp", 5, STALE_NOTICE]);
    answer = () => ok({ state: "done" });
    await run.send("verify", { code: "123456" });
    expect(run.notice).toBeNull();
  });

  it("409 naming no run (an erased run): the initial state is adopted, with the notice", async () => {
    const run = login({ state: "otp", rev: 5, started: 100, id: "run_0123456789012345678901" });
    answer = () =>
      json(409, {
        applied: false,
        ...payload({ state: "identify", rev: 0, started: 0, id: null }),
      });
    await run.send("verify");
    expect([run.state, run.rev, run.id, run.notice]).toEqual(["identify", 0, null, STALE_NOTICE]);
  });

  it("401: error is unauthorized; 403 and 404: refused; the queue moves on", async () => {
    const run = login();
    answer = () => json(401, { status: 401 }, "application/problem+json");
    expect((await run.send("submit")).applied).toBe(false);
    expect(run.error).toBe("unauthorized");
    answer = () => json(403, { status: 403 }, "application/problem+json");
    await run.send("submit");
    expect(run.error).toBe("refused");
    answer = () => ok({ state: "otp" });
    await run.send("submit");
    expect([run.error, run.state, run.pending]).toEqual([null, "otp", false]);
  });

  it("429 cooldown: adopts the answer's cooldowns, nothing applied", async () => {
    const now = Date.now();
    const run = login({ events: ["resend"], now });
    answer = () =>
      json(429, {
        applied: false,
        ...payload({ events: ["resend"], cooldowns: { resend: now + 9_000 }, now }),
      });
    expect((await run.send("resend")).applied).toBe(false);
    expect(run.cooldown("resend")).toBe(9);
    expect(run.error).toBeNull();
  });

  it("a double submit of the same event and input while it is pending is one send (U2)", async () => {
    const run = login();
    let release: (value: Response) => void = () => undefined;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    const first = run.send("submit", { identifier: "ada" });
    const second = run.send("submit", { identifier: "ada" });
    await settle();
    release(ok({ state: "otp" }));
    expect(await second).toEqual(await first);
    expect(calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the slow-network table
// ---------------------------------------------------------------------------

describe("send(): slow and flaky networks", () => {
  it("resends the same event id 3 times with backoff, then offline; retry() resends it (U17)", async () => {
    jest.useFakeTimers();
    const run = login();
    answer = () => "network-error";
    const sent = run.send("submit", { identifier: "ada" });
    await settle();
    expect(calls).toHaveLength(1);
    for (const [index, delay] of RESEND_DELAYS_MS.entries()) {
      jest.advanceTimersByTime(delay - 1);
      await settle();
      expect(calls).toHaveLength(index + 1);
      jest.advanceTimersByTime(1);
      await settle();
      expect(calls).toHaveLength(index + 2);
    }
    // Nothing is on its way: offline, not a spinner.
    expect([run.error, run.pending, run.slow]).toEqual(["offline", false, false]);
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(calls).toHaveLength(4);

    answer = () => ok({ state: "otp" });
    run.retry();
    expect(await sent).toMatchObject({ applied: true, state: "otp" });
    expect(calls).toHaveLength(5);
    expect(new Set(calls.map((call) => call.body.eventId)).size).toBe(1);
    expect([run.error, run.pending, run.state]).toEqual([null, false, "otp"]);
  });

  it("a send while offline waits for retry(), with pending still false", async () => {
    jest.useFakeTimers();
    const run = login();
    answer = () => "network-error";
    const first = run.send("submit");
    for (const delay of RESEND_DELAYS_MS) {
      await settle();
      jest.advanceTimersByTime(delay);
    }
    await settle();
    const second = run.send("back");
    await settle();
    expect([run.error, run.pending, calls.length]).toEqual(["offline", false, 4]);
    answer = () => ok({ state: "identify" });
    run.retry();
    expect(run.pending).toBe(true);
    await first;
    await second;
    expect(calls.map((call) => call.url).slice(4)).toEqual([
      "/_fast/flow/login/submit",
      "/_fast/flow/login/back",
    ]);
    expect(run.pending).toBe(false);
  });

  it("slow is timed per request: a resend starts its clock again", async () => {
    jest.useFakeTimers();
    const run = login();
    let count = 0;
    answer = () =>
      count++ === 0
        ? new Promise<"network-error">((resolve) =>
            setTimeout(() => resolve("network-error"), 7_000),
          )
        : new Promise<Response>(() => undefined);
    void run.send("submit");
    await settle();
    jest.advanceTimersByTime(7_000);
    await settle();
    expect(run.slow).toBe(false);
    jest.advanceTimersByTime(RESEND_DELAYS_MS[0]);
    await settle();
    expect(calls).toHaveLength(2);
    // 15 s since the queue went busy, but the resend is only 7.999 s old.
    jest.advanceTimersByTime(SLOW_AFTER_MS - 1);
    expect(run.slow).toBe(false);
    jest.advanceTimersByTime(1);
    expect(run.slow).toBe(true);
  });

  it("an answer whose body stalls is a failed attempt: resent after the timeout, same id", async () => {
    jest.useFakeTimers();
    const run = login();
    let count = 0;
    answer = () =>
      count++ === 0
        ? new Response(new ReadableStream({ start: () => undefined }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        : ok({ state: "otp" });
    const sent = run.send("submit");
    await settle();
    jest.advanceTimersByTime(REQUEST_TIMEOUT_MS - 1);
    await settle();
    expect(calls).toHaveLength(1);
    jest.advanceTimersByTime(1);
    await settle();
    jest.advanceTimersByTime(RESEND_DELAYS_MS[0]);
    await settle();
    expect((await sent).state).toBe("otp");
    expect(calls).toHaveLength(2);
    expect(calls[1].body.eventId).toBe(calls[0].body.eventId);
  });

  it("a 5xx answer is resent like a network failure", async () => {
    jest.useFakeTimers();
    const run = login();
    let count = 0;
    answer = () => (count++ === 0 ? json(503, {}) : ok({ state: "otp" }));
    const sent = run.send("submit");
    await settle();
    jest.advanceTimersByTime(RESEND_DELAYS_MS[0]);
    await settle();
    expect((await sent).state).toBe("otp");
    expect(calls[0].body.eventId).toBe(calls[1].body.eventId);
  });

  it("a 500 marked retry: false is final: sent once, error is server-error, the queue moves on", async () => {
    jest.useFakeTimers();
    const run = login();
    answer = () =>
      json(
        500,
        { status: 500, title: "Internal Server Error", retry: false },
        "application/problem+json",
      );
    const sent = run.send("submit", { identifier: "ada" });
    expect(await sent).toMatchObject({ applied: false, state: "identify" });
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(calls).toHaveLength(1);
    expect([run.error, run.pending, run.slow, run.isPending("submit")]).toEqual([
      "server-error",
      false,
      false,
      false,
    ]);
    answer = () => ok({ state: "otp" });
    await run.send("submit", { identifier: "ada" });
    expect([run.error, run.state, calls.length]).toEqual([null, "otp", 2]);
  });

  it("502, 503, 504 and a 500 without retry: false stay transient: resent", async () => {
    jest.useFakeTimers();
    for (const failure of [
      () => new Response("Bad Gateway", { status: 502 }),
      () => json(503, {}),
      () => new Response(null, { status: 504 }),
      () => json(500, { status: 500, title: "Internal Server Error" }, "application/problem+json"),
    ]) {
      calls = [];
      const run = login();
      let count = 0;
      answer = () => (count++ === 0 ? failure() : ok({ state: "otp" }));
      const sent = run.send("submit");
      await settle();
      jest.advanceTimersByTime(RESEND_DELAYS_MS[0]);
      await settle();
      expect((await sent).state).toBe("otp");
      expect(calls).toHaveLength(2);
      expect(run.error).toBeNull();
      _resetFlowHandles();
    }
  });

  it("dev: a final error shows in the error overlay with the flow, state, event and message", async () => {
    const shown: unknown[][] = [];
    const host = globalThis as { __fastShowError?: (...args: unknown[]) => void };
    host.__fastShowError = (...args) => shown.push(args);
    try {
      const run = login();
      answer = () =>
        json(
          500,
          {
            status: 500,
            title: "Internal Server Error",
            detail: 'flow "login": data does not match its schema: email is invalid',
            retry: false,
            code: "FLOW_DATA",
            flow: "login",
            state: "identify",
            event: "submit",
          },
          "application/problem+json",
        );
      await run.send("submit");
      expect(shown).toHaveLength(1);
      const [title, message, detail] = shown[0] as string[];
      expect(title).toContain("login");
      expect(title).toContain("submit");
      expect(message).toContain("data does not match its schema");
      expect(detail).toContain('state "identify"');
      expect(detail).toContain("FLOW_DATA");
    } finally {
      delete host.__fastShowError;
    }
  });

  it("the browser's online event resends an offline send", async () => {
    jest.useFakeTimers();
    const run = login();
    answer = () => "network-error";
    const sent = run.send("submit");
    for (const delay of RESEND_DELAYS_MS) {
      await settle();
      jest.advanceTimersByTime(delay);
    }
    await settle();
    expect(run.error).toBe("offline");
    answer = () => ok({ state: "otp" });
    window.dispatchEvent(new Event("online"));
    expect((await sent).state).toBe("otp");
    expect(run.error).toBeNull();
  });

  it("slow turns true after 8 s pending and false once answered (U16)", async () => {
    jest.useFakeTimers();
    const run = login();
    let release: (value: Response) => void = () => undefined;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    const sent = run.send("submit");
    await settle();
    jest.advanceTimersByTime(SLOW_AFTER_MS - 1);
    expect(run.slow).toBe(false);
    jest.advanceTimersByTime(1);
    expect(run.slow).toBe(true);
    expect(run.pending).toBe(true);
    release(ok({ state: "otp" }));
    await sent;
    expect([run.slow, run.pending]).toEqual([false, false]);
  });

  it("sends are queued per run, in order: the second waits for the first's answer", async () => {
    const run = login({ state: "password", events: ["back", "submit"] });
    const releases: ((value: Response) => void)[] = [];
    answer = () => new Promise<Response>((resolve) => releases.push(resolve));
    const back = run.send("back");
    const submit = run.send("submit", { password: "pw" });
    await settle();
    expect(calls.map((call) => call.url)).toEqual(["/_fast/flow/login/back"]);
    releases[0](ok({ state: "identify", events: ["submit"] }));
    await back;
    await settle();
    expect(calls.map((call) => call.url)).toEqual([
      "/_fast/flow/login/back",
      "/_fast/flow/login/submit",
    ]);
    // The submit was clicked on the password step: the server judges it against that.
    expect(calls[1].body.state).toBe("password");
    releases[1](json(409, { applied: false, ...payload({ state: "identify" }) }));
    expect((await submit).applied).toBe(false);
    expect(run.notice).toBe(STALE_NOTICE);
  });
});

// ---------------------------------------------------------------------------
// Task 2: countdowns from the server's clock
// ---------------------------------------------------------------------------

describe("cooldown() and timeLeft: the server's due times, corrected by its clock", () => {
  it("counts down from the due time even when the browser's clock is off", () => {
    jest.useFakeTimers();
    // The server's clock runs a minute ahead of this browser's.
    const serverNow = Date.now() + 60_000;
    const run = login({
      now: serverNow,
      events: ["resend"],
      cooldowns: { resend: serverNow + 30_000 },
      timers: [{ to: "identify", dueAt: serverNow + 600_000 }],
    });
    expect(run.cooldown("resend")).toBe(30);
    expect(run.timeLeft).toBe(600);
    expect(run.can("resend")).toBe(false);
    jest.advanceTimersByTime(10_000);
    expect(run.cooldown("resend")).toBe(20);
    expect(run.timeLeft).toBe(590);
    jest.advanceTimersByTime(20_000);
    expect(run.cooldown("resend")).toBe(0);
    expect(run.can("resend")).toBe(true);
    expect(run.cooldown("submit")).toBe(0);
  });

  it("a reader of cooldown() re-runs as it ticks", () => {
    jest.useFakeTimers();
    const now = Date.now();
    const run = login({ now, events: ["resend"], cooldowns: { resend: now + 3_000 } });
    const seen: number[] = [];
    const effect = (): void => {
      seen.push(run.cooldown("resend"));
    };
    withTracking(effect, () => run.cooldown("resend"));
    jest.advanceTimersByTime(3_000);
    expect(seen).toEqual([2, 1, 0]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: fine-grained: only readers of a changed field re-run
// ---------------------------------------------------------------------------

describe("reactivity: only nodes that read a changed field update", () => {
  it("an answer that changes view alone re-runs view's readers, not state's or errors'", async () => {
    const run = login();
    const runs = { state: 0, view: 0, errors: 0, pending: 0 };
    withTracking(
      () => runs.state++,
      () => run.state,
    );
    withTracking(
      () => runs.view++,
      () => run.view,
    );
    withTracking(
      () => runs.errors++,
      () => run.errors,
    );
    withTracking(
      () => runs.pending++,
      () => run.pending,
    );
    answer = () => ok({ state: "identify", view: { hint: "new" } });
    await run.send("submit");
    expect(runs).toEqual({ state: 0, view: 1, errors: 0, pending: 2 });
  });

  it("an equal view in a new object is no change", async () => {
    const run = login({ view: { hint: "same" } });
    let viewRuns = 0;
    withTracking(
      () => viewRuns++,
      () => run.view,
    );
    answer = () => ok({ state: "otp", view: { hint: "same" } });
    await run.send("submit");
    expect(viewRuns).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2: a form whose action is run.event() sends through the handle
// ---------------------------------------------------------------------------

describe("forms: action={run.event(name)}", () => {
  it("a submit sends the form's fields through the handle, not a page load", async () => {
    const run = login();
    document.body.innerHTML =
      `<form action="${run.event("submit")}" method="post">` +
      `<input name="identifier" value="ada"><input type="hidden" name="_csrf" value="t">` +
      `<input type="checkbox" name="tags" value="a" checked><input type="checkbox" name="tags" value="b" checked>` +
      `<button>Go</button></form>`;
    const form = document.querySelector("form") as HTMLFormElement;
    const event = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].body.input).toEqual({ identifier: "ada", tags: ["a", "b"] });
    await settle();
    expect(run.state).toBe("otp");
  });

  it("task 3: the fields a no-JavaScript form carries are not input; the handle's own id is sent", async () => {
    const run = login();
    document.body.innerHTML =
      `<form action="${run.event("submit")}" method="post">` +
      `<input type="hidden" name="_event" value="ev_renderedrenderedrender">` +
      `<input type="hidden" name="_state" value="identify">` +
      `<input type="hidden" name="_csrf" value="t">` +
      `<input type="hidden" name="_return" value="/login">` +
      `<input name="identifier" value="ada"><button>Go</button></form>`;
    const event = new Event("submit", { bubbles: true, cancelable: true });
    (document.querySelector("form") as HTMLFormElement).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(calls[0].body.input).toEqual({ identifier: "ada" });
    expect(calls[0].body.eventId).not.toBe("ev_renderedrenderedrender");
  });

  for (const [label, markup] of [
    ["a file input", `<input type="file" name="avatar">`],
    ["enctype multipart", ""],
  ] as const) {
    it(`a form with ${label} posts natively, not through the handle`, () => {
      const run = login();
      const enctype = label.startsWith("enctype") ? ` enctype="multipart/form-data"` : "";
      document.body.innerHTML = `<form action="${run.event("submit")}" method="post"${enctype}>${markup}<button>Go</button></form>`;
      const event = new Event("submit", { bubbles: true, cancelable: true });
      (document.querySelector("form") as HTMLFormElement).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(calls).toHaveLength(0);
    });
  }

  it("a submit another handler already prevented is left alone", async () => {
    const run = login();
    document.body.innerHTML = `<form action="${run.event("submit")}"><button>Go</button></form>`;
    const form = document.querySelector("form") as HTMLFormElement;
    form.addEventListener("submit", (event) => event.preventDefault());
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("a form posting somewhere else is left alone", () => {
    login();
    document.body.innerHTML = `<form action="/elsewhere"><button>Go</button></form>`;
    const event = new Event("submit", { bubbles: true, cancelable: true });
    (document.querySelector("form") as HTMLFormElement).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2: on the server the handle renders, never sends
// ---------------------------------------------------------------------------

describe("createFlowHandle(): the server's handle", () => {
  it("reads the payload and counts down from the server's clock; send() refuses", async () => {
    _setSSR(true);
    const now = 5_000_000;
    const run = createFlowHandle(
      "login",
      payload({ now, cooldowns: { resend: now + 12_500 }, events: ["resend"] }),
      {
        live: false,
      },
    );
    expect(run.cooldown("resend")).toBe(13);
    expect(run.can("resend")).toBe(false);
    expect(run.event("resend")).toBe("/_fast/flow/login/resend");
    expect(run.pending).toBe(false);
    await expect(run.send("resend")).rejects.toThrow(/browser/);
    expect(calls).toHaveLength(0);
    _setSSR(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: isPending(event), per event and reactive
// ---------------------------------------------------------------------------

describe("isPending(): one event's sends", () => {
  it("true while that event is in flight, false for another, false after its answer", async () => {
    const run = login();
    let release: (response: Response) => void = () => undefined;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    const sent = run.send("submit");
    expect(run.isPending("submit")).toBe(true);
    expect(run.isPending("back")).toBe(false);
    expect(run.pending).toBe(true);
    release(ok({ state: "otp" }));
    await sent;
    expect(run.isPending("submit")).toBe(false);
    expect(run.pending).toBe(false);
  });

  it("a queued send counts: true until its own answer", async () => {
    const run = login();
    const releases: ((response: Response) => void)[] = [];
    answer = () => new Promise<Response>((resolve) => releases.push(resolve));
    const first = run.send("submit");
    const second = run.send("back");
    expect([run.isPending("submit"), run.isPending("back")]).toEqual([true, true]);
    releases[0](ok({ state: "identify" }));
    await first;
    expect([run.isPending("submit"), run.isPending("back")]).toEqual([false, true]);
    await settle();
    releases[1](ok({ state: "identify" }));
    await second;
    expect(run.isPending("back")).toBe(false);
  });

  it("true through the resends, false once offline, true again on retry()", async () => {
    jest.useFakeTimers();
    const run = login();
    answer = () => "network-error";
    const sent = run.send("submit");
    await settle();
    jest.advanceTimersByTime(RESEND_DELAYS_MS[0]);
    await settle();
    expect(calls).toHaveLength(2);
    expect(run.isPending("submit")).toBe(true);
    for (const delay of RESEND_DELAYS_MS.slice(1)) {
      jest.advanceTimersByTime(delay);
      await settle();
    }
    expect(run.error).toBe("offline");
    expect(run.isPending("submit")).toBe(false);
    answer = () => ok({ state: "otp" });
    run.retry();
    expect(run.isPending("submit")).toBe(true);
    await sent;
    expect(run.isPending("submit")).toBe(false);
  });

  for (const [label, status, body] of [
    ["a 409", 409, { applied: false, ...payload({ state: "otp", rev: 3 }) }],
    ["a refusal", 403, { title: "Forbidden" }],
    ["input errors", 422, { title: "Invalid", issues: [{ path: ["email"], message: "Bad" }] }],
  ] as const) {
    it(`false after ${label}`, async () => {
      const run = login();
      answer = () => json(status, body);
      await run.send("submit");
      expect(run.isPending("submit")).toBe(false);
    });
  }

  it('a reader of isPending("verify") does not re-run when only resend changes', async () => {
    const run = login({ events: ["verify", "resend"] });
    const runs = { verify: 0, resend: 0 };
    withTracking(
      () => runs.verify++,
      () => run.isPending("verify"),
    );
    withTracking(
      () => runs.resend++,
      () => run.isPending("resend"),
    );
    answer = () => ok({ state: "identify" });
    await run.send("resend");
    expect(runs).toEqual({ verify: 0, resend: 2 });
  });

  it("the server's handle is never pending", () => {
    _setSSR(true);
    const run = createFlowHandle("login", payload(), { live: false });
    expect(run.isPending("submit")).toBe(false);
    _setSSR(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: live updates over SSE, ordered by rev
// ---------------------------------------------------------------------------

interface FakeSource {
  readonly url: string;
  readyState: number;
  closed: boolean;
  onerror: ((event: Event) => void) | null;
  readonly listeners: Map<string, ((event: MessageEvent) => void)[]>;
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  removeEventListener(type: string, listener: (event: MessageEvent) => void): void;
  close(): void;
}

let sources: FakeSource[];

function installEventSource(): void {
  sources = [];
  function FakeEventSource(url: string): FakeSource {
    const source: FakeSource = {
      url,
      readyState: 0,
      closed: false,
      onerror: null,
      listeners: new Map(),
      addEventListener(type, listener) {
        source.listeners.set(type, [...(source.listeners.get(type) ?? []), listener]);
      },
      removeEventListener(type, listener) {
        source.listeners.set(
          type,
          (source.listeners.get(type) ?? []).filter((entry) => !Object.is(entry, listener)),
        );
      },
      close() {
        source.closed = true;
        source.readyState = 2;
      },
    };
    sources.push(source);
    return source;
  }
  (globalThis as unknown as { EventSource: unknown }).EventSource = FakeEventSource;
}

function emit(source: FakeSource, type: string, data: unknown): void {
  source.readyState = 1;
  for (const listener of source.listeners.get(type) ?? []) {
    listener(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}

function push(over: Partial<FlowPage> = {}): Omit<FlowPage, "errors"> {
  const { errors: _errors, ...rest } = payload(over);
  return rest;
}

function openSources(): FakeSource[] {
  return sources.filter((source) => !source.closed);
}

describe("live updates: pushes over SSE", () => {
  beforeEach(() => installEventSource());
  afterEach(() => {
    delete (globalThis as unknown as { EventSource?: unknown }).EventSource;
  });

  it("the browser's handle opens one stream for its flow; a keyed one names its run", () => {
    login({ started: 100 });
    expect(sources.map((source) => source.url)).toEqual(["/_fast/flow/login"]);
    createFlowHandle("order", payload({ id: "run_0123456789012345678901" }), {
      live: true,
      keyed: true,
    });
    expect(sources[1].url).toBe("/_fast/flow/order?run=run_0123456789012345678901");
  });

  it("the server's handle opens none", () => {
    createFlowHandle("login", payload(), { live: false });
    expect(sources).toHaveLength(0);
  });

  it("a newer push moves the step; an older or equal one is ignored", () => {
    const run = login({ rev: 3, started: 100 });
    const [source] = sources;
    emit(source, "flow", push({ state: "otp", view: { hint: "a@b" }, rev: 4, started: 100 }));
    expect([run.state, run.view, run.rev]).toEqual(["otp", { hint: "a@b" }, 4]);
    emit(source, "flow", push({ state: "identify", rev: 3, started: 100 }));
    emit(source, "flow", push({ state: "identify", rev: 4, started: 100 }));
    expect([run.state, run.rev]).toEqual(["otp", 4]);
  });

  it("a push of a newer run applies whatever its rev", () => {
    const run = login({ state: "done", rev: 7, started: 100 });
    emit(sources[0], "flow", push({ state: "otp", rev: 2, started: 200 }));
    expect([run.state, run.rev]).toEqual(["otp", 2]);
  });

  it("a push carries no errors: same step keeps the sender's errors, a new step clears them", async () => {
    const run = login({ rev: 2, started: 100 });
    answer = () => ok({ rev: 3, started: 100, errors: { email: "Not an email" } });
    await run.send("submit");
    emit(sources[0], "flow", push({ rev: 4, started: 100, cooldowns: { submit: Date.now() } }));
    expect(run.errors).toEqual({ email: "Not an email" });
    emit(sources[0], "flow", push({ state: "otp", rev: 5, started: 100 }));
    expect(run.errors).toEqual({});
  });

  it("an answer older than a push already applied does not move the step back", async () => {
    const run = login({ rev: 2, started: 100 });
    let release: (response: Response) => void = () => undefined;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    const sent = run.send("submit");
    emit(sources[0], "flow", push({ state: "done", rev: 4, started: 100 }));
    release(ok({ state: "otp", rev: 3, started: 100 }));
    expect(await sent).toMatchObject({ state: "done" });
    expect([run.state, run.rev, run.isPending("submit")]).toEqual(["done", 4, false]);
  });

  it("only readers of a pushed field re-run", () => {
    const run = login({ rev: 1, started: 100, view: { hint: "a" } });
    const runs = { state: 0, view: 0 };
    withTracking(
      () => runs.state++,
      () => run.state,
    );
    withTracking(
      () => runs.view++,
      () => run.view,
    );
    emit(sources[0], "flow", push({ rev: 2, started: 100, view: { hint: "b" } }));
    expect(runs).toEqual({ state: 0, view: 1 });
  });

  it("reconnect: the stream's first message is the current run, and a newer one catches up", () => {
    jest.useFakeTimers();
    const run = login({ rev: 2, started: 100 });
    const [first] = sources;
    // The connection dropped for good (a server restart): the handle dials again.
    first.readyState = 2;
    first.onerror?.(new Event("error"));
    expect(openSources()).toHaveLength(0);
    jest.advanceTimersByTime(30_000);
    expect(openSources()).toHaveLength(1);
    emit(openSources()[0], "flow", push({ state: "otp", rev: 5, started: 100 }));
    expect([run.state, run.rev]).toEqual(["otp", 5]);
  });

  it("a drop the browser retries itself is left to the browser", () => {
    login({ rev: 2, started: 100 });
    const [first] = sources;
    first.readyState = 0;
    first.onerror?.(new Event("error"));
    expect(sources).toHaveLength(1);
    expect(first.closed).toBe(false);
  });

  it("idle (no run to follow yet): the stream closes, and opens once an answer names a run", async () => {
    const run = login({ rev: 0, started: 0 });
    emit(sources[0], "idle", {});
    expect(openSources()).toHaveLength(0);
    answer = () => ok({ state: "otp", rev: 2, started: 300 });
    await run.send("submit");
    expect(openSources()).toHaveLength(1);
    expect(openSources()[0].url).toBe("/_fast/flow/login");
  });

  it("an answer from a new run reopens the stream, which now follows that run", async () => {
    const run = login({ state: "done", rev: 6, started: 100, events: ["submit"] });
    answer = () => ok({ state: "otp", rev: 2, started: 400 });
    await run.send("submit");
    expect(sources).toHaveLength(2);
    expect(sources[0].closed).toBe(true);
    expect(openSources()).toHaveLength(1);
  });

  it("moved (another tab started a new run): the stream reconnects", () => {
    login({ rev: 6, started: 100 });
    emit(sources[0], "moved", {});
    expect(sources[0].closed).toBe(true);
    expect(openSources()).toHaveLength(1);
  });

  it("an idle stream opens again when the tab is shown", () => {
    login({ rev: 0, started: 0 });
    emit(sources[0], "idle", {});
    document.dispatchEvent(new Event("visibilitychange"));
    expect(openSources()).toHaveLength(1);
  });

  it("redials after 1, 2, 5, 10, then 30 s, and gives up after 10 failures", () => {
    jest.useFakeTimers();
    login({ rev: 2, started: 100 });
    const waits = [...STREAM_RETRY_MS, ...STREAM_RETRY_MS.map(() => 30_000)];
    expect(waits.slice(0, 6)).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 30_000]);
    for (const wait of waits) {
      const current = openSources()[0];
      current.readyState = 2;
      current.onerror?.(new Event("error"));
      expect(openSources()).toHaveLength(0);
      jest.advanceTimersByTime(wait - 1);
      expect(openSources()).toHaveLength(0);
      jest.advanceTimersByTime(1);
      expect(openSources()).toHaveLength(1);
    }
    expect(sources).toHaveLength(11);
    const last = openSources()[0];
    last.readyState = 2;
    last.onerror?.(new Event("error"));
    jest.advanceTimersByTime(600_000);
    expect(sources).toHaveLength(11);
    expect(openSources()).toHaveLength(0);
  });

  it("a push resets the backoff: the next drop redials after 1 s again", () => {
    jest.useFakeTimers();
    login({ rev: 2, started: 100 });
    for (const wait of [1_000, 2_000, 5_000]) {
      const current = openSources()[0];
      current.readyState = 2;
      current.onerror?.(new Event("error"));
      jest.advanceTimersByTime(wait);
    }
    emit(openSources()[0], "flow", push({ rev: 3, started: 100 }));
    const current = openSources()[0];
    current.readyState = 2;
    current.onerror?.(new Event("error"));
    jest.advanceTimersByTime(999);
    expect(openSources()).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(openSources()).toHaveLength(1);
  });

  it("disposing the handles closes the stream", () => {
    login({ rev: 1, started: 100 });
    _resetFlowHandles();
    expect(openSources()).toHaveLength(0);
  });
});
