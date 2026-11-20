// What the app frame may tell Studio (PRD-154 step 2, security review). The app is the user's
// code and can post anything, so a message is accepted only in the exact shapes the frame
// helper sends, with every string clamped before Studio shows it or sends it to Claude.

export const FRAME_TEXT_MAX = 200;
const PATH_MAX = 2048;
const CLASSES_MAX = 8;
const TAG = /^[a-z][a-z0-9-]{0,39}$/;

export interface FrameElement {
  tag: string;
  id: string | null;
  classes: string[];
  text: string;
  selector: string;
  /** PRD-85: the nearest `data-fast-src` ("routes/todos.tsx:30"), when the dev tags have one. */
  src: string | null;
  /** PRD-85: the nearest `data-fast-c` ("routes/todos.tsx#TodoItem"). */
  component: string | null;
}

export type Boundary = "hydrated" | "server";

/** One component instance root in the framed page; `parent` indexes an earlier instance, or -1. */
export interface FrameInstance {
  component: string;
  parent: number;
  src: string | null;
  /** Elements under it with an event handler or a reactive binding. */
  bound: number;
  boundary: Boundary;
  /** How many times an instance of this component has mounted in this document. */
  runs: number;
}

export interface FrameSignal {
  id: string;
  name: string | null;
  kind: string;
  component: string | null;
  /** Already formatted and clamped by the page. */
  value: string;
}

export interface FrameTree {
  type: "tree";
  /** The bridge's tab id, to find this tab's actions in the live hub. */
  tab: string | null;
  path: string;
  /** True when the browser rendered the route (a client navigation), not the server. */
  navigation: boolean;
  instances: FrameInstance[];
  signals: FrameSignal[];
  edges: { from: string; to: string }[];
}

export type FrameMessage =
  | { type: "location"; path: string }
  | { type: "pick"; element: FrameElement }
  | { type: "key" }
  | FrameTree;

