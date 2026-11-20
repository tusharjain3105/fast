// Dev only, and only when `fast studio` frames the app (PRD-154 step 2): tells Studio which page
// is showing, hands it the element the developer Alt-clicks, and forwards Cmd J, which a page
// in a frame would otherwise keep. Messages go to Studio's own origins and nowhere else.
// Studio's `highlight` and `select` (PRD-85) come back the same way, from those origins only.
// PRD-85 task 4: the Live view's tree (component instances from the dev tags, with the signals
// the bridge in this page knows) and its modes, X-ray and Boundaries, drawn in an overlay
// outside the app's body, so the bridge never counts them as patches.

import { markLiveTarget, parseLiveCommand } from "./highlight";
import { watchHistory } from "./history-watch";
import { localGraph, subscribeLocal } from "./local-tap";

interface PickedElement {
  tag: string;
  id: string | null;
  classes: string[];
  text: string;
  selector: string;
  src: string | null;
  component: string | null;
}

type Mode = "xray" | "boundaries" | "off";
type Boundary = "hydrated" | "server";

interface TreeInstance {
  component: string;
  parent: number;
  src: string | null;
  bound: number;
  boundary: Boundary;
  runs: number;
}

const TEXT_MAX = 80;
const PICK_OUTLINE = "2px solid #C2410C";
const OVERLAY_ID = "__fast-studio-overlay";
// Mirrors frame-message.ts in fast studio, which drops anything past these anyway.
const INSTANCES_MAX = 400;
const SIGNALS_MAX = 500;
const EDGES_MAX = 2_000;
const VALUE_MAX = 120;
// Coalesces the bursts of messages one action or navigation brings into one tree.
const TREE_DELAY_MS = 40;
// What hydration re-attaches to: an event handler, or an element with reactive children.
const BOUND = "[data-fast-ev],[data-fast-hydratable]";
const COLORS = { hydrated: "#C2410C", server: "#1D4ED8" } as const;

function componentName(id: string): string {
  return id.slice(id.lastIndexOf("#") + 1);
}

function ownUi(element: Element): boolean {
  return element.closest('[id^="__fast"]') !== null;
}

function formatValue(value: unknown): string {
  let text: string;
  try {
    text = typeof value === "string" ? JSON.stringify(value) : (JSON.stringify(value) ?? "");
  } catch {
    text = String(value);
  }
  return text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)}…` : text;
}

function readTab(): string | null {
  try {
    return sessionStorage.getItem("__fast_tab");
  } catch {
    return null;
  }
}

function describe(element: Element): PickedElement {
  const parts: string[] = [];
  let current: Element | null = element;
  while (current !== null && parts.length < 4 && current.tagName !== "BODY") {
    const tag = current.tagName.toLowerCase();
    parts.unshift(current.id === "" ? tag : `${tag}#${current.id}`);
    current = current.parentElement;
  }
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id === "" ? null : element.id,
    classes: [...element.classList].slice(0, 8),
    text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text,
    selector: parts.join(" > "),
    src: element.closest("[data-fast-src]")?.getAttribute("data-fast-src") ?? null,
    component: element.closest("[data-fast-c]")?.getAttribute("data-fast-c") ?? null,
  };
}

