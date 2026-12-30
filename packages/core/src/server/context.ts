import { AsyncLocalStorage } from "node:async_hooks";

import { _noteRenderRead } from "../ssr/read-probe";
import type { CookieAPI } from "./cookie";

/** The request's path and matched route pattern, so `url` on the server is per request. */
export interface RouteUrl {
  href: string;
  pattern: string;
}

export interface FastServerContext {
  /** Present for live HTTP requests. Synthetic contexts can omit connection metadata. */
  readonly ip?: string;
  readonly protocol?: "http" | "https";
  cookies: CookieAPI;
  headers: Record<string, string>;
  styles: Set<string>;
  session: unknown;
  user: unknown;
  locale: string;
  request: Request;
  routeUrl?: RouteUrl;
}

// Requests a scope was opened for (withRequestContext, a page, a middleware),
// as opposed to the placeholder a bare renderToString() makes. `url` on the
// server answers from these when no page route is set (PRD-117).
const incomingRequests = new WeakSet<Request>();

export function _markIncomingRequest(request: Request): void {
  incomingRequests.add(request);
}

export function _isIncomingRequest(request: unknown): request is Request {
  return (
    typeof request === "object" && request !== null && incomingRequests.has(request as Request)
  );
}

// One AsyncLocalStorage instance per process — never recreated.
// Each SSR request runs its context inside serverStorage.run(ctx, fn).
export const serverStorage = new AsyncLocalStorage<FastServerContext>();

/**
 * Fast — top-level namespace for accessing request-scoped server state.
 *
 * Fast.server is null on the client (typeof window guard) and null outside
 * of any active serverStorage.run() scope.
 */
export const Fast = {
  get server(): FastServerContext | null {
    // Never expose server state to browser bundles.
    if (typeof window !== "undefined") return null;
    _noteRenderRead("load", "Fast.server");
    return serverStorage.getStore() ?? null;
  },
};
