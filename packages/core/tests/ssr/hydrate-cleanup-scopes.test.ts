import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  compute,
  conditional,
  ErrorBoundary,
  For,
  h,
  Match,
  navigate,
  Outlet,
  setActivePattern,
  Show,
  state,
  Switch,
} from "@fast/core";

import { _unmountApp } from "../../src/client";
import { _resetActiveLinkUpdater } from "../../src/dom/active-link";
import { _resetDynamicIds, Dynamic } from "../../src/dom/dynamic";
import { _renderOutletSSR } from "../../src/dom/layout-outlet";
import { channel } from "../../src/reactivity/channel";
import { createCleanupScope, disposeScope } from "../../src/reactivity/cleanup";
import { _countSubscribers, _subscriberCount } from "../../src/reactivity/context";
import { _setSSR, isSSR } from "../../src/reactivity/env";
import { live } from "../../src/reactivity/live";
import { query } from "../../src/reactivity/query";
import { readNavigationPath } from "../../src/router/nav-url";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore } from "../../src/router/url";
import { hydrate, hydrateApp } from "../../src/ssr/hydrate";
import { _clearISRCache, handleISRRequest } from "../../src/ssr/isr";
import { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";
import { renderStaticPage } from "../../src/ssr/static";

// PRD-141 task 2: content the server rendered and the client hydrated gets the
// same cleanup scopes as content the client rendered, in every render mode.

// ---------------------------------------------------------------------------
// Probes
// ---------------------------------------------------------------------------

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(): void {}

  close(): void {
    this.readyState = 3;
    this.closed = true;
    this.onclose?.();
  }
}

class MockEventSource {
  static instances: MockEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(): void {}
  removeEventListener(): void {}

  close(): void {
    this.closed = true;
  }
}

const globals = globalThis as unknown as Record<string, unknown>;
const realWebSocket = globals.WebSocket;
const realEventSource = globals.EventSource;
const realFetch = globalThis.fetch;

// Shared by the server render and the hydration run, and outside every part of
// the page, so whatever subscribes to them outlives every part.
let source = state(0);
let typed = state("");
let requests: AbortSignal[] = [];
let queryRuns = 0;
let computeRuns = 0;

function setUp(): void {
  _countSubscribers(true);
  source = state(0);
  typed = state("");
  requests = [];
  queryRuns = 0;
  computeRuns = 0;
  MockWebSocket.instances = [];
  MockEventSource.instances = [];
  globals.WebSocket = MockWebSocket;
  globals.EventSource = MockEventSource;
  _resetDynamicIds();
  _clearISRCache();
}

function tearDown(): void {
  globals.WebSocket = realWebSocket;
  globals.EventSource = realEventSource;
  globalThis.fetch = realFetch;
  _countSubscribers(false);
  _setSSR(true);
  document.body.innerHTML = "";
}

// What a real component does, rendered on the server and hydrated: a query
// still in flight, a channel, a live stream, a compute nobody renders, a
// compute bound into the text, a reactive prop and text read straight from a
// signal (hydration subscribes those itself), a bind: and an onMount compute.
function Widget({ name = "w" }: { name?: string }): Node {
  query((signal) => {
    if (isSSR) return Promise.resolve(0);
    queryRuns++;
    void source.value;
    requests.push(signal);
    return new Promise<never>(() => {});
  });
  channel(`ws://test/${name}`);
  live(`/sse/${name}`);
  const unread = compute(() => {
    computeRuns++;
    return source.value + 1;
  });
  void unread.value;
  return h(
    "div",
    {
      class: "widget",
      "data-name": name,
      title: source,
      onMount: () => {
        const mounted = compute(() => {
          computeRuns++;
          return source.value;
        });
        void mounted.value;
      },
    },
    h(
      "p",
      null,
      compute(() => `value ${source.value}`),
    ),
    h("span", null, source),
    h("input", { "bind:value": typed }),
  );
}

function liveRequests(): number {
  return requests.filter((signal) => !signal.aborted).length;
}

function openSockets(): number {
  return MockWebSocket.instances.filter((socket) => !socket.closed).length;
}

