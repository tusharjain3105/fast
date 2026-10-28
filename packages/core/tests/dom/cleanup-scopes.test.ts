import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _reinitUrlStore,
  batch,
  compute,
  conditional,
  ErrorBoundary,
  For,
  h,
  Lazy,
  lazy,
  Match,
  navigate,
  Outlet,
  Portal,
  registerRoutes,
  setActivePattern,
  Show,
  state,
  store,
  Switch,
} from "@fast/core";

import { _unmountApp, mountApp } from "../../src/client";
import { _resetActiveLinkUpdater } from "../../src/dom/active-link";
import { fireMountLifecycles } from "../../src/dom/events";
import type { FastComponent } from "../../src/dom/h";
import { channel } from "../../src/reactivity/channel";
import { createCleanupScope, disposeScope, runInCleanupScope } from "../../src/reactivity/cleanup";
import { _countSubscribers, _subscriberCount } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { live } from "../../src/reactivity/live";
import { query } from "../../src/reactivity/query";
import { _routes } from "../../src/router/routes";

// PRD-141 task 1: what a part of the page made while it rendered (a query, a
// channel or live stream, a compute, a binding) is disposed when that part goes.

// ---------------------------------------------------------------------------
// Probes
// ---------------------------------------------------------------------------

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static closeOrder: string[] = [];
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
    MockWebSocket.closeOrder.push(this.url);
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

// Made outside every part of the page, so it outlives them all.
let source = state(0);
let requests: AbortSignal[] = [];
let queryRuns = 0;
let computeRuns = 0;

function setUp(): void {
  _setSSR(false);
  _countSubscribers(true);
  source = state(0);
  requests = [];
  queryRuns = 0;
  computeRuns = 0;
  MockWebSocket.instances = [];
  MockWebSocket.closeOrder = [];
  MockEventSource.instances = [];
  globals.WebSocket = MockWebSocket;
  globals.EventSource = MockEventSource;
}

function tearDown(): void {
  globals.WebSocket = realWebSocket;
  globals.EventSource = realEventSource;
  _countSubscribers(false);
  _setSSR(true);
}

// A component doing the work a real one does: a query that reads `source` and
// stays in flight, a channel, a live stream, a compute nobody renders and one
// bound into the DOM.
function Widget({ name = "w" }: { name?: string }): Node {
  query((signal) => {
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
  const shown = compute(() => `value ${source.value}`);
  return h("p", { class: "widget" }, shown);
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

function expectAllDisposed(): void {
  expect(requests.length).toBeGreaterThan(0);
  expect(liveRequests()).toBe(0);
  expect(openSockets()).toBe(0);
  expect(openStreams()).toBe(0);
  expect(_subscriberCount(source)).toBe(0);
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

function attach(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.appendChild(node);
  return container;
}

// ---------------------------------------------------------------------------
// Task 1: each kind of scope disposes what was made inside it
// ---------------------------------------------------------------------------

describe("cleanup scopes: Show", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("closing the branch disposes its query, channel, live, computes and bindings", () => {
    const open = state(true);
    const container = attach(Show({ when: open, children: () => h(Widget, null) }));
    expectRunning(1);

    open.value = false;
    expectAllDisposed();
    container.remove();
  });

  it("re-showing the branch creates fresh work, disposed again on the next close", () => {
    const open = state(true);
    const container = attach(Show({ when: open, children: () => h(Widget, null) }));
    open.value = false;
    open.value = true;
    expect(requests.length).toBe(2);
    expectRunning(1);

    open.value = false;
    expectAllDisposed();
    container.remove();
  });

  it("the fallback is a branch too", () => {
    const open = state(false);
    const container = attach(
      Show({ when: open, fallback: () => h(Widget, null), children: () => h("b", null) }),
    );
    expectRunning(1);
    open.value = true;
    expectAllDisposed();
    container.remove();
  });
});

describe("cleanup scopes: Switch and Match", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("switching case disposes the case it removes", () => {
    const on = state<"a" | "b">("a");
    const container = attach(
      Switch({
        on,
        children: [
          Match({ is: "a", children: () => h(Widget, null) }),
          Match({ is: "b", children: () => h("b", null, "b") }),
        ],
      }),
    );
    expectRunning(1);
    on.value = "b";
    expectAllDisposed();
    container.remove();
  });
});

describe("cleanup scopes: conditional", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("a false condition disposes the branch it hides", () => {
    const flag = state(true);
    const container = attach(conditional(flag, () => h(Widget, null)));
    expectRunning(1);
    flag.value = false;
    expectAllDisposed();
    container.remove();
  });
});

interface Item {
  id: number;
}

function list(items: ReturnType<typeof state<Item[]>>): Node {
  return h(
    "ul",
    null,
    For({
      each: items,
      children: (item: Item) => h("li", { key: item.id }, h(Widget, { name: `row${item.id}` })),
    }),
  );
}

describe("cleanup scopes: For rows", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("removing a row disposes that row's work only", () => {
    const items = state<Item[]>([{ id: 1 }, { id: 2 }]);
    const container = attach(list(items));
    const perRow = _subscriberCount(source) / 2;
    expectRunning(2);

    items.value = [{ id: 1 }];
    expectRunning(1);
    expect(_subscriberCount(source)).toBe(perRow);
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("row2"))?.closed).toBe(true);

    items.value = [];
    expectAllDisposed();
    container.remove();
  });

  it("the copies For renders to learn keys leave nothing subscribed", () => {
    const items = state<Item[]>([{ id: 1 }]);
    const container = attach(list(items));
    const perRow = _subscriberCount(source);

    // Each update renders every item; rows 1 and 2 are shown already, so their
    // new renders are thrown away and must take their work with them.
    items.value = [{ id: 1 }, { id: 2 }];
    items.value = [{ id: 1 }, { id: 2 }, { id: 3 }];
    items.value = [{ id: 3 }, { id: 2 }, { id: 1 }];
    expectRunning(3);
    expect(_subscriberCount(source)).toBe(3 * perRow);

    items.value = [];
    expectAllDisposed();
    container.remove();
  });

  it("a row nested in a removed row goes with it", () => {
    const outer = state<Item[]>([{ id: 1 }]);
    const container = attach(
      For({
        each: outer,
        children: (item: Item) =>
          h("div", { key: item.id }, list(state<Item[]>([{ id: 10 }, { id: 11 }]))),
      }),
    );
    expectRunning(2);
    outer.value = [];
    expectAllDisposed();
    container.remove();
  });
});

