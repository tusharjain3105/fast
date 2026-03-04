// ---------------------------------------------------------------------------
// ssr/hydrate.ts — Client-side hydration runtime for Fast.
//
// hydrate(root, signals) locates elements marked with data-fast-id, finds the
// <!--fast-->...<!--/fast--> comment markers inside, and wires a signal
// subscription that updates the text content between the markers whenever
// the reactive value changes. No DOM structure is created or removed during
// hydration — the server-rendered HTML is reused intact.
// ---------------------------------------------------------------------------

import type { Computed } from "../reactivity/compute";

// Coerce signal value to display string.
function stringify(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

export function hydrate(root: Element, signals: Record<string, Computed<unknown>>): void {
  const marked = root.querySelectorAll("[data-fast-id]");

  for (const el of Array.from(marked)) {
    const id = el.getAttribute("data-fast-id");
    if (!id) continue;

    const signal = signals[id];
    if (!signal) continue;

    // Locate the <!--fast--> ... <!--/fast--> comment pair inside this element.
    // In SSR-rendered HTML, each reactive expression is wrapped in these markers.
    let startComment: ChildNode | null = null;
    let endComment: ChildNode | null = null;

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.COMMENT_NODE) {
        if (child.nodeValue === "fast") startComment = child;
        else if (child.nodeValue === "/fast") endComment = child;
      }
    }

    if (!startComment || !endComment) continue;

    const start = startComment;
    const end = endComment;

    // Subscribe to signal changes. When the value changes, replace all nodes
    // between the two comment markers with a fresh text node.
    // This preserves the marker structure so further subscriptions still work.
    signal.subscribe((val) => {
      // Remove existing nodes between markers.
      let node: ChildNode | null = start.nextSibling;
      while (node && node !== end) {
        const next: ChildNode | null = node.nextSibling;
        el.removeChild(node);
        node = next;
      }
      // Insert new text content.
      el.insertBefore(document.createTextNode(stringify(val)), end);
    });
  }
}
