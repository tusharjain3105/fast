import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { Fast, type FastServerContext, serverStorage } from "../../src/server/context";
import { createCookieAPIFromHeader } from "../../src/server/cookie";
import { renderToString } from "../../src/ssr/render";
import { isTrackedFill, trackRequestReads } from "../../src/ssr/request-reads";

function request(): Request {
  return new Request("http://x/page?q=1", {
    headers: { cookie: "sid=abc", authorization: "Bearer t", "accept-language": "en" },
  });
}

function context(req: Request): FastServerContext {
  return {
    cookies: createCookieAPIFromHeader("sid=abc"),
    headers: Object.fromEntries(req.headers),
    styles: new Set<string>(),
    session: { id: "s1" },
    user: { name: "ada" },
    locale: "en",
    request: req,
    routeUrl: { href: "/page", pattern: "/page" },
  };
}

// ---------------------------------------------------------------------------
// Review fix 1: request reads during a cache fill
// ---------------------------------------------------------------------------
describe("trackRequestReads() — the request", () => {
  it("records nothing for the URL and the method", () => {
    const tracked = trackRequestReads(request(), undefined);
    expect(tracked.request.url).toBe("http://x/page?q=1");
    expect(tracked.request.method).toBe("GET");
    expect(tracked.reads()).toEqual([]);
  });

  it("a fill URL replaces the request's own, on the request, its clone and the context", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req), "http://localhost/page?q=1");
    expect(tracked.request.url).toBe("http://localhost/page?q=1");
    expect(tracked.request.clone().url).toBe("http://localhost/page?q=1");
    const scope = tracked.context as unknown as { url: URL; routeUrl: { href: string } };
    expect(scope.url.origin).toBe("http://localhost");
    expect(scope.routeUrl.href).toBe("/page?q=1");
    expect(tracked.reads()).toEqual([]);
  });

  it("new Request(request) and fetch(request) in a fill go to the fill URL", async () => {
    const server = Bun.serve({ port: 0, fetch: (req) => new Response(new URL(req.url).pathname) });
    try {
      const real = new Request(`http://127.0.0.1:${server.port}/visitor`);
      const tracked = trackRequestReads(real, undefined, `http://127.0.0.1:${server.port}/fill`);
      expect(new Request(tracked.request).url).toBe(`http://127.0.0.1:${server.port}/fill`);
      expect(await (await fetch(tracked.request)).text()).toBe("/fill");
    } finally {
      server.stop();
    }
  });

  it("a fill URL copy still reads what Bun's router put on the request, as a read", () => {
    const real = new Request("http://x/page") as Request & { cookies: unknown; params: unknown };
    real.cookies = { get: (): string => "abc" };
    real.params = { id: "7" };
    const tracked = trackRequestReads(real, undefined, "http://localhost/page") as unknown as {
      request: { cookies: { get(): string }; params: { id: string } };
      reads(): readonly string[];
    };
    expect(tracked.request.cookies.get()).toBe("abc");
    expect(tracked.request.params.id).toBe("7");
    expect(tracked.reads()).toEqual(["cookies", "params"]);
  });

  it("records a Cookie or Authorization header read, with the value still returned", () => {
    const tracked = trackRequestReads(request(), undefined);
    expect(tracked.request.headers.get("Cookie")).toBe("sid=abc");
    expect(tracked.request.headers.has("authorization")).toBe(true);
    expect(tracked.reads()).toEqual(['header "cookie"', 'header "authorization"']);
  });

  it("a clone is tracked too", () => {
    const tracked = trackRequestReads(request(), undefined);
    expect(tracked.request.clone().headers.get("cookie")).toBe("sid=abc");
    expect(tracked.reads()).toEqual(['header "cookie"']);
  });

  it("records any other header read, and iterating the headers", () => {
    const tracked = trackRequestReads(request(), undefined);
    tracked.request.headers.get("accept-language");
    [...tracked.request.headers];
    expect(tracked.reads()).toEqual(['header "accept-language"', "headers"]);
  });
});