function resetRouter(): void {
  _routes.length = 0;
  setActivePattern("");
  window.location.href = "http://localhost/";
  _reinitUrlStore();
  _resetActiveLinkUpdater();
}

describe("cleanup scopes: Outlet", () => {
  beforeEach(() => {
    setUp();
    resetRouter();
  });
  afterEach(() => {
    tearDown();
    resetRouter();
  });

  it("navigating away from a page disposes the page's work", async () => {
    registerRoutes([
      { path: "/a", page: () => h(Widget, null) },
      { path: "/b", page: () => h("p", null, "b") },
    ]);
    navigate("http://localhost/a");
    await Promise.resolve();
    const container = attach(Outlet({}));
    expectRunning(1);

    navigate("http://localhost/b");
    await Promise.resolve();
    expect(container.textContent).toBe("b");
    expectAllDisposed();
    container.remove();
  });

  it("leaving a layout disposes the layout's work and its page's", async () => {
    function Layout({ children }: { children?: Node }): Node {
      return h("section", null, h(Widget, { name: "layout" }), children ?? null);
    }
    registerRoutes([
      { path: "/in", page: () => h(Widget, { name: "page" }), layouts: [Layout] },
      { path: "/out", page: () => h("p", null, "out") },
    ]);
    navigate("http://localhost/in");
    await Promise.resolve();
    const container = attach(Outlet({}));
    expectRunning(2);

    navigate("http://localhost/out");
    await Promise.resolve();
    expect(container.textContent).toBe("out");
    expectAllDisposed();
    container.remove();
  });

  it("a page swapped inside a kept layout is disposed, the layout stays", async () => {
    function Layout({ children }: { children?: Node }): Node {
      return h("section", null, h(Widget, { name: "layout" }), children ?? null);
    }
    registerRoutes([
      { path: "/one", page: () => h(Widget, { name: "one" }), layouts: [Layout] },
      { path: "/two", page: () => h("p", null, "two"), layouts: [Layout] },
    ]);
    navigate("http://localhost/one");
    await Promise.resolve();
    const container = attach(Outlet({}));
    expectRunning(2);

    navigate("http://localhost/two");
    await Promise.resolve();
    expectRunning(1);
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("/one"))?.closed).toBe(true);
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("/layout"))?.closed).toBe(false);
    container.remove();
  });
});

