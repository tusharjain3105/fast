// Dev only (PRD-85 FR2): Studio's `highlight` and `select`, arriving over the reactivity socket
// or `fast studio`'s postMessage channel, mark the element they name. Either channel is outside
// the page's control, so a target is accepted only in the exact shape below.

export interface LiveTarget {
  /** A component id, as in `data-fast-c` ("pages/todos/page.tsx#TodoItem"). */
  component?: string;
  /** A source tag, as in `data-fast-src` ("pages/todos/page.tsx:30"). */
  src?: string;
}

export type MarkKind = "highlight" | "select";

const TARGET_MAX = 300;
const OUTLINES: Record<MarkKind, string> = {
  highlight: "2px dashed #2563EB",
  select: "2px solid #C2410C",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || value.length > TARGET_MAX) return null;
  // Control characters never appear in a file path or component id.
  return /[\u0000-\u001f\u007f]/.test(value) ? null : value;
}

/** The target, if it is one; `null` clears the mark; `undefined` means the value is malformed. */
export function parseLiveTarget(value: unknown): LiveTarget | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const target: LiveTarget = {};
  if (value.component !== undefined) {
    const component = cleanString(value.component);
    if (component === null) return undefined;
    target.component = component;
  }
  if (value.src !== undefined) {
    const src = cleanString(value.src);
    if (src === null) return undefined;
    target.src = src;
  }
  return target.component === undefined && target.src === undefined ? undefined : target;
}

/** A `highlight` or `select` command, from either channel, or null for anything else. */
export function parseLiveCommand(
  data: unknown,
): { kind: MarkKind; target: LiveTarget | null } | null {
  if (!isRecord(data)) return null;
  if (data.type !== "highlight" && data.type !== "select") return null;
  const target = parseLiveTarget(data.target);
  return target === undefined ? null : { kind: data.type, target };
}

function findTarget(root: ParentNode, target: LiveTarget): HTMLElement | null {
  // Compared as attribute values rather than built into a selector, so no escaping is needed.
  const attribute = target.component !== undefined ? "data-fast-c" : "data-fast-src";
  const wanted = target.component ?? target.src;
  for (const element of root.querySelectorAll(`[${attribute}]`)) {
    if (Object.is(element.getAttribute(attribute), wanted) && element instanceof HTMLElement) {
      return element;
    }
  }
  return null;
}

type MutationGuard = (mutate: () => void) => void;

let guard: MutationGuard = (mutate) => mutate();

/** The live recorder wraps the marks' own style changes so they never count as DOM patches. */
export function _setMarkMutationGuard(next: MutationGuard | null): void {
  guard = next ?? ((mutate) => mutate());
}

const marked: Record<MarkKind, { element: HTMLElement; previous: string } | null> = {
  highlight: null,
  select: null,
};

/** Outlines the element `target` names (the first one), or clears the mark with null. */
export function markLiveTarget(kind: MarkKind, target: LiveTarget | null): HTMLElement | null {
  const element = target === null ? null : findTarget(document, target);
  guard(() => {
    const current = marked[kind];
    if (current !== null) current.element.style.outline = current.previous;
    marked[kind] = null;
    if (element === null) return;
    marked[kind] = { element, previous: element.style.outline };
    element.style.outline = OUTLINES[kind];
  });
  if (element !== null && kind === "select") element.scrollIntoView?.({ block: "nearest" });
  return element;
}

/** Test seam: forget every mark without touching the DOM. */
export function _resetLiveMarks(): void {
  marked.highlight = null;
  marked.select = null;
  guard = (mutate) => mutate();
}
