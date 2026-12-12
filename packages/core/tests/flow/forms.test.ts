import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import {
  _setFlowEngine,
  createFlowEngine,
  createSqliteFlowStore,
  flow,
  flowCookieName,
  flowMessageCookieName,
  flowPayloadKey,
} from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { safeReturnPath } from "../../src/flow/forms";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _setCookieHeaders, type CookieAPI, createCookieAPI } from "../../src/server/cookie";
import { renderToString } from "../../src/ssr/render";
import { isString, optional, shape } from "./helpers";

// PRD-150 task 3 (FR4): a form whose action is run.event(name) posts natively. The render
// gives it method="post", a hidden event id, the state shown, the CSRF token and the page
// to come back to; the render after the 303 shows the errors the post left in a one-time
// cookie (11a), then clears it.

let store: FlowStore;
let engine: FlowEngine;

beforeEach(() => {
  _resetFlowRegistry();
  store = createSqliteFlowStore(new Database(":memory:"));
  engine = createFlowEngine({ store, now: () => 1_000_000 });
  _setFlowEngine(engine);
});

afterEach(() => _setFlowEngine(null));

function loginFlow() {
  return flow("login", {
    from: "page",
    initial: "identify",
    states: {
      identify: {
        on: {
          submit: {
            input: shape<{ email?: string }>({ email: optional(isString) }),
            handle: "otp",
          },
        },
      },
      otp: { on: { verify: "done", back: "identify" } },
      done: { final: true },
    },
  });
}

function orderFlow() {
  return flow("order", {
    per: ({ orderId }: { orderId: string }) => orderId,
    access: () => true,
    initial: "checkout",
    states: { checkout: { on: { pay: { from: "page", handle: "paid" } } }, paid: { final: true } },
  });
}

interface Rendered {
  html: string;
  state: Record<string, unknown>;
  cookies: string[];
}

async function render(
  component: () => Node,
  options: { url?: string; cookies?: Record<string, string> } = {},
): Promise<Rendered> {
  const cookies: CookieAPI = createCookieAPI(options.cookies ?? {});
  const html = await renderToString(component, {
    cookies,
    request: new Request(options.url ?? "http://localhost/login"),
  });
  const json = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  return {
    html,
    state: JSON.parse(json?.[1] ?? "{}") as Record<string, unknown>,
    cookies: _setCookieHeaders(cookies),
  };
}

function hidden(html: string, name: string): string[] {
  const pattern = new RegExp(`<input type="hidden" name="${name}" value="([^"]*)">`, "g");
  return [...html.matchAll(pattern)].map((match) => match[1] as string);
}

function message(value: object): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// Task 3: the form's markup
// ---------------------------------------------------------------------------

