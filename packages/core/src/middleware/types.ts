// The shape of a middleware, and the context it is handed (PRD-48).

import type { FastServerContext } from "../server/context";

/**
 * Invokes the rest of the chain and resolves with what it produced.
 *
 * Calling it is how a middleware says "carry on"; not calling it is how a
 * middleware short-circuits. Calling it twice is a bug the runner refuses.
 */
export type Next = () => Promise<Response>;

/** A middleware may return the response, or nothing if it modified none. */
export type MaybeResponse = Response | undefined;

/**
 * The context a middleware reads and may write.
 *
 * This is the same object the page render and any rpc() call will later read
 * through `Fast.server`, which is why a root middleware assigning `ctx.session`
 * populates it for every audience at once.
 */
export interface MiddlewareContext extends FastServerContext {
  url: URL;
}

export type Middleware = (
  ctx: MiddlewareContext,
  next: Next,
) => MaybeResponse | Promise<MaybeResponse>;

/** One `_middleware.ts`, and the path prefix it covers. */
export interface MiddlewareEntry {
  /** Router-form prefix: `""` for the root, `/admin`, `/users/:id`, `/docs/*`. */
  readonly prefix: string;
  /** Absolute path of the file, so every refusal can name it. */
  readonly filePath: string;
  readonly middleware: Middleware;
  /** For a middleware under a `(name)` group: the only URL patterns it covers (PRD-115). */
  readonly routes?: readonly string[];
}
