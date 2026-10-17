import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { query } from "../../src/reactivity/query";
import {
  _resetServerWriteWarnings,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { _setSSRUrl, url } from "../../src/router/url";
import { withRequestContext } from "../../src/rpc/context";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// What docs/reactivity/server-and-shared-state.mdx tells users about state on the
// server: state() and store() are constants (PRD-117), compute() and query() are
// per request.

function inRequest<T>(path: string, fn: () => Promise<T>): Promise<T> {
  return runWithServerUrl(new Request(`http://localhost${path}`), path, fn);
}

function renderAt(path: string, delay: number, component: () => Node): Promise<string> {
  return inRequest(path, async () => {
    await Bun.sleep(delay);
    return renderToString(component);
  });
}

// ---------------------------------------------------------------------------
// Per request: url, and anything created inside the render
// ---------------------------------------------------------------------------

describe("server state - per request", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(true));

  it("url.pathname read in a render is the request's own under concurrency", async () => {
    const Page = (): Node => h("p", null, url.pathname) as Node;
    const [slow, fast] = await Promise.all([
      renderAt("/login", 20, Page),
      renderAt("/signup", 0, Page),
    ]);
    expect(slow).toContain("/login");
    expect(fast).toContain("/signup");
  });

  it("a compute() created inside the render gives each concurrent request its own value", async () => {
    const Page = (): Node => {
      const mode = compute(() => (url.pathname === "/login" ? "login" : "signup"));
      return h("p", null, mode.value) as Node;
    };
    const [slow, fast] = await Promise.all([
      renderAt("/login", 20, Page),
      renderAt("/signup", 0, Page),
    ]);
    expect(slow).toContain(">login<");
    expect(fast).toContain(">signup<");
  });

  it("a state() created inside the render starts fresh for every request", async () => {
    const seen: string[] = [];
    const Page = (): Node => {
      const mode = state("unset");
      seen.push(mode.value);
      mode.value = url.pathname;
      return h("p", null, mode.value) as Node;
    };
    await renderAt("/login", 0, Page);
    await renderAt("/signup", 0, Page);
    expect(seen).toEqual(["unset", "unset"]);
  });
});

// ---------------------------------------------------------------------------
// Module level: state()/store() are constants, compute() is per request
// ---------------------------------------------------------------------------

