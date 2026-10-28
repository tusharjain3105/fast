// The chain as the server applies it to a request (PRD-48).
//
// Lives in core rather than inline in the CLI's fetch so the composition the
// server ships is the one the tests exercise, not a miniature of it.

import { withRequestContext } from "../rpc/context";
import { serverStorage } from "../server/context";
import { getRequestType } from "../server/request-type";
import { isRedirectResponse, toNavRedirect } from "./redirect";
import { resolveChain } from "./resolve";
import { runChain } from "./run";
import type { MiddlewareEntry } from "./types";

export interface MiddlewareDispatchOptions {
  /** Read on every request, so a dev server's rescan takes effect without a restart. */
  entries: () => readonly MiddlewareEntry[];
  /** Framework-owned paths that never run user middleware. */
  reservedPrefixes: readonly string[];
  onError?: (describe: string, error: unknown, requestId?: string) => void;
  /** Passed to the chain: a middleware's own throw answers generically. */
  hideErrors?: boolean;
}

export type MiddlewareDispatch = (
  request: Request,
  handler: () => Promise<Response>,
) => Promise<Response>;

/**
 * True when `pathname` is one of the framework's own paths.
 *
 * By segment rather than by string prefix, so a user route named `/__studious`
 * is not handed a bypass because it shares letters with `/__studio`.
 */
export function isReservedPath(prefixes: readonly string[], pathname: string): boolean {
  return prefixes.some((prefix) => {
    if (prefix.endsWith("/")) return pathname.startsWith(prefix);
    return Object.is(pathname, prefix) || pathname.startsWith(`${prefix}/`);
  });
}

/**
 * Builds the wrapper the server puts around every app response.
 *
 * The chain runs inside the same request context the page render and route
 * handlers read through `Fast.server`, and `url` is assigned onto that object
 * rather than spread into a copy: a root middleware setting `ctx.session` has
 * to be visible to everything beneath it.
 */
export function createMiddlewareDispatch(options: MiddlewareDispatchOptions): MiddlewareDispatch {
  return async function withMiddleware(request, handler) {
    const url = new URL(request.url);
    if (isReservedPath(options.reservedPrefixes, url.pathname)) return handler();

    const chain = resolveChain(options.entries(), url.pathname);
    if (chain.length === 0) return handler();

    const response = await withRequestContext(request, async () => {
      const ctx = serverStorage.getStore();
      if (ctx === undefined) return handler();
      return runChain(chain, Object.assign(ctx, { url }), handler, {
        onError: options.onError,
        hideErrors: options.hideErrors,
      });
    });

    // A Fast navigation cannot act on a 302: fetch() follows it and hands back
    // the destination's partial, which would be swapped into the current outlet.
    if (isRedirectResponse(response) && Object.is(getRequestType(request), "nav")) {
      return toNavRedirect(response);
    }
    return response;
  };
}