describe("cleanup scopes: Lazy", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("the loaded component goes with the part the Lazy sits in", async () => {
    const open = state(true);
    const component = lazy(async () => ({ default: Widget as FastComponent }));
    const container = attach(Show({ when: open, children: () => Lazy({ component }) }));
    await Promise.resolve();
    await Promise.resolve();
    expectRunning(1);

    open.value = false;
    expectAllDisposed();
    container.remove();
  });

  it("a load that finishes after its part is gone renders nothing", async () => {
    const open = state(true);
    let resolve!: (mod: { default: FastComponent }) => void;
    const component = lazy(
      () =>
        new Promise<{ default: FastComponent }>((res) => {
          resolve = res;
        }),
    );
    const container = attach(Show({ when: open, children: () => Lazy({ component }) }));
    open.value = false;
    resolve({ default: Widget as FastComponent });
    await Promise.resolve();
    await Promise.resolve();
    expect(requests.length).toBe(0);
    expect(MockWebSocket.instances.length).toBe(0);
    container.remove();
  });
});

describe("cleanup scopes: Portal", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("portaled content goes with the part the Portal sits in", () => {
    const open = state(true);
    const container = attach(
      Show({ when: open, children: () => Portal({ children: h(Widget, null) }) }),
    );
    expectRunning(1);
    open.value = false;
    expectAllDisposed();
    expect(document.body.querySelector(".widget")).toBeNull();
    container.remove();
  });
});

describe("cleanup scopes: app root", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("unmounting the app disposes everything it made", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const open = state(true);
    mountApp(
      () =>
        h(
          "main",
          null,
          h(Widget, { name: "root" }),
          Show({ when: open, children: () => h(Widget, { name: "branch" }) }),
        ),
      container,
    );
    expectRunning(2);

    _unmountApp(container);
    expect(container.childNodes.length).toBe(0);
    expectAllDisposed();
    expect(_subscriberCount(open)).toBe(0);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 1: ordering, nesting and what stays
// ---------------------------------------------------------------------------

describe("cleanup scopes: nesting", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("nested scopes dispose with their parent, innermost first", () => {
    const outer = state(true);
    const inner = state(true);
    const container = attach(
      Show({
        when: outer,
        children: () =>
          h(
            "div",
            null,
            h(Widget, { name: "outer" }),
            Show({
              when: inner,
              children: () =>
                h(
                  "div",
                  null,
                  h(Widget, { name: "inner" }),
                  Show({ when: state(true), children: () => h(Widget, { name: "innermost" }) }),
                ),
            }),
          ),
      }),
    );
    expectRunning(3);

    outer.value = false;
    expect(MockWebSocket.closeOrder).toEqual([
      "ws://test/innermost",
      "ws://test/inner",
      "ws://test/outer",
    ]);
    expectAllDisposed();
    // The inner Show's subscription to its condition went with the outer branch.
    expect(_subscriberCount(inner)).toBe(0);
    container.remove();
  });

  it("closing an inner branch leaves the outer one running", () => {
    const inner = state(true);
    const container = attach(
      Show({
        when: state(true),
        children: () =>
          h(
            "div",
            null,
            h(Widget, { name: "outer" }),
            Show({ when: inner, children: () => h(Widget, { name: "inner" }) }),
          ),
      }),
    );
    inner.value = false;
    expectRunning(1);
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("/outer"))?.closed).toBe(false);
    container.remove();
  });

  it("a compute that builds DOM disposes what its previous run built", () => {
    const version = state(0);
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () =>
          h(
            "div",
            null,
            compute(() => {
              void version.value;
              return h(Widget, null);
            }),
          ),
      }),
    );
    expectRunning(1);

    version.value++;
    expect(requests.length).toBe(2);
    expectRunning(1);

    open.value = false;
    expectAllDisposed();
    container.remove();
  });

  it("a compute reading another compute leaves its subscriber set", () => {
    const doubled = compute(() => source.value * 2);
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () =>
          h(
            "p",
            null,
            compute(() => doubled.value + 1),
          ),
      }),
    );
    expect(_subscriberCount(doubled)).toBe(1);
    open.value = false;
    expect(_subscriberCount(doubled)).toBe(0);
    container.remove();
  });

  it("a compute reading a store stops re-running", () => {
    const settings = store({ theme: "light" });
    let runs = 0;
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () =>
          h(
            "p",
            null,
            compute(() => {
              runs++;
              return settings.theme;
            }),
          ),
      }),
    );
    settings.theme = "dark";
    const before = runs;
    open.value = false;
    settings.theme = "light";
    expect(runs).toBe(before);
    container.remove();
  });
});

