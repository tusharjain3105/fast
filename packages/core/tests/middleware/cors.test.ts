// PRD-107: cors() as a middleware. Origin matching, the headers on an ordinary
// response, the preflight answer, and the two refusals made at startup.

import { describe, expect, it } from "bun:test";

import { cors } from "../../src/middleware/cors";
import type { Middleware, MiddlewareContext } from "../../src/middleware/types";

function contextFor(
  href = "http://api.test/api/items",
  init: RequestInit = {},
  origin: string | null = "http://app.test",
): MiddlewareContext {
  const headers = new Headers(init.headers);
  if (origin !== null) headers.set("origin", origin);
  const request = new Request(href, { ...init, headers });
  return {
    cookies: {} as MiddlewareContext["cookies"],
    headers: {},
    styles: new Set<string>(),
    session: null,
    user: null,
    locale: "en",
    request,
    url: new URL(href),
  };
}

function preflightContext(
  origin: string | null = "http://app.test",
  requestHeaders: string | null = null,
): MiddlewareContext {
  const headers: Record<string, string> = { "access-control-request-method": "POST" };
  if (requestHeaders !== null) headers["access-control-request-headers"] = requestHeaders;
  return contextFor("http://api.test/api/items", { method: "OPTIONS", headers }, origin);
}

async function run(
  middleware: Middleware,
  ctx: MiddlewareContext,
  handler: () => Response = () => new Response("ok"),
): Promise<{ response: Response; reached: boolean }> {
  let reached = false;
  const returned = await middleware(ctx, async () => {
    reached = true;
    return handler();
  });
  if (returned === undefined) throw new Error("cors() returned nothing");
  return { response: returned, reached };
}

// ---------------------------------------------------------------------------
// Task 1: origin matching and the headers on an ordinary response
// ---------------------------------------------------------------------------

