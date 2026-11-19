import { describe, expect, it } from "bun:test";

import type { ActionMessage, LiveMessage } from "../../core/src/devtools/live";
import { CONNECTED_TABS_MAX, createLiveHub, type LiveEvent } from "../src/studio/live";

function action(id: number): ActionMessage {
  return {
    type: "action",
    id,
    at: 1_700_000_000_000 + id,
    ms: 4,
    event: { type: "click", tag: "button", src: "routes/index.tsx:4", component: null },
    calls: [{ kind: "rpc", name: "a#b", at: 1, ms: 2, status: 200, trace: `t${id}` }],
    writes: [{ id: "state#1", name: "count", component: null, old: id - 1, new: id, at: 3 }],
    patches: { count: 1, nodes: [{ src: "routes/index.tsx:5", component: null, at: 3 }] },
  };
}

function sink(): { sent: unknown[]; send: (data: string) => void } {
  const sent: unknown[] = [];
  return { sent, send: (data) => sent.push(JSON.parse(data)) };
}

// ---------------------------------------------------------------------------
// PRD-85 Task 2: the live hub behind /__studio/api/live
// ---------------------------------------------------------------------------

describe("createLiveHub(): tabs", () => {
  it("gives each connection a tab id, keeping a well-formed one the tab asked for", () => {
    const hub = createLiveHub();
    const a = hub.connect("tab-abc123", sink().send);
    const b = hub.connect(null, sink().send);
    const c = hub.connect("bad id!", sink().send);
    expect(a).toBe("tab-abc123");
    expect(b).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(c).not.toBe("bad id!");
    expect(new Set([a, b, c]).size).toBe(3);
    expect(hub.live().connected).toBe(3);
  });

  it("a second live connection asking for a taken id (a duplicated tab) gets its own", () => {
    const hub = createLiveHub();
    const first = hub.connect("tab-same1", sink().send);
    const second = hub.connect("tab-same1", sink().send);
    expect(second).not.toBe(first);
  });

  it("tells the tab its id once connected", () => {
    const hub = createLiveHub();
    const socket = sink();
    const id = hub.connect(null, socket.send);
    expect(socket.sent).toEqual([{ type: "hello", tab: id }]);
  });

  it("keeps a closed tab's data, marked disconnected, and takes it back on reconnect", () => {
    const hub = createLiveHub();
    const id = hub.connect("tab-keep01", sink().send);
    hub.ingest(id, action(1));
    hub.disconnect(id);
    expect(hub.live()).toMatchObject({ connected: 0, tabs: [{ id, connected: false }] });
    expect(hub.connect(id, sink().send)).toBe(id);
    expect(hub.live().tabs[0]?.actions).toHaveLength(1);
  });
});

describe("createLiveHub(): tab cap", () => {
  it("past the cap, closes the oldest connected tab, and keeps what it sent", () => {
    const hub = createLiveHub();
    const closed: string[] = [];
    const ids: string[] = [];
    for (let i = 0; i < CONNECTED_TABS_MAX + 2; i++) {
      const id = hub.connect(`tab-cap${String(i).padStart(3, "0")}`, sink().send, () =>
        closed.push(id),
      );
      ids.push(id);
      if (i === 0) hub.ingest(id, action(1));
    }
    expect(closed).toEqual([ids[0], ids[1]]);
    const live = hub.live();
    expect(live.connected).toBe(CONNECTED_TABS_MAX);
    expect(live.tabs.find((t) => t.id === ids[0])).toMatchObject({ connected: false });
    expect(live.tabs.find((t) => t.id === ids[0])?.actions).toHaveLength(1);
    expect(hub.command({ type: "highlight", target: null })).toBe(CONNECTED_TABS_MAX);
  });

  it("forgets the oldest closed tabs once too many are known", () => {
    const hub = createLiveHub();
    for (let i = 0; i < 100; i++) hub.disconnect(hub.connect(null, sink().send));
    expect(hub.live().tabs.length).toBeLessThanOrEqual(CONNECTED_TABS_MAX * 2);
  });
});

