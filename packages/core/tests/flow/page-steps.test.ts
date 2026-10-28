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
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _flowPageTitle, _flowStepClaimed, _markFlowStep } from "../../src/flow/steps";
import { isRedirectError } from "../../src/server/http-error";
import { renderToString } from "../../src/ssr/render";

// PRD-150 task 4 (FR7) on the server: urls: true answers only at the current step's path,
// a state's title reaches the document title, run.Screen renders the step's screen, and a
// final state's redirect is in the payload.

beforeEach(() => {
  _resetFlowRegistry();
  const store = createSqliteFlowStore(new Database(":memory:"));
  _setFlowEngine(createFlowEngine({ store, now: () => 1_000_000 }));
});

afterEach(() => _setFlowEngine(null));

function Identify(): Node {
  return h("h1", null, "Who are you?");
}

function wizard(urls: boolean) {
  return flow("wizard", {
    from: "page",
    urls,
    initial: "identify",
    states: {
      identify: { title: "Sign in", screen: Identify, on: { next: "otp" } },
      otp: { on: { finish: "done" } },
      done: { final: true, redirect: "/app" },
    },
  });
}

async function render(component: () => Node, request: Request, cookie?: string) {
  const html = await renderToString(component, {
    request,
    ...(cookie ? { cookies: { [flowCookieName("wizard")]: cookie } } : {}),
  });
  const json = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  return { html, state: JSON.parse(json?.[1] ?? "{}") as Record<string, Record<string, unknown>> };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the render to fail");
}

describe("use() with urls: true", () => {
  it("the bare page redirects to the current step's path", async () => {
    const login = wizard(true);
    const request = new Request("http://localhost/login?x=1");
    const error = await failure(render(() => h("p", null, login.use().state), request));
    expect(isRedirectError(error) && error.location).toBe("/login/identify?x=1");
  });

  it("the current step's path renders, carries its base, and is claimed", async () => {
    const login = wizard(true);
    const request = new Request("http://localhost/login/identify");
    _markFlowStep(request, "/login", "identify");
    const page = await render(() => h("p", null, login.use().state), request);
    expect(page.html).toContain(">identify</p>");
    expect(page.state[flowPayloadKey("wizard")]?.urlBase).toBe("/login");
    expect(_flowStepClaimed(request)).toBe(true);
  });

  it("another step's path redirects to the current one", async () => {
    const login = wizard(true);
    const request = new Request("http://localhost/login/otp");
    _markFlowStep(request, "/login", "otp");
    const error = await failure(render(() => h("p", null, login.use().state), request));
    expect(isRedirectError(error) && error.location).toBe("/login/identify");
    expect(_flowStepClaimed(request)).toBe(true);
  });

  it("off by default: no redirect, no base, and a step mark stays unclaimed", async () => {
    const login = wizard(false);
    const request = new Request("http://localhost/login/otp");
    _markFlowStep(request, "/login", "otp");
    const page = await render(() => h("p", null, login.use().state), request);
    expect(page.html).toContain(">identify</p>");
    expect(page.state[flowPayloadKey("wizard")]?.urlBase).toBeUndefined();
    expect(_flowStepClaimed(request)).toBe(false);
  });
});

describe("use(): title, Screen and redirect", () => {
  it("a state's own title is in the payload and becomes the page's document title", async () => {
    const login = wizard(false);
    const request = new Request("http://localhost/login");
    const page = await render(() => h("p", null, login.use().state), request);
    expect(page.state[flowPayloadKey("wizard")]?.title).toBe("Sign in");
    expect(_flowPageTitle(request)).toBe("Sign in");
  });

  it("a state without one leaves both alone", async () => {
    const login = wizard(false);
    const run = await login.start({}, { key: { visitor: "v" } });
    await login.send({ id: run.id }, "next");
    const request = new Request("http://localhost/login");
    const page = await render(() => h("p", null, login.use().state), request, run.id);
    expect(page.state[flowPayloadKey("wizard")]?.title).toBeNull();
    expect(_flowPageTitle(request)).toBeUndefined();
  });

  it("run.Screen renders the current state's screen", async () => {
    const login = wizard(false);
    const page = await render(
      () => h("main", null, login.use().Screen()),
      new Request("http://localhost/login"),
    );
    expect(page.html).toContain("<h1>Who are you?</h1>");
  });

  it("a final state's redirect is in the payload", async () => {
    const login = wizard(false);
    const run = await login.start({}, { key: { visitor: "v" } });
    await login.send({ id: run.id }, "next");
    await login.send({ id: run.id }, "finish");
    const page = await render(
      () => h("p", null, login.use().state),
      new Request("http://localhost/login"),
      run.id,
    );
    expect(page.state[flowPayloadKey("wizard")]?.redirect).toBe("/app");
  });

  it("refuses a screen that is not a component, and urls that is not a boolean", () => {
    expect(() => flow("bad", { initial: "a", states: { a: { screen: "nope" as never } } })).toThrow(
      "screen must be a component",
    );
    expect(() => flow("bad2", { initial: "a", urls: "yes" as never, states: { a: {} } })).toThrow(
      "urls must be true or false",
    );
  });
});