describe("run.event() as a form action: the rendered form", () => {
  it("method post, a hidden event id, the state shown, the CSRF token and the return path", async () => {
    const login = loginFlow();
    const page = await render(
      () => {
        const run = login.use();
        return h("form", { action: run.event("submit") }, h("input", { name: "email" }));
      },
      { url: "http://localhost/login?from=home" },
    );
    expect(page.html).toMatch(/^<form action="\/_fast\/flow\/login\/submit" method="post">/);
    const [eventId] = hidden(page.html, "_event");
    expect(eventId).toMatch(/^ev_[A-Za-z0-9]{22}$/);
    expect(hidden(page.html, "_state")).toEqual(["identify"]);
    expect(hidden(page.html, "_return")).toEqual(["/login?from=home"]);
    const [token] = hidden(page.html, "_csrf");
    const csrfCookie = page.cookies.find((line) => line.startsWith("fast-csrf="));
    expect(csrfCookie).toContain(`fast-csrf=${token}`);
    // The fields come first, before the form's own children.
    expect(page.html.indexOf('name="_event"')).toBeLessThan(page.html.indexOf('name="email"'));
  });

  it("each form and each render gets its own event id", async () => {
    const login = loginFlow();
    const view = (): Node => {
      const run = login.use();
      return h(
        "div",
        null,
        h("form", { action: run.event("submit") }),
        h("form", { action: run.event("submit") }),
      );
    };
    const first = hidden((await render(view)).html, "_event");
    const second = hidden((await render(view)).html, "_event");
    expect(first.length).toBe(2);
    expect(new Set([...first, ...second]).size).toBe(4);
  });

  it("a method the page wrote is replaced: the endpoint takes POST only", async () => {
    const login = loginFlow();
    const page = await render(() =>
      h("form", { method: "get", action: login.use().event("submit"), class: "a>b" }),
    );
    expect(page.html).toContain(
      '<form action="/_fast/flow/login/submit" class="a&gt;b" method="post">',
    );
    expect(page.html).not.toContain('method="get"');
  });

  it("a form-shaped string inside another attribute's value is not rewritten", async () => {
    const login = loginFlow();
    const payload = "<form action='/_fast/flow/login/submit'><meta http-equiv=refresh content=0>";
    const page = await render(() =>
      h(
        "div",
        null,
        h("input", { value: payload }),
        h("form", { action: login.use().event("submit") }),
      ),
    );
    expect(page.html).not.toContain("<meta http-equiv");
    expect(page.html).toContain("value=\"&lt;form action='/_fast/flow/login/submit'&gt;");
  });

  it("an attribute's quoted value naming method or action is not an attribute", async () => {
    const login = loginFlow();
    const page = await render(() =>
      h("form", { title: "x method=get", action: login.use().event("submit") }),
    );
    expect(page.html).toContain(
      '<form title="x method=get" action="/_fast/flow/login/submit" method="post">',
    );
    const decoy = await render(() => {
      login.use();
      return h("form", { title: 'a action="/_fast/flow/login/submit"', action: "/search" });
    });
    expect(decoy.html).toContain(
      '<form title="a action=&quot;/_fast/flow/login/submit&quot;" action="/search">',
    );
    expect(decoy.html).not.toContain('name="_event"');
  });

  it("the state shown is the run's current one", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", {});
    const page = await render(() => h("form", { action: login.use().event("verify") }), {
      cookies: { [flowCookieName("login")]: run.id },
    });
    expect(hidden(page.html, "_state")).toEqual(["otp"]);
    expect(page.html).not.toContain(run.id);
  });

  it("a keyed run's form keeps its ?run= action", async () => {
    const order = orderFlow();
    const run = await order.start({}, { key: { orderId: "o1" } });
    const page = await render(() =>
      h("form", { action: order.use({ orderId: "o1" }).event("pay") }),
    );
    expect(page.html).toContain(`action="/_fast/flow/order/pay?run=${run.id}" method="post"`);
    expect(hidden(page.html, "_state")).toEqual(["checkout"]);
  });

  it("off switch: other forms, and a page without use(), are left as written, with no cookie", async () => {
    const login = loginFlow();
    const used = await render(() =>
      h("div", null, h("form", { action: "/search" }), h("p", null, login.use().state)),
    );
    expect(used.html).toContain('<form action="/search"></form>');
    expect(used.cookies).toEqual([]);
    const unused = await render(() => h("form", { action: "/_fast/flow/login/submit" }));
    expect(unused.html).toBe(
      `<form action="/_fast/flow/login/submit"></form><script id="fast-state" type="application/json">{}</script>`,
    );
    expect(unused.cookies).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the return path
// ---------------------------------------------------------------------------

describe("safeReturnPath(): only a path on this origin", () => {
  it("keeps a path and its query, drops the fragment", () => {
    expect(safeReturnPath("/login")).toBe("/login");
    expect(safeReturnPath("/a/b?x=1&y=2#top")).toBe("/a/b?x=1&y=2");
  });

  it("anything else is /", () => {
    for (const value of [
      undefined,
      null,
      42,
      "",
      "login",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "https://evil.example/x",
      "javascript:alert(1)",
      "/..//evil.example",
      "/.//evil.example",
      "/a/..//evil.example",
      "/%2e%2e//evil.example",
      "/a/%2E%2E//evil.example",
      "/a\tb",
      "/a\r\nLocation: x",
      `/${"a".repeat(3000)}`,
    ]) {
      expect(safeReturnPath(value)).toBe("/");
    }
  });
});

// ---------------------------------------------------------------------------
// Task 3: the one-time message cookie (11a)
// ---------------------------------------------------------------------------

describe("use(): the message a native post left (11a)", () => {
  it("errors and notice reach the render and the payload, and the cookie is cleared", async () => {
    const login = loginFlow();
    const page = await render(
      () => {
        const run = login.use();
        return h("p", null, `${run.errors.email ?? ""}|${run.notice ?? ""}|${run.error ?? ""}`);
      },
      {
        cookies: {
          [flowMessageCookieName("login")]: message({
            state: "identify",
            errors: { email: "Not an email" },
            notice: "This step was already completed",
          }),
        },
      },
    );
    expect(page.html).toContain("<p>Not an email|This step was already completed|</p>");
    expect(page.state[flowPayloadKey("login")]).toMatchObject({
      errors: { email: "Not an email" },
      notice: "This step was already completed",
    });
    const cleared = page.cookies.find((line) =>
      line.startsWith(`${flowMessageCookieName("login")}=`),
    );
    expect(cleared).toContain("Max-Age=0");
  });

  it("read once: the next render without the cookie shows nothing", async () => {
    const login = loginFlow();
    const page = await render(() => h("p", null, String(login.use().errors.email ?? "none")));
    expect(page.html).toContain("<p>none</p>");
    expect(page.cookies).toEqual([]);
  });

  it("errors for a step the run has left are dropped; the error still shows", async () => {
    const login = loginFlow();
    const run = await login.start({}, { key: { visitor: "v1" } });
    await login.send({ id: run.id }, "submit", {});
    const page = await render(
      () => {
        const handle = login.use();
        return h("p", null, `${handle.errors.email ?? "none"}|${handle.error ?? ""}`);
      },
      {
        cookies: {
          [flowCookieName("login")]: run.id,
          [flowMessageCookieName("login")]: message({
            state: "identify",
            errors: { email: "Not an email" },
            error: "refused",
          }),
        },
      },
    );
    expect(page.html).toContain("<p>none|refused</p>");
  });

  it("junk, wrong shapes and oversized values are ignored, and still cleared", async () => {
    const login = loginFlow();
    for (const value of [
      "not json",
      message({ errors: { email: 5 } }),
      message({ error: "offline" }),
      message({ errors: ["x"] }),
      message({ notice: "x".repeat(5000) }),
    ]) {
      const page = await render(
        () => {
          const run = login.use();
          return h(
            "p",
            null,
            `${JSON.stringify(run.errors)}|${run.notice ?? ""}|${run.error ?? ""}`,
          );
        },
        { cookies: { [flowMessageCookieName("login")]: value } },
      );
      expect(page.html).toContain("<p>{}||</p>");
      expect(page.cookies.some((line) => line.includes("Max-Age=0"))).toBe(true);
    }
  });

  it("only that flow's message: another flow's cookie is not read", async () => {
    const login = loginFlow();
    const page = await render(() => h("p", null, String(login.use().errors.email ?? "none")), {
      cookies: { [flowMessageCookieName("other")]: message({ errors: { email: "x" } }) },
    });
    expect(page.html).toContain("<p>none</p>");
    expect(page.cookies).toEqual([]);
  });
});