/** Starts the frame helper; the returned function takes it down again (tests). */
export function startStudioFrame(origins: readonly string[]): () => void {
  if (typeof window === "undefined" || window.parent === window) return () => {};
  const cleanups: (() => void)[] = [];
  const post = (message: Record<string, unknown>): void => {
    // A target origin that is not the parent's drops the message, so trying each is safe.
    for (const origin of origins)
      window.parent.postMessage({ source: "fast-app", ...message }, origin);
  };

  let last = "";
  const report = (): void => {
    const where = `${location.pathname}${location.search}`;
    if (Object.is(where, last)) return;
    last = where;
    post({ type: "location", path: where });
  };
  cleanups.push(watchHistory(report));
  report();

  let marked: HTMLElement | null = null;
  let previousOutline = "";
  const unmark = (): void => {
    if (marked !== null) marked.style.outline = previousOutline;
    marked = null;
  };
  let mode: Mode = "off";
  const onClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    // In X-ray a plain click selects too, and never reaches the app.
    if (!event.altKey && mode !== "xray") return;
    if (ownUi(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    unmark();
    if (event.target instanceof HTMLElement) {
      marked = event.target;
      previousOutline = marked.style.outline;
      marked.style.outline = PICK_OUTLINE;
    }
    post({ type: "pick", element: describe(event.target) });
  };
  const onKey = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
      event.preventDefault();
      post({ type: "key", key: "mod+j" });
    }
  };
  // --- the live tree --------------------------------------------------------

  const seen = new WeakSet<Element>();
  const runs = new Map<string, number>();
  let navigation = false;

  const instanceRoots = (): Element[] =>
    [...document.body.querySelectorAll("[data-fast-c]")]
      .filter((element) => !ownUi(element))
      .slice(0, INSTANCES_MAX);

  const buildTree = (): Record<string, unknown> => {
    const graph = localGraph() ?? { nodes: [], edges: [] };
    const roots = instanceRoots();
    const owners = new Set<string>();
    for (const node of graph.nodes) if (node.component !== undefined) owners.add(node.component);
    const index = new Map<Element, number>();
    const instances: TreeInstance[] = [];
    for (const element of roots) {
      const component = element.getAttribute("data-fast-c") ?? "";
      if (!seen.has(element)) {
        seen.add(element);
        runs.set(component, (runs.get(component) ?? 0) + 1);
      }
    }
    for (const element of roots) {
      const component = element.getAttribute("data-fast-c") ?? "";
      const parentRoot = element.parentElement?.closest("[data-fast-c]") ?? null;
      const bound = (element.matches(BOUND) ? 1 : 0) + element.querySelectorAll(BOUND).length;
      // A route the browser rendered after a client navigation is all browser-made.
      const hydrated = navigation || bound > 0 || owners.has(component);
      index.set(element, instances.length);
      instances.push({
        component,
        parent: parentRoot === null ? -1 : (index.get(parentRoot) ?? -1),
        src: element.getAttribute("data-fast-src"),
        bound,
        boundary: hydrated ? "hydrated" : "server",
        runs: runs.get(component) ?? 1,
      });
    }
    // The signals the shown components declare, and what their computes read.
    const shown = new Set(instances.map((instance) => instance.component));
    const kept = new Set(
      graph.nodes
        .filter((node) => node.component !== undefined && shown.has(node.component))
        .map((node) => node.id),
    );
    const edges = graph.edges.filter((edge) => kept.has(edge.to)).slice(0, EDGES_MAX);
    for (const edge of edges) kept.add(edge.from);
    const signals = graph.nodes
      .filter((node) => kept.has(node.id))
      .slice(0, SIGNALS_MAX)
      .map((node) => ({
        id: node.id,
        name: node.name ?? null,
        kind: node.type,
        component: node.component ?? null,
        value: formatValue(node.value),
      }));
    return {
      type: "tree",
      tab: readTab(),
      path: `${location.pathname}${location.search}`,
      navigation,
      instances,
      signals,
      edges,
    };
  };

  let treeTimer: ReturnType<typeof setTimeout> | null = null;
  const sendTree = (): void => {
    if (treeTimer !== null) return;
    treeTimer = setTimeout(() => {
      treeTimer = null;
      post(buildTree());
      if (mode === "boundaries") drawBoundaries();
    }, TREE_DELAY_MS);
  };
  cleanups.push(() => {
    if (treeTimer !== null) clearTimeout(treeTimer);
  });
  cleanups.push(
    subscribeLocal((message) => {
      if (message.type === "page") navigation = message.navigation;
      sendTree();
    }),
  );

  // --- X-ray and Boundaries ---------------------------------------------------

  let overlay: HTMLElement | null = null;
  const layer = (): HTMLElement => {
    if (overlay !== null && overlay.isConnected) return overlay;
    overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483646;font:500 11px/1.3 ui-monospace,Menlo,monospace";
    // Outside <body>: the bridge watches the body for patches, and the app's CSS rarely
    // reaches here.
    document.documentElement.appendChild(overlay);
    return overlay;
  };
  const clearOverlay = (): void => {
    overlay?.remove();
    overlay = null;
  };
  cleanups.push(clearOverlay);

  const box = (element: Element, border: string, text: string, labelColor: string): HTMLElement => {
    const rect = element.getBoundingClientRect();
    const frame = document.createElement("div");
    frame.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;border:${border};box-sizing:border-box;border-radius:3px`;
    const label = document.createElement("span");
    label.textContent = text;
    // A box at the top of the page keeps its label inside, where it can be seen.
    const where = rect.top < 18 ? "top:0" : "bottom:100%;margin-bottom:2px";
    label.style.cssText = `position:absolute;left:-2px;${where};padding:1px 5px;border-radius:3px;background:${labelColor};color:#fff;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis`;
    frame.appendChild(label);
    return frame;
  };

  const drawBoundaries = (): void => {
    const target = layer();
    target.replaceChildren();
    const tree = buildTree();
    const roots = instanceRoots();
    (tree.instances as TreeInstance[]).forEach((instance, i) => {
      const element = roots[i];
      if (element === undefined) return;
      const color = COLORS[instance.boundary];
      const border = instance.boundary === "server" ? `2px dashed ${color}` : `2px solid ${color}`;
      const words = instance.boundary === "server" ? "server only" : "hydrated";
      const frame = box(element, border, `${componentName(instance.component)} · ${words}`, color);
      frame.setAttribute("data-boundary", instance.boundary);
      target.appendChild(frame);
    });
  };

  const drawXray = (element: Element | null): void => {
    const target = layer();
    target.replaceChildren();
    const tagged = element?.closest("[data-fast-src]") ?? null;
    if (tagged === null || ownUi(tagged)) return;
    const src = tagged.getAttribute("data-fast-src") ?? "";
    const component = tagged.closest("[data-fast-c]")?.getAttribute("data-fast-c") ?? null;
    const name = component === null ? tagged.tagName.toLowerCase() : componentName(component);
    const frame = box(tagged, `2px solid ${COLORS.hydrated}`, `${name} · ${src}`, COLORS.hydrated);
    frame.firstElementChild?.setAttribute("data-xray-label", "");
    target.appendChild(frame);
  };

  let lastHover: Element | null = null;
  const onMove = (event: MouseEvent): void => {
    if (mode !== "xray" || !(event.target instanceof Element)) return;
    if (Object.is(event.target, lastHover)) return;
    lastHover = event.target;
    drawXray(event.target);
  };
  const redraw = (): void => {
    if (mode === "boundaries") drawBoundaries();
    else if (mode === "xray") drawXray(lastHover);
  };
  const setMode = (next: Mode): void => {
    mode = next;
    lastHover = null;
    if (next === "off") clearOverlay();
    else redraw();
  };
  document.addEventListener("mousemove", onMove, { capture: true, passive: true });
  window.addEventListener("scroll", redraw, { capture: true, passive: true });
  window.addEventListener("resize", redraw, { passive: true });
  cleanups.push(() => {
    document.removeEventListener("mousemove", onMove, { capture: true });
    window.removeEventListener("scroll", redraw, { capture: true });
    window.removeEventListener("resize", redraw);
  });

  const onMessage = (event: MessageEvent): void => {
    if (!origins.includes(event.origin)) return;
    const data = event.data as { type?: unknown; mode?: unknown } | null;
    if (data?.type === "clear-pick") {
      unmark();
      return;
    }
    if (data?.type === "tree-request") {
      sendTree();
      return;
    }
    if (data?.type === "mode") {
      if (data.mode === "xray" || data.mode === "boundaries" || data.mode === "off") {
        setMode(data.mode);
      }
      return;
    }
    const command = parseLiveCommand(event.data);
    if (command !== null) markLiveTarget(command.kind, command.target);
  };
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("message", onMessage);
  cleanups.push(() => {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("message", onMessage);
  });

  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
