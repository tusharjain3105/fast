// Dev only (PRD-85): the live recorder and `fast studio`'s frame helper both need to hear
// pushState and replaceState. One shared wrapper serves both, so neither wraps the other's
// wrapper and the browser's own methods come back when the last watcher stops, in any order.

type Watcher = () => void;

const METHODS = ["pushState", "replaceState"] as const;
const watchers = new Set<Watcher>();
let installed: {
  target: History;
  native: Record<(typeof METHODS)[number], History["pushState"]>;
} | null = null;
const wrappers: Partial<Record<(typeof METHODS)[number], History["pushState"]>> = {};

function notify(): void {
  for (const watcher of [...watchers]) watcher();
}

function install(): void {
  const target = history;
  const native = { pushState: target.pushState, replaceState: target.replaceState };
  installed = { target, native };
  for (const method of METHODS) {
    const original = native[method];
    const wrapper = function watchedHistory(
      this: History,
      ...args: Parameters<History["pushState"]>
    ): void {
      original.apply(this, args);
      // After the router's own work in this task, as a navigation listener would see it.
      queueMicrotask(notify);
    };
    wrappers[method] = wrapper;
    target[method] = wrapper;
  }
}

function uninstall(): void {
  if (installed === null) return;
  const { target, native } = installed;
  for (const method of METHODS) {
    // Someone wrapped after us: taking ours out would drop theirs, so ours stays in place,
    // forwarding to the native method with nobody listening.
    if (Object.is(target[method], wrappers[method])) target[method] = native[method];
  }
  installed = null;
}

/** Calls `watcher` after every pushState and replaceState (and popstate); returns its stop. */
export function watchHistory(watcher: Watcher): () => void {
  if (installed === null) install();
  watchers.add(watcher);
  window.addEventListener("popstate", watcher);
  return () => {
    window.removeEventListener("popstate", watcher);
    if (!watchers.delete(watcher)) return;
    if (watchers.size === 0) uninstall();
  };
}