describe("cors() — origin matching", () => {
  it("a string origin — echoes a match, ignores anything else", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const allowed = await run(middleware, contextFor());
    expect(allowed.response.headers.get("access-control-allow-origin")).toBe("http://app.test");
    const refused = await run(middleware, contextFor(undefined, {}, "http://evil.test"));
    expect(refused.response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await refused.response.text()).toBe("ok");
  });

  it("a list — echoes the one origin that matched, never the list", async () => {
    const middleware = cors({ origin: ["http://one.test", "http://app.test"] });
    const { response } = await run(middleware, contextFor());
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
  });

  it("a list may hold RegExps", async () => {
    const middleware = cors({ origin: ["http://one.test", /\.app\.test$/] });
    const { response } = await run(middleware, contextFor(undefined, {}, "http://a.app.test"));
    expect(response.headers.get("access-control-allow-origin")).toBe("http://a.app.test");
  });

  it("a RegExp — matches against the whole Origin header", async () => {
    const middleware = cors({ origin: /^http:\/\/localhost:\d+$/ });
    const allowed = await run(middleware, contextFor(undefined, {}, "http://localhost:5173"));
    expect(allowed.response.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5173",
    );
    const refused = await run(middleware, contextFor(undefined, {}, "http://127.0.0.1:5173"));
    expect(refused.response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("a function — decides per origin", async () => {
    const seen: string[] = [];
    const middleware = cors({
      origin: (origin) => {
        seen.push(origin);
        return origin.endsWith(".test");
      },
    });
    const { response } = await run(middleware, contextFor());
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
    expect(seen).toEqual(["http://app.test"]);
  });

  it("a request with no Origin header — gets no CORS headers from a named origin", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const { response } = await run(middleware, contextFor(undefined, {}, null));
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it('"*" — answers every caller with *, with or without an Origin, and no Vary', async () => {
    const middleware = cors({ origin: "*" });
    for (const origin of ["http://app.test", null]) {
      const { response } = await run(middleware, contextFor(undefined, {}, origin));
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("vary")).toBeNull();
    }
  });
});

describe("cors() — response headers", () => {
  it("adds Vary: Origin to every answer that depends on the origin, matched or not", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const allowed = await run(middleware, contextFor());
    expect(allowed.response.headers.get("vary")).toBe("Origin");
    const refused = await run(middleware, contextFor(undefined, {}, "http://evil.test"));
    expect(refused.response.headers.get("vary")).toBe("Origin");
  });

  it("adds to the handler's own Vary instead of replacing it, and only once", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const appended = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: { vary: "Accept-Encoding" } }),
    );
    expect(appended.response.headers.get("vary")).toBe("Accept-Encoding, Origin");
    const already = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: { vary: "origin" } }),
    );
    expect(already.response.headers.get("vary")).toBe("origin");
  });

  it("keeps every header the handler set, and its status and body", async () => {
    const middleware = cors({ origin: "http://app.test", exposeHeaders: ["x-total"] });
    const { response } = await run(
      middleware,
      contextFor(),
      () => new Response("made", { status: 201, headers: { "x-total": "3", "set-cookie": "a=1" } }),
    );
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("made");
    expect(response.headers.get("x-total")).toBe("3");
    expect(response.headers.get("set-cookie")).toBe("a=1");
    expect(response.headers.get("access-control-expose-headers")).toBe("x-total");
  });

  it("leaves an Access-Control-Allow-Origin the handler chose itself", async () => {
    const middleware = cors({ origin: "*" });
    const { response } = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: { "access-control-allow-origin": "http://app.test" } }),
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
  });

  it("sends Allow-Credentials only when credentials is set", async () => {
    const without = await run(cors({ origin: "http://app.test" }), contextFor());
    expect(without.response.headers.get("access-control-allow-credentials")).toBeNull();
    const withCredentials = await run(
      cors({ origin: "http://app.test", credentials: true }),
      contextFor(),
    );
    expect(withCredentials.response.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("adds the headers to error and not-found answers too", async () => {
    const middleware = cors({ origin: "http://app.test" });
    for (const status of [404, 500]) {
      const { response } = await run(
        middleware,
        contextFor(),
        () => new Response("no", { status }),
      );
      expect(response.status).toBe(status);
      expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
    }
  });

  it("adds the headers to a response whose headers cannot be changed", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const frozen = new Response("ok", { status: 202, headers: { "x-own": "1" } });
    Object.defineProperty(frozen, "headers", {
      value: new Proxy(frozen.headers, {
        get(target, key) {
          if (key === "set" || key === "append") {
            return () => {
              throw new TypeError("immutable");
            };
          }
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
    });
    const { response } = await run(middleware, contextFor(), () => frozen);
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("x-own")).toBe("1");
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
  });
});

// ---------------------------------------------------------------------------
// Task 2: preflight, disallowed origins, startup refusals and the rpc endpoint
// ---------------------------------------------------------------------------

describe("cors() — preflight", () => {
  it("answers 204 with the decision table's headers, without reaching the route", async () => {
    const middleware = cors({ origin: "http://app.test", headers: ["content-type"] });
    const { response, reached } = await run(middleware, preflightContext());
    expect(reached).toBe(false);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
    expect(response.headers.get("access-control-allow-methods")).toBe(
      "GET,HEAD,PUT,PATCH,POST,DELETE",
    );
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(response.headers.get("access-control-max-age")).toBe("600");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("echoes the requested headers when headers is unset", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const { response } = await run(middleware, preflightContext(undefined, "content-type, x-a"));
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type, x-a");
    expect(response.headers.get("vary")).toBe("Origin, Access-Control-Request-Headers");
  });

  it("takes methods, maxAge and credentials from the options", async () => {
    const middleware = cors({
      origin: "http://app.test",
      methods: ["GET", "POST"],
      maxAge: 86400,
      credentials: true,
    });
    const { response } = await run(middleware, preflightContext());
    expect(response.headers.get("access-control-allow-methods")).toBe("GET,POST");
    expect(response.headers.get("access-control-max-age")).toBe("86400");
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it('"*" — the same prebuilt answer for every caller', async () => {
    const middleware = cors({ origin: "*", headers: ["content-type"] });
    const first = await run(middleware, preflightContext("http://one.test"));
    const second = await run(middleware, preflightContext("http://two.test"));
    expect([...first.response.headers.entries()]).toEqual([...second.response.headers.entries()]);
    expect(first.response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("a disallowed origin — 204 with no CORS headers", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const { response, reached } = await run(middleware, preflightContext("http://evil.test"));
    expect(reached).toBe(false);
    expect(response.status).toBe(204);
    for (const name of response.headers.keys()) expect(name).not.toStartWith("access-control-");
  });

  it("an OPTIONS that is not a preflight — reaches the route, which gets the headers", async () => {
    const middleware = cors({ origin: "http://app.test" });
    const { response, reached } = await run(
      middleware,
      contextFor(undefined, { method: "OPTIONS" }),
      () => new Response(null, { status: 204, headers: { allow: "GET" } }),
    );
    expect(reached).toBe(true);
    expect(response.headers.get("allow")).toBe("GET");
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
  });
});

describe("cors() — refused at startup", () => {
  it('credentials with "*" — throws, naming the fix', () => {
    expect(() => cors({ origin: "*", credentials: true })).toThrow(/credentials.*"\*"/);
  });

  it('"*" inside a list — throws, since it would match nothing', () => {
    expect(() => cors({ origin: ["http://app.test", "*"] })).toThrow(/"\*"/);
  });

  it("a missing origin — throws", () => {
    expect(() => cors({} as Parameters<typeof cors>[0])).toThrow(/origin/);
  });
});

describe("cors() — the rpc endpoint", () => {
  it("never adds CORS headers to /__fast/rpc, and never answers its preflight", async () => {
    const middleware = cors({ origin: "*" });
    const call = await run(
      middleware,
      contextFor("http://api.test/__fast/rpc", { method: "POST", body: "{}" }),
    );
    expect(call.response.headers.get("access-control-allow-origin")).toBeNull();
    const preflight = await run(
      middleware,
      contextFor("http://api.test/__fast/rpc", {
        method: "OPTIONS",
        headers: { "access-control-request-method": "POST" },
      }),
    );
    expect(preflight.reached).toBe(true);
    expect(preflight.response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Review fixes: RegExp state, anchoring, route-set headers, origin spelling, maxAge
// ---------------------------------------------------------------------------

describe("cors() — review fixes", () => {
  it("a RegExp with g or y — the same origin passes twice in a row", async () => {
    for (const pattern of [/^http:\/\/app\.test$/g, /^http:\/\/app\.test$/y]) {
      for (const middleware of [cors({ origin: pattern }), cors({ origin: [pattern] })]) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const { response } = await run(middleware, contextFor());
          expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");
        }
      }
    }
  });

  it("an unanchored RegExp — refused at startup, suggesting the anchored form", () => {
    expect(() => cors({ origin: /^https:\/\/app\.test/ })).toThrow(
      /\/\^https:\\\/\\\/app\\\.test\$\//,
    );
    expect(() => cors({ origin: ["http://a.test", /app\.test/] })).toThrow(/end with \$/);
  });

  it("a suffix pattern ending in $ — allowed", () => {
    expect(() => cors({ origin: /\.app\.test$/ })).not.toThrow();
  });

  it("merges Expose-Headers with the route's own, without duplicates", async () => {
    const middleware = cors({ origin: "http://app.test", exposeHeaders: ["x-total", "x-page"] });
    const { response } = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: { "access-control-expose-headers": "X-Total, x-own" } }),
    );
    expect(response.headers.get("access-control-expose-headers")).toBe("X-Total, x-own, x-page");
  });

  it("keeps Allow-Credentials, Allow-Methods and Allow-Headers the route set", async () => {
    const middleware = cors({ origin: "http://app.test", credentials: true });
    const own = {
      "access-control-allow-credentials": "false",
      "access-control-allow-methods": "GET",
      "access-control-allow-headers": "x-own",
    };
    const { response } = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: own }),
    );
    for (const [name, value] of Object.entries(own)) expect(response.headers.get(name)).toBe(value);
  });

  it("a string origin not spelled as an origin — refused at startup", () => {
    for (const bad of ["http://App.test", "http://app.test/", "http://app.test/path", "app.test"]) {
      expect(() => cors({ origin: bad })).toThrow(/origin/);
      expect(() => cors({ origin: ["http://ok.test", bad] })).toThrow(/origin/);
    }
  });

  it('"null" and "*" — accepted as written', async () => {
    expect(() => cors({ origin: "*" })).not.toThrow();
    const middleware = cors({ origin: ["null"] });
    const { response } = await run(middleware, contextFor(undefined, {}, "null"));
    expect(response.headers.get("access-control-allow-origin")).toBe("null");
  });

  it("maxAge — refused unless a finite non-negative integer", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => cors({ origin: "*", maxAge: bad })).toThrow(/maxAge/);
    }
    expect(() => cors({ origin: "*", maxAge: 0 })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Re-review fixes: alternation, custom schemes, escaped $, and origin spellings
// ---------------------------------------------------------------------------

async function allowOf(middleware: Middleware, origin: string): Promise<string | null> {
  const { response } = await run(middleware, contextFor(undefined, {}, origin));
  return response.headers.get("access-control-allow-origin");
}

describe("cors() — re-review fixes", () => {
  it("a top-level | — refused, suggesting ^(?:...)$", () => {
    expect(() => cors({ origin: /^https:\/\/a\.test|evil$/ })).toThrow(
      "/^(?:^https:\\/\\/a\\.test|evil$)$/",
    );
    expect(() => cors({ origin: [/^http:\/\/a\.test$|^http:\/\/b\.test$/] })).toThrow(/\|/);
  });

  it("a | inside a group or a class — allowed", async () => {
    const grouped = cors({ origin: /^https:\/\/(?:a|b)\.test$/ });
    expect(await allowOf(grouped, "https://b.test")).toBe("https://b.test");
    expect(() => cors({ origin: /^(https:\/\/a\.test|https:\/\/b\.test)$/ })).not.toThrow();
    expect(() => cors({ origin: /^https:\/\/[a|b]\.test$/ })).not.toThrow();
    expect(() => cors({ origin: /^https:\/\/a\|b\.test$/ })).not.toThrow();
  });

  it("an escaped $ at the end — not an anchor", () => {
    expect(() => cors({ origin: /x\.com\$/ })).toThrow(/does not end with \$/);
    expect(() => cors({ origin: /x\\$/ })).not.toThrow();
  });

  it("custom schemes — accepted as written, and matched", async () => {
    for (const origin of [
      "chrome-extension://abcdefghijklmnop",
      "capacitor://localhost",
      "tauri://localhost",
      "app://",
    ]) {
      const middleware = cors({ origin });
      expect(await allowOf(middleware, origin)).toBe(origin);
    }
  });

  it("a string with no scheme — still refused", () => {
    expect(() => cors({ origin: "localhost:3000" })).toThrow(/origin/);
  });

  it("a port — kept and matched exactly", async () => {
    const middleware = cors({ origin: "http://localhost:5173" });
    expect(await allowOf(middleware, "http://localhost:5173")).toBe("http://localhost:5173");
    expect(await allowOf(middleware, "http://localhost:5174")).toBeNull();
  });

  it("a default port — refused, with the spelling a browser sends", () => {
    expect(() => cors({ origin: "https://app.test:443" })).toThrow('Use "https://app.test"');
    expect(() => cors({ origin: "http://app.test:80" })).toThrow('Use "http://app.test"');
  });

  it("IPv6 — accepted in brackets, and matched", async () => {
    const middleware = cors({ origin: "http://[::1]:3000" });
    expect(await allowOf(middleware, "http://[::1]:3000")).toBe("http://[::1]:3000");
  });

  it("punycode — accepted; the Unicode spelling is refused with the punycode hint", () => {
    expect(() => cors({ origin: "https://xn--bcher-kva.example" })).not.toThrow();
    expect(() => cors({ origin: "https://bücher.example" })).toThrow(
      'Use "https://xn--bcher-kva.example"',
    );
  });

  it("the i flag — kept", async () => {
    const middleware = cors({ origin: /^HTTPS:\/\/APP\.TEST$/i });
    expect(await allowOf(middleware, "https://app.test")).toBe("https://app.test");
  });

  it("a route that exposes * — left as *", async () => {
    const middleware = cors({ origin: "http://app.test", exposeHeaders: ["x-total"] });
    const { response } = await run(
      middleware,
      contextFor(),
      () => new Response("ok", { headers: { "access-control-expose-headers": "*" } }),
    );
    expect(response.headers.get("access-control-expose-headers")).toBe("*");
  });
});
