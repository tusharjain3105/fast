// A render with no request behind it: `fast build` pre-rendering a static page, or
// buildStaticPages() writing HTML for a host with no Fast server. Code that needs the
// visitor (a flow's use()) asks here and refuses, rather than baking one answer into
// a file everyone is served.

import { AsyncLocalStorage } from "node:async_hooks";

const prebuild = new AsyncLocalStorage<true>();

/** Runs `fn` as a prebuild render. Internal. */
export function _runPrebuild<T>(fn: () => T): T {
  return prebuild.run(true, fn);
}

/** True inside `_runPrebuild()`. Internal. */
export function _isPrebuild(): boolean {
  return Object.is(prebuild.getStore(), true);
}
