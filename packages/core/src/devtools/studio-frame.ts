// Dev only, and only when `fast studio` frames the app (PRD-154 step 2): tells Studio which page
// is showing, hands it the element the developer Alt-clicks, and forwards Cmd J, which a page
// in a frame would otherwise keep. Messages go to Studio's own origins and nowhere else.
// Studio's `highlight` and `select` (PRD-85) come back the same way, from those origins only.

import { markLiveTarget, parseLiveCommand } from "./highlight";
import { watchHistory } from "./history-watch";

interface PickedElement {
  tag: string;
  id: string | null;
  classes: string[];
  text: string;
  selector: string;
}

const TEXT_MAX = 80;
const PICK_OUTLINE = "2px solid #C2410C";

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
  const onClick = (event: MouseEvent): void => {
    if (!event.altKey || !(event.target instanceof Element)) return;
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
  const onMessage = (event: MessageEvent): void => {
    if (!origins.includes(event.origin)) return;
    if ((event.data as { type?: unknown } | null)?.type === "clear-pick") {
      unmark();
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
