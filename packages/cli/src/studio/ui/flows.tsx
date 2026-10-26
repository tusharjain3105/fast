// Flows (PRD-151): each flow drawn from its definition, with the live runs in each
// state. Offered only when the app has flows.

import { compute, For, state } from "@fast/core";

import {
  type FlowGraphJson,
  type GraphArc,
  type GraphBox,
  type GraphLayout,
  layoutFlowGraph,
} from "./flow-graph";
import { activeView, getJson, view } from "./shared";

interface FlowOverview {
  name: string;
  graph: FlowGraphJson | null;
  counts: Record<string, number>;
  live: number;
}

const POLL_MS = 3000;

const overview = state<FlowOverview[] | null>(null);
const pickedFlow = state<string | null>(null);
const pickedState = state<string | null>(null);

async function loadOverview(): Promise<void> {
  try {
    overview.value = (await getJson<{ flows: FlowOverview[] }>("/api/flows")).flows;
  } catch {
    // The runner restarted or the panel went away; the next poll tries again.
  }
}

setInterval(() => {
  if (activeView.value === "flows") void loadOverview();
}, POLL_MS);

const currentFlow = compute((): FlowOverview | null => {
  const flows = overview.value ?? [];
  return flows.find((f) => f.name === pickedFlow.value) ?? flows[0] ?? null;
});

// ---------------------------------------------------------------------------
// The graph, drawn as SVG: a layout is geometry, so it is built imperatively.
// ---------------------------------------------------------------------------
const SVG_NS = "http://www.w3.org/2000/svg";

function svg(tag: string, attrs: Record<string, string | number>, children: Node[] = []): Element {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  for (const child of children) el.appendChild(child);
  return el;
}

function svgText(x: number, y: number, text: string, className: string): Element {
  const el = svg("text", { x, y, class: className });
  el.textContent = text;
  return el;
}

const LINE_CHARS = 28;