describe("cleanup scopes: what stays", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("a query made outside every scope is untouched when a branch reading it closes", () => {
    const shared = query((signal) => {
      void source.value;
      requests.push(signal);
      return new Promise<never>(() => {});
    });
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () =>
          h(
            "p",
            null,
            compute(() => String(shared.loading.value)),
          ),
      }),
    );
    open.value = false;
    expect(liveRequests()).toBe(1);
    source.value++;
    expect(requests.length).toBe(2);
    container.remove();
  });

  it("a module-level compute first read inside a branch stays subscribed after it closes", () => {
    const total = compute(() => source.value + 100);
    const open = state(true);
    const container = attach(
      Show({ when: open, children: () => h("p", null, String(total.value)) }),
    );
    open.value = false;
    expect(_subscriberCount(source)).toBe(1);
    source.value = 5;
    expect(total.value).toBe(105);
    container.remove();
  });
});

describe("cleanup scopes: a disposed query", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("ignores a late result and keeps its last values readable", async () => {
    let resolve!: (value: string) => void;
    let q!: ReturnType<typeof query<string>>;
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () => {
          q = query(
            (signal) =>
              new Promise<string>((res) => {
                requests.push(signal);
                resolve = res;
              }),
          );
          return h("p", null, "q");
        },
      }),
    );
    open.value = false;
    expect(liveRequests()).toBe(0);
    resolve("late");
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBeNull();
    expect(q.loading.value).toBe(false);
    q.refetch();
    expect(requests.length).toBe(1);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 1 review: disposed work never runs again; bind and onMount join their scope
// ---------------------------------------------------------------------------

describe("cleanup scopes: disposed work never runs again", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  function branchWithCompute(when: { readonly value: unknown }): { container: HTMLDivElement } {
    const container = attach(
      Show({
        when: when as ReturnType<typeof state<boolean>>,
        children: () =>
          h(
            "p",
            null,
            compute(() => {
              computeRuns++;
              return source.value;
            }),
          ),
      }),
    );
    return { container };
  }

  it("a compute whose flush was pending when its branch closed in a batch does not run", () => {
    const open = state(true);
    const { container } = branchWithCompute(open);
    const before = computeRuns;
    batch(() => {
      open.value = false;
      source.value = 1;
    });
    expect(computeRuns).toBe(before);
    expect(_subscriberCount(source)).toBe(0);
    container.remove();
  });

  it("a branch closed by a propagation cascade does not run its compute", () => {
    const gate = compute(() => source.value === 0);
    const { container } = branchWithCompute(gate);
    const before = computeRuns;
    source.value = 1;
    expect(computeRuns).toBe(before);
    source.value = 2;
    expect(computeRuns).toBe(before);
    container.remove();
  });

  it("a state subscriber removed earlier in the same flush is not called", () => {
    // Opened after the outer Show subscribed, so the inner one subscribes after
    // it and is still in the flush's snapshot when the outer branch closes.
    const shown = state(false);
    let fallbackBuilds = 0;
    const container = attach(
      Show({
        when: shown,
        children: () =>
          Show({
            when: shown,
            fallback: () => {
              fallbackBuilds++;
              return h("i", null, "inner fallback");
            },
            children: () => h("b", null, "inner"),
          }),
      }),
    );
    shown.value = true;
    shown.value = false;
    expect(fallbackBuilds).toBe(0);
    expect(_subscriberCount(shown)).toBe(1);
    container.remove();
  });

  it("a subscriber that closes its own branch mid-flush leaves nothing running", () => {
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () => {
          const watcher = compute(() => source.value);
          watcher.subscribe((v) => {
            if (v === 1) open.value = false;
          });
          return h(
            "div",
            null,
            h(Widget, null),
            compute(() => {
              computeRuns++;
              return source.value;
            }),
          );
        },
      }),
    );
    expectRunning(1);
    expect(() => {
      source.value = 1;
    }).not.toThrow();
    expect(container.textContent).toBe("");
    expectAllDisposed();
    container.remove();
  });
});

describe("cleanup scopes: bind and onMount", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("a bind: two-way subscription goes with its branch", () => {
    const text = state("a");
    const open = state(true);
    const container = attach(
      Show({ when: open, children: () => h("input", { "bind:value": text }) }),
    );
    expect(_subscriberCount(text)).toBeGreaterThan(0);
    open.value = false;
    expect(_subscriberCount(text)).toBe(0);
    container.remove();
  });

  it("a query and compute made in onMount are disposed with the branch", () => {
    const open = state(true);
    const container = attach(
      Show({
        when: open,
        children: () =>
          h("div", {
            onMount: () => {
              query((signal) => {
                void source.value;
                requests.push(signal);
                return new Promise<never>(() => {});
              });
              const c = compute(() => {
                computeRuns++;
                return source.value;
              });
              void c.value;
            },
          }),
      }),
    );
    open.value = false;
    open.value = true;
    expect(liveRequests()).toBe(1);
    open.value = false;
    expectAllDisposed();
    container.remove();
  });
});

