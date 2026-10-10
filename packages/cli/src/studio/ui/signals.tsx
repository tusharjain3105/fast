// Signals: the app's live dependency graph, drawn on a canvas (a graph is
// imperative to lay out). Kept from Studio 1 and restyled until the Live canvas
// replaces it.

import { compute, h, Show, state } from "@fast/core";
import { live } from "@fast/core/client";

import { mountPath, theme, token } from "./shared";

interface GraphNode {
  id: string;
  type: "state" | "store" | "compute" | "query";
  name?: string;
  value: unknown;
}
interface GraphEdge {
  from: string;
  to: string;
}
type GraphDiff =
  | { kind: "add"; node: GraphNode }
  | { kind: "remove"; id: string }
  | { kind: "change"; id: string; value: unknown }
  | { kind: "edges"; consumerId: string; producerIds: string[] };

const TYPE_COLUMN: Record<GraphNode["type"], number> = { state: 0, store: 1, compute: 2, query: 3 };
// Browser-side work is orange, data from the server blue, derived values green.
const TYPE_TOKEN: Record<GraphNode["type"], string> = {
  state: "sig",
  store: "sig-ink",
  compute: "ok",
  query: "srv",
};
const LEGEND: { type: GraphNode["type"]; tone: string }[] = [
  { type: "state", tone: "tone-sig" },
  { type: "store", tone: "tone-sig" },
  { type: "compute", tone: "tone-ok" },
  { type: "query", tone: "tone-srv" },
];
const COL_W = 230;
const ROW_H = 60;
const NODE_W = 180;
const NODE_H = 44;

const nodeCount = state(0);

