import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { _setSSRUrl, url } from "../../src/router/url";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// What docs/reactivity/server-and-shared-state.mdx tells users about state on the
// server: which values are per request and which are one per process.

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
// Per process: module-level state()/store()/compute()
// ---------------------------------------------------------------------------

describe("server state - module level is one value per process", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(true));

  it("a module-level store() written in one request's render is read by the next", async () => {
    const authStore = store({ mode: "unset" });
    const previous: string[] = [];
    const Page = (mode: string) => (): Node => {
      previous.push(authStore.mode);
      authStore.mode = mode;
      return h("p", null, authStore.mode) as Node;
    };
    await renderAt("/login", 0, Page("login"));
    await renderAt("/signup", 0, Page("signup"));
    expect(previous).toEqual(["unset", "login"]);
  });

  it("a module-level state() written before an await is overwritten by a concurrent request", async () => {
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
    expect(slow).toBe("signup");
    expect(fast).toBe("signup");
  });

  it("a module-level compute() over a store keeps its first value on the server", async () => {
    const authStore = store({ mode: "login" });
    const heading = compute(() => (authStore.mode === "login" ? "Log in" : "Sign up"));
    expect(heading.value).toBe("Log in");
    authStore.mode = "signup";
    // Dependencies are not tracked under SSR, so nothing marks the compute stale.
    expect(heading.value).toBe("Log in");
  });

  // FRAMEWORK BUG: a module-level compute() over url is the pattern the PRD-116
  // page recommended. Under SSR a compute's dependencies are never tracked, so
  // it is evaluated on its first read and keeps that value for the life of the
  // process: every later request renders the first request's path. Observed in
  // both `fast dev` (stores/ modules load once) and `fast start`. Unskip once a
  // server compute re-evaluates per request (or is not cached under SSR).
  it.skip("a module-level compute() over url gives each request its own value", async () => {
    const mode = compute(() => (url.pathname === "/login" ? "login" : "signup"));
    const first = await inRequest("/login", async () => mode.value);
    const second = await inRequest("/signup", async () => mode.value);
    expect(first).toBe("login");
    expect(second).toBe("signup");
  });

  // FRAMEWORK BUG: outside a page scope (a route module evaluated by `fast dev`
  // before its render, a module-level query() getter) `url` falls back to the
  // process singleton. Its href follows _setSSRUrl, but pathname, query and
  // params are compute()s that froze on their first read, so a module-level
  // query() reading url.query in dev sees the first request's query forever.
  it.skip("url outside a page scope follows each _setSSRUrl()", () => {
    _setSSRUrl("/a/1?who=ann", "/a/:id");
    expect([url.pathname, url.query.who, url.params.id]).toEqual(["/a/1", "ann", "1"]);
    _setSSRUrl("/b/2?who=bob", "/b/:id");
    expect(url.href).toBe("/b/2?who=bob");
    expect(url.pathname).toBe("/b/2");
    expect(url.query.who).toBe("bob");
    expect(url.params.id).toBe("2");
  });
});
