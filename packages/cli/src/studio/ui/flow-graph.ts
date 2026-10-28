// The Flows panel's drawing (PRD-151 FR1): states left to right in the order the
// flow declares them, moves as arcs, forward above the boxes and backward below.
// Pure geometry, no browser globals, so it is unit-tested.

export interface GraphEventJson {
  readonly name: string;
  readonly kind: "target" | "handler" | "ignore";
  readonly target: string | null;
  readonly from: "page" | "server";
}

export interface GraphTimerJson {
  readonly after: string;
  readonly ms: number;
  readonly target: { readonly state: string } | { readonly effect: string };
}

export interface GraphStateJson {
  readonly name: string;
  readonly title: string;
  readonly initial: boolean;
  readonly final: boolean;
  readonly builtIn: boolean;
  readonly events: readonly GraphEventJson[];
  readonly timers: readonly GraphTimerJson[];
}

export interface GraphEdgeJson {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly kind: "event" | "timer" | "any";
}

/** describeFlow()'s result as JSON; re-declared because server modules never load here. */
export interface FlowGraphJson {
  readonly name: string;
  readonly initial: string;
  readonly states: readonly GraphStateJson[];
  readonly events: readonly GraphEventJson[];
  readonly edges: readonly GraphEdgeJson[];
}

export interface GraphBox {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly initial: boolean;
  readonly final: boolean;
  readonly builtIn: boolean;
  readonly count: number;
  /** What has no arc: events a handler decides, effect-only timers. */
  readonly lines: readonly string[];
}

export interface GraphArc {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly d: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly above: boolean;
  readonly dashed: boolean;
}

export interface GraphLayout {
  readonly width: number;
  readonly height: number;
  readonly boxes: readonly GraphBox[];
  readonly arcs: readonly GraphArc[];
  /** Flow-wide events, accepted in every state: listed once rather than drawn n times. */
  readonly anyState: readonly string[];
}

const PAD = 24;
const BOX_W = 196;
const GAP = 76;
const HEAD_H = 34;
const LINE_H = 18;
const BOX_MIN_H = 52;
const ARC_BASE = 34;
const ARC_PER_SPAN = 22;
const ARC_PER_TWIN = 20;
const LABEL_ROOM = 22;
const PORT = 26;

function boxLines(state: GraphStateJson): string[] {
  const lines: string[] = [];
  for (const event of state.events) {
    if (Object.is(event.kind, "handler")) lines.push(`${event.name}: decided in code`);
  }
  for (const timer of state.timers) {
    if ("effect" in timer.target) lines.push(`after ${timer.after}: ${timer.target.effect}()`);
  }
  return lines;
}

function anyStateLine(event: GraphEventJson): string {
  if (event.target !== null) return `${event.name} -> ${event.target}`;
  return Object.is(event.kind, "handler") ? `${event.name}: decided in code` : event.name;
}

interface PlannedArc {
  readonly edge: GraphEdgeJson;
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly above: boolean;
  readonly rise: number;
}

/** Lays out one flow's graph; `counts` is live runs per state. */
export function layoutFlowGraph(
  graph: FlowGraphJson,
  counts: Readonly<Record<string, number>>,
): GraphLayout {
  const index = new Map(graph.states.map((state, i) => [state.name, i]));
  const lines = graph.states.map(boxLines);
  const boxH = Math.max(
    BOX_MIN_H,
    HEAD_H + Math.max(0, ...lines.map((l) => l.length)) * LINE_H + 8,
  );

  // Arcs between the same two states, on the same side, each rise a step higher.
  const twins = new Map<string, number>();
  const planned: PlannedArc[] = [];
  for (const edge of graph.edges) {
    if (Object.is(edge.kind, "any")) continue;
    const fromIndex = index.get(edge.from);
    const toIndex = index.get(edge.to);
    if (fromIndex === undefined || toIndex === undefined) continue;
    const above = toIndex >= fromIndex;
    const pair = `${Math.min(fromIndex, toIndex)}:${Math.max(fromIndex, toIndex)}:${above}`;
    const twin = twins.get(pair) ?? 0;
    twins.set(pair, twin + 1);
    const span = Math.max(1, Math.abs(toIndex - fromIndex));
    const rise = ARC_BASE + ARC_PER_SPAN * (span - 1) + ARC_PER_TWIN * twin;
    planned.push({ edge, fromIndex, toIndex, above, rise });
  }

  const aboveRoom = Math.max(0, ...planned.filter((a) => a.above).map((a) => a.rise));
  const belowRoom = Math.max(0, ...planned.filter((a) => !a.above).map((a) => a.rise));
  const top = PAD + (aboveRoom > 0 ? aboveRoom + LABEL_ROOM : 0);
  const bottom = top + boxH;

  const boxes = graph.states.map((state, i): GraphBox => ({
    name: state.name,
    x: PAD + i * (BOX_W + GAP),
    y: top,
    w: BOX_W,
    h: boxH,
    initial: state.initial,
    final: state.final,
    builtIn: state.builtIn,
    count: counts[state.name] ?? 0,
    lines: lines[i] ?? [],
  }));

  const arcs = planned.map((arc): GraphArc => {
    const fromBox = boxes[arc.fromIndex] as GraphBox;
    const toBox = boxes[arc.toIndex] as GraphBox;
    const fromCenter = fromBox.x + BOX_W / 2;
    const toCenter = toBox.x + BOX_W / 2;
    // Leave from the right of centre and arrive left of it, so in and out never overlap.
    const self = arc.fromIndex === arc.toIndex;
    const x1 = self ? fromCenter + PORT * 1.5 : fromCenter + (arc.above ? PORT : -PORT);
    const x2 = self ? fromCenter + PORT * 3.5 : toCenter + (arc.above ? -PORT : PORT);
    const y = arc.above ? top : bottom;
    const apex = arc.above ? y - arc.rise : y + arc.rise;
    // A cubic whose control points sit 4/3 of the rise out peaks at the rise.
    const control = arc.above ? y - (arc.rise * 4) / 3 : y + (arc.rise * 4) / 3;
    return {
      from: arc.edge.from,
      to: arc.edge.to,
      label: arc.edge.label,
      d: `M ${x1} ${y} C ${x1} ${control} ${x2} ${control} ${x2} ${y}`,
      labelX: (x1 + x2) / 2,
      labelY: arc.above ? apex - 6 : apex + 14,
      above: arc.above,
      dashed: Object.is(arc.edge.kind, "timer"),
    };
  });

  const count = graph.states.length;
  return {
    width: PAD * 2 + count * BOX_W + Math.max(0, count - 1) * GAP,
    height: bottom + (belowRoom > 0 ? belowRoom + LABEL_ROOM : 0) + PAD,
    boxes,
    arcs,
    anyState: graph.events.filter((e) => !Object.is(e.kind, "ignore")).map(anyStateLine),
  };
}
