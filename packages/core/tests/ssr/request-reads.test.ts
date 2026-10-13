import { describe, expect, it } from "bun:test";

import type { FastServerContext } from "../../src/server/context";
import { createCookieAPIFromHeader } from "../../src/server/cookie";
import { trackRequestReads } from "../../src/ssr/request-reads";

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

  it("records a Cookie or Authorization header read, with the value still returned", () => {
    const tracked = trackRequestReads(request(), undefined);
    expect(tracked.request.headers.get("Cookie")).toBe("sid=abc");
    expect(tracked.request.headers.has("authorization")).toBe(true);
    expect(tracked.reads()).toEqual(['header "cookie"', 'header "authorization"']);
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
    expect(ctx.routeUrl?.href).toBe("/page");
    expect(ctx.styles.size).toBe(0);
    expect(tracked.reads()).toEqual([]);
  });

  it("the context's request is tracked too", () => {
    const req = request();
    const tracked = trackRequestReads(req, context(req));
    (tracked.context as FastServerContext).request.headers.get("cookie");
    expect(tracked.reads()).toEqual(['header "cookie"']);
  });

  it("a write passes through to the real context", () => {
    const req = request();
    const real = context(req);
    const tracked = trackRequestReads(req, real);
    (tracked.context as FastServerContext).locale = "fr";
    expect(real.locale).toBe("fr");
  });
});