function openStreams(): number {
  return MockEventSource.instances.filter((stream) => !stream.closed).length;
}

function socketClosed(name: string): boolean | undefined {
  return MockWebSocket.instances.find((socket) => socket.url.endsWith(`/${name}`))?.closed;
}

function expectAllDisposed(): void {
  expect(requests.length).toBeGreaterThan(0);
  expect(liveRequests()).toBe(0);
  expect(openSockets()).toBe(0);
  expect(openStreams()).toBe(0);
  expect(_subscriberCount(source)).toBe(0);
  expect(_subscriberCount(typed)).toBe(0);
  // Nothing re-runs on a write any more.
  const before = { queryRuns, computeRuns };
  source.value++;
  expect({ queryRuns, computeRuns }).toEqual(before);
}

function expectRunning(widgets: number): void {
  expect(liveRequests()).toBe(widgets);
  expect(openSockets()).toBe(widgets);
  expect(openStreams()).toBe(widgets);
  expect(_subscriberCount(source)).toBeGreaterThan(0);
}

function widgetCount(): number {
  return document.querySelectorAll(".widget").length;
}

async function serverHtml(factory: () => Node): Promise<string> {
  _setSSR(true);
  try {
    return await renderToString(factory);
  } finally {
    _setSSR(false);
  }
}

// Renders `Page` on the server, puts it under #root and hydrates it.
async function serveAndHydrate(Page: () => Node): Promise<HTMLElement> {
  document.body.innerHTML = `<div id="root">${await serverHtml(Page)}</div>`;
  hydrateApp(Page as never);
  return document.getElementById("root") as HTMLElement;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------------------
// Task 2: each hydrated scope kind disposes what was made inside it
// ---------------------------------------------------------------------------

describe("hydrated scopes: Show", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("closing a hydrated branch disposes its query, channel, computes and hydration subscriptions", async () => {
    const open = state(true);
    await serveAndHydrate(() =>
      h("main", null, Show({ when: open, children: () => h(Widget, null) })),
    );
    expect(widgetCount()).toBe(1);
    expectRunning(1);
    expect(_subscriberCount(typed)).toBeGreaterThan(0);

    open.value = false;
    expect(widgetCount()).toBe(0);
    expectAllDisposed();
  });

  it("a hydrated fallback is a branch too", async () => {
    const open = state(false);
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        Show({ when: open, fallback: () => h(Widget, null), children: () => h("b", null, "on") }),
      ),
    );
    expectRunning(1);
    open.value = true;
    expectAllDisposed();
  });

  it("closing an inner hydrated branch leaves the outer one running", async () => {
    const outer = state(true);
    const inner = state(true);
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        Show({
          when: outer,
          children: () =>
            h(
              "section",
              null,
              h(Widget, { name: "outer" }),
              Show({ when: inner, children: () => h(Widget, { name: "inner" }) }),
            ),
        }),
      ),
    );
    expectRunning(2);
    inner.value = false;
    expectRunning(1);
    expect(socketClosed("inner")).toBe(true);
    expect(socketClosed("outer")).toBe(false);
    outer.value = false;
    expectAllDisposed();
  });
});

describe("hydrated scopes: Switch and conditional", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("switching away from a hydrated case disposes it", async () => {
    const on = state<"a" | "b">("a");
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        Switch({
          on,
          children: [
            Match({ is: "a", children: () => h(Widget, null) }),
            Match({ is: "b", children: () => h("b", null, "b") }),
          ],
        }),
      ),
    );
    expectRunning(1);
    on.value = "b";
    expect(widgetCount()).toBe(0);
    expectAllDisposed();
  });

  it("hiding a hydrated conditional() branch disposes it", async () => {
    const flag = state(true);
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        conditional(flag, () => h(Widget, null)),
      ),
    );
    expectRunning(1);
    flag.value = false;
    expectAllDisposed();
  });

  it("replacing hydrated ErrorBoundary content disposes it", async () => {
    const open = state(true);
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        Show({
          when: open,
          children: () =>
            ErrorBoundary({
              fallback: () => h("p", null, "failed"),
              children: () => h(Widget, null),
            }),
        }),
      ),
    );
    expectRunning(1);
    open.value = false;
    expectAllDisposed();
  });
});