function clip(text: string): string {
  return text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS - 1)}…` : text;
}

function drawBox(box: GraphBox, selected: boolean, pick: (name: string) => void): Element {
  const kind = box.builtIn ? " built-in" : box.final ? " final" : "";
  const group = svg("g", {
    class: `fg-state${kind}${selected ? " selected" : ""}`,
    role: "button",
    tabindex: 0,
    "aria-label": `${box.name}, ${box.count} live run${box.count === 1 ? "" : "s"}`,
    "aria-pressed": selected ? "true" : "false",
    "data-state": box.name,
  });
  group.appendChild(svg("rect", { x: box.x, y: box.y, width: box.w, height: box.h, rx: 12 }));
  if (box.final) {
    group.appendChild(
      svg("rect", {
        x: box.x + 4,
        y: box.y + 4,
        width: box.w - 8,
        height: box.h - 8,
        rx: 9,
        class: "fg-inner",
      }),
    );
  }
  group.appendChild(svgText(box.x + 14, box.y + 22, clip(box.name), "fg-name"));
  const countText = String(box.count);
  const pillW = 14 + countText.length * 7;
  group.appendChild(
    svg("rect", {
      x: box.x + box.w - pillW - 10,
      y: box.y + 9,
      width: pillW,
      height: 18,
      rx: 9,
      class: box.count > 0 ? "fg-count live" : "fg-count",
    }),
  );
  group.appendChild(
    svgText(box.x + box.w - 10 - pillW / 2, box.y + 22, countText, "fg-count-text"),
  );
  box.lines.forEach((line, i) => {
    group.appendChild(svgText(box.x + 14, box.y + 46 + i * 18, clip(line), "fg-line"));
  });
  if (box.initial) {
    // The way in: a dot and a stub arrow into the initial state's left edge.
    const midY = box.y + box.h / 2;
    group.appendChild(svg("circle", { cx: box.x - 30, cy: midY, r: 5, class: "fg-start" }));
    group.appendChild(
      svg("path", {
        d: `M ${box.x - 25} ${midY} L ${box.x - 3} ${midY}`,
        class: "fg-arc",
        "marker-end": "url(#fg-arrow)",
      }),
    );
  }
  group.addEventListener("click", () => pick(box.name));
  group.addEventListener("keydown", (e) => {
    const key = (e as KeyboardEvent).key;
    if (key === "Enter" || key === " ") {
      e.preventDefault();
      pick(box.name);
    }
  });
  return group;
}

function drawArc(arc: GraphArc): Element[] {
  return [
    svg("path", {
      d: arc.d,
      class: arc.dashed ? "fg-arc timer" : "fg-arc",
      "marker-end": "url(#fg-arrow)",
    }),
    svgText(arc.labelX, arc.labelY, arc.label, arc.dashed ? "fg-label timer" : "fg-label"),
  ];
}

function drawGraph(layout: GraphLayout, selected: string | null): Node {
  const arrow = svg(
    "marker",
    {
      id: "fg-arrow",
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: "auto-start-reverse",
    },
    [svg("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "fg-arrowhead" })],
  );
  const pick = (name: string): void => {
    pickedState.value = pickedState.value === name ? null : name;
  };
  // A little room on the left for the initial state's way in.
  const shift = 30;
  return svg(
    "svg",
    {
      width: layout.width + shift,
      height: layout.height,
      viewBox: `${-shift} 0 ${layout.width + shift} ${layout.height}`,
      role: "group",
      "aria-label": "Flow graph",
      class: "fg",
    },
    [
      svg("defs", {}, [arrow]),
      ...layout.arcs.flatMap(drawArc),
      ...layout.boxes.map((box) => drawBox(box, box.name === selected, pick)),
    ],
  ) as unknown as Node;
}

function FlowGraph({ flow }: { flow: FlowOverview }): Node {
  if (flow.graph === null) {
    return (
      <div className="empty">
        <strong>No definition loaded</strong>
        The store has runs of this flow, but no flow file defines it now.
      </div>
    ) as Node;
  }
  const graph = flow.graph;
  return (
    <div className="section">
      <div className="graph-wrap fg-wrap">
        {view(
          () => [overview.value, pickedState.value] as const,
          ([flows, selected]) => {
            const fresh = (flows ?? []).find((f) => f.name === flow.name) ?? flow;
            return drawGraph(layoutFlowGraph(graph, fresh.counts), selected);
          },
        )}
      </div>
      <div className="legend">
        <span>
          <span className="swatch fg-swatch-event" /> event
        </span>
        <span>
          <span className="swatch fg-swatch-timer" /> timer (dashed)
        </span>
        <span className="muted">
          Moves a handler decides are written in the state. Click a state for its runs.
        </span>
      </div>
      {graph.events.length === 0
        ? null
        : ((
            <div className="legend-chips">
              <span className="eyebrow">Any state</span>
              {layoutFlowGraph(graph, {}).anyState.map(
                (line) => (<span className="chip">{line}</span>) as Node,
              )}
            </div>
          ) as Node)}
    </div>
  ) as Node;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
function FlowList(): Node {
  return (
    <aside className="rail" aria-label="Flows">
      <span className="eyebrow">Flows</span>
      <div className="rail-list">
        <For each={compute(() => overview.value ?? [])}>
          {(f: FlowOverview) =>
            (
              <button
                type="button"
                key={f.name}
                className="list-item flow-item"
                aria-pressed={compute(() => Boolean(currentFlow.value?.name === f.name))}
                onClick={() => {
                  pickedFlow.value = f.name;
                  pickedState.value = null;
                }}
              >
                <span className="trunc">{f.name}</span>
                <span className="meta">
                  {compute(() => {
                    const live =
                      (overview.value ?? []).find((o) => o.name === f.name)?.live ?? f.live;
                    return `${live} live`;
                  })}
                </span>
              </button>
            ) as Node
          }
        </For>
      </div>
    </aside>
  ) as Node;
}

export function FlowsView(): Node {
  void loadOverview();
  return (
    <div className="layout">
      <FlowList />
      <main className="content" aria-label="Flows">
        {view(
          () => currentFlow.value?.name ?? null,
          (name) => {
            const flow = currentFlow.value;
            if (name === null || flow === null) {
              return (
                <div className="empty">
                  <strong>
                    {compute(() => (overview.value === null ? "Loading flows…" : "No flows"))}
                  </strong>
                  Flow files under flows/ show here once the dev server loads them.
                </div>
              ) as Node;
            }
            return [
              (
                <div className="head">
                  <div className="head-text">
                    <h1 className="title mono">{name}</h1>
                    <p className="subtitle">
                      {compute(() => {
                        const live = (overview.value ?? []).find((o) => o.name === name)?.live ?? 0;
                        return `${live} live run${live === 1 ? "" : "s"}, drawn from the definition`;
                      })}
                    </p>
                  </div>
                </div>
              ) as Node,
              (<FlowGraph flow={flow} />) as Node,
            ];
          },
        )}
      </main>
    </div>
  ) as Node;
}
