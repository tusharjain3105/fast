// PRD-150 U15: when a flow moves to a new step, the step's first heading takes focus and
// the step is announced through a polite live region. Not on first render. A flow handle
// asks for it as it adopts the new state; the <Switch> (or run.Screen) that swaps in the
// new step's content claims the request in the same flush and moves focus there.

import { _fastElementById } from "./trusted-html";

const REGION_ID = "fast-step-announcer";
const HEADINGS = "h1, h2, h3, h4, h5, h6";

interface StepRequest {
  readonly title: string | null;
}

let pending: StepRequest | null = null;

/**
 * A flow handle moved to a new step. A Switch that swaps its branch before the next
 * microtask claims it; when none does, an explicit title is still announced.
 */
export function _requestStepFocus(title: string | null): void {
  if (typeof document === "undefined") return;
  const request: StepRequest = { title };
  pending = request;
  queueMicrotask(() => {
    if (!Object.is(pending, request)) return;
    pending = null;
    if (request.title) announce(request.title);
  });
}

/**
 * Called by a Switch that just swapped in `nodes`: when a step change is waiting and the
 * new branch has a heading, that heading takes focus. A branch without one (a status
 * line reading the same run) leaves the request to the Switch that shows the step.
 */
export function _claimStepFocus(nodes: readonly Node[]): void {
  const request = pending;
  if (!request) return;
  const heading = firstHeading(nodes);
  if (!heading) return;
  pending = null;
  focusHeading(heading, request);
}

function prefersReducedMotion(): boolean {
  try {
    return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

function firstHeading(nodes: readonly Node[]): HTMLElement | null {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(HEADINGS)) return node as HTMLElement;
    const inner = node.querySelector(HEADINGS);
    if (inner) return inner as HTMLElement;
  }
  return null;
}

function focusHeading(heading: HTMLElement, request: StepRequest): void {
  // A heading is not focusable on its own; -1 lets a script focus it without adding a tab stop.
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
  heading.scrollIntoView?.({
    block: "nearest",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
  const text = request.title ?? heading.textContent?.trim() ?? "";
  if (text) announce(text);
}

function region(): HTMLElement {
  const existing = _fastElementById(REGION_ID);
  if (existing) return existing as HTMLElement;
  const created = document.createElement("div");
  created.id = REGION_ID;
  created.setAttribute("aria-live", "polite");
  created.setAttribute("aria-atomic", "true");
  // Visually hidden, still read: set through the CSSOM, which a style-src policy allows.
  Object.assign(created.style, {
    position: "absolute",
    width: "1px",
    height: "1px",
    margin: "-1px",
    padding: "0",
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
    border: "0",
  });
  document.body.appendChild(created);
  return created;
}

/** Says `text` through the page's polite live region. */
export function announce(text: string): void {
  if (typeof document === "undefined" || !document.body) return;
  const live = region();
  // Emptied first, so the same title twice is still read.
  live.textContent = "";
  setTimeout(() => {
    live.textContent = text;
  }, 50);
}