interface Item {
  id: number;
}

describe("hydrated scopes: For rows", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("removing a hydrated row disposes that row's work only", async () => {
    const items = state<Item[]>([{ id: 1 }, { id: 2 }]);
    await serveAndHydrate(() =>
      h(
        "main",
        null,
        For({
          each: items,
          children: (item: Item) => h(Widget, { key: item.id, name: `row${item.id}` }),
        }),
      ),
    );
    expect(widgetCount()).toBe(2);
    expectRunning(2);
    const perRow = _subscriberCount(source) / 2;

    items.value = [{ id: 1 }];
    expect(widgetCount()).toBe(1);
    expectRunning(1);
    expect(_subscriberCount(source)).toBe(perRow);
    expect(socketClosed("row2")).toBe(true);
    expect(socketClosed("row1")).toBe(false);

    items.value = [];
    expectAllDisposed();
  });
});

// ---------------------------------------------------------------------------
// Task 2: the hydration root
// ---------------------------------------------------------------------------

describe("hydrated scopes: app root", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("unmounting a hydrated app disposes everything hydration made", async () => {
    const open = state(true);
    const root = await serveAndHydrate(() =>
      h(
        "main",
        null,
        h(Widget, { name: "root" }),
        Show({ when: open, children: () => h(Widget, { name: "branch" }) }),
      ),
    );
    expectRunning(2);

    _unmountApp(root);
    expect(root.childNodes.length).toBe(0);
    expectAllDisposed();
    expect(_subscriberCount(open)).toBe(0);
  });

  it("hydrating the root again disposes the previous hydration's work", async () => {
    const Page = (): Node => h("main", null, h(Widget, null));
    await serveAndHydrate(Page);
    expectRunning(1);
    const firstRun = requests.slice();

    hydrateApp(Page as never);
    expect(firstRun.every((signal) => signal.aborted)).toBe(true);
    expectRunning(1);
  });
});

// ---------------------------------------------------------------------------
// Task 2: every render mode
// ---------------------------------------------------------------------------

type Serve = (Page: () => Node) => Promise<HTMLElement>;

async function serveStatic(Page: () => Node): Promise<HTMLElement> {
  _setSSR(true);
  let html: string;
  try {
    html = await renderStaticPage("/", Page);
  } finally {
    _setSSR(false);
  }
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(Page as never);
  return document.getElementById("root") as HTMLElement;
}

async function serveISR(Page: () => Node): Promise<HTMLElement> {
  _setSSR(true);
  let html: string;
  try {
    const render = (): Promise<string> => renderToString(Page);
    await handleISRRequest("/isr", 60, render);
    // The second request is answered from the cache.
    const cached = await handleISRRequest("/isr", 60, render);
    expect(cached.cacheStatus).toBe("hit");
    html = cached.html;
  } finally {
    _setSSR(false);
  }
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(Page as never);
  return document.getElementById("root") as HTMLElement;
}

async function servePPR(Page: () => Node): Promise<HTMLElement> {
  _setSSR(true);
  let shell: string;
  let holes: Map<string, string>;
  try {
    shell = await renderPPRShell(Page);
    holes = await renderPPRHoles(Page);
  } finally {
    _setSSR(false);
  }
  document.body.innerHTML = `<div id="root">${shell}</div>`;
  const root = document.getElementById("root") as HTMLElement;
  patchDynamicHoles(root, holes);
  hydrateApp(Page as never);
  return root;
}

const modes: [string, Serve][] = [
  ["ssr", serveAndHydrate],
  ["static", serveStatic],
  ["isr", serveISR],
  ["ppr", servePPR],
];

