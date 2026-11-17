// PRD-48 criterion 3: the chain around a real dispatch.
//
// Two properties matter here and neither is about the happy path. A pathname
// no route claims must still run its chain, or a middleware adding headers
// misses every 404. And a root middleware that refuses everything must leave
// the dev tools reachable, or the first workaround anyone reaches for is to
// weaken the middleware.
//
// The fetch below is a miniature of the CLI's, but the wrapper it calls is the
// one the CLI calls, so what is pinned here is the shipped composition.

import { describe, expect, it } from "bun:test";

import { createMiddlewareDispatch, isReservedPath } from "../../src/middleware/dispatch";
import { redirectResponse } from "../../src/middleware/redirect";
import type { Middleware, MiddlewareEntry } from "../../src/middleware/types";
import { Fast } from "../../src/server/context";
import { renderToString } from "../../src/ssr/render";

const RESERVED = ["/__studio", "/__fast_hmr", "/__fast/rpc", "/.fast/"];

function entry(prefix: string, middleware: Middleware): MiddlewareEntry {
  return { prefix, filePath: `routes${prefix}/_middleware.ts`, middleware };
}

/** A miniature of the CLI dispatcher: reserved paths first, then the app. */
function makeFetch(
  entries: MiddlewareEntry[],
  routes: Record<string, () => Promise<Response>>,
): (request: Request) => Promise<Response> {
  const withMiddleware = createMiddlewareDispatch({
    entries: () => entries,
    reservedPrefixes: RESERVED,
  });

  return async function fetchLike(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (isReservedPath(RESERVED, url.pathname)) return new Response("reserved");

    return withMiddleware(request, async () => {
      const route = routes[url.pathname];
      if (route === undefined) return new Response("Not found", { status: 404 });
      return route();
    });
  };
}

function page(body: string): () => Promise<Response> {
  return async () => new Response(body, { status: 200 });
}

// ---------------------------------------------------------------------------
// Pages, handlers and paths no route claims
// ---------------------------------------------------------------------------

describe("createMiddlewareDispatch() - the chain around pages and handlers", () => {
  const entries = [
    entry("/admin", async (_ctx, next) => {
      const response = await next();
      response.headers.set("x-admin", "1");
      return response;
    }),
  ];
  const fetchLike = makeFetch(entries, {
    "/admin/users": page("users page"),
    "/about": page("about page"),
  });

  it("runs for a page beneath the prefix", async () => {
    const response = await fetchLike(new Request("http://localhost/admin/users"));
    expect(response.headers.get("x-admin")).toBe("1");
    expect(await response.text()).toBe("users page");
  });

  it("does not run for a page outside the prefix", async () => {
    const response = await fetchLike(new Request("http://localhost/about"));
    expect(response.headers.get("x-admin")).toBeNull();
  });

  it("runs for a POST to a handler at the same path", async () => {
    const response = await fetchLike(
      new Request("http://localhost/admin/users", { method: "POST" }),
    );
    expect(response.headers.get("x-admin")).toBe("1");
  });

  it("runs for a pathname no route claims, so a 404 under the prefix is covered", async () => {
    const response = await fetchLike(new Request("http://localhost/admin/nothing-here"));
    expect(response.status).toBe(404);
    expect(response.headers.get("x-admin")).toBe("1");
  });

  it("can replace the page's response outright", async () => {
    const replacing = makeFetch([entry("", () => new Response("replaced", { status: 403 }))], {
      "/": page("home"),
    });
    const response = await replacing(new Request("http://localhost/"));
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("replaced");
  });
});

// ---------------------------------------------------------------------------
// Reserved paths
// ---------------------------------------------------------------------------

describe("createMiddlewareDispatch() - reserved paths stay reachable", () => {
  const denyAll = [entry("", () => new Response("denied", { status: 401 }))];
  const fetchLike = makeFetch(denyAll, { "/": page("home") });

  it("refuses an app path", async () => {
    expect((await fetchLike(new Request("http://localhost/"))).status).toBe(401);
  });

  it("leaves Studio, HMR, the rpc endpoint and built assets reachable", async () => {
    for (const path of ["/__studio", "/__studio/api/routes", "/__fast_hmr", "/.fast/dist/a.js"]) {
      const response = await fetchLike(new Request(`http://localhost${path}`));
      expect(response.status).toBe(200);
    }
  });

  it("bypasses the chain for a reserved path even when asked to wrap one", async () => {
    let entered = false;
    const withMiddleware = createMiddlewareDispatch({
      entries: () => [
        entry("", () => {
          entered = true;
          return new Response("denied", { status: 401 });
        }),
      ],
      reservedPrefixes: RESERVED,
    });
    const response = await withMiddleware(
      new Request("http://localhost/__studio/api/routes"),
      async () => new Response("studio"),
    );
    expect(await response.text()).toBe("studio");
    expect(entered).toBe(false);
  });
});

