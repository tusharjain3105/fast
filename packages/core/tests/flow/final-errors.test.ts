import { useDom } from "../setup/dom";

useDom();

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from "bun:test";

import { z } from "zod";

import { _setFlowEngine, createFlowEngine, createSqliteFlowStore, flow } from "../../src/flow";
import type { FlowPage } from "../../src/flow";
import { handleFlowEvent } from "../../src/flow/endpoint";
import { _resetFlowHandles, createFlowHandle, RESEND_DELAYS_MS } from "../../src/flow/handle";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _resetFailKeyWarnings } from "../../src/flow/step";
import { _setSSR } from "../../src/reactivity/env";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import { _runWithResponseCookies } from "../../src/server/cookie";

// The user report: a fail() patch broke the flow's data schema, the endpoint answered 500,
// and the handle sent the same event 3 more times. A failure that will fail the same way
// again is final: one request, and the page is told.

const realFetch = globalThis.fetch;
let requests: string[];
let hideErrors: boolean;
let networkDown: boolean;

function loginFlow() {
  return flow("login", {
    data: z.object({ email: z.email().optional(), password: z.string().optional() }),
    from: "page",
    initial: "welcome",
    states: {
      welcome: {
        on: {
          submit: {
            input: z.object({ email: z.email(), password: z.string() }),
            handle: ({ fail }) =>
              fail({ email: "User does not exist" }, { email: "User does not exist" }),
          },
          unavailable: {
            handle: () => {
              throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
            },
          },
        },
      },
    },
  });
}

function initialPage(): FlowPage {
  return {
    state: "welcome",
    view: null,
    errors: {},
    rev: 0,
    started: 0,
    id: null,
    cooldowns: {},
    timers: [],
    now: Date.now(),
    events: ["submit", "unavailable"],
  };
}

// Lets the fetch mock's promise chain and the handle's queue run.
async function settle(): Promise<void> {
  for (let i = 0; i < 60; i++) await Promise.resolve();
}

beforeEach(() => {
  _setSSR(false);
  _resetFlowHandles();
  _resetFlowRegistry();
  _setFlowEngine(createFlowEngine({ store: createSqliteFlowStore(new Database(":memory:")) }));
  requests = [];
  hideErrors = false;
  networkDown = false;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    requests.push(path);
    if (networkDown) throw new TypeError("Failed to fetch");
    const request = new Request(`http://localhost${path}`, init);
    return _runWithResponseCookies({ request, jar: undefined }, () =>
      handleFlowEvent(request, {
        hideErrors,
        onError: () => undefined,
        withContext: (req, fn) =>
          serverStorage.run({ ...createRequestContext(req), user: null, session: null }, fn),
      }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  jest.useRealTimers();
  _resetFlowHandles();
  _setFlowEngine(null);
  _resetFailKeyWarnings();
  _setSSR(true);
});

describe("flow endpoint and handle: final errors", () => {
  it("a patch breaking the data schema: one request, error server-error, nothing resent", async () => {
    loginFlow();
    jest.useFakeTimers();
    const run = createFlowHandle("login", initialPage(), { live: true });
    const sent = run.send("submit", { email: "ada@example.com", password: "pw" });
    await settle();
    expect(await sent).toMatchObject({ applied: false, state: "welcome" });
    for (const delay of RESEND_DELAYS_MS) {
      jest.advanceTimersByTime(delay);
      await settle();
    }
    expect(requests).toEqual(["/_fast/flow/login/submit"]);
    expect([run.error, run.pending, run.state]).toEqual(["server-error", false, "welcome"]);
  });

  it("final in production too, where the reason is hidden", async () => {
    loginFlow();
    hideErrors = true;
    jest.useFakeTimers();
    const run = createFlowHandle("login", initialPage(), { live: true });
    const sent = run.send("submit", { email: "ada@example.com", password: "pw" });
    await settle();
    await sent;
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(requests).toHaveLength(1);
    expect(run.error).toBe("server-error");
  });

  it("a busy database is resent: 1 + 3 requests, then offline", async () => {
    loginFlow();
    jest.useFakeTimers();
    const run = createFlowHandle("login", initialPage(), { live: true });
    void run.send("unavailable");
    await settle();
    for (const delay of RESEND_DELAYS_MS) {
      jest.advanceTimersByTime(delay);
      await settle();
    }
    expect(requests).toHaveLength(1 + RESEND_DELAYS_MS.length);
    expect(run.error).toBe("offline");
  });

  it("a network error is resent: 1 + 3 requests, then offline", async () => {
    loginFlow();
    networkDown = true;
    jest.useFakeTimers();
    const run = createFlowHandle("login", initialPage(), { live: true });
    void run.send("submit", { email: "ada@example.com", password: "pw" });
    await settle();
    for (const delay of RESEND_DELAYS_MS) {
      jest.advanceTimersByTime(delay);
      await settle();
    }
    expect(requests).toHaveLength(1 + RESEND_DELAYS_MS.length);
    expect(run.error).toBe("offline");
  });
});

// ---------------------------------------------------------------------------
// fail() keys the page cannot show: a dev warning
// ---------------------------------------------------------------------------

function messageFlow() {
  return flow("message", {
    data: z.object({ email: z.string().optional() }),
    initial: "welcome",
    states: {
      welcome: {
        on: {
          submit: {
            input: z.object({ email: z.string(), remember: z.boolean().optional() }),
            handle: ({ fail }) =>
              // @ts-expect-error: message is not a field of submit's input
              fail({ email: "No account", message: "User does not exist" }),
          },
          check: {
            input: z.object({ email: z.string(), remember: z.boolean().optional() }),
            // remember is a field even when the input left it out.
            handle: ({ fail }) => fail({ email: "No account", remember: "Not now" }),
          },
          loose: { handle: ({ fail }) => fail({ anything: "goes" }) },
        },
      },
    },
  });
}

describe("fail(): keys that are not input fields", () => {
  it("warns once per flow, event and key, naming the fields the page can show", async () => {
    const message = messageFlow();
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const run = await message.start({}, { key: { visitor: "v1" } });
      await message.send({ id: run.id }, "submit", { email: "a" });
      await message.send({ id: run.id }, "submit", { email: "a" });
      expect(warn).toHaveBeenCalledTimes(1);
      const text = String(warn.mock.calls[0]?.[0]);
      expect(text).toContain('flow "message"');
      expect(text).toContain('event "submit"');
      expect(text).toContain('"message"');
      expect(text).toContain("email, remember");
    } finally {
      warn.mockRestore();
    }
  });

  it("no warning for input fields, optional ones left out, or an event without a schema", async () => {
    const message = messageFlow();
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const run = await message.start({}, { key: { visitor: "v1" } });
      await message.send({ id: run.id }, "check", { email: "a" });
      await message.send({ id: run.id }, "loose", {});
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("production: no warning", async () => {
    const message = messageFlow();
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    const before = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "production";
    try {
      const run = await message.start({}, { key: { visitor: "v1" } });
      await message.send({ id: run.id }, "submit", { email: "a" });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      Bun.env.NODE_ENV = before;
      warn.mockRestore();
    }
  });
});