describe("hydrated scopes: render modes", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  for (const [mode, serve] of modes) {
    it(`${mode}: closing a hydrated branch disposes what hydration made in it`, async () => {
      const open = state(true);
      await serve(() =>
        h(
          "main",
          null,
          Show({
            when: open,
            children: () =>
              h(
                "section",
                null,
                h(Widget, { name: "static" }),
                h(Dynamic, { fallback: () => h("i", null, "wait") }, (() =>
                  h(Widget, { name: "hole" })) as unknown as Node),
              ),
          }),
        ),
      );
      expect(widgetCount()).toBe(2);
      expectRunning(2);

      open.value = false;
      expectAllDisposed();
    });
  }
});

// ---------------------------------------------------------------------------
// Task 2: PPR holes
// ---------------------------------------------------------------------------

describe("hydrated scopes: PPR holes", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  function Page(open: { value: boolean }): () => Node {
    return () =>
      h(
        "main",
        null,
        Show({
          when: open as never,
          children: () =>
            h(
              "section",
              null,
              h(Dynamic, { fallback: () => h("i", null, "wait") }, (() =>
                h(Widget, { name: "hole" })) as unknown as Node),
            ),
        }),
      );
  }

  it("a hole patched after boot belongs to the branch it sits in", async () => {
    const open = state(true);
    const factory = Page(open);
    _setSSR(true);
    const shell = await renderPPRShell(factory);
    const holes = await renderPPRHoles(factory);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${shell}</div>`;
    const root = document.getElementById("root") as HTMLElement;
    hydrateApp(factory as never);
    expect(requests.length).toBe(0);

    patchDynamicHoles(root, holes);
    expectRunning(1);
    open.value = false;
    expectAllDisposed();
  });

  it("a hole whose branch closed before its patch landed is not hydrated", async () => {
    const open = state(true);
    const factory = Page(open);
    _setSSR(true);
    const shell = await renderPPRShell(factory);
    const holes = await renderPPRHoles(factory);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${shell}</div>`;
    const root = document.getElementById("root") as HTMLElement;
    hydrateApp(factory as never);
    const holeElement = root.querySelector("[data-dynamic-id]") as Element;

    open.value = false;
    // The patch lands on the element the closed branch left behind.
    const detached = document.createElement("div");
    detached.appendChild(holeElement);
    patchDynamicHoles(detached, holes);
    expect(requests.length).toBe(0);
    expect(openSockets()).toBe(0);
    expect(_subscriberCount(source)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2: Outlet pages and layouts, full-page hydration and server navigation
// ---------------------------------------------------------------------------

function resetRouter(): void {
  _routes.length = 0;
  setActivePattern("");
  window.location.href = "http://localhost/";
  _reinitUrlStore();
  _resetActiveLinkUpdater();
}

function Layout({ children }: { children?: Node }): Node {
  return h("div", null, h(Widget, { name: "layout" }), h("main", null, children ?? null));
}

function Plain({ children }: { children?: Node }): Node {
  return h("div", null, h("main", null, children ?? null));
}

async function hydrateRoute(
  layouts: ((p: { children?: Node }) => Node)[],
  page: () => Node,
): Promise<void> {
  const html = await serverHtml(() => _renderOutletSSR({ layouts, page, params: {} }));
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(Outlet);
}

// Answers a server-navigation fetch with `page` rendered on its own, as the
// server's partial endpoint does.
function servePartials(pages: Record<string, () => Node>): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), "http://localhost/").pathname;
    const path = readNavigationPath(pathname)?.path ?? pathname;
    const page = pages[path];
    if (page === undefined) throw new Error(`no partial for ${path}`);
    const full = await serverHtml(page);
    const m = full.match(/<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/);
    const html = full.replace(/<script id="fast-state"[\s\S]*?<\/script>/, "");
    return new Response(JSON.stringify({ html, state: m ? JSON.parse(m[1]) : {} }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

describe("hydrated scopes: Outlet", () => {
  beforeEach(() => {
    setUp();
    resetRouter();
  });
  afterEach(() => {
    tearDown();
    resetRouter();
  });

  it("navigating away from a hydrated page disposes the page's work, the layout stays", async () => {
    const PageA = (): Node => h(Widget, { name: "a" });
    registerRoutes([
      { path: "/", page: PageA, layouts: [Layout] },
      { path: "/b", page: () => h("p", null, "b"), layouts: [Layout] },
    ]);
    await hydrateRoute([Layout], PageA);
    expect(widgetCount()).toBe(2);
    expectRunning(2);

    navigate("/b");
    await flush();
    expect(widgetCount()).toBe(1);
    expectRunning(1);
    expect(socketClosed("a")).toBe(true);
    expect(socketClosed("layout")).toBe(false);
  });

  it("leaving a hydrated layout disposes the layout's work and its page's", async () => {
    const PageA = (): Node => h(Widget, { name: "a" });
    registerRoutes([
      { path: "/", page: PageA, layouts: [Layout] },
      { path: "/out", page: () => h("p", null, "out"), layouts: [Plain] },
    ]);
    await hydrateRoute([Layout], PageA);
    expectRunning(2);

    navigate("/out");
    await flush();
    expect(document.body.textContent).toContain("out");
    expectAllDisposed();
  });

  it("a server-navigation partial is disposed when the next navigation replaces it", async () => {
    const Home = (): Node => h("p", null, "home");
    const Remote = (): Node => h(Widget, { name: "remote" });
    registerRoutes([
      { path: "/", page: Home, layouts: [Plain] },
      { path: "/remote", page: Remote, layouts: [Plain], serverNav: true },
      { path: "/other", page: () => h("p", null, "other"), layouts: [Plain], serverNav: true },
    ]);
    servePartials({ "/remote": Remote, "/other": () => h("p", null, "other") });
    await hydrateRoute([Plain], Home);
    expect(requests.length).toBe(0);

    navigate("/remote");
    await flush();
    await flush();
    expect(widgetCount()).toBe(1);
    // Hydrated from the server's partial, not rendered by the client.
    expect(document.querySelector('[data-name="remote"]')?.hasAttribute("data-fast-ev")).toBe(true);
    expectRunning(1);

    navigate("/other");
    await flush();
    await flush();
    expect(document.body.textContent).toContain("other");
    expectAllDisposed();
  });

  it("leaving a layout disposes the server-navigation partial inside it", async () => {
    const Home = (): Node => h("p", null, "home");
    const Remote = (): Node => h(Widget, { name: "remote" });
    registerRoutes([
      { path: "/", page: Home, layouts: [Plain] },
      { path: "/remote", page: Remote, layouts: [Plain], serverNav: true },
      { path: "/out", page: () => h("p", null, "out") },
    ]);
    servePartials({ "/remote": Remote });
    await hydrateRoute([Plain], Home);

    navigate("/remote");
    await flush();
    await flush();
    expect(document.querySelector('[data-name="remote"]')?.hasAttribute("data-fast-ev")).toBe(true);
    expectRunning(1);

    navigate("/out");
    await flush();
    expect(document.body.textContent).toContain("out");
    expectAllDisposed();
  });
});

// ---------------------------------------------------------------------------
// Task 3: cases the task 2 review found untested
// ---------------------------------------------------------------------------

describe("hydrated scopes: stale For rows", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  function names(): string[] {
    return Array.from(document.querySelectorAll(".widget")).map(
      (el) => el.getAttribute("data-name") ?? "",
    );
  }

  it("a row the server rendered for another item disposes its work at once and is rebuilt after a flush", async () => {
    const items = state<Item[]>([{ id: 1 }, { id: 2 }]);
    const clicks: number[] = [];
    const Page = (): Node =>
      h(
        "ul",
        null,
        For({
          each: items,
          children: (item: Item) =>
            h(
              "li",
              { key: item.id, onClick: () => clicks.push(item.id) },
              h(Widget, { name: `row${item.id}` }),
            ),
        }),
      );
    const html = await serverHtml(Page);
    // The browser's list is in another order: both server rows show the wrong item.
    items.value = [{ id: 2 }, { id: 1 }];
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);

    expect(names()).toEqual(["row1", "row2"]);
    expect(requests.length).toBe(2);
    expect(liveRequests()).toBe(0);
    expect(openSockets()).toBe(0);
    expect(openStreams()).toBe(0);
    expect(_subscriberCount(source)).toBe(0);
    expect(_subscriberCount(typed)).toBe(0);
    // Until the rebuild, the server row still answers its events.
    (document.querySelector("li") as HTMLElement).click();
    expect(clicks.length).toBe(1);

    await flush();
    expect(names()).toEqual(["row2", "row1"]);
    expectRunning(2);
    items.value = [];
    expectAllDisposed();
  });

  it("a Dynamic hole inside a stale row is not hydrated", async () => {
    const items = state<Item[]>([{ id: 1 }, { id: 2 }]);
    const Page = (): Node =>
      h(
        "ul",
        null,
        For({
          each: items,
          children: (item: Item) =>
            h(
              "li",
              { key: item.id },
              h(Dynamic, { fallback: () => h("i", null, "wait") }, (() =>
                h(Widget, { name: `hole${item.id}` })) as unknown as Node),
            ),
        }),
      );
    _setSSR(true);
    const shell = await renderPPRShell(Page);
    const holes = await renderPPRHoles(Page);
    _setSSR(false);
    items.value = [{ id: 1 }, { id: 3 }];
    document.body.innerHTML = `<div id="root">${shell}</div>`;
    const root = document.getElementById("root") as HTMLElement;
    patchDynamicHoles(root, holes);
    hydrateApp(Page as never);

    // Row 1 matches and its hole hydrates; row 2's server markup shows the wrong item.
    expect(socketClosed("hole1")).toBe(false);
    expect(socketClosed("hole2")).toBeUndefined();
    expect(requests.length).toBe(1);

    await flush();
    expect(socketClosed("hole2")).toBeUndefined();
    expect(socketClosed("hole3")).toBe(false);
    expectRunning(2);
    items.value = [];
    expectAllDisposed();
  });
});

describe("hydrated scopes: a server-navigation partial that throws", () => {
  beforeEach(() => {
    setUp();
    resetRouter();
  });
  afterEach(() => {
    tearDown();
    resetRouter();
  });

  it("disposes what the failed hydration made, then renders the page on the client", async () => {
    let clientRenders = 0;
    const Remote = (): Node => {
      if (isSSR) return h(Widget, { name: "server" });
      clientRenders++;
      const widget = h(Widget, { name: `remote${clientRenders}` });
      if (clientRenders === 1) throw new Error("hydration failed");
      return widget;
    };
    const Home = (): Node => h("p", null, "home");
    registerRoutes([
      { path: "/", page: Home, layouts: [Plain] },
      { path: "/remote", page: Remote, layouts: [Plain], serverNav: true },
    ]);
    servePartials({ "/remote": Remote });
    await hydrateRoute([Plain], Home);

    navigate("/remote");
    await flush();
    await flush();
    expect(clientRenders).toBe(2);
    expect(socketClosed("remote1")).toBe(true);
    expect(socketClosed("remote2")).toBe(false);
    expect(widgetCount()).toBe(1);
    expectRunning(1);
  });
});

describe("hydrate(): reactive text with cleanup scopes", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("a subscription joins the scope given for its id and goes with it", () => {
    _setSSR(false);
    const host = document.createElement("div");
    host.innerHTML =
      `<div data-fast-hydratable="true">` +
      `<!--fast:s1-->a<!--/fast--><!--fast:s2-->b<!--/fast--><!--fast:s3-->c<!--/fast-->` +
      `</div>`;
    const first = state("a");
    const second = state("b");
    const third = state("c");
    const branch = createCleanupScope(null);
    const gone = createCleanupScope(null);
    disposeScope(gone);

    hydrate(host, { s1: first, s2: second, s3: third }, { s1: branch, s3: gone });
    // A scope already disposed takes the subscription back at once.
    expect(_subscriberCount(third)).toBe(0);
    expect(_subscriberCount(first)).toBe(1);
    expect(_subscriberCount(second)).toBe(1);

    disposeScope(branch);
    expect(_subscriberCount(first)).toBe(0);
    first.value = "A";
    second.value = "B";
    expect(host.textContent).toBe("aBc");
  });
});