describe("createLiveHub(): messages", () => {
  it("files page, action, hmr and error under their tab", () => {
    const hub = createLiveHub();
    const id = hub.connect(null, sink().send);
    const page: LiveMessage = {
      type: "page",
      at: 1,
      path: "/todos/1",
      route: "/todos/:id",
      mode: "ssr",
      trace: "t0",
      timings: { firstPaint: 20, hydrate: 3, jsBytes: 1024 },
      mismatches: [],
    };
    hub.ingest(id, page);
    hub.ingest(id, action(1));
    hub.ingest(id, { type: "hmr", at: 2, modules: ["routes/index.tsx"], swapped: 1, kept: 2 });
    hub.ingest(id, {
      type: "error",
      at: 3,
      kind: "rpc",
      name: "a#b",
      status: 500,
      trace: "t9",
      message: "boom",
    });
    const [tab] = hub.live().tabs;
    expect(tab?.page).toEqual(page);
    // A client navigation's page replaces the document's.
    hub.ingest(id, { ...page, path: "/about", route: "/about", trace: "t-nav" });
    expect(hub.live().tabs[0]?.page).toMatchObject({ path: "/about", trace: "t-nav" });
    expect(tab?.actions.map((a) => a.id)).toEqual([1]);
    expect(tab?.hmr[0]).toMatchObject({ kept: 2 });
    expect(tab?.errors[0]).toMatchObject({ status: 500, trace: "t9" });
  });

  it("keeps the last 200 actions per tab", () => {
    const hub = createLiveHub();
    const one = hub.connect(null, sink().send);
    const two = hub.connect(null, sink().send);
    for (let i = 1; i <= 250; i++) hub.ingest(one, action(i));
    hub.ingest(two, action(1));
    const tabs = hub.live().tabs;
    const first = tabs.find((t) => t.id === one);
    expect(first?.actions).toHaveLength(200);
    expect(first?.actions[0]?.id).toBe(51);
    expect(first?.actions.at(-1)?.id).toBe(250);
    expect(tabs.find((t) => t.id === two)?.actions).toHaveLength(1);
  });

  it("drops a message of an unknown type or the wrong shape", () => {
    const hub = createLiveHub();
    const id = hub.connect(null, sink().send);
    expect(hub.ingest(id, { type: "nope" })).toBe(false);
    expect(hub.ingest(id, { type: "action", id: "x" })).toBe(false);
    expect(hub.ingest("no-such-tab", action(1))).toBe(false);
    expect(hub.live().tabs[0]?.actions).toEqual([]);
  });

  it("streams every message, and connects and disconnects, to subscribers", () => {
    const hub = createLiveHub();
    const events: LiveEvent[] = [];
    const unsubscribe = hub.subscribe((event) => events.push(event));
    const id = hub.connect(null, sink().send);
    hub.ingest(id, action(7));
    hub.disconnect(id);
    unsubscribe();
    hub.ingest(id, action(8));
    expect(events.map((e) => e.type)).toEqual(["connect", "message", "disconnect"]);
    expect(events[1]).toMatchObject({ type: "message", tab: id, message: { id: 7 } });
  });
});

describe("createLiveHub(): highlight and select", () => {
  it("sends a command to one tab, or to every connected tab", () => {
    const hub = createLiveHub();
    const a = sink();
    const b = sink();
    const idA = hub.connect(null, a.send);
    hub.connect(null, b.send);
    const target = { src: "routes/index.tsx:5" };
    expect(hub.command({ type: "highlight", target, tab: idA })).toBe(1);
    expect(hub.command({ type: "select", target: { component: "routes/index.tsx#Home" } })).toBe(2);
    expect(a.sent.slice(1)).toEqual([
      { type: "highlight", target },
      { type: "select", target: { component: "routes/index.tsx#Home" } },
    ]);
    expect(b.sent.slice(1)).toEqual([
      { type: "select", target: { component: "routes/index.tsx#Home" } },
    ]);
  });

  it("refuses a malformed command", () => {
    const hub = createLiveHub();
    hub.connect(null, sink().send);
    expect(hub.command({ type: "highlight", target: { src: 5 } })).toBeNull();
    expect(hub.command({ type: "delete", target: null })).toBeNull();
  });
});
