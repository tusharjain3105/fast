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
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-150 task 1: the browser's stand-in for a .flow.ts module reads what the server
// rendered, so hydration adopts the real step. Read-only here; task 2 makes it live.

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
    expect(seen).toMatchObject({ state: "otp", view: { hint: "sent" }, id: run.id });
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
    expect(seen).toEqual(payload);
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
    };
    document.body.innerHTML =
      `<script type="application/json" id="${FLOW_STATE_SCRIPT_ID}">` +
      `${JSON.stringify({ [flowPayloadKey("hole")]: payload })}</script>`;
    expect(flowClient("hole").use()).toEqual(payload);
  });

  it("no payload for the render: a clear error, never a guessed state", () => {
    _setSSR(false);
    expect(() => flowClient("missing").use()).toThrow(/navigation = "server"/);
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