export function SignalsView(): Node {
  let nodes: GraphNode[] = [];
  let edges: GraphEdge[] = [];
  const pos = new Map<string, { x: number; y: number }>();
  let selected: string | null = null;
  let cycleIds = new Set<string>();

  const canvas = h("canvas", {
    "aria-label": "Signal dependency graph",
    role: "img",
  }) as unknown as HTMLCanvasElement;

  function layout(): void {
    pos.clear();
    const perColumn = new Map<number, number>();
    const sorted = nodes.slice().sort((a, b) => {
      const c = TYPE_COLUMN[a.type] - TYPE_COLUMN[b.type];
      return c !== 0 ? c : (a.name ?? a.id).localeCompare(b.name ?? b.id);
    });
    for (const n of sorted) {
      const col = TYPE_COLUMN[n.type];
      const row = perColumn.get(col) ?? 0;
      perColumn.set(col, row + 1);
      pos.set(n.id, { x: col * COL_W + 24, y: row * ROW_H + 24 });
    }
    const maxRows = Math.max(1, ...Array.from(perColumn.values()));
    const dpr = window.devicePixelRatio || 1;
    const w = 4 * COL_W + 24;
    const height = maxRows * ROW_H + 40;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${height}px`;
    canvas.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function detectCycles(): Set<string> {
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const list = adj.get(e.to) ?? [];
      list.push(e.from);
      adj.set(e.to, list);
    }
    const inCycle = new Set<string>();
    const st = new Map<string, number>();
    const stack: string[] = [];
    function visit(id: string): void {
      const s = st.get(id);
      if (s === 1) return;
      if (s === 0) {
        const i = stack.indexOf(id);
        if (i !== -1) for (const x of stack.slice(i)) inCycle.add(x);
        return;
      }
      st.set(id, 0);
      stack.push(id);
      for (const p of adj.get(id) ?? []) visit(p);
      stack.pop();
      st.set(id, 1);
    }
    for (const n of nodes) if (!st.has(n.id)) visit(n.id);
    return inCycle;
  }

  function neighborsOf(id: string): Set<string> {
    const set = new Set<string>([id]);
    for (const e of edges) {
      if (e.from === id) set.add(e.to);
      if (e.to === id) set.add(e.from);
    }
    return set;
  }

  let drawScheduled = false;
  function scheduleDraw(): void {
    if (drawScheduled) return;
    drawScheduled = true;
    requestAnimationFrame(() => {
      drawScheduled = false;
      draw();
    });
  }

  function draw(): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    const active = selected ? neighborsOf(selected) : null;
    const colors = {
      panel: token("panel"),
      line: token("line"),
      muted: token("muted"),
      ink: token("ink"),
      err: token("err"),
    };

    for (const e of edges) {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) continue;
      const dim = active && !(active.has(e.from) && active.has(e.to));
      ctx.strokeStyle = dim ? colors.line : colors.muted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x + NODE_W, a.y + NODE_H / 2);
      const mid = (a.x + NODE_W + b.x) / 2;
      ctx.bezierCurveTo(mid, a.y + NODE_H / 2, mid, b.y + NODE_H / 2, b.x, b.y + NODE_H / 2);
      ctx.stroke();
    }

    for (const n of nodes) {
      const p = pos.get(n.id);
      if (!p) continue;
      const dim = active && !active.has(n.id);
      const isCycle = cycleIds.has(n.id);
      const accent = token(TYPE_TOKEN[n.type]);
      ctx.globalAlpha = dim ? 0.35 : 1;
      ctx.fillStyle = colors.panel;
      ctx.strokeStyle = isCycle ? colors.err : n.id === selected ? accent : colors.line;
      ctx.lineWidth = n.id === selected || isCycle ? 2 : 1;
      roundRect(ctx, p.x, p.y, NODE_W, NODE_H, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      roundRect(ctx, p.x + 10, p.y + 9, 6, 6, 3);
      ctx.fill();
      ctx.font = '500 10px "Geist Mono", ui-monospace, monospace';
      ctx.fillText(n.type, p.x + 22, p.y + 15);
      ctx.fillStyle = colors.ink;
      ctx.font = "600 12px Geist, ui-sans-serif, system-ui, sans-serif";
      ctx.fillText(truncate(n.name ?? n.id, 22), p.x + 10, p.y + 29);
      ctx.fillStyle = colors.muted;
      ctx.font = '11px "Geist Mono", ui-monospace, monospace';
      ctx.fillText(truncate(formatValue(n.value), 24), p.x + 10, p.y + 40);
      ctx.globalAlpha = 1;
    }
  }

  function hitTest(cx: number, cy: number): string | null {
    for (const n of nodes) {
      const p = pos.get(n.id);
      if (p && cx >= p.x && cx <= p.x + NODE_W && cy >= p.y && cy <= p.y + NODE_H) return n.id;
    }
    return null;
  }

  canvas.addEventListener("click", (ev: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const id = hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
    selected = id === selected ? null : id;
    scheduleDraw();
  });

  function applyDiffs(diffs: GraphDiff[]): void {
    let structural = false;
    for (const d of diffs) {
      if (d.kind === "add") {
        const i = nodes.findIndex((n) => n.id === d.node.id);
        if (i === -1) nodes.push(d.node);
        else nodes[i] = d.node;
        structural = true;
      } else if (d.kind === "remove") {
        nodes = nodes.filter((n) => n.id !== d.id);
        edges = edges.filter((e) => e.from !== d.id && e.to !== d.id);
        structural = true;
      } else if (d.kind === "change") {
        const n = nodes.find((x) => x.id === d.id);
        if (n) n.value = d.value;
      } else {
        edges = edges.filter((e) => e.to !== d.consumerId);
        for (const from of d.producerIds) edges.push({ from, to: d.consumerId });
        structural = true;
      }
    }
    if (structural) {
      cycleIds = detectCycles();
      layout();
      nodeCount.value = nodes.length;
    }
    scheduleDraw();
  }

  fetch(`${mountPath}/api/reactivity`)
    .then((r) => r.json())
    .then((snap: { nodes?: GraphNode[]; edges?: GraphEdge[] }) => {
      nodes = snap.nodes ?? [];
      edges = snap.edges ?? [];
      cycleIds = detectCycles();
      layout();
      nodeCount.value = nodes.length;
      scheduleDraw();
    })
    .catch(() => undefined);
  live(`${mountPath}/reactivity-events`).on("message", (diffs) => applyDiffs(diffs as GraphDiff[]));
  theme.subscribe(() => scheduleDraw());

  return (
    <div className="layout">
      <main className="content" aria-label="Signals">
        <div className="head">
          <div className="head-text">
            <h1 className="title">Signals</h1>
            <p className="subtitle">
              Every state, store, compute and query in the open app tab, and what reads what. Click
              a node to light up its neighbours.
            </p>
          </div>
          <div className="legend-chips">
            <span className="muted">{compute(() => `${nodeCount.value} nodes`)}</span>
            {LEGEND.map((l) => (<span className={`chip ${l.tone}`}>{l.type}</span>) as Node)}
            <span className="chip tone-err">cycle</span>
          </div>
        </div>
        <Show
          when={compute(() => nodeCount.value > 0)}
          fallback={
            <div className="empty">
              <strong>Waiting for an app page</strong>
              Open your app in another tab. Its signal graph streams here as it runs.
            </div>
          }
        >
          <div className="graph-wrap">{canvas}</div>
        </Show>
      </main>
    </div>
  ) as Node;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  hgt: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + hgt, r);
  ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function formatValue(v: unknown): string {
  if (typeof v === "string") return `"${v}"`;
  if (v === null) return "null";
  if (typeof v === "object") return Array.isArray(v) ? `[${v.length}]` : "{…}";
  return String(v);
}
