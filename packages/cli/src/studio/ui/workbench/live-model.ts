// PRD-85 task 4: what the Live view shows, worked out from the app frame's tree (instances from
// the dev tags, signals from the bridge in that page), the live hub's actions and the dev
// server's traces. No DOM here, so all of it is unit-tested.

import type { ActionMessage, LiveCall } from "../../../../../core/src/devtools/live";
import type { Trace } from "../types";
import type { Boundary, FrameSignal, FrameTree } from "./frame-message";

export interface RouteLike {
  kind: string;
  file: string;
  /** The default export's component id, when the route table knows its name. */
  component?: string | null;
}

export interface LiveNode {
  /** Stable across rebuilds: the path of component ids from the root. */
  key: string;
  kind: "layout" | "page" | "component";
  name: string;
  component: string | null;
  file: string | null;
  src: string | null;
  /** Instance roots folded into this node: For rows give one instance per row. */
  roots: number;
  runs: number;
  bound: number;
  boundary: Boundary | null;
  signals: FrameSignal[];
  children: LiveNode[];
}

export interface LiveRow extends LiveNode {
  depth: number;
}

/** The route file a tree row names: "todos/index.tsx". */
export function routeFileLabel(file: string | null): string {
  return file === null ? "" : shortFile(file);
}

function fileOf(component: string): string {
  return component.slice(0, component.lastIndexOf("#"));
}

function nameOf(component: string): string {
  return component.slice(component.lastIndexOf("#") + 1);
}

function dirOf(file: string): string {
  const at = file.lastIndexOf("/");
  return at === -1 ? "" : file.slice(0, at + 1);
}