describe("server state - module level is constant on the server (PRD-117)", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(true));

  it("a module-level store() written in one request's render is not read by the next", async () => {
    const authStore = store({ mode: "unset" });
    const previous: string[] = [];
    const Page = (mode: string) => (): Node => {
      previous.push(authStore.mode);
      authStore.mode = mode;
      return h("p", null, authStore.mode) as Node;
    };
    await renderAt("/login", 0, Page("login"));
    await renderAt("/signup", 0, Page("signup"));
    expect(previous).toEqual(["unset", "unset"]);
  });

  it("a module-level state() written before an await is not overwritten by a concurrent request", async () => {
    const mode = state("unset");
    async function loader(value: string, delay: number): Promise<string> {
      mode.value = value;
      await Bun.sleep(delay);
      return mode.value;
    }
    const [slow, fast] = await Promise.all([
      inRequest("/login", () => loader("login", 20)),
      inRequest("/signup", () => loader("signup", 0)),
    ]);
    expect(slow).toBe("unset");
    expect(fast).toBe("unset");
  });

  it("a module-level compute() over a store reads the store's initial value", async () => {
    const authStore = store({ mode: "login" });
    const heading = compute(() => (authStore.mode === "login" ? "Log in" : "Sign up"));
    expect(heading.value).toBe("Log in");
    authStore.mode = "signup";
    expect(await inRequest("/signup", async () => heading.value)).toBe("Log in");
  });

  it("a module-level compute() over url gives each request its own value", async () => {
    const mode = compute(() => (url.pathname === "/login" ? "login" : "signup"));
    const first = await inRequest("/login", async () => mode.value);
    const second = await inRequest("/signup", async () => mode.value);
    expect(first).toBe("login");
    expect(second).toBe("signup");
  });

  it("a module-level compute() over url is right for each concurrent request, across an await", async () => {
    const mode = compute(() => (url.pathname === "/login" ? "login" : "signup"));
    const read = (path: string, delay: number): Promise<string[]> =>
      inRequest(path, async () => {
        const before = mode.value;
        await Bun.sleep(delay);
        return [before, mode.value];
      });
    const [slow, quick] = await Promise.all([read("/login", 20), read("/signup", 0)]);
    expect(slow).toEqual(["login", "login"]);
    expect(quick).toEqual(["signup", "signup"]);
  });

  it("a module-level compute() over url renders each concurrent request's own value", async () => {
    const mode = compute(() => (url.pathname === "/login" ? "login" : "signup"));
    const Page = (): Node => h("p", null, mode.value) as Node;
    const [slow, fast] = await Promise.all([
      renderAt("/login", 20, Page),
      renderAt("/signup", 0, Page),
    ]);
    expect(slow).toContain(">login<");
    expect(fast).toContain(">signup<");
  });

  it("a compute() is evaluated once per request, however often it is read", async () => {
    let runs = 0;
    const path = compute(() => {
      runs++;
      return url.pathname;
    });
    await inRequest("/a", async () => [path.value, path.peek(), path.value]);
    expect(runs).toBe(1);
    await inRequest("/b", async () => path.value);
    expect(runs).toBe(2);
  });

  it("a module-level compute() does not keep the last request alive", async () => {
    const path = compute(() => url.pathname);
    let request: Request | null = new Request("http://localhost/gone");
    const ref = new WeakRef(request);
    await runWithServerUrl(request, "/gone", async () => path.value);
    request = null;
    for (let i = 0; i < 5 && ref.deref() !== undefined; i++) {
      await Bun.sleep(0);
      Bun.gc(true);
    }
    expect(ref.deref()).toBeUndefined();
  });

  it("url in a non-page request scope is that request's own, not the last page's", async () => {
    _setSSRUrl("/page/last?who=page", "/page/:id");
    const read = (path: string, delay: number): Promise<string[]> =>
      withRequestContext(new Request(`http://localhost${path}`), async () => {
        await Bun.sleep(delay);
        return [url.pathname, url.query.who ?? "", url.href];
      });
    const [slow, quick] = await Promise.all([
      read("/api/a?who=ann", 20),
      read("/api/b?who=bob", 0),
    ]);
    expect(slow).toEqual(["/api/a", "ann", "/api/a?who=ann"]);
    expect(quick).toEqual(["/api/b", "bob", "/api/b?who=bob"]);
  });

  it("url outside any request scope is the neutral default, whatever _setSSRUrl wrote", () => {
    _setSSRUrl("/a/1?who=ann", "/a/:id");
    expect([url.href, url.pathname, url.query, url.params]).toEqual([
      "http://localhost/",
      "/",
      {},
      {},
    ]);
  });

  it("a no-scope API handler after a page request to /a?token=secret reads the default", async () => {
    const pageSaw = await inRequest("/a?token=secret", async () => {
      _setSSRUrl("/a?token=secret", "/a");
      return renderToString(() => h("p", null, url.href) as Node);
    });
    expect(pageSaw).toContain("/a?token=secret");
    // As an API route with no middleware runs: no request scope at all.
    const handler = (): { href: string; query: Record<string, string> } => ({
      href: url.href,
      query: url.query,
    });
    expect(handler()).toEqual({ href: "http://localhost/", query: {} });
  });

  it("fast dev warns once per call site when url is read outside a request", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    _setServerWriteWarning(true);
    _resetServerWriteWarnings();
    try {
      const read = (): string => url.href; // URL-READ
      read();
      read();
      const logged = warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain("url read on the server outside a page request");
      expect(logged[0]).toContain("ctx.url");
      expect(logged[0]).toContain("server-state-lifetime.test.ts:");
    } finally {
      _setServerWriteWarning(false);
      warn.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Module-level query(): one run per request
// ---------------------------------------------------------------------------

describe("server state - a module-level query() runs per request (PRD-117)", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(true));

  it("made once, outside any request, it runs per request with that request's url", async () => {
    let fetches = 0;
    const who = query(async () => {
      fetches++;
      await Bun.sleep(url.query.who === "ann" ? 20 : 0);
      return url.query.who ?? "nobody";
    });
    expect(fetches).toBe(0);
    const Page = (): Node => h("p", null, who.data.value ?? "none") as Node;
    const visit = (path: string): Promise<string> =>
      inRequest(path, async () => {
        await who._ssrPromise;
        return renderToString(Page);
      });
    const [ann, bob] = await Promise.all([visit("/q?who=ann"), visit("/q?who=bob")]);
    expect(ann).toContain(">ann<");
    expect(bob).toContain(">bob<");
    expect(fetches).toBe(2);
  });

  it("awaited twice in one request, it runs once", async () => {
    let fetches = 0;
    const q = query(async () => ++fetches);
    await inRequest("/q", async () => {
      await q._ssrPromise;
      await q._ssrPromise;
      expect(q.data.peek()).toBe(1);
    });
    expect(fetches).toBe(1);
  });

  it("made inside a request, it runs at once for that request", async () => {
    let fetches = 0;
    await inRequest("/q", async () => {
      const q = query(async () => ++fetches);
      expect(fetches).toBe(1);
      await q._ssrPromise;
      expect(q.data.peek()).toBe(1);
    });
    expect(fetches).toBe(1);
  });
});
