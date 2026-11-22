// ---------------------------------------------------------------------------
// portal.ts — Portal and PortalTarget components.
//
// Portal renders its children into a different DOM node than its logical
// parent position. A comment-like anchor span stays at the logical position
// so that lifecycle events and logical event bubbling work correctly.
//
// PortalTarget declares a named DOM slot that Portal components can target
// by name instead of a CSS selector.
//
// Logical event bubbling: events from portaled content are intercepted and
// re-dispatched from the anchor, so they bubble through the logical parent
// chain rather than the physical DOM tree at the portal target.
// ---------------------------------------------------------------------------

import { _ssrStringMode, isSSR } from "../reactivity/env";
import { registerLifecycle } from "./events";
import { _queryAllOutsideTrustedHtml, _queryOutsideTrustedHtml } from "./trusted-html";

// ---------------------------------------------------------------------------
// PortalTarget registry — maps name → Element.
// Module-level so any Portal anywhere in the tree can resolve a named target.
// ---------------------------------------------------------------------------
const _portalTargetRegistry = new Map<string, Element>();

export function _registerPortalTarget(name: string, el: Element): void {
  _portalTargetRegistry.set(name, el);
}

export function _deregisterPortalTarget(name: string): void {
  _portalTargetRegistry.delete(name);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Resolve the target Element for a portal.
// - undefined / falsy → document.body
// - starts with '#', '.', '[' → CSS selector
// - plain string → named PortalTarget registry lookup
function resolveTarget(to: string | undefined): Element | null {
  if (!to) return document.body;
  if (to.startsWith("#") || to.startsWith(".") || to.startsWith("[")) {
    return document.querySelector(to);
  }
  return _portalTargetRegistry.get(to) ?? null;
}

function toNodeArray(children: Node | Node[] | undefined): Node[] {
  if (!children) return [];
  return Array.isArray(children) ? children : [children];
}

// Event types intercepted for logical bubbling.
const PORTAL_EVENTS = ["click", "input", "change", "submit", "keydown", "keyup"] as const;

// ---------------------------------------------------------------------------
// Portal
// ---------------------------------------------------------------------------

export interface PortalProps {
  to?: string;
  children?: Node | Node[];
}

// Portal renders children into a resolved target DOM node (default: document.body).
//
// At the logical call-site, an invisible anchor <span> is returned. This
// anchor element is needed so that:
//   - registerLifecycle() can store the onUnmount cleanup handler.
//   - Show/For can detect an Element and invoke fireUnmountLifecycles when
//     the logical parent is hidden.
//   - Re-dispatched events bubble through the logical parent chain.
//
// Children are appended directly to the target without a wrapper element.
export function Portal({ to, children }: PortalProps): Node {
  // SSR: render inline with a data-portal marker (hidden via display:none).
  // A hydration script (hydratePortals) will move the content client-side.
  if (_ssrStringMode) {
    const targetName = to ?? "body";
    let childHtml = "";
    if (children !== null && children !== undefined) {
      if (Array.isArray(children)) {
        childHtml = (children as unknown[]).map((c) => (c != null ? String(c) : "")).join("");
      } else {
        // SafeHtml.toString() returns the raw HTML string — safe to inline.
        childHtml = String(children);
      }
    }
    return `<div data-portal="${targetName}" style="display:none">${childHtml}</div>` as unknown as Node;
  }

  // Resolve the target at mount time.
  const target = resolveTarget(to);
  if (!target) {
    throw new Error(`Portal: target "${to ?? "body"}" not found`);
  }

  // Collect child nodes and append directly to the target.
  const nodes = toNodeArray(children);
  for (const node of nodes) {
    target.appendChild(node);
  }

  // Anchor element placed at the logical position.
  // display:none keeps it invisible; zero dimensions prevent layout impact.
  const anchor = document.createElement("span");
  anchor.setAttribute("data-portal-anchor", "");
  anchor.style.cssText = "display:none;position:absolute;width:0;height:0;overflow:hidden";

  // ---------------------------------------------------------------------------
  // Logical event bubbling.
  // Add a bubbling listener on each portaled node. When a portaled node (or
  // any of its descendants) fires an event, the listener:
  //   1. Stops the event from propagating further up the physical DOM.
  //   2. Dispatches an equivalent event from the anchor, which then bubbles
  //      through the logical parent chain and triggers registered handlers.
  // ---------------------------------------------------------------------------
  const captureListeners = new Map<string, EventListener>();
  for (const eventType of PORTAL_EVENTS) {
    const listener: EventListener = (e: Event) => {
      // Block physical bubbling to the target's DOM ancestors.
      e.stopPropagation();
      // Re-dispatch from the logical anchor so handlers on logical parents fire.
      try {
        const cloned = new (e.constructor as typeof Event)(e.type, {
          bubbles: true,
          cancelable: e.cancelable,
        });
        anchor.dispatchEvent(cloned);
      } catch {
        anchor.dispatchEvent(new Event(e.type, { bubbles: true, cancelable: e.cancelable }));
      }
    };
    captureListeners.set(eventType, listener);
    for (const node of nodes) {
      if (node instanceof Element) {
        node.addEventListener(eventType, listener);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Cleanup — fired by fireUnmountLifecycles when the logical parent unmounts.
  // ---------------------------------------------------------------------------
  registerLifecycle(anchor, "unmount", () => {
    // Remove portaled nodes from wherever they currently live.
    for (const node of nodes) {
      if (node.parentNode) node.parentNode.removeChild(node);
    }
    // Deregister event re-dispatch listeners to avoid memory leaks.
    for (const [eventType, listener] of captureListeners) {
      for (const node of nodes) {
        if (node instanceof Element) {
          node.removeEventListener(eventType, listener);
        }
      }
    }
  });

  return anchor;
}

// ---------------------------------------------------------------------------
// PortalTarget
// ---------------------------------------------------------------------------

export interface PortalTargetProps {
  name: string;
}

// PortalTarget declares a named DOM slot.
// Any Portal with `to="<name>"` will append its children here.
export function PortalTarget({ name }: PortalTargetProps): Node {
  // SSR: emit a marker div so hydratePortals can locate the target.
  if (_ssrStringMode || isSSR) {
    return `<div data-portal-target="${name}"></div>` as unknown as Node;
  }

  const el = document.createElement("div");
  el.setAttribute("data-portal-target", name);

  _registerPortalTarget(name, el);

  // Deregister when this slot is removed from the DOM.
  registerLifecycle(el, "unmount", () => {
    _deregisterPortalTarget(name);
  });

  return el;
}

// ---------------------------------------------------------------------------
// hydratePortals — client-side hydration of SSR portal markers.
//
// Call once after inserting SSR-rendered HTML into the live DOM.
// Moves each [data-portal] element's children to the correct target and
// removes the now-empty wrapper.
// ---------------------------------------------------------------------------
export function hydratePortals(root: Element | Document = document): void {
  const doc = root instanceof Document ? root : (root.ownerDocument ?? document);
  // A portal marker inside innerHTML content is the app's markup, not a portal.
  for (const el of _queryAllOutsideTrustedHtml(root, "[data-portal]")) {
    const targetName = el.getAttribute("data-portal");
    if (!targetName) continue;

    let target: Element | null;
    try {
      if (targetName === "body") {
        target = document.body;
      } else if (
        targetName.startsWith("#") ||
        targetName.startsWith(".") ||
        targetName.startsWith("[")
      ) {
        target = _queryOutsideTrustedHtml(document, targetName);
      } else {
        target = _queryOutsideTrustedHtml(doc, `[data-portal-target="${targetName}"]`);
      }
    } catch {
      // Not a valid selector: this portal has no target, and the rest still move.
      continue;
    }

    if (!target) continue;

    // Move children from the SSR wrapper to the actual target node.
    while (el.firstChild) {
      target.appendChild(el.firstChild);
    }
    el.remove();
  }
}
