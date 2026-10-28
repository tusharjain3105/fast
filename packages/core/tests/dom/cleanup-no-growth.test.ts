import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, Show, state } from "@fast/core";

import { _unmountApp, mountApp } from "../../src/client";
import { _takePendingHoles } from "../../src/dom/dynamic";
import { channel } from "../../src/reactivity/channel";
import {
  type CleanupScope,
  createCleanupScope,
  disposeScope,
  runInCleanupScope,
} from "../../src/reactivity/cleanup";
import { _countSubscribers, _subscriberCount } from "../../src/reactivity/context";
import { _setSSR, isSSR } from "../../src/reactivity/env";
import { query } from "../../src/reactivity/query";
import { _takeHydratedAppScope, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-141 task 3 (FR4): mounting and unmounting a component with a query, a
// channel and a compute 1000 times leaves no subscribers, timers, registry
// entries or scopes behind, client-rendered and hydrated.

const CYCLES = 1000;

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

  // The server went away: the channel schedules a reconnect timer.
  drop(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

const globals = globalThis as unknown as Record<string, unknown>;
const realWebSocket = globals.WebSocket;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

// Timers scheduled and neither fired nor cleared.
const pendingTimers = new Set<unknown>();

function trackTimers(): void {
  globals.setTimeout = (fn: () => void, ms?: number, ...args: unknown[]): unknown => {
    const id = realSetTimeout(
      () => {
        pendingTimers.delete(id);
        fn();
      },
      ms,
      ...args,
    );
    pendingTimers.add(id);
    return id;
  };
  globals.clearTimeout = (id: unknown): void => {
    pendingTimers.delete(id);
    realClearTimeout(id as ReturnType<typeof setTimeout>);
  };
}

function untrackTimers(): void {
  globals.setTimeout = realSetTimeout;
  globals.clearTimeout = realClearTimeout;
  for (const id of pendingTimers) realClearTimeout(id as ReturnType<typeof setTimeout>);
  pendingTimers.clear();
}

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
  globals.WebSocket = MockWebSocket;
  trackTimers();
}

function tearDown(): void {
  untrackTimers();
  globals.WebSocket = realWebSocket;
  _countSubscribers(false);
  _setSSR(true);
  document.body.innerHTML = "";
}

// A query in flight that re-runs on `source`, a channel whose connection drops
// (so a reconnect timer is pending), and a compute bound into the DOM.
function Widget(): Node {
  query((signal) => {
    if (isSSR) return Promise.resolve(0);
    queryRuns++;
    void source.value;
    requests.push(signal);
    return new Promise<never>(() => {});
  });
  channel("ws://test/widget");
  const shown = compute(() => {
    computeRuns++;
    return `value ${source.value}`;
  });
  return h("p", { class: "widget", onClick: () => {} }, shown);
}

function dropLatestSocket(): void {
  MockWebSocket.instances[MockWebSocket.instances.length - 1]?.drop();
}

function liveRequests(): number {
  return requests.filter((signal) => !signal.aborted).length;
}

function openSockets(): number {
  return MockWebSocket.instances.filter((socket) => !socket.closed).length;
}

function childScopes(scope: CleanupScope): number {
  return scope.children?.size ?? 0;
}

function registered(scope: CleanupScope): number {
  return scope.cleanups?.length ?? 0;
}

// What one mounted Widget holds, checked on the first cycle so the 1000-cycle
// assertions below are known to measure something.
function expectOneWidgetRunning(): void {
  expect(liveRequests()).toBe(1);
  expect(openSockets()).toBe(1);
  expect(_subscriberCount(source)).toBeGreaterThan(0);
  expect(pendingTimers.size).toBe(1);
}

function expectNothingLeft(baselineTimers: number): void {
  expect(requests.length).toBe(CYCLES);
  expect(liveRequests()).toBe(0);
  expect(openSockets()).toBe(0);
  expect(_subscriberCount(source)).toBe(0);
  expect(pendingTimers.size).toBe(baselineTimers);
  expect(_takePendingHoles().length).toBe(0);
  const before = { queryRuns, computeRuns };
  source.value++;
  expect({ queryRuns, computeRuns }).toEqual(before);
}

// ---------------------------------------------------------------------------
// Task 3: 1000 mount and unmount cycles leave nothing behind (FR4)
// ---------------------------------------------------------------------------

describe("cleanup scopes: no growth, client-rendered", () => {
  beforeEach(setUp);
  afterEach(tearDown);

  it("toggling a Show 1000 times leaves no subscribers, timers or scopes", () => {
    const baselineTimers = pendingTimers.size;
    const open = state(false);
    const root = createCleanupScope(null);
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(
      runInCleanupScope(root, () => Show({ when: open, children: () => h(Widget, null) })),
    );
    const showSubscribers = _subscriberCount(open);
    const rootCleanups = registered(root);

    for (let i = 0; i < CYCLES; i++) {
      open.value = true;
      dropLatestSocket();
      if (i === 0) {
        expectOneWidgetRunning();
        expect(childScopes(root)).toBe(1);
      }
      open.value = false;
    }

    expectNothingLeft(baselineTimers);
    expect(childScopes(root)).toBe(0);
    expect(registered(root)).toBe(rootCleanups);
    expect(_subscriberCount(open)).toBe(showSubscribers);
    expect(container.querySelectorAll(".widget").length).toBe(0);

    disposeScope(root);
    expect(_subscriberCount(open)).toBe(0);
    container.remove();
  });

  it("mounting and unmounting an app 1000 times leaves nothing", () => {
    const baselineTimers = pendingTimers.size;
    const container = document.createElement("div");
    document.body.appendChild(container);

    for (let i = 0; i < CYCLES; i++) {
      mountApp(() => h("main", null, h(Widget, null)), container);
      dropLatestSocket();
      if (i === 0) expectOneWidgetRunning();
      _unmountApp(container);
    }

    expectNothingLeft(baselineTimers);
    expect(container.childNodes.length).toBe(0);
    container.remove();
  });
});

describe("cleanup scopes: no growth, hydrated", () => {
  let open = state(true);
  beforeEach(() => {
    setUp();
    open = state(true);
  });
  afterEach(tearDown);

  const Page = (): Node => h("main", null, Show({ when: open, children: () => h(Widget, null) }));

  async function serverHtml(): Promise<string> {
    _setSSR(true);
    try {
      return await renderToString(Page);
    } finally {
      _setSSR(false);
    }
  }

  it("hydrating, closing and unmounting 1000 times leaves nothing", async () => {
    const html = await serverHtml();
    const baselineTimers = pendingTimers.size;
    document.body.innerHTML = `<div id="root"></div>`;
    const root = document.getElementById("root") as HTMLElement;

    for (let i = 0; i < CYCLES; i++) {
      open.value = true;
      root.innerHTML = html;
      hydrateApp(Page as never);
      dropLatestSocket();
      if (i === 0) {
        expect(root.querySelectorAll(".widget").length).toBe(1);
        expectOneWidgetRunning();
      }
      open.value = false;
      _unmountApp(root);
    }

    expectNothingLeft(baselineTimers);
    expect(_subscriberCount(open)).toBe(0);
    expect(_takeHydratedAppScope(root)).toBeNull();
  });

  it("toggling a hydrated Show 1000 times leaves no subscribers, timers or scopes", async () => {
    const html = await serverHtml();
    const baselineTimers = pendingTimers.size;
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const root = document.getElementById("root") as HTMLElement;
    open.value = true;
    hydrateApp(Page as never);
    const showSubscribers = _subscriberCount(open);

    for (let i = 0; i < CYCLES; i++) {
      // The first cycle closes the server-rendered branch; the rest are client-rendered.
      if (i > 0) open.value = true;
      dropLatestSocket();
      if (i === 0) expectOneWidgetRunning();
      open.value = false;
    }

    expectNothingLeft(baselineTimers);
    expect(_subscriberCount(open)).toBe(showSubscribers);
    const appScope = _takeHydratedAppScope(root) as CleanupScope;
    expect(childScopes(appScope)).toBe(0);
    disposeScope(appScope);
    expect(_subscriberCount(open)).toBe(0);
  });
});
