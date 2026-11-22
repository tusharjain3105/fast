// Dev only (PRD-85 FR3): the mini studio, Fast Studio's overlay inside the app page. It
// replaces the old launcher pill. Everything lives in one host element with a shadow root,
// so the app's CSS cannot reach it and its own cannot leak; X-ray outlines are drawn inside
// it too, so the app's DOM is never touched. Its data is what the bridge records in the same
// page (local-tap.ts), plus Studio's traces, Speed report and editor endpoint over plain GETs.
//
// The dev server injects it on every dev page when Studio is on and `studio.mini` is not
// false, and never when `fast studio` frames the app. Plain DOM rather than Fast components,
// so its own signals and patches never show up in the app's graph or actions.

import { _fastElementById } from "../../dom/trusted-html";
import type { GraphNode } from "../graph";
import type { ActionMessage, ErrorMessage, HmrMessage, PageMessage, TabMessage } from "../live";
import { claimServerRejection, localGraph, subscribeLocal } from "../local-tap";
import {
  actionBar,
  actionSpan,
  actionTitle,
  chainRows,
  componentName,
  type Corner,
  formatBytes,
  formatMs,
  formatValue,
  type Mismatch,
  modeLabel,
  MODES,
  modeWords,
  nearestCorner,
  pageIsDark,
  parseMismatch,
  parseSource,
  signalsOf,
  type TraceLite,
} from "./model";
import { MINI_CSS } from "./styles";

export interface MiniStudioOptions {
  /** Where Studio is mounted, "/__studio" by default. */
  mount: string;
  /** How long the after-interaction and HMR states stay up. */
  flashMs?: number;
}

type Tab = "action" | "inspect" | "speed";

interface SpeedRowLite {
  path: string;
  renderMode: string;
  /** PRD-160: "static (auto)", "ssr (declared)", "resolving". */
  label?: string;
  reason: string;
  /** Where auto's blocking read or load is. */
  at?: string | null;
  /** A static page's clock and random reads, frozen at build. */
  frozen?: { what: string; at: string }[] | null;
  serverP50: number;
  samples: number;
  suggestion: { mode: string; why: string } | null;
}

interface ServerError {
  message: ErrorMessage;
  trace: TraceLite | null;
}

interface PinnedMismatch {
  mismatch: Mismatch;
  element: Element | null;
  src: string | null;
  count: number;
}

const HOST_ID = "__fast-mini-studio";
const HOST_TAG = "fast-mini-studio";
const HIDDEN_KEY = "fast-mini:hidden";
const CORNER_KEY = "fast-mini:corner";
const FLASH_MS = 4_000;
const ACTIONS_KEPT = 20;
const DRAG_THRESHOLD = 4;
const CORNERS: readonly Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

type Child = Node | string | null | undefined | false;

interface Props {
  class?: string;
  part?: string;
  key?: string;
  attrs?: Record<string, string>;
  on?: Record<string, (event: Event) => void>;
}

function h(tag: string, props: Props, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag);
  if (props.class !== undefined) element.className = props.class;
  if (props.part !== undefined) element.setAttribute("data-part", props.part);
  if (props.key !== undefined) element.setAttribute("data-key", props.key);
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const [type, listener] of Object.entries(props.on ?? {}))
    element.addEventListener(type, listener);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child);
  }
  if (tag === "button" && !element.hasAttribute("type")) element.setAttribute("type", "button");
  return element;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

function basename(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? path;
  return clean.slice(clean.lastIndexOf("/") + 1);
}

function ago(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

/** The element a hydration mismatch is about: its text marker's parent, or its source tag. */
function mismatchElement(mismatch: Mismatch): Element | null {
  if (mismatch.marker !== null) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    const wanted = `fast:${mismatch.marker}`;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (Object.is(node.nodeValue, wanted)) return node.parentElement;
    }
  }
  if (mismatch.loc !== null) {
    for (const element of document.querySelectorAll("[data-fast-src]")) {
      if (Object.is(element.getAttribute("data-fast-src"), mismatch.loc)) return element;
    }
  }
  return null;
}

