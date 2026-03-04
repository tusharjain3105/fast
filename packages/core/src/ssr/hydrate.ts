// ---------------------------------------------------------------------------
// ssr/hydrate.ts — Client-side hydration runtime for Fast.
// ---------------------------------------------------------------------------

import {
  _getHydrationRegistry,
  _resetSSRRegistry,
  _setHydrating,
} from "../reactivity/env";
import type { FastComponent } from "../dom/h";

// Coerce signal value to display string.
function stringify(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

export function hydrate(root: Element, signals: Record<string, any>): void {
  const marked = root.querySelectorAll("[data-fast-hydratable]");

  for (const el of Array.from(marked)) {
    // Collect all markers inside this element.
    const children = Array.from(el.childNodes);
    const markers: { id: string; start: ChildNode; end?: ChildNode }[] = [];

    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (node.nodeType === Node.COMMENT_NODE && node.nodeValue?.startsWith("fast:")) {
        const id = node.nodeValue.split(":")[1];
        markers.push({ id, start: node });
      } else if (node.nodeType === Node.COMMENT_NODE && node.nodeValue === "/fast") {
        // Find the last marker that hasn't been closed.
        for (let j = markers.length - 1; j >= 0; j--) {
          if (!markers[j].end) {
            markers[j].end = node;
            break;
          }
        }
      }
    }

    for (const marker of markers) {
      if (!marker.end) continue;
      const signal = signals[marker.id];
      if (!signal || typeof signal.subscribe !== "function") continue;

      const start = marker.start;
      const end = marker.end;

      signal.subscribe((val: unknown) => {
        let node: ChildNode | null = start.nextSibling;
        while (node && node !== end) {
          const next: ChildNode | null = node.nextSibling;
          el.removeChild(node);
          node = next;
        }
        el.insertBefore(document.createTextNode(stringify(val)), end);
      });
    }
  }
}

/**
 * Hydrates an existing server-rendered Fast app.
 */
export function hydrateApp(Page: FastComponent): void {
  _resetSSRRegistry();
  _setHydrating(true);

  try {
    // Run the component to populate the hydration registry with signals.
    Page({});

    const signals = _getHydrationRegistry();
    hydrate(document.body, signals);
  } finally {
    _setHydrating(false);
    _resetSSRRegistry();
  }
}
