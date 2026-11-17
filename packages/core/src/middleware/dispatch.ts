// The chain as the server applies it to a request (PRD-48).
//
// Lives in core rather than inline in the CLI's fetch so the composition the
// server ships is the one the tests exercise, not a miniature of it.

import { createRequestContext } from "../rpc/context";
import { serverStorage } from "../server/context";
import { getRequestType } from "../server/request-type";
import { isRedirectResponse, toNavRedirect } from "./redirect";
import { resolveChain } from "./resolve";
import { runChain } from "./run";
import type { MiddlewareEntry } from "./types";

const CHAIN_CACHE_LIMIT = 1000;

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
  // A path's chain is the same until the entries change (a dev rescan replaces the list), so
  // it is resolved once per path (PRD-153). The bound only guards against unbounded paths.
  let chainsFor: readonly MiddlewareEntry[] | undefined;
  let chains = new Map<string, MiddlewareEntry[]>();
  function chainFor(pathname: string): MiddlewareEntry[] {
    const entries = options.entries();
    if (entries !== chainsFor) {
      chainsFor = entries;
      chains = new Map();
    }
    let chain = chains.get(pathname);
    if (chain === undefined) {
      chain = resolveChain(entries, pathname);
      if (chains.size >= CHAIN_CACHE_LIMIT) chains.clear();
      chains.set(pathname, chain);
    }
    return chain;
  }

  function settle(response: Response, request: Request): Response {
    // A Fast navigation cannot act on a 302: fetch() follows it and hands back
    // the destination's partial, which would be swapped into the current outlet.
    if (isRedirectResponse(response) && Object.is(getRequestType(request), "nav")) {
      return toNavRedirect(response);
    }
    return response;
  }

  // Not an async function: the chain's promise is handed on with one step for the redirect
  // check, not a frame per await (PRD-153).
  function dispatch(request: Request, handler: () => Promise<Response>): Promise<Response> {
    const url = new URL(request.url);
    if (isReservedPath(options.reservedPrefixes, url.pathname)) return handler();
    const chain = chainFor(url.pathname);
    if (chain.length === 0) return handler();
    return serverStorage
      .run(createRequestContext(request), () => {
        const ctx = serverStorage.getStore();
        if (ctx === undefined) return handler();
        return runChain(chain, Object.assign(ctx, { url }), handler, {
          onError: options.onError,
          hideErrors: options.hideErrors,
        });
      })
      .then((response) => settle(response, request));
  }

  // Not an async function: the chain's promise is handed on with one step for the redirect
  // check, not a frame per await (PRD-153). A synchronous throw is a rejection, as before.
  return function withMiddleware(request, handler) {
    try {
      return dispatch(request, handler);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  };
}