/** Starts the mini studio; the returned function takes it down again. */
export function startMiniStudio(options: MiniStudioOptions): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  // Never inside a frame: `fast studio`'s app frame, Studio's own, or anything else's.
  if (window.top !== window.self) return () => {};
  if (_fastElementById(HOST_ID) !== null) return () => {};

  const mount = options.mount.replace(/\/$/, "");
  const flashMs = options.flashMs ?? FLASH_MS;
  const cleanups: (() => void)[] = [];

  // ---- host and shadow root -------------------------------------------------------------
  const host = document.createElement(HOST_TAG);
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: "open" });
  adoptStyles(shadow);
  const root = h("div", { class: "root" });
  const ui = h("div", {});
  const layer = h("div", {});
  root.append(layer, ui);
  shadow.append(root);

  // ---- state ----------------------------------------------------------------------------
  const meta = document.querySelector('meta[name="fast-trace"]');
  let route = meta?.getAttribute("data-route") ?? location.pathname;
  let mode = meta?.getAttribute("data-mode") ?? null;
  let modeSource = meta?.getAttribute("data-mode-source") ?? null;
  let pageTraceId = meta?.getAttribute("content") ?? null;
  let documentTimings: PageMessage["timings"] | null = null;
  const traces = new Map<string, TraceLite>();
  const traceRequests = new Set<string>();
  const actions: ActionMessage[] = [];
  let lastHmr: HmrMessage | null = null;
  let flash: { kind: "action" | "hmr"; until: number } | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let serverError: ServerError | null = null;
  let mismatch: PinnedMismatch | null = null;
  let open = false;
  let tab: Tab = "action";
  let hidden = readStorage(HIDDEN_KEY) === "1";
  let xray = false;
  let corner: Corner = CORNERS.find((c) => c === readStorage(CORNER_KEY)) ?? "bottom-right";
  let pinned: Element | null = null;
  let hovered: Element | null = null;
  let editor: boolean | null = null;
  let speed: SpeedRowLite | null | "loading" | "none" = "none";
  let speedRoute: string | null = null;
  let notice: { key: string; text: string } | null = null;

  // ---- data -------------------------------------------------------------------------------
  function fetchTrace(id: string | null): void {
    if (id === null || traces.has(id) || traceRequests.has(id)) return;
    traceRequests.add(id);
    fetch(`${mount}/api/traces/${encodeURIComponent(id)}`)
      .then((res) => (res.ok ? (res.json() as Promise<TraceLite>) : null))
      .then((trace) => {
        if (trace === null) return;
        traces.set(id, trace);
        if (serverError !== null && Object.is(serverError.message.trace, id)) {
          serverError = { ...serverError, trace };
        }
        render();
      })
      .catch(() => {});
  }

  function fetchSpeed(): void {
    if (Object.is(speedRoute, route) && speed !== "none") return;
    speedRoute = route;
    speed = "loading";
    fetch(`${mount}/api/speed`)
      .then((res) => (res.ok ? (res.json() as Promise<{ pages: SpeedRowLite[] }>) : null))
      .then((report) => {
        speed = report?.pages.find((row) => Object.is(row.path, route)) ?? null;
        render();
      })
      .catch(() => {
        speed = null;
        render();
      });
  }

  fetch(`${mount}/api/open`)
    .then((res) => (res.ok ? (res.json() as Promise<{ editor?: unknown }>) : null))
    .then((body) => {
      editor = body?.editor === true;
      render();
    })
    .catch(() => {});

  function startFlash(kind: "action" | "hmr"): void {
    flash = { kind, until: Date.now() + flashMs };
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flash = null;
      flashTimer = null;
      render();
    }, flashMs);
  }

  function onMessage(message: TabMessage): void {
    if (message.type === "page") {
      route = message.route ?? message.path;
      mode = message.mode ?? (message.navigation ? null : mode);
      modeSource = message.modeSource ?? (message.navigation ? null : modeSource);
      pageTraceId = message.trace;
      fetchTrace(message.trace);
      if (!message.navigation) {
        documentTimings = message.timings;
        if (message.mismatches.length > 0) {
          const first = parseMismatch(message.mismatches[0] ?? "");
          const element = mismatchElement(first);
          mismatch = {
            mismatch: first,
            element,
            src: element?.closest("[data-fast-src]")?.getAttribute("data-fast-src") ?? first.loc,
            count: message.mismatches.length,
          };
        }
      }
      if (open && tab === "speed") fetchSpeed();
    } else if (message.type === "action") {
      actions.push(message);
      if (actions.length > ACTIONS_KEPT) actions.shift();
      for (const call of message.calls) fetchTrace(call.trace);
      startFlash("action");
    } else if (message.type === "hmr") {
      lastHmr = message;
      startFlash("hmr");
    } else if (message.type === "error") {
      // A 4xx is the app answering a request it refused, which it usually handles itself.
      if (message.status !== 0 && message.status < 500) return;
      serverError = { message, trace: null };
      fetchTrace(message.trace);
    }
    render();
  }

  // ---- actions --------------------------------------------------------------------------
  function setHidden(next: boolean): void {
    hidden = next;
    writeStorage(HIDDEN_KEY, next ? "1" : null);
    if (next) setXray(false);
    render();
  }

  function setXray(next: boolean): void {
    xray = next;
    if (!next) hovered = null;
    drawMarks();
    render();
  }

  function openPanel(next: Tab): void {
    open = true;
    tab = next;
    if (next === "speed") fetchSpeed();
    render();
  }

  function openSource(src: string, key: string): void {
    const { file, line } = parseSource(src);
    if (editor === true) {
      fetch(`${mount}/api/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file, line }),
      })
        .then((res) => res.json() as Promise<{ opened?: boolean; error?: string }>)
        .then((body) => {
          notice = { key, text: body.opened === true ? "Opened" : (body.error ?? "Not opened") };
          render();
        })
        .catch(() => {});
      return;
    }
    // No editor set: copy it, in the click itself, while the browser still allows it.
    void navigator.clipboard?.writeText(src).catch(() => {});
    notice = { key, text: `Copied ${src}` };
    render();
  }

  // ---- X-ray ----------------------------------------------------------------------------
  function isOurs(target: EventTarget | null): boolean {
    return target === host || (target instanceof Node && host.contains(target));
  }

  function tagged(target: EventTarget | null): Element | null {
    if (!(target instanceof Element) || isOurs(target)) return null;
    return target.closest("[data-fast-src]");
  }

  let framePending = false;
  function drawMarks(): void {
    if (framePending) return;
    framePending = true;
    const draw = (): void => {
      framePending = false;
      layer.replaceChildren();
      if (hidden) return;
      const marks: [Element, string][] = [];
      if (xray && hovered !== null && hovered !== pinned) marks.push([hovered, "box"]);
      // The pin shows while it is being looked at: in X-ray, or on the open Inspect tab.
      if (pinned !== null && (xray || (open && tab === "inspect")))
        marks.push([pinned, "box pinned"]);
      if (mismatch?.element != null) marks.push([mismatch.element, "box mismatch"]);
      for (const [element, kind] of marks) {
        if (!element.isConnected) continue;
        const rect = element.getBoundingClientRect();
        const box = h("div", { class: kind });
        box.style.left = `${rect.left}px`;
        box.style.top = `${rect.top}px`;
        box.style.width = `${rect.width}px`;
        box.style.height = `${rect.height}px`;
        layer.append(box);
      }
      if (xray && hovered !== null && hovered.isConnected) layer.append(hoverLabel(hovered));
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(draw);
    else draw();
  }

  function lastChange(src: string): ActionMessage | null {
    for (let i = actions.length - 1; i >= 0; i--) {
      const action = actions[i] as ActionMessage;
      if (action.patches.nodes.some((node) => Object.is(node.src, src))) return action;
    }
    return null;
  }

  /** "rpc addVisit → visits → DOM": what last flowed into a node. */
  function dataPath(action: ActionMessage): string {
    const steps = [
      ...action.calls.map((call) => {
        const trace = call.trace === null ? undefined : traces.get(call.trace);
        const fn = trace?.attrs.fn;
        return `${call.kind} ${typeof fn === "string" ? fn.slice(fn.lastIndexOf("#") + 1) : call.name}`;
      }),
      ...[...new Set(action.writes.map((write) => write.name ?? write.id))],
      "DOM",
    ];
    return steps.join(" → ");
  }

  function hoverLabel(element: Element): HTMLElement {
    const src = element.getAttribute("data-fast-src") ?? "";
    const component = element.closest("[data-fast-c]")?.getAttribute("data-fast-c") ?? null;
    const changed = lastChange(src);
    const label = h(
      "div",
      { class: "label mono", part: "xray-label" },
      `${componentName(component)} · ${src}`,
      h(
        "span",
        { class: "sub" },
        changed === null
          ? "no change since load"
          : `last change ${ago(changed.at)} · ${dataPath(changed)}`,
      ),
    );
    const rect = element.getBoundingClientRect();
    const above = rect.top > 44;
    label.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 300))}px`;
    label.style.top = above ? `${rect.top - 40}px` : `${rect.bottom + 6}px`;
    return label;
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!xray) return;
    const next = tagged(event.target);
    if (Object.is(next, hovered)) return;
    hovered = next;
    drawMarks();
  };

  const onClick = (event: MouseEvent): void => {
    if (!xray || isOurs(event.target)) return;
    const element = tagged(event.target);
    if (element === null) return;
    // X-ray is inspecting: the click pins the node and never reaches the app.
    event.preventDefault();
    event.stopPropagation();
    pinned = element;
    openPanel("inspect");
    drawMarks();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // By code: on a Mac, Option changes the character (⌥F types "ƒ").
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyF") {
      event.preventDefault();
      setHidden(!hidden);
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyX") {
      event.preventDefault();
      if (hidden) return;
      setXray(!xray);
      return;
    }
    if (event.key === "Escape" && open && isOurs(event.target)) {
      open = false;
      render();
      (shadow.querySelector('[data-part="pill"]') as HTMLElement | null)?.focus();
    }
  };

  const onViewport = (): void => {
    if (pinned !== null || hovered !== null || mismatch?.element != null) drawMarks();
  };

  window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onViewport, { capture: true, passive: true });
  window.addEventListener("resize", onViewport);
  cleanups.push(() => {
    window.removeEventListener("pointermove", onPointerMove, { capture: true });
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onViewport, { capture: true });
    window.removeEventListener("resize", onViewport);
  });

  // ---- color scheme -----------------------------------------------------------------------
  const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
  function applyScheme(): void {
    const body = document.body;
    const html = document.documentElement;
    const bodyStyle = body === null ? null : getComputedStyle(body);
    const htmlStyle = getComputedStyle(html);
    const transparent = (color: string | undefined): boolean =>
      color === undefined || color === "" || color === "transparent" || /,\s*0\)$/.test(color);
    const background = !transparent(bodyStyle?.backgroundColor)
      ? (bodyStyle?.backgroundColor ?? "")
      : htmlStyle.backgroundColor;
    const scheme = htmlStyle.colorScheme || bodyStyle?.colorScheme || "normal";
    root.classList.toggle("dark", pageIsDark(scheme, background, darkQuery?.matches === true));
  }
  applyScheme();
  const onScheme = (): void => applyScheme();
  darkQuery?.addEventListener?.("change", onScheme);
  cleanups.push(() => darkQuery?.removeEventListener?.("change", onScheme));
  // A theme switch is usually a class, attribute or style on <html> or <body>.
  const schemeObserver =
    typeof MutationObserver === "undefined" ? null : new MutationObserver(onScheme);
  schemeObserver?.observe(document.documentElement, { attributes: true });
  if (document.body !== null) schemeObserver?.observe(document.body, { attributes: true });
  cleanups.push(() => schemeObserver?.disconnect());

  // ---- dragging the pill to a corner ---------------------------------------------------------
  let drag: { x: number; y: number; moved: boolean; id: number } | null = null;
  let suppressClick = false;

  function onPillDown(event: Event): void {
    const pointer = event as PointerEvent;
    if (pointer.button !== 0) return;
    drag = { x: pointer.clientX, y: pointer.clientY, moved: false, id: pointer.pointerId };
  }

  function onPillMove(event: Event): void {
    const pointer = event as PointerEvent;
    if (drag === null) return;
    const dx = pointer.clientX - drag.x;
    const dy = pointer.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!drag.moved) {
      drag.moved = true;
      try {
        (event.currentTarget as HTMLElement).setPointerCapture(drag.id);
      } catch {
        // Capture is a nicety: without it the drag ends if the pointer leaves the pill.
      }
      (event.currentTarget as HTMLElement).classList.add("dragging");
    }
    const next = nearestCorner(
      pointer.clientX,
      pointer.clientY,
      window.innerWidth,
      window.innerHeight,
    );
    if (next !== corner) {
      corner = next;
      const dock = shadow.querySelector(".dock");
      if (dock !== null) dock.className = `dock ${corner}`;
    }
  }

  function onPillUp(): void {
    if (drag?.moved === true) {
      suppressClick = true;
      writeStorage(CORNER_KEY, corner);
      render();
    }
    drag = null;
  }

  // ---- views ------------------------------------------------------------------------------
  function modeText(): string {
    const trace = pageTraceId === null ? undefined : traces.get(pageTraceId);
    const parts = [modeLabel(mode, modeSource) ?? "dev"];
    if (trace !== undefined) parts.push(formatMs(trace.durationMs));
    return parts.join(" · ");
  }

  function bar(action: ActionMessage, wide: boolean): HTMLElement {
    const { before, server, after } = actionBar(action);
    const total = Math.max(before + server + after, 0.1);
    const element = h("span", {
      class: wide ? "bar wide" : "bar",
      part: "bar",
      attrs: {
        role: "img",
        "aria-label": `client ${formatMs(before)}, server ${formatMs(server)}, client ${formatMs(after)}`,
      },
    });
    for (const [cls, ms] of [
      ["client", before],
      ["server", server],
      ["client", after],
    ] as const) {
      if (ms <= 0) continue;
      const segment = h("span", { class: cls });
      segment.style.width = `${(ms / total) * 100}%`;
      element.append(segment);
    }
    return element;
  }

  function lastAction(): ActionMessage | null {
    return actions[actions.length - 1] ?? null;
  }

  function patchesText(action: ActionMessage): string {
    const count = action.patches.count;
    return `${count} ${count === 1 ? "patch" : "patches"} · ${formatMs(actionSpan(action))}`;
  }

  function pill(): HTMLElement {
    const action = lastAction();
    const showing = flash !== null && Date.now() < flash.until ? flash.kind : null;
    let content: Child[];
    let label = "Open Fast mini studio";
    if (showing === "action" && action !== null) {
      const title = actionTitle(action, traces);
      content = [
        h("span", { class: "mark", attrs: { "aria-hidden": "true" } }, "F"),
        h("span", { class: "title" }, title),
        bar(action, false),
        h("span", { class: "stat mono" }, patchesText(action)),
      ];
      label = `Open Fast mini studio: last action ${title}, ${patchesText(action)}`;
    } else if (showing === "hmr" && lastHmr !== null) {
      const first = lastHmr.modules[0];
      const more = lastHmr.modules.length > 1 ? ` and ${lastHmr.modules.length - 1} more` : "";
      const swapped = `${first === undefined ? "module" : basename(first)}${more} swapped`;
      const kept = `${lastHmr.kept} ${lastHmr.kept === 1 ? "signal" : "signals"} kept`;
      content = [
        h("span", { class: "mark", attrs: { "aria-hidden": "true" } }, "F"),
        h("span", { class: "dot sig", attrs: { "aria-hidden": "true" } }),
        h("span", { class: "title mono" }, swapped),
        h("span", { class: "stat" }, kept),
      ];
      label = `Open Fast mini studio: ${swapped}, ${kept}`;
    } else {
      content = [
        h("span", { class: "mark", attrs: { "aria-hidden": "true" } }, "F"),
        h("span", { class: "route mono" }, route),
        h("span", { class: "chip mono" }, modeText()),
        h("span", { class: "dot", attrs: { title: "HMR connected", "aria-hidden": "true" } }),
      ];
      label = `Open Fast mini studio: ${route}, ${modeText()}`;
    }
    return h(
      "button",
      {
        class: "pill",
        part: "pill",
        key: "pill",
        attrs: {
          "aria-label": label,
          "aria-expanded": "false",
          title: "Fast mini studio (⌥F hides it)",
        },
        on: {
          click: () => {
            if (suppressClick) {
              suppressClick = false;
              return;
            }
            openPanel(showing === "action" ? "action" : tab);
          },
          pointerdown: onPillDown,
          pointermove: onPillMove,
          pointerup: onPillUp,
          pointercancel: onPillUp,
        },
      },
      ...content,
    );
  }

  function sourceButton(src: string, key: string, primary = false): HTMLElement {
    const text = editor === true ? "Open in editor" : "Copy file:line";
    return h(
      "button",
      {
        class: primary ? "btn btn-primary" : "btn",
        key,
        attrs: { title: src },
        on: { click: () => openSource(src, key) },
      },
      notice?.key === key ? notice.text : text,
    );
  }

  function errorCard(error: ServerError): HTMLElement {
    const { message, trace } = error;
    const fn = trace?.attrs.fn;
    const name = typeof fn === "string" ? fn.slice(fn.lastIndexOf("#") + 1) : message.name;
    const at = typeof trace?.attrs.errorAt === "string" ? trace.attrs.errorAt : null;
    return h(
      "div",
      { class: "card error", part: "error", attrs: { role: "alert" } },
      h(
        "div",
        { class: "card-head" },
        h(
          "span",
          { class: "chip err mono" },
          message.status === 0 ? "failed" : String(message.status),
        ),
        h(
          "span",
          { class: "card-title" },
          `${message.kind === "rpc" ? "Server function" : "Route"} ${name} failed`,
        ),
        h(
          "button",
          {
            class: "icon-btn",
            key: "error-close",
            attrs: { "aria-label": "Dismiss the error" },
            on: {
              click: () => {
                serverError = null;
                render();
              },
            },
          },
          "×",
        ),
      ),
      h("p", { class: "card-msg mono" }, message.message ?? "No message"),
      at === null ? null : h("span", { class: "note mono" }, at),
      h(
        "div",
        { class: "actions" },
        message.trace === null
          ? null
          : h(
              "a",
              {
                class: "btn",
                attrs: {
                  href: `${mount}#/requests/${encodeURIComponent(message.trace)}`,
                  target: "_blank",
                  rel: "noopener",
                },
              },
              "See request",
            ),
        at === null ? null : sourceButton(at, "error-open", true),
      ),
    );
  }

  function mismatchCard(pin: PinnedMismatch): HTMLElement {
    const { mismatch: m } = pin;
    return h(
      "div",
      { class: "card mismatch", part: "mismatch", attrs: { role: "status" } },
      h(
        "div",
        { class: "card-head" },
        h("span", { class: "chip sig" }, "hydration"),
        h(
          "span",
          { class: "card-title" },
          pin.count > 1 ? `${pin.count} hydration mismatches` : "Hydration mismatch",
        ),
        h(
          "button",
          {
            class: "icon-btn",
            key: "mismatch-close",
            attrs: { "aria-label": "Dismiss the mismatch" },
            on: {
              click: () => {
                mismatch = null;
                drawMarks();
                render();
              },
            },
          },
          "×",
        ),
      ),
      m.server === null
        ? h("p", { class: "card-msg mono" }, m.what)
        : h(
            "div",
            { class: "sides" },
            h(
              "div",
              { class: "side" },
              h("div", { class: "k" }, "Server"),
              h("div", { class: "v mono" }, m.server),
            ),
            h(
              "div",
              { class: "side" },
              h("div", { class: "k" }, "Browser"),
              h("div", { class: "v mono" }, m.browser ?? ""),
            ),
          ),
      pin.src === null ? null : h("span", { class: "note mono" }, pin.src),
      pin.src === null
        ? null
        : h("div", { class: "actions" }, sourceButton(pin.src, "mismatch-open")),
    );
  }

  function actionTab(): HTMLElement {
    const action = lastAction();
    if (action === null) {
      return h(
        "div",
        { class: "body" },
        h(
          "p",
          { class: "empty" },
          "Nothing yet. Click something in your app and what it caused shows here: the event, server calls and their SQL, signals written and DOM patched.",
        ),
      );
    }
    const rows = chainRows(action, traces);
    const firstTrace = action.calls.find((call) => call.trace !== null)?.trace ?? null;
    return h(
      "div",
      { class: "body" },
      h(
        "div",
        { class: "card-head" },
        h("span", { class: "card-title" }, actionTitle(action, traces)),
        h("span", { class: "stat mono" }, patchesText(action)),
      ),
      bar(action, true),
      h(
        "div",
        { class: "legend" },
        h("span", {}, h("span", { class: "dot sig" }), "browser"),
        h("span", {}, h("span", { class: "dot srv" }), "server"),
      ),
      h(
        "ol",
        { class: "chain", part: "chain" },
        ...rows.map((row) =>
          h(
            "li",
            {},
            h("span", { class: "at mono" }, `+${formatMs(row.at)}`),
            h("span", { class: `kind ${row.kind}` }, row.kind),
            h(
              "span",
              { class: "what" },
              h("span", { class: "mono" }, row.label),
              row.detail === "" ? null : h("span", { class: "detail mono" }, row.detail),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "actions" },
        h(
          "a",
          {
            class: "btn",
            attrs: {
              href:
                firstTrace === null
                  ? mount
                  : `${mount}#/requests/${encodeURIComponent(firstTrace)}`,
              target: "_blank",
              rel: "noopener",
            },
          },
          "Full timeline",
        ),
        action.event.src === null ? null : sourceButton(action.event.src, "action-open"),
      ),
    );
  }

  function signalTable(nodes: GraphNode[]): HTMLElement {
    if (nodes.length === 0)
      return h("p", { class: "empty" }, "This component declares and reads no signals.");
    return h(
      "table",
      { class: "signals" },
      h("thead", {}, h("tr", {}, h("th", {}, "signal"), h("th", {}, "kind"), h("th", {}, "value"))),
      h(
        "tbody",
        {},
        ...nodes.map((node) =>
          h(
            "tr",
            {},
            h("td", { class: "mono" }, node.name ?? node.id),
            h("td", {}, node.type),
            h("td", { class: "mono" }, formatValue(node.value)),
          ),
        ),
      ),
    );
  }

  function inspectTab(): HTMLElement {
    if (pinned === null || !pinned.isConnected) {
      return h(
        "div",
        { class: "body" },
        h(
          "p",
          { class: "empty" },
          xray
            ? "Hover your app to see each node's component and source. Click one to pin it here."
            : "Turn on X-ray (⌥X), then hover your app to see each node's component and source.",
        ),
        xray
          ? null
          : h(
              "div",
              { class: "actions" },
              h(
                "button",
                { class: "btn btn-primary", key: "xray-on", on: { click: () => setXray(true) } },
                "Turn on X-ray",
              ),
            ),
      );
    }
    const src = pinned.getAttribute("data-fast-src") ?? "";
    const component = pinned.closest("[data-fast-c]")?.getAttribute("data-fast-c") ?? null;
    const graph = localGraph();
    const changed = lastChange(src);
    return h(
      "div",
      { class: "body", part: "inspect" },
      h(
        "div",
        { class: "card-head" },
        h("span", { class: "card-title" }, componentName(component)),
        h("span", { class: "chip sig mono" }, `<${pinned.tagName.toLowerCase()}>`),
      ),
      h(
        "div",
        { class: "kv" },
        h("span", {}, "source"),
        h("span", { class: "mono" }, src),
        h("span", {}, "component"),
        h("span", { class: "mono" }, component ?? "none"),
        h("span", {}, "last change"),
        h(
          "span",
          { class: "mono" },
          changed === null ? "none since load" : `${ago(changed.at)} · ${dataPath(changed)}`,
        ),
      ),
      h("div", { class: "actions" }, sourceButton(src, "inspect-open", true)),
      h("span", { class: "eyebrow" }, "Signals it reads"),
      component === null || graph === null
        ? h(
            "p",
            { class: "empty" },
            graph === null
              ? "The bridge is not running on this page."
              : "No component owns this node.",
          )
        : signalTable(signalsOf(component, graph)),
    );
  }

  function speedTab(): HTMLElement {
    const row = typeof speed === "object" ? speed : null;
    const current = row?.renderMode ?? mode;
    const trace = pageTraceId === null ? undefined : traces.get(pageTraceId);
    const timings = documentTimings;
    return h(
      "div",
      { class: "body", part: "speed" },
      h("span", { class: "card-title" }, row?.label ?? modeLabel(current, modeSource) ?? "dev"),
      h("p", { class: "empty" }, modeWords(current)),
      h(
        "p",
        { class: "empty" },
        speed === "loading"
          ? "Reading the Speed report…"
          : (row?.reason ?? "No Speed report for this route yet."),
      ),
      row?.at == null ? null : h("p", { class: "empty mono" }, row.at),
      row?.frozen == null || row.frozen.length === 0
        ? null
        : h(
            "p",
            { class: "empty" },
            `${row.frozen.map((read) => `${read.what} (${read.at})`).join(", ")} frozen at build. ` +
              'Declare renderMode = "ssr" for a per-request value.',
          ),
      h(
        "div",
        { class: "grid-4" },
        ...(
          [
            ["server", formatMs(row?.serverP50 ?? trace?.durationMs)],
            ["paint", formatMs(timings?.firstPaint)],
            ["hydrate", formatMs(timings?.hydrate)],
            ["JS", formatBytes(timings?.jsBytes)],
          ] as const
        ).map(([k, v]) =>
          h(
            "div",
            { class: "tile" },
            h("div", { class: "k" }, k),
            h("div", { class: "v mono" }, v),
          ),
        ),
      ),
      h(
        "div",
        { class: "modes", attrs: { role: "list", "aria-label": "Render modes" } },
        ...MODES.map((m) => {
          const classes = ["mode", "mono"];
          const notes: string[] = [];
          if (Object.is(m, current)) {
            classes.push("current");
            notes.push("current");
          }
          if (row?.suggestion?.mode === m) {
            classes.push("suggested");
            notes.push("suggested");
          }
          return h(
            "div",
            {
              class: classes.join(" "),
              attrs: { role: "listitem", "aria-label": [m, ...notes].join(", ") },
            },
            m,
          );
        }),
      ),
      row?.suggestion == null ? null : h("p", { class: "empty" }, row.suggestion.why),
      h(
        "div",
        { class: "actions" },
        h(
          "a",
          { class: "btn", attrs: { href: `${mount}#/speed`, target: "_blank", rel: "noopener" } },
          "See in Speed",
        ),
      ),
    );
  }

  function panel(): HTMLElement {
    const tabs: [Tab, string][] = [
      ["action", "Last action"],
      ["inspect", "Inspect"],
      ["speed", "Speed"],
    ];
    return h(
      "section",
      { class: "panel", part: "panel", attrs: { "aria-label": "Fast mini studio" } },
      h(
        "div",
        { class: "panel-head" },
        h("span", { class: "mark", attrs: { "aria-hidden": "true" } }, "F"),
        h("span", { class: "route mono" }, route),
        h(
          "button",
          {
            class: "mode-btn mono",
            key: "mode",
            attrs: { "aria-label": `Render mode ${modeText()}, open Speed` },
            on: { click: () => openPanel("speed") },
          },
          modeText(),
        ),
        h("span", {
          class: "dot",
          attrs: { title: "HMR connected", role: "img", "aria-label": "HMR connected" },
        }),
        h(
          "button",
          {
            class: "icon-btn",
            key: "xray",
            attrs: {
              "aria-label": "X-ray (⌥X)",
              "aria-pressed": String(xray),
              title: "X-ray (⌥X)",
            },
            on: { click: () => setXray(!xray) },
          },
          "◎",
        ),
        h(
          "a",
          {
            class: "icon-btn",
            attrs: {
              href: mount,
              target: "_blank",
              rel: "noopener",
              "aria-label": "Open full Studio",
              title: "Open full Studio",
            },
          },
          "↗",
        ),
        h(
          "button",
          {
            class: "icon-btn",
            key: "collapse",
            attrs: { "aria-label": "Collapse to the pill", title: "Collapse" },
            on: {
              click: () => {
                open = false;
                render();
                (shadow.querySelector('[data-part="pill"]') as HTMLElement | null)?.focus();
              },
            },
          },
          "–",
        ),
      ),
      h(
        "div",
        { class: "tabs", attrs: { role: "tablist" } },
        ...tabs.map(([id, text]) =>
          h(
            "button",
            {
              class: "tab",
              key: `tab-${id}`,
              attrs: { role: "tab", "aria-selected": String(tab === id), id: `mini-tab-${id}` },
              on: { click: () => openPanel(id) },
            },
            text,
          ),
        ),
      ),
      h(
        "div",
        { class: "tabpanel", attrs: { role: "tabpanel", "aria-labelledby": `mini-tab-${tab}` } },
        tab === "action" ? actionTab() : tab === "inspect" ? inspectTab() : speedTab(),
      ),
    );
  }

  function render(): void {
    const focused = (shadow.activeElement as HTMLElement | null)?.getAttribute("data-key") ?? null;
    if (hidden) {
      ui.replaceChildren();
      drawMarks();
      return;
    }
    const dock = h("div", { class: `dock ${corner}` });
    // Nearest the pill first: the dock's direction puts it at the corner.
    dock.append(open ? panel() : pill());
    if (serverError !== null) dock.append(errorCard(serverError));
    if (mismatch !== null) dock.append(mismatchCard(mismatch));
    ui.replaceChildren(dock);
    drawMarks();
    if (focused !== null) {
      (shadow.querySelector(`[data-key="${focused}"]`) as HTMLElement | null)?.focus();
    }
  }

  // ---- hand-off with the error overlay ----------------------------------------------------
  // The overlay asks before it shows a rejection: a failed server call is this card's.
  // Only that call's own rejection; hidden with ⌥F, the card is not seen, so the overlay
  // keeps it. One held before the call's body was read goes back if it was not the call's.
  const giveBack = (reason: Error): void => {
    const show = (window as unknown as { __fastShowError?: (...args: string[]) => void })
      .__fastShowError;
    show?.("Unhandled rejection", reason.message, reason.stack ?? "");
  };
  const claim = (reason: unknown): boolean => !hidden && claimServerRejection(reason, giveBack);
  (
    window as unknown as { __fastServerFailure?: (reason: unknown) => boolean }
  ).__fastServerFailure = claim;
  cleanups.push(() => {
    const target = window as unknown as { __fastServerFailure?: unknown };
    if (Object.is(target.__fastServerFailure, claim)) delete target.__fastServerFailure;
  });

  cleanups.push(subscribeLocal(onMessage));
  fetchTrace(pageTraceId);
  render();

  function mountHost(): void {
    (document.body ?? document.documentElement).append(host);
    applyScheme();
  }
  if (document.body !== null) mountHost();
  else document.addEventListener("DOMContentLoaded", mountHost, { once: true });

  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    if (flashTimer !== null) clearTimeout(flashTimer);
    host.remove();
  };
}

function adoptStyles(shadow: ShadowRoot): void {
  // A constructed sheet is not an inline <style>, so the page's CSP style-src never sees it.
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(MINI_CSS);
    shadow.adoptedStyleSheets = [sheet];
    return;
  } catch {
    // An engine without constructable sheets: a style element, lent the page's nonce.
  }
  const style = document.createElement("style");
  const nonced = document.querySelector<HTMLElement>("script[nonce], style[nonce]");
  if (nonced?.nonce) style.nonce = nonced.nonce;
  style.textContent = MINI_CSS;
  shadow.append(style);
}