export const TREE_INSTANCES_MAX = 400;
export const TREE_SIGNALS_MAX = 500;
const TREE_EDGES_MAX = 2_000;
const ID_MAX = 300;
const TAB_ID = /^[A-Za-z0-9_-]{6,40}$/;
// "routes/todos.tsx:30", as the compiler writes `data-fast-src`.
const SOURCE = /^[^\s]+:\d+$/;
const COMPONENT = /^[^\s#]+#[^\s#]+$/;
const KINDS = new Set(["state", "store", "compute", "query"]);

function clamp(value: string, max = FRAME_TEXT_MAX): string {
  // Control characters could hide text from the person reading the card.
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A dev tag value, or null when it is missing or not one the compiler would write. */
function tagValue(value: unknown, shape: RegExp): string | null {
  if (typeof value !== "string" || value.length > ID_MAX) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return shape.test(value) ? value : null;
}

function elementOf(value: unknown): FrameElement | null {
  if (!isRecord(value)) return null;
  const { tag, id, classes, text, selector, src, component } = value;
  if (typeof tag !== "string" || !TAG.test(tag)) return null;
  if (typeof text !== "string" || typeof selector !== "string") return null;
  if (id !== undefined && id !== null && typeof id !== "string") return null;
  const list = Array.isArray(classes) ? classes : [];
  return {
    tag,
    id: typeof id === "string" && id !== "" ? clamp(id) : null,
    classes: list
      .filter((name): name is string => typeof name === "string")
      .slice(0, CLASSES_MAX)
      .map((name) => clamp(name, 60)),
    text: clamp(text),
    selector: clamp(selector),
    src: tagValue(src, SOURCE),
    component: tagValue(component, COMPONENT),
  };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function instanceOf(value: unknown, index: number): FrameInstance | null {
  if (!isRecord(value)) return null;
  const component = tagValue(value.component, COMPONENT);
  const { parent, bound, boundary, runs } = value;
  if (component === null || typeof parent !== "number" || !Number.isInteger(parent)) return null;
  // Parents come first, so the tree is built in one pass and can never loop.
  if (parent < -1 || parent >= index) return null;
  if (!isCount(bound) || !isCount(runs)) return null;
  if (boundary !== "hydrated" && boundary !== "server") return null;
  return { component, parent, src: tagValue(value.src, SOURCE), bound, boundary, runs };
}

function signalOf(value: unknown): FrameSignal | null {
  if (!isRecord(value)) return null;
  const { id, name, kind, component } = value;
  if (typeof id !== "string" || id === "" || id.length > ID_MAX) return null;
  if (typeof kind !== "string" || !KINDS.has(kind)) return null;
  return {
    id: clamp(id),
    name: typeof name === "string" && name !== "" ? clamp(name) : null,
    kind,
    component: tagValue(component, COMPONENT),
    value: typeof value.value === "string" ? clamp(value.value) : "",
  };
}

function treeOf(data: Record<string, unknown>): FrameTree | null {
  const { path, instances, signals, edges } = data;
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return null;
  if (!Array.isArray(instances) || !Array.isArray(signals)) return null;
  const parsedInstances: FrameInstance[] = [];
  for (const [index, raw] of instances.slice(0, TREE_INSTANCES_MAX).entries()) {
    const instance = instanceOf(raw, index);
    if (instance === null) return null;
    parsedInstances.push(instance);
  }
  const parsedSignals = signals
    .slice(0, TREE_SIGNALS_MAX)
    .map(signalOf)
    .filter((signal): signal is FrameSignal => signal !== null);
  const parsedEdges = (Array.isArray(edges) ? edges : [])
    .slice(0, TREE_EDGES_MAX)
    .filter(
      (edge): edge is { from: string; to: string } =>
        isRecord(edge) &&
        typeof edge.from === "string" &&
        typeof edge.to === "string" &&
        edge.from.length <= ID_MAX &&
        edge.to.length <= ID_MAX,
    )
    .map((edge) => ({ from: edge.from, to: edge.to }));
  return {
    type: "tree",
    tab: typeof data.tab === "string" && TAB_ID.test(data.tab) ? data.tab : null,
    path: path.slice(0, PATH_MAX),
    navigation: data.navigation === true,
    instances: parsedInstances,
    signals: parsedSignals,
    edges: parsedEdges,
  };
}

/** The message, if it is one the frame helper sends; null for anything else. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || data.source !== "fast-app") return null;
  if (data.type === "location") {
    const path = data.path;
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return null;
    return { type: "location", path: path.slice(0, PATH_MAX) };
  }
  if (data.type === "pick") {
    const element = elementOf(data.element);
    return element === null ? null : { type: "pick", element };
  }
  if (data.type === "key" && data.key === "mod+j") return { type: "key" };
  if (data.type === "tree") return treeOf(data);
  return null;
}

/**
 * The app's origin for the frame: the other loopback name from the one Studio is open on, so
 * the browser never sends Studio's cookie (scoped to Studio's host, not its port) to the app.
 */
export function frameOrigin(devUrl: string, studioHostname: string): string {
  const url = new URL(devUrl);
  url.hostname = studioHostname === "localhost" ? "127.0.0.1" : "localhost";
  return url.origin;
}

function sourceSentence(element: FrameElement, file: string | null): string {
  if (element.src !== null) {
    const by = element.component === null ? "" : `, by the component ${element.component}`;
    return `It is rendered at ${element.src}${by}.`;
  }
  return file === null ? "" : `The page's route file is ${file}.`;
}

/** The exact text a picked element adds to the next message, shown before it is sent. */
export function contextFor(element: FrameElement, path: string, file: string | null): string {
  return [
    `The user selected an element on ${clamp(path, PATH_MAX)} in the running app:`,
    `<${element.tag}> ${element.selector}${element.text === "" ? "" : `, text "${element.text}"`}.`,
    sourceSentence(element, file),
  ]
    .filter((line) => line !== "")
    .join(" ");
}

const LIVE_TARGET_MAX = 300;

export interface LiveTarget {
  component?: string;
  src?: string;
}

function liveField(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const bad = value === "" || value.length > LIVE_TARGET_MAX || /[\u0000-\u001f\u007f]/.test(value);
  return bad ? null : value;
}

/**
 * PRD-85: Studio's highlight or select for the app frame, in the exact shape the frame helper
 * accepts (`core/src/devtools/highlight.ts`), or null when the frame would drop it.
 */
export function liveCommand(
  type: "highlight" | "select",
  target: LiveTarget | null,
): { type: "highlight" | "select"; target: LiveTarget | null } | null {
  if (target === null) return { type, target: null };
  const component = liveField(target.component);
  const src = liveField(target.src);
  if (component === null || src === null) return null;
  if (component === undefined && src === undefined) return null;
  const clean: LiveTarget = {};
  if (component !== undefined) clean.component = component;
  if (src !== undefined) clean.src = src;
  return { type, target: clean };
}

export type FrameMode = "xray" | "boundaries" | "off";

/** PRD-85: the Live view's mode for the app frame, in the shape the frame helper accepts. */
export function modeCommand(mode: FrameMode): { type: "mode"; mode: FrameMode } {
  return { type: "mode", mode };
}