describe("trackRequestReads() — the server context", () => {
  it("records cookies, headers, the session and the user", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const ctx = tracked.context as FastServerContext;
    expect(ctx.cookies.get("sid")).toBe("abc");
    expect(ctx.headers.authorization).toBe("Bearer t");
    expect(ctx.session).toEqual({ id: "s1" });
    expect(ctx.user).toEqual({ name: "ada" });
    expect(tracked.reads()).toEqual(['cookie "sid"', 'header "authorization"', "session", "user"]);
  });

  it("records nothing for the route url and the styles", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const ctx = tracked.context as FastServerContext;
    expect(ctx.routeUrl?.href).toBe("/page?q=1");
    expect(ctx.styles.size).toBe(0);
    expect(tracked.reads()).toEqual([]);
  });

  it("the context's request is tracked too", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    (tracked.context as FastServerContext).request.headers.get("cookie");
    expect(tracked.reads()).toEqual(['header "cookie"']);
  });

  it("records any other key, such as a locale or a field a middleware set", () => {
    const req = request();
    const real = Object.assign(context(req), { tenant: "acme" });
    real.locale = "fr";
    const tracked = trackRequestReads(req, real);
    const ctx = tracked.context as FastServerContext & { tenant: string };
    expect(ctx.locale).toBe("fr");
    expect(ctx.tenant).toBe("acme");
    expect(tracked.reads()).toEqual(["locale", "tenant"]);
  });

  it("a write passes through to the real context", () => {
    const req = request();
    const real = context(req);
    const tracked = trackRequestReads(req, real);
    (tracked.context as FastServerContext).locale = "fr";
    expect(real.locale).toBe("fr");
  });

  it("the context's request is the fill's request, and its url and routeUrl follow it", () => {
    const req = request();
    const fillRequest = new Request("http://x/page", req);
    const real = Object.assign(context(req), { url: new URL(req.url) });
    real.routeUrl = { href: "/page?q=1", pattern: "/page" };
    const tracked = trackRequestReads(fillRequest, real);
    const ctx = tracked.context as FastServerContext & { url: URL };
    expect(ctx.request.url).toBe("http://x/page");
    expect(ctx.url.search).toBe("");
    expect(ctx.routeUrl).toEqual({ href: "/page", pattern: "/page" });
    expect(tracked.reads()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review fix C: platform APIs handed the tracked request
// ---------------------------------------------------------------------------
describe("trackRequestReads() — fetch, Request and Headers", () => {
  let server: ReturnType<typeof Bun.serve>;
  let base: string;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: (req) => new Response(req.headers.get("cookie") ?? "none"),
    });
    base = `http://localhost:${server.port}/`;
  });

  afterAll(() => {
    server.stop(true);
  });

  function trackedFor(): ReturnType<typeof trackRequestReads> {
    return trackRequestReads(new Request(base, { headers: { cookie: "sid=abc" } }), undefined);
  }

  it("fetch(request) sends the real headers and records the read", async () => {
    const tracked = trackedFor();
    expect(await (await fetch(tracked.request)).text()).toBe("sid=abc");
    expect(tracked.reads().length).toBeGreaterThan(0);
  });

  it("new Request(request) copies the real headers and records the read", () => {
    const tracked = trackedFor();
    expect(new Request(tracked.request).headers.get("cookie")).toBe("sid=abc");
    expect(tracked.reads().length).toBeGreaterThan(0);
  });

  it("fetch(url, { headers: request.headers }) sends them and records the read", async () => {
    const tracked = trackedFor();
    const reply = await fetch(base, { headers: tracked.request.headers });
    expect(await reply.text()).toBe("sid=abc");
    expect(tracked.reads().length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Review fix F: a render inside the tracked context
// ---------------------------------------------------------------------------
describe("trackRequestReads() — a render inside the fill", () => {
  it("a render that reads nothing records nothing", async () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    await serverStorage.run(tracked.context as FastServerContext, () =>
      renderToString(() => h("p", null, "plain") as Node),
    );
    expect(tracked.reads()).toEqual([]);
  });

  it("a component that reads the session or a cookie is recorded", async () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const html = await serverStorage.run(tracked.context as FastServerContext, () =>
      renderToString(() => {
        const who = (Fast.server?.session as { id: string } | null)?.id ?? "none";
        const sid = Fast.server?.cookies.get("sid") ?? "none";
        return h("p", null, `${who} ${sid}`) as Node;
      }),
    );
    expect(html).toContain("s1 abc");
    expect(tracked.reads()).toEqual(["session", 'cookie "sid"']);
  });
});

// ---------------------------------------------------------------------------
// Review fix G: reads after the fill has finished
// ---------------------------------------------------------------------------
describe("trackRequestReads() — seal", () => {
  it("a read after seal() is reported and not added to the fill's reads", () => {
    const tracked = trackRequestReads(request(), undefined);
    const late: string[] = [];
    tracked.seal((what) => late.push(what));
    tracked.request.headers.get("cookie");
    expect(late).toEqual(['header "cookie"']);
    expect(tracked.reads()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Follow-ups: more ways to read, and what is not a read
// ---------------------------------------------------------------------------
describe("trackRequestReads() — follow-ups", () => {
  it("records `in`, Object.hasOwn and getOwnPropertyDescriptor on the headers record", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const headers = (tracked.context as FastServerContext).headers;
    expect("cookie" in headers).toBe(true);
    expect(Object.hasOwn(headers, "authorization")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(headers, "accept-language")?.value).toBe("en");
    expect(tracked.reads()).toEqual([
      'header "cookie"',
      'header "authorization"',
      'header "accept-language"',
    ]);
  });

  it("records a request property outside the safe list, such as Bun's cookies or params", () => {
    // A request routed by Bun.serve `routes` carries a cookie map and the route params.
    const req = request();
    Object.defineProperty(req, "cookies", { value: new Map([["sid", "abc"]]) });
    Object.defineProperty(req, "params", { value: { id: "1" } });
    const tracked = trackRequestReads(req, undefined);
    const cookies = (tracked.request as unknown as { cookies: Map<string, string> }).cookies;
    expect(cookies.get("sid")).toBe("abc");
    void (tracked.request as unknown as { params: unknown }).params;
    expect(tracked.reads()).toEqual(["cookies", "params"]);
  });

  it("records nothing for the request's fetch settings", () => {
    const tracked = trackRequestReads(request(), undefined);
    const r = tracked.request;
    void [r.url, r.method, r.signal, r.bodyUsed, r.cache, r.credentials, r.mode, r.redirect];
    void [r.destination, r.integrity, r.keepalive, r.referrerPolicy];
    expect(tracked.reads()).toEqual([]);
  });

  it("records reading the referrer", () => {
    const tracked = trackRequestReads(request(), undefined);
    void tracked.request.referrer;
    expect(tracked.reads()).toEqual(["referrer"]);
  });

  it("records reading request.body", () => {
    const tracked = trackRequestReads(request(), undefined);
    void tracked.request.body;
    expect(tracked.reads()).toEqual(["body"]);
  });

  it("a key the fill wrote itself is not a read when read back", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const ctx = tracked.context as FastServerContext & { scratch?: number };
    ctx.scratch = 1;
    ctx.locale = "de";
    expect(ctx.scratch).toBe(1);
    expect(ctx.locale).toBe("de");
    expect(tracked.reads()).toEqual([]);
  });

  it("a write that did not take still counts the key as a read", () => {
    const req = request();
    const real = context(req);
    Object.defineProperty(real, "tenant", { value: "acme", writable: false, enumerable: true });
    const tracked = trackRequestReads(req, real);
    const ctx = tracked.context as FastServerContext & { tenant: string };
    expect(Reflect.set(ctx, "tenant", "other")).toBe(false);
    expect(ctx.tenant).toBe("acme");
    expect(tracked.reads()).toEqual(["tenant"]);
  });

  it("lists each read once, in the order it first happened", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const ctx = tracked.context as FastServerContext;
    const copy = { ...ctx.headers };
    void ctx.headers.cookie;
    tracked.request.headers.get("cookie");
    expect(copy.cookie).toBe("sid=abc");
    // Headers iterate in name order, so the spread reads them in that order.
    expect(tracked.reads()).toEqual([
      "headers",
      'header "accept-language"',
      'header "authorization"',
      'header "cookie"',
    ]);
  });

  it("inspecting the context, as console.log does, is not a read", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    const shown = Bun.inspect(tracked.context);
    expect(shown).toContain("locale");
    expect(tracked.reads()).toEqual([]);
  });

  it("marks its context as a tracked fill, and nothing else", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    expect(isTrackedFill(tracked.context)).toBe(true);
    expect(isTrackedFill(context(req))).toBe(false);
    expect(isTrackedFill(undefined)).toBe(false);
    expect(tracked.reads()).toEqual([]);
  });
});

describe("renderToString() — untracked scopes", () => {
  it("copies the scope's session, user and locale as plain data properties", async () => {
    const req = request();
    let seen: PropertyDescriptor | undefined;
    await serverStorage.run(context(req), () =>
      renderToString(() => {
        seen = Object.getOwnPropertyDescriptor(Fast.server, "session");
        return h("p", null, "x") as Node;
      }),
    );
    expect(seen?.value).toEqual({ id: "s1" });
    expect(seen?.get).toBeUndefined();
  });
});
