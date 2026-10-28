import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
  flowPayloadKey,
} from "../../src/flow";
import {
  _resetFlowHoleState,
  FLOW_STATE_SCRIPT_ID,
  flowClient,
} from "../../src/flow/client-handle";
import { _resetFlowHandles } from "../../src/flow/handle";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-150: the browser's stand-in for a .flow.ts module reads what the server rendered,
// so hydration adopts the real step (task 1), as a live handle (task 2).

function loginFlow() {
  return flow("login", {
    initial: "identify",
    view: () => ({ hint: "sent" }),
    states: { identify: { on: { submit: "otp" } }, otp: {} },
  });
}

beforeEach(() => {
  _resetFlowRegistry();
  _setFlowEngine(createFlowEngine({ store: createSqliteFlowStore(new Database(":memory:")) }));
  document.body.innerHTML = "";
  _resetBootState();
  _resetFlowHoleState();
  _resetFlowHandles();
});

afterEach(() => {
  _setFlowEngine(null);
  _setSSR(true);
});

async function serverPage(
  login: ReturnType<typeof loginFlow>,
  cookie: string | undefined,
): Promise<string> {
  return renderToString(() => h("p", { id: "step" }, login.use().state), {
    cookies: cookie ? { [flowCookieName("login")]: cookie } : {},
  });
}

describe("flowClient(): hydration reads the server's payload", () => {
  it("the page hydrates with the run's real state and view", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit");
    const html = await serverPage(login, run.id);
    document.body.innerHTML = `<div id="root">${html}</div>`;

    _setSSR(false);
    const handle = flowClient("login");
    let seen: unknown = null;
    hydrateApp(() => {
      const page = handle.use();
      seen = page;
      return h("p", { id: "step" }, page.state);
    });
    // 9a: a visitor's run id stays in its HttpOnly cookie, out of the page.
    expect(seen).toMatchObject({ state: "otp", view: { hint: "sent" }, id: null });
    expect(html).not.toContain(run.id);
    expect(document.getElementById("step")?.textContent).toBe("otp");
  });

  it("a keyed use() finds the entry the server wrote for the same key", () => {
    _setSSR(false);
    const payload = {
      state: "paid",
      view: null,
      errors: {},
      rev: 2,
      id: "run_1",
      cooldowns: {},
      timers: [],
      now: 1,
      events: [],
    };
    const container = document.createElement("div");
    let seen: unknown = null;
    _hydrateInto(
      container,
      () => {
        seen = flowClient("order").use({ orderId: "o1" });
      },
      { [flowPayloadKey("order", { orderId: "o1" })]: payload },
    );
    expect(seen).toMatchObject(payload);
  });

  it("a PPR hole's payload is read from its own script", () => {
    _setSSR(false);
    const payload = {
      state: "otp",
      view: null,
      errors: {},
      rev: 1,
      id: "run_2",
      cooldowns: {},
      timers: [],
      now: 1,
      events: [],
    };
    document.body.innerHTML =
      `<script type="application/json" id="${FLOW_STATE_SCRIPT_ID}">` +
      `${JSON.stringify({ [flowPayloadKey("hole")]: payload })}</script>`;
    expect(flowClient("hole").use()).toMatchObject(payload);
  });

  it("no payload for the render: a clear error, never a guessed state", () => {
    _setSSR(false);
    expect(() => flowClient("missing").use()).toThrow(/navigation = "server"/);
  });

  it("every use() of one key shares one handle, so sends queue per run", () => {
    _setSSR(false);
    const payload = {
      state: "a",
      view: null,
      errors: {},
      rev: 1,
      id: null,
      cooldowns: {},
      timers: [],
      now: 1,
      events: [],
    };
    const container = document.createElement("div");
    const seen: unknown[] = [];
    _hydrateInto(
      container,
      () => {
        seen.push(flowClient("shared").use(), flowClient("shared").use());
      },
      { [flowPayloadKey("shared")]: payload },
    );
    expect(seen[0]).toBe(seen[1]);
  });

  it("a newer payload for the key (a client navigation's partial) is adopted", () => {
    _setSSR(false);
    const base = { view: null, errors: {}, id: null, cooldowns: {}, timers: [], events: [] };
    const container = document.createElement("div");
    let handle: { state: string } | null = null;
    _hydrateInto(
      container,
      () => {
        handle = flowClient("nav").use();
      },
      { [flowPayloadKey("nav")]: { ...base, state: "a", rev: 1, now: 10 } },
    );
    _hydrateInto(
      container,
      () => {
        flowClient("nav").use();
      },
      { [flowPayloadKey("nav")]: { ...base, state: "b", rev: 2, now: 20 } },
    );
    expect((handle as unknown as { state: string }).state).toBe("b");
  });

  it("the payload is read-only", () => {
    _setSSR(false);
    const payload = {
      state: "otp",
      view: null,
      errors: {},
      rev: 1,
      id: "run_3",
      cooldowns: {},
      timers: [],
      now: 1,
      events: [],
    };
    const container = document.createElement("div");
    let seen: { state: string } | null = null;
    _hydrateInto(
      container,
      () => {
        seen = flowClient("ro").use() as { state: string };
      },
      { [flowPayloadKey("ro")]: payload },
    );
    expect(() => {
      (seen as unknown as { state: string }).state = "x";
    }).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 3: live updates only where a page calls use()
// ---------------------------------------------------------------------------

describe("flowClient(): the live stream's off switch", () => {
  it("a flow module the page imports but never calls use() on opens no stream", () => {
    _setSSR(false);
    const opened: string[] = [];
    function FakeEventSource(url: string): object {
      opened.push(url);
      return { addEventListener: () => undefined, close: () => undefined, onerror: null };
    }
    (globalThis as unknown as { EventSource: unknown }).EventSource = FakeEventSource;
    try {
      const client = flowClient("quiet");
      expect(client.name).toBe("quiet");
      expect(opened).toEqual([]);
      const container = document.createElement("div");
      _hydrateInto(
        container,
        () => {
          flowClient("loud").use();
        },
        {
          [flowPayloadKey("loud")]: {
            state: "a",
            view: null,
            errors: {},
            rev: 1,
            started: 5,
            id: null,
            cooldowns: {},
            timers: [],
            now: 1,
            events: [],
          },
        },
      );
      expect(opened).toEqual(["/_fast/flow/loud"]);
    } finally {
      delete (globalThis as unknown as { EventSource?: unknown }).EventSource;
    }
  });
});