/** A route file as the tree names it: relative to the routes folder. */
function shortFile(file: string): string {
  return file.replace(/^(src\/)?routes\//, "");
}

/** The `_layout.tsx` files around a page file, outermost first, as the router chains them. */
export function layoutsFor(pageFile: string, routes: readonly RouteLike[]): string[] {
  const pageDir = dirOf(pageFile);
  return routes
    .filter((route) => route.kind === "layout" && pageDir.startsWith(dirOf(route.file)))
    .map((route) => route.file)
    .sort((a, b) => a.length - b.length);
}

/** The signals a component declares, then those its computes read. */
function signalsOf(
  component: string,
  signals: readonly FrameSignal[],
  edges: FrameTree["edges"],
): FrameSignal[] {
  const byId = new Map(signals.map((signal) => [signal.id, signal]));
  const own = signals.filter((signal) => Object.is(signal.component, component));
  const seen = new Set(own.map((signal) => signal.id));
  const read: FrameSignal[] = [];
  for (const edge of edges) {
    if (!seen.has(edge.to) || seen.has(edge.from)) continue;
    const producer = byId.get(edge.from);
    if (producer === undefined) continue;
    seen.add(producer.id);
    read.push(producer);
  }
  return [...own, ...read];
}

/** Siblings of one component fold into one node: For rows, or a list of the same component. */
function collapse(nodes: LiveNode[]): LiveNode[] {
  const byComponent = new Map<string, LiveNode>();
  const out: LiveNode[] = [];
  for (const node of nodes) {
    const id = node.component ?? node.key;
    const known = byComponent.get(id);
    if (known === undefined) {
      byComponent.set(id, { ...node, children: [...node.children] });
      out.push(byComponent.get(id) as LiveNode);
      continue;
    }
    known.roots += node.roots;
    known.bound += node.bound;
    known.runs = Math.max(known.runs, node.runs);
    if (node.boundary === "hydrated") known.boundary = "hydrated";
    known.children.push(...node.children);
  }
  for (const node of out) node.children = collapse(node.children);
  return out;
}

function rekey(nodes: LiveNode[], parent: string): void {
  for (const node of nodes) {
    node.key = `${parent}>${node.component ?? node.key}`;
    rekey(node.children, node.key);
  }
}

function fileNode(kind: "layout" | "page", file: string, signals: FrameSignal[]): LiveNode {
  return {
    key: `${kind}:${file}`,
    kind,
    name: shortFile(file),
    component: null,
    file,
    src: `${file}:1`,
    roots: 1,
    runs: 1,
    bound: 0,
    boundary: null,
    signals,
    children: [],
  };
}

/**
 * The layouts, the page and the component instances of the shown route. Default-export
 * components carry no dev id, so a layout or page is placed from the route table, and holds
 * its file's components (and the signals of its file that no shown component claims).
 */
export function buildLiveTree(
  tree: FrameTree | null,
  pageFile: string | null,
  routes: readonly RouteLike[],
): LiveNode[] {
  if (tree === null) return [];
  const built: LiveNode[] = tree.instances.map((instance) => ({
    key: instance.component,
    kind: "component",
    name: nameOf(instance.component),
    component: instance.component,
    file: fileOf(instance.component),
    src: instance.src,
    roots: 1,
    runs: instance.runs,
    bound: instance.bound,
    boundary: instance.boundary,
    signals: signalsOf(instance.component, tree.signals, tree.edges),
    children: [],
  }));
  if (pageFile === null) {
    const top: LiveNode[] = [];
    tree.instances.forEach((instance, index) => {
      const node = built[index] as LiveNode;
      const parent = instance.parent === -1 ? undefined : built[instance.parent];
      if (parent === undefined) top.push(node);
      else parent.children.push(node);
    });
    const roots = collapse(top);
    rekey(roots, "app");
    return roots;
  }

  const shown = new Set(tree.instances.map((instance) => instance.component));
  const unclaimed = (file: string): FrameSignal[] =>
    tree.signals.filter(
      (signal) =>
        signal.component !== null &&
        Object.is(fileOf(signal.component), file) &&
        !shown.has(signal.component),
    );
  const layouts = layoutsFor(pageFile, routes).map((file) =>
    fileNode("layout", file, unclaimed(file)),
  );
  const page = fileNode("page", pageFile, unclaimed(pageFile));
  const holders = [...layouts, page];

  // A layout's or page's own default export, when it has a name, has an instance of its own:
  // the holder takes its place, with its id, line and signals.
  const defaults = new Map(
    routes
      .filter((route) => route.component !== undefined && route.component !== null)
      .map((route) => [`${route.kind}:${route.file}`, route.component as string]),
  );
  const holderAt = new Map<number, LiveNode>();
  for (const holder of holders) {
    const wanted = defaults.get(holder.key);
    if (wanted === undefined) continue;
    const index = tree.instances.findIndex((instance) => Object.is(instance.component, wanted));
    if (index === -1) continue;
    const own = built[index] as LiveNode;
    holder.component = own.component;
    holder.name = own.name;
    holder.src = own.src;
    holder.runs = own.runs;
    holder.bound = own.bound;
    holder.boundary = own.boundary;
    holder.signals = [...own.signals, ...holder.signals];
    holderAt.set(index, holder);
  }

  const attached = new Set<LiveNode>();
  const nodeAt = (index: number): LiveNode => holderAt.get(index) ?? (built[index] as LiveNode);
  tree.instances.forEach((instance, index) => {
    const node = nodeAt(index);
    if (instance.parent !== -1) {
      nodeAt(instance.parent).children.push(node);
      attached.add(node);
      return;
    }
    if (holders.includes(node)) return;
    const holder = holders.find((h) => Object.is(h.file, node.file)) ?? page;
    holder.children.push(node);
    attached.add(node);
  });
  // A layout with no instance of its own (an anonymous default) still wraps what comes after
  // it: it takes the place the DOM gave the next holder.
  const everyNode = [...built, ...holders];
  for (let i = holders.length - 2; i >= 0; i--) {
    const holder = holders[i] as LiveNode;
    const next = holders[i + 1] as LiveNode;
    if ([...holderAt.values()].includes(holder) || !attached.has(next)) continue;
    const parent = everyNode.find((node) => node.children.includes(next));
    if (parent === undefined) continue;
    parent.children[parent.children.indexOf(next)] = holder;
    holder.children.push(next);
    attached.add(holder);
  }
  // A holder its DOM did not place sits inside the one before it: layouts wrap the page.
  for (let i = 1; i < holders.length; i++) {
    const holder = holders[i] as LiveNode;
    if (!attached.has(holder)) (holders[i - 1] as LiveNode).children.push(holder);
  }
  const relabel = (nodes: LiveNode[], parent: string): void => {
    for (const node of nodes) {
      if (node.kind === "component") node.key = `${parent}>${node.component ?? node.key}`;
      relabel(node.children, node.key);
    }
  };
  const root = holders[0] as LiveNode;
  root.children = collapse(root.children);
  relabel(root.children, root.key);
  return [root];
}

export function flattenTree(nodes: readonly LiveNode[], depth = 0): LiveRow[] {
  const rows: LiveRow[] = [];
  for (const node of nodes) {
    rows.push({ ...node, depth });
    rows.push(...flattenTree(node.children, depth + 1));
  }
  return rows;
}

/** The first node for a component id, or for a key. */
export function findNode(nodes: readonly LiveNode[], component: string): LiveNode | null {
  for (const node of nodes) {
    if (Object.is(node.component, component) || Object.is(node.key, component)) return node;
    const inner = findNode(node.children, component);
    if (inner !== null) return inner;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Inspecting
// ---------------------------------------------------------------------------

export interface DataStep {
  side: "server" | "browser";
  label: string;
}

export interface InspectorModel {
  name: string;
  src: string | null;
  summary: string;
  depends: { name: string; kind: string; value: string }[];
  dataPath: DataStep[];
  lastPatch: { at: number; src: string; label: string; action: number } | null;
  bound: number;
}

function shortValue(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The server function's readable name from its trace ("addTodo"), else what the bridge saw. */
export function callLabel(call: LiveCall, traces: ReadonlyMap<string, Trace>): string {
  const fn = call.trace === null ? undefined : traces.get(call.trace)?.attrs.fn;
  if (typeof fn === "string" && fn !== "") return fn.slice(fn.lastIndexOf("#") + 1);
  return call.name;
}

function touches(action: ActionMessage, component: string): boolean {
  return (
    Object.is(action.event.component, component) ||
    action.writes.some((write) => Object.is(write.component, component)) ||
    action.patches.nodes.some((node) => Object.is(node.component, component))
  );
}

function sqlSpans(call: LiveCall, traces: ReadonlyMap<string, Trace>): Trace["spans"] {
  const trace = call.trace === null ? undefined : traces.get(call.trace);
  return (trace?.spans ?? []).filter((span) => span.kind === "sql");
}

function sqlText(span: Trace["spans"][number]): string {
  return String(span.attrs.sql ?? span.name);
}

function actionPath(action: ActionMessage, traces: ReadonlyMap<string, Trace>): DataStep[] {
  const steps: DataStep[] = [
    { side: "browser", label: `${action.event.type} ${action.event.tag}` },
  ];
  for (const call of action.calls) {
    steps.push({ side: "server", label: `${call.kind} ${callLabel(call, traces)}` });
    for (const span of sqlSpans(call, traces)) {
      steps.push({ side: "server", label: `sql ${sqlText(span)}` });
    }
  }
  for (const write of action.writes) {
    steps.push({ side: "browser", label: `${write.name ?? write.id} = ${shortValue(write.new)}` });
  }
  if (action.patches.count > 0) {
    steps.push({
      side: "browser",
      label: plural(action.patches.count, "DOM patch", "DOM patches"),
    });
  }
  return steps;
}

export function inspectorModel(
  node: LiveNode,
  actions: readonly ActionMessage[],
  traces: ReadonlyMap<string, Trace>,
): InspectorModel {
  const component = node.component;
  const newest = [...actions].sort((a, b) => b.at - a.at);
  const touching =
    component === null ? undefined : newest.find((action) => touches(action, component));
  let lastPatch: InspectorModel["lastPatch"] = null;
  for (const action of newest) {
    const patch = action.patches.nodes.find((n) =>
      component === null
        ? Object.is(n.src.split(":")[0], node.file)
        : Object.is(n.component, component),
    );
    if (patch === undefined) continue;
    lastPatch = {
      at: action.at + patch.at,
      src: patch.src,
      label: `after ${action.event.type} ${action.event.tag}`,
      action: action.id,
    };
    break;
  }

  const hydrated = node.boundary !== "server";
  const parts = [
    node.boundary === null
      ? node.kind === "page"
        ? "Page"
        : "Layout"
      : hydrated
        ? "Hydrated"
        : "Server only",
  ];
  if (node.roots > 1) parts.push(plural(node.roots, "instance"));
  parts.push(node.runs === 1 ? "ran once" : `ran ${node.runs} times`);
  parts.push(
    node.signals.length === 0
      ? "reads no signals"
      : `reads ${plural(node.signals.length, "signal")}`,
  );
  parts.push(plural(node.bound, "bound node"));

  const dataPath =
    touching !== undefined
      ? actionPath(touching, traces)
      : [
          { side: "server" as const, label: "rendered to HTML" },
          {
            side: "browser" as const,
            label: hydrated
              ? `hydrated, ${plural(node.bound, "bound node")}`
              : "shown as sent, no JS",
          },
        ];

  return {
    name: node.name,
    src: node.src,
    summary: parts.join(", "),
    depends: node.signals.map((signal) => ({
      name: signal.name ?? signal.id,
      kind: signal.kind,
      value: signal.value,
    })),
    dataPath,
    lastPatch,
    bound: node.bound,
  };
}

// ---------------------------------------------------------------------------
// The last 10 seconds
// ---------------------------------------------------------------------------

export const LANES = ["input", "signals", "dom", "server", "db"] as const;
export type Lane = (typeof LANES)[number];
export const WINDOW_MS = 10_000;

export interface LaneEvent {
  id: string;
  lane: Lane;
  /** Epoch milliseconds. */
  start: number;
  end: number;
  /** Position and width as fractions of the window. */
  x: number;
  w: number;
  label: string;
  action: number;
  trace: string | null;
}

export interface LaneLayout {
  from: number;
  to: number;
  events: LaneEvent[];
  links: { from: string; to: string }[];
}

export function laneLayout(
  actions: readonly ActionMessage[],
  traces: ReadonlyMap<string, Trace>,
  now: number,
  windowMs = WINDOW_MS,
): LaneLayout {
  const from = now - windowMs;
  const events: LaneEvent[] = [];
  const links: LaneLayout["links"] = [];
  const place = (x: number): number => Math.min(1, Math.max(0, (x - from) / windowMs));

  for (const action of actions) {
    if (action.at + action.ms < from || action.at > now) continue;
    let count = 0;
    const add = (
      lane: Lane,
      start: number,
      end: number,
      label: string,
      trace: string | null,
    ): string => {
      const id = `${action.id}:${count++}`;
      events.push({
        id,
        lane,
        start,
        end,
        x: place(start),
        w: Math.max(0, place(end) - place(start)),
        label,
        action: action.id,
        trace,
      });
      return id;
    };
    const base = action.at;
    const input = add("input", base, base, `${action.event.type} ${action.event.tag}`, null);
    let cause = input;
    for (const call of action.calls) {
      const start = base + call.at;
      const id = add("server", start, start + (call.ms ?? 0), callLabel(call, traces), call.trace);
      links.push({ from: input, to: id });
      for (const span of sqlSpans(call, traces)) {
        const at = start + span.startMs;
        links.push({
          from: id,
          to: add("db", at, at + span.durationMs, sqlText(span), call.trace),
        });
      }
      cause = id;
    }
    let last = cause;
    for (const write of action.writes) {
      const at = base + write.at;
      const id = add("signals", at, at, write.name ?? write.id, null);
      links.push({ from: cause, to: id });
      last = id;
    }
    if (action.patches.count > 0) {
      const at = base + (action.patches.nodes[0]?.at ?? action.ms);
      const id = add("dom", at, at, plural(action.patches.count, "patch", "patches"), null);
      links.push({ from: last, to: id });
    }
  }
  return { from, to: now, events, links };
}