describe("cleanup scopes: a query disposed mid-flight", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  function branchWithQuery(open: ReturnType<typeof state<boolean>>): {
    container: HTMLDivElement;
    q: () => ReturnType<typeof query<number>>;
    resolveLast: (value: number) => void;
  } {
    let q!: ReturnType<typeof query<number>>;
    const resolvers: ((value: number) => void)[] = [];
    const container = attach(
      Show({
        when: open,
        children: () => {
          q = query(
            () =>
              new Promise<number>((res) => {
                void source.value;
                resolvers.push(res);
              }),
          );
          return h("p", null, "q");
        },
      }),
    );
    return { container, q: () => q, resolveLast: (v) => resolvers[resolvers.length - 1]?.(v) };
  }

  it("stops loading and stays 'loading' when it never settled", () => {
    const open = state(true);
    const { container, q } = branchWithQuery(open);
    open.value = false;
    expect(q().loading.value).toBe(false);
    expect(q().status.value).toBe("loading");
    container.remove();
  });

  it("after a failure, a refetch disposed mid-flight restores the error with the status", async () => {
    const open = state(true);
    let fail = true;
    let q!: ReturnType<typeof query<number>>;
    const container = attach(
      Show({
        when: open,
        children: () => {
          q = query(() => {
            void source.value;
            if (fail) return Promise.reject(new Error("first failed"));
            return new Promise<number>(() => {});
          });
          return h("p", null, "q");
        },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("error");
    fail = false;
    source.value = 1;
    expect(q.error.value).toBeNull();
    open.value = false;
    expect(q.loading.value).toBe(false);
    expect(q.status.value).toBe("error");
    expect(q.error.value?.message).toBe("first failed");
    container.remove();
  });

  it("stops loading and keeps its last settled status", async () => {
    const open = state(true);
    const { container, q, resolveLast } = branchWithQuery(open);
    resolveLast(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(q().status.value).toBe("success");
    source.value = 1;
    expect(q().loading.value).toBe(true);
    open.value = false;
    expect(q().loading.value).toBe(false);
    expect(q().status.value).toBe("success");
    expect(q().data.value).toBe(1);
    container.remove();
  });
});

describe("cleanup scopes: ErrorBoundary", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("children, fallback and reset each dispose what the content they replace made", () => {
    const boom = state(false);
    let reset!: () => void;
    const container = attach(
      ErrorBoundary({
        fallback: (_err: Error, again: () => void) => {
          reset = again;
          return h(Widget, { name: "fallback" });
        },
        children: () =>
          h(
            "div",
            null,
            h(Widget, { name: "children" }),
            compute(() => {
              if (boom.value) throw new Error("boom");
              return "ok";
            }),
          ),
      }),
    );
    expectRunning(1);

    boom.value = true;
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("/children"))?.closed).toBe(true);
    expectRunning(1);

    boom.value = false;
    reset();
    expect(MockWebSocket.instances.find((s) => s.url.endsWith("/fallback"))?.closed).toBe(true);
    expectRunning(1);
    expect(_subscriberCount(boom)).toBe(1);
    container.remove();
  });
});

describe("cleanup scopes: edges", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("onMount on an element made outside every scope joins no scope, not even the firing one", () => {
    const el = h("div", {
      onMount: () => {
        query((signal) => {
          requests.push(signal);
          return new Promise<never>(() => {});
        });
      },
    }) as Element;
    const container = attach(el);
    const firing = createCleanupScope(null);
    runInCleanupScope(firing, () => fireMountLifecycles(el));
    disposeScope(firing);
    expect(liveRequests()).toBe(1);
    container.remove();
  });

  it("a callback unsubscribed and re-subscribed in one flush waits for the next write", () => {
    const s = state(0);
    const calls: string[] = [];
    function second(v: number): void {
      calls.push(`second:${v}`);
    }
    let unsubscribeSecond = (): void => {};
    s.subscribe((v) => {
      calls.push(`first:${v}`);
      if (v !== 1) return;
      unsubscribeSecond();
      unsubscribeSecond = s.subscribe(second);
    });
    unsubscribeSecond = s.subscribe(second);
    s.value = 1;
    expect(calls).toEqual(["first:1"]);
    s.value = 2;
    expect(calls).toEqual(["first:1", "first:2", "second:2"]);
  });
});
