// Scrolls a navigation's hash target into view, as a full page load would. The
// scroll waits for the Outlet to report the new page in the DOM: a server-nav or
// loader page arrives after a fetch, and until then the old page is on screen,
// possibly with an element of the same id.

// Long enough for content a page renders after it mounts; a target that never shows is dropped.
const LATE_TARGET_WAIT_MS = 5000;

// Any of these means the user has taken over the scroll position.
const USER_SCROLL_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

let pendingId: string | null = null;
// The absolute URL the navigation pushed, so its own hashchange is not taken for the user's.
let navigatedHref: string | null = null;
let stopWaiting: (() => void) | null = null;

// Start anchors of every Outlet. Only the router's own navigate() asks, to know
// whether a page will report in at all.
const outletAnchors = new Set<Node>();

export function _registerOutletAnchor(anchor: Node): void {
  outletAnchors.add(anchor);
}

function hasLiveOutlet(): boolean {
  for (const anchor of outletAnchors) {
    if (anchor.isConnected) return true;
    // A fragment root is an Outlet built but not inserted yet; anything else has left the page.
    if (!(anchor.getRootNode() instanceof DocumentFragment)) outletAnchors.delete(anchor);
  }
  return false;
}

function hashTargetId(href: string): string {
  let hash = "";
  try {
    hash = new URL(href, "http://localhost").hash;
  } catch {
    return "";
  }
  if (hash.length < 2) return "";
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return hash.slice(1);
  }
}

function scrollToId(id: string): boolean {
  const target = document.getElementById(id);
  if (target === null) return false;
  target.scrollIntoView();
  return true;
}

/**
 * Drops any scroll still owed to an earlier navigation. The url store calls it on
 * popstate, navigate() at the start of every navigation, and user input at any
 * point from the navigation to the end of the wait.
 */
export function _cancelHashScroll(): void {
  pendingId = null;
  navigatedHref = null;
  stopWaiting?.();
  stopWaiting = null;
  stopWatchingInput();
}

const INPUT_OPTIONS: AddEventListenerOptions = { capture: true, passive: true };

function onUserInput(): void {
  _cancelHashScroll();
}

function watchInput(): void {
  for (const type of USER_SCROLL_EVENTS) window.addEventListener(type, onUserInput, INPUT_OPTIONS);
}

function stopWatchingInput(): void {
  if (typeof window === "undefined") return;
  for (const type of USER_SCROLL_EVENTS) {
    window.removeEventListener(type, onUserInput, INPUT_OPTIONS);
  }
}

/**
 * A hashchange means the user followed a same-page hash link, unless it reports
 * the URL the navigation itself just pushed (some environments fire one for pushState).
 */
export function _hashChanged(): void {
  if (navigatedHref !== null && window.location.href === navigatedHref) return;
  _cancelHashScroll();
}

/**
 * Called by navigate() just before it writes the new href. The scroll runs when
 * the Outlet reports the page settled, or straight away in an app with no Outlet.
 * From here on, a user who scrolls has taken over, even while the page still loads.
 */
export function _queueHashScroll(href: string): void {
  _cancelHashScroll();
  const id = hashTargetId(href);
  if (id === "") return;
  pendingId = id;
  try {
    navigatedHref = new URL(href, window.location.href).href;
  } catch {
    navigatedHref = null;
  }
  watchInput();
}

/** navigate() calls this after the href write, for apps that render without an Outlet. */
export function _settleWithoutOutlet(): void {
  if (pendingId === null || hasLiveOutlet()) return;
  _pageSettled();
}

/** The Outlet calls this once the page for the current href is in the DOM. */
export function _pageSettled(): void {
  const id = pendingId;
  if (id === null || typeof document === "undefined") return;
  pendingId = null;
  if (scrollToId(id)) {
    stopWatchingInput();
    return;
  }
  window.scrollTo(0, 0);
  waitForTarget(id);
}

function waitForTarget(id: string): void {
  if (typeof MutationObserver === "undefined") {
    stopWatchingInput();
    return;
  }
  const observer = new MutationObserver(() => {
    if (scrollToId(id)) _cancelHashScroll();
  });
  const timer = setTimeout(_cancelHashScroll, LATE_TARGET_WAIT_MS);
  stopWaiting = () => {
    observer.disconnect();
    clearTimeout(timer);
  };
  observer.observe(document.body, { childList: true, subtree: true });
}