describe("isReservedPath() - matching by segment, not by string prefix", () => {
  it("matches the prefix itself and paths beneath it", () => {
    expect(isReservedPath(["/__studio"], "/__studio")).toBe(true);
    expect(isReservedPath(["/__studio"], "/__studio/reactivity")).toBe(true);
  });

  it("does not hand a user route that merely starts with the same letters a bypass", () => {
    expect(isReservedPath(["/__studio"], "/__studious")).toBe(false);
  });

  it("treats a prefix ending in a slash as a directory", () => {
    expect(isReservedPath(["/.fast/"], "/.fast/dist/client-entry.js")).toBe(true);
    expect(isReservedPath(["/.fast/"], "/.fastidious")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Redirects
// ---------------------------------------------------------------------------

describe("createMiddlewareDispatch() - a redirect reaches each audience in its shape", () => {
  const entries = [entry("/admin", () => redirectResponse("/login"))];
  const fetchLike = makeFetch(entries, { "/admin": page("admin page") });

  it("answers an ordinary browser GET with a 302", async () => {
    const response = await fetchLike(new Request("http://localhost/admin"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("answers a Fast navigation with 200 and a redirect field", async () => {
    const response = await fetchLike(
      new Request("http://localhost/admin", { headers: { "x-fast-nav": "1" } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirect: "/login" });
  });

  it("rewrites a redirect built with Response.redirect the same way", async () => {
    const built = makeFetch([entry("/admin", () => Response.redirect("/login", 307))], {
      "/admin": page("admin page"),
    });
    const response = await built(
      new Request("http://localhost/admin", { headers: { "x-fast-nav": "1" } }),
    );
    expect(await response.json()).toEqual({ redirect: "/login" });
  });
});

// ---------------------------------------------------------------------------
// One context for the chain and whatever it wraps
// ---------------------------------------------------------------------------

describe("createMiddlewareDispatch() - the context a middleware writes is the one downstream reads", () => {
  const populate = [
    entry("", (ctx, next) => {
      ctx.session = { userId: 7 };
      return next();
    }),
  ];

  it("hands a handler the session the root middleware assigned", async () => {
    const fetchLike = makeFetch(populate, {
      "/me": async () => Response.json({ session: Fast.server?.session ?? null }),
    });
    const response = await fetchLike(new Request("http://localhost/me"));
    expect(await response.json()).toEqual({ session: { userId: 7 } });
  });

  it("hands a page render the session the root middleware assigned", async () => {
    const fetchLike = makeFetch(populate, {
      "/me": async () => {
        const html = await renderToString(
          () => String((Fast.server?.session as { userId: number } | null)?.userId) as never,
        );
        return new Response(html);
      },
    });
    const response = await fetchLike(new Request("http://localhost/me"));
    expect(await response.text()).toStartWith("7");
  });

  it("gives the middleware the request's own URL", async () => {
    let seen = "";
    const fetchLike = makeFetch(
      [
        entry("", (ctx, next) => {
          seen = ctx.url.pathname + ctx.url.search;
          return next();
        }),
      ],
      { "/search": page("results") },
    );
    await fetchLike(new Request("http://localhost/search?q=fast"));
    expect(seen).toBe("/search?q=fast");
  });
});

// ---------------------------------------------------------------------------
// PRD-153 round 2: a path's chain, resolved once per set of entries
// ---------------------------------------------------------------------------

describe("createMiddlewareDispatch() - a rescan's entries take effect on a path seen before", () => {
  it("runs the new chain once entries() returns a new list", async () => {
    let entries: MiddlewareEntry[] = [
      entry("", async (_ctx, next) => {
        const response = await next();
        response.headers.set("x-first", "1");
        return response;
      }),
    ];
    const withMiddleware = createMiddlewareDispatch({
      entries: () => entries,
      reservedPrefixes: RESERVED,
    });
    const handler = page("home");
    const first = await withMiddleware(new Request("http://localhost/"), handler);
    expect(first.headers.get("x-first")).toBe("1");

    entries = [entry("", () => new Response("refused", { status: 403 }))];
    const second = await withMiddleware(new Request("http://localhost/"), handler);
    expect(second.status).toBe(403);

    entries = [];
    const third = await withMiddleware(new Request("http://localhost/"), handler);
    expect(await third.text()).toBe("home");
  });

  it("a handler's synchronous throw is a rejection, not a throw from the dispatch", async () => {
    const withMiddleware = createMiddlewareDispatch({
      entries: () => [],
      reservedPrefixes: RESERVED,
    });
    const answered = withMiddleware(new Request("http://localhost/"), () => {
      throw new Error("sync");
    });
    expect(answered).toBeInstanceOf(Promise);
    await expect(answered).rejects.toThrow("sync");
  });
});
