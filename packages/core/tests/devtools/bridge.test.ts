// PRD-85 FR2: the reactivity socket as a two-way bridge, one connection per app tab.

import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { startReactivityBridge } from "../../src/devtools/bridge";
import { _resetLiveMarks } from "../../src/devtools/highlight";
import {
  _resetLocalTap,
  claimServerRejection,
  localGraph,
  subscribeLocal,
} from "../../src/devtools/local-tap";
import {
  __fastDevName,
  _resetDevtools,
  getDevtoolsHooks,
} from "../../src/reactivity/devtools-hooks";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

interface FakeSocket {
  url: string;
  readyState: number;
  sent: string[];
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

let sockets: FakeSocket[] = [];
let frames: (() => void)[] = [];
let stop: (() => void) | null = null;
const NativeWebSocket = globalThis.WebSocket;

function FakeWebSocket(this: FakeSocket, url: string): void {
  this.url = url;
  this.readyState = 0;
  this.sent = [];
  this.onopen = null;
  this.onmessage = null;
  this.onclose = null;
  this.send = (data: string) => {
    this.sent.push(data);
  };
  this.close = () => {
    this.readyState = 3;
  };
  sockets.push(this);
}
FakeWebSocket.OPEN = 1;

function open(socket: FakeSocket): void {
  socket.readyState = 1;
  socket.onopen?.();
}

async function runFrames(count = 1): Promise<void> {
  for (let i = 0; i < count; i++) {
    await Bun.sleep(0);
    for (const frame of frames.splice(0)) frame();
  }
}

function parsed(socket: FakeSocket): { type: string; messages?: { type: string }[] }[] {
  return socket.sent.map((raw) => JSON.parse(raw) as { type: string });
}

beforeEach(() => {
  _setSSR(false);
  sockets = [];
  frames = [];
  sessionStorage.clear();
  document.body.innerHTML = "";
  (globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket;
});

afterEach(() => {
  stop?.();
  stop = null;
  (globalThis as { WebSocket: unknown }).WebSocket = NativeWebSocket;
  _resetDevtools();
  _resetLiveMarks();
  _resetLocalTap();
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 2: dev only
// ---------------------------------------------------------------------------

describe("studio-bridge: dev only", () => {
  it("installs nothing without __FAST_DEVTOOLS__", async () => {
    const fetchBefore = globalThis.fetch;
    const warnBefore = console.warn;
    expect((window as { __FAST_DEVTOOLS__?: boolean }).__FAST_DEVTOOLS__).toBeUndefined();
    await import("../../src/studio-bridge");
    expect(getDevtoolsHooks()).toBeNull();
    expect(sockets).toEqual([]);
    expect(globalThis.fetch).toBe(fetchBefore);
    expect(console.warn).toBe(warnBefore);
  });
});

// ---------------------------------------------------------------------------
// Task 2: tab ids, batching, and commands from Studio
// ---------------------------------------------------------------------------

describe("startReactivityBridge(): two-way socket", () => {
  it("connects with a tab id kept for the tab, and takes the id the hub answers with", () => {
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    const socket = sockets[0] as FakeSocket;
    const tab = new URL(socket.url).searchParams.get("tab");
    expect(tab).toMatch(/^[A-Za-z0-9_-]{6,40}$/);
    expect(sessionStorage.getItem("__fast_tab")).toBe(tab);
    socket.onmessage?.({ data: JSON.stringify({ type: "hello", tab: "t-renamed" }) });
    expect(sessionStorage.getItem("__fast_tab")).toBe("t-renamed");
  });

  it("sends the snapshot on open, then one batch per frame with graph diffs and live messages", async () => {
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    const socket = sockets[0] as FakeSocket;
    const count = state(0);
    open(socket);
    expect(parsed(socket)[0]?.type).toBe("snapshot");
    count.value = 1;
    count.value = 2;
    window.dispatchEvent(
      new CustomEvent("fast:hmr", { detail: { modules: ["a.tsx"], swapped: 1, kept: 1 } }),
    );
    await runFrames(2);
    const batches = parsed(socket).slice(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.type).toBe("batch");
    const types = (batches[0]?.messages ?? []).map((m) => m.type);
    expect(types).toContain("diffs");
    expect(types).toContain("hmr");
  });

  it("holds live messages until the socket opens", async () => {
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    const socket = sockets[0] as FakeSocket;
    window.dispatchEvent(
      new CustomEvent("fast:hmr", { detail: { modules: ["a.tsx"], swapped: 1, kept: 0 } }),
    );
    await runFrames(2);
    expect(socket.sent).toEqual([]);
    open(socket);
    await runFrames(2);
    const types = parsed(socket).flatMap((m) => (m.messages ?? [m]).map((x) => x.type));
    expect(types).toContain("hmr");
  });

  it("marks the element a highlight from Studio names", () => {
    document.body.innerHTML = '<p data-fast-src="routes/index.tsx:9">hi</p>';
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    const socket = sockets[0] as FakeSocket;
    open(socket);
    socket.onmessage?.({
      data: JSON.stringify({ type: "highlight", target: { src: "routes/index.tsx:9" } }),
    });
    expect((document.querySelector("p") as HTMLElement).style.outline).not.toBe("");
    socket.onmessage?.({ data: "not json" });
  });
});

// ---------------------------------------------------------------------------
// Task 3: the in-page tap the mini studio reads
// ---------------------------------------------------------------------------

describe("startReactivityBridge(): the in-page tap", () => {
  it("hands each frame's live messages to the page, without the graph diffs", async () => {
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    const seen: string[] = [];
    const unsubscribe = subscribeLocal((message) => seen.push(message.type));
    const count = state(0);
    count.value = 1;
    window.dispatchEvent(
      new CustomEvent("fast:hmr", { detail: { modules: ["a.tsx"], swapped: 1, kept: 0 } }),
    );
    await runFrames(2);
    // The socket never opened: the page still hears it.
    expect(seen).toEqual(["hmr"]);
    unsubscribe();
  });

  it("replays what came before a late subscriber, and serves the graph", async () => {
    stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
      scheduleFrame: (cb) => frames.push(cb),
    });
    __fastDevName("count", "routes/index.tsx#Home");
    const count = state(3);
    window.dispatchEvent(
      new CustomEvent("fast:hmr", { detail: { modules: ["a.tsx"], swapped: 1, kept: 1 } }),
    );
    await runFrames(2);
    const seen: string[] = [];
    subscribeLocal((message) => seen.push(message.type));
    expect(seen).toEqual(["hmr"]);
    const node = localGraph()?.nodes.find((n) => n.name === "count");
    expect(node?.component).toBe("routes/index.tsx#Home");
    expect(node?.value).toBe(count.value);
  });

  it("notes a failed server call at once, before the caller sees it", async () => {
    const native = globalThis.fetch;
    globalThis.fetch = (async () =>
      Response.json({ ok: false, error: "boom" }, { status: 500 })) as unknown as typeof fetch;
    try {
      stop = startReactivityBridge("ws://localhost/__studio/reactivity", {
        scheduleFrame: (cb) => frames.push(cb),
      });
      await fetch("/__fast/rpc", { method: "POST", body: JSON.stringify({ id: "x", args: [] }) });
      const handedBack: unknown[] = [];
      // The rpc client throws the body's error: that rejection is the call's.
      expect(claimServerRejection(new Error("boom"), (r) => handedBack.push(r))).toBe(true);
      // Taken once: the next rejection is not this call's.
      expect(claimServerRejection(new Error("boom"), (r) => handedBack.push(r))).toBe(false);
      await Bun.sleep(5);
      expect(handedBack).toEqual([]);
    } finally {
      stop?.();
      stop = null;
      globalThis.fetch = native;
    }
  });
});
