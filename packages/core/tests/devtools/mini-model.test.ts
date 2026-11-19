// PRD-85 FR3: what the mini studio shows, worked out from the bridge's messages and traces.

import { describe, expect, it } from "bun:test";

import type { ActionMessage } from "../../src/devtools/live";
import {
  actionBar,
  actionSpan,
  actionTitle,
  chainRows,
  componentName,
  nearestCorner,
  pageIsDark,
  parseMismatch,
  parseSource,
  signalsOf,
  type TraceLite,
} from "../../src/devtools/mini/model";

const ACTION: ActionMessage = {
  type: "action",
  id: 1,
  at: 1,
  ms: 40,
  event: {
    type: "click",
    tag: "button",
    src: "routes/mini/index.tsx:20",
    component: "routes/mini/index.tsx#Mini",
  },
  calls: [{ kind: "rpc", name: "a1b2c3", at: 4, ms: 30, status: 200, trace: "t-1" }],
  writes: [
    {
      id: "state#1",
      name: "visits",
      component: "routes/mini/index.tsx#Mini",
      old: 0,
      new: 1,
      at: 35,
    },
  ],
  patches: {
    count: 2,
    nodes: [{ src: "routes/mini/index.tsx:18", component: null, at: 36 }],
  },
};

const TRACE: TraceLite = {
  id: "t-1",
  status: 200,
  durationMs: 12,
  attrs: { fn: "server/trace.server.ts#addVisit" },
  spans: [
    { kind: "rpc", name: "addVisit", startMs: 1, durationMs: 10, attrs: {} },
    {
      kind: "sql",
      name: "INSERT",
      startMs: 2,
      durationMs: 1,
      attrs: { sql: "INSERT INTO studio_visits (label) VALUES (?)" },
    },
  ],
};

// ---------------------------------------------------------------------------
// Task 3: after an interaction
// ---------------------------------------------------------------------------

describe("mini model: an action", () => {
  it("is named after its server function once the trace says it, else its event", () => {
    expect(actionTitle(ACTION, new Map())).toBe("click button");
    expect(actionTitle(ACTION, new Map([["t-1", TRACE]]))).toBe("addVisit");
  });

  it("splits its time into client, server and client, up to its last effect", () => {
    // The last effect is the patch at 36 ms; the bridge's 40 ms adds its quiet frames.
    expect(actionSpan(ACTION)).toBe(36);
    expect(actionBar(ACTION)).toEqual({ before: 4, server: 30, after: 2 });
    const bare: ActionMessage = {
      ...ACTION,
      calls: [],
      writes: [],
      patches: { count: 1, nodes: [] },
      ms: 5,
    };
    expect(actionBar(bare)).toEqual({ before: 5, server: 0, after: 0 });
  });

  it("lists the causal chain with offsets: event, rpc, sql, signal, dom", () => {
    const rows = chainRows(ACTION, new Map([["t-1", TRACE]]));
    expect(rows.map((row) => row.kind)).toEqual(["event", "rpc", "sql", "signal", "dom"]);
    expect(rows.map((row) => row.at)).toEqual([0, 4, 6, 35, 36]);
    expect(rows[1]?.label).toBe("addVisit");
    expect(rows[2]?.label).toContain("INSERT INTO studio_visits");
    expect(rows[3]?.label).toBe("visits");
    expect(rows[3]?.detail).toBe("0 → 1");
    expect(rows[4]?.label).toBe("2 patches");
  });

  it("shows the hashed id until the trace arrives", () => {
    const rows = chainRows(ACTION, new Map());
    expect(rows[1]?.label).toBe("a1b2c3");
    expect(rows.some((row) => row.kind === "sql")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: hydration mismatches, as the runtime prints them
// ---------------------------------------------------------------------------

describe("mini model: parseMismatch()", () => {
  it("reads a text mismatch with its marker", () => {
    expect(
      parseMismatch(
        '[fast] hydration mismatch (text 7): server "server" != client "browser" — patched',
      ),
    ).toEqual({ what: "text", marker: "7", loc: null, server: '"server"', browser: '"browser"' });
  });

  it("reads a control flow mismatch with its file:line", () => {
    const text =
      "[fast] hydration mismatch: Show at routes/a.tsx:12, when={open.value}\n" +
      "  server: the fallback, browser: its children; showing the browser's branch.";
    expect(parseMismatch(text)).toEqual({
      what: "Show",
      marker: null,
      loc: "routes/a.tsx:12",
      server: "the fallback",
      browser: "its children",
    });
  });

  it("keeps anything else as its message", () => {
    const parsed = parseMismatch(
      '[fast] hydration mismatch: expected element [data-fast-ev="3"] not found in server DOM',
    );
    expect(parsed.server).toBeNull();
    expect(parsed.what).toContain("expected element");
  });
});

// ---------------------------------------------------------------------------
// Task 3: small reads
// ---------------------------------------------------------------------------

describe("mini model: small reads", () => {
  it("splits a source tag into file and line", () => {
    expect(parseSource("routes/a.tsx:30")).toEqual({ file: "routes/a.tsx", line: 30 });
    expect(parseSource("routes/a.tsx")).toEqual({ file: "routes/a.tsx", line: 1 });
    expect(parseSource("routes/a.tsx:10:5")).toEqual({ file: "routes/a.tsx", line: 10 });
  });

  it("names a component by its id", () => {
    expect(componentName("routes/a.tsx#TodoItem")).toBe("TodoItem");
    expect(componentName(null)).toBe("element");
  });

  it("snaps a drop to the nearest corner", () => {
    expect(nearestCorner(10, 10, 1000, 800)).toBe("top-left");
    expect(nearestCorner(990, 790, 1000, 800)).toBe("bottom-right");
    expect(nearestCorner(900, 20, 1000, 800)).toBe("top-right");
    expect(nearestCorner(30, 700, 1000, 800)).toBe("bottom-left");
  });

  it("is dark only when the page is", () => {
    expect(pageIsDark("normal", "rgba(0, 0, 0, 0)", true)).toBe(false);
    expect(pageIsDark("dark", "rgba(0, 0, 0, 0)", false)).toBe(true);
    expect(pageIsDark("light dark", "rgba(0, 0, 0, 0)", true)).toBe(true);
    expect(pageIsDark("light dark", "rgba(0, 0, 0, 0)", false)).toBe(false);
    expect(pageIsDark("normal", "rgb(12, 14, 18)", false)).toBe(true);
    expect(pageIsDark("dark", "rgb(255, 255, 255)", false)).toBe(false);
  });

  it("finds the signals a component declares and the ones its computes read", () => {
    const snapshot = {
      nodes: [
        { id: "s1", type: "state" as const, name: "count", component: "a.tsx#A", value: 2 },
        { id: "s2", type: "state" as const, name: "other", component: "b.tsx#B", value: "x" },
        { id: "c1", type: "compute" as const, name: "double", component: "a.tsx#A", value: 4 },
        { id: "g1", type: "store" as const, name: "cart", value: { n: 1 } },
      ],
      edges: [
        { from: "s1", to: "c1" },
        { from: "g1", to: "c1" },
      ],
    };
    expect(signalsOf("a.tsx#A", snapshot).map((n) => n.name)).toEqual(["count", "double", "cart"]);
    expect(signalsOf("c.tsx#C", snapshot)).toEqual([]);
  });
});
