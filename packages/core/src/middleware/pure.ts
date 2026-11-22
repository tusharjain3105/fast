// PRD-160: a middleware that cannot change what a page renders, so a page under it
// can still be static. Fast marks its own pure factories (cors(), compose() of pure
// ones); an app says so for its own with `export const pure = true`.

import type { Middleware } from "./types";

const PURE = Symbol.for("fast.pureMiddleware");

/** Marks a middleware Fast made as pure. Internal. */
export function _markPure(middleware: Middleware): Middleware {
  Object.defineProperty(middleware, PURE, { value: true });
  return middleware;
}

export function isPureMiddleware(value: unknown): boolean {
  return (
    typeof value === "function" &&
    Object.is((value as unknown as Record<symbol, unknown>)[PURE], true)
  );
}
