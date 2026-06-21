import { AsyncLocalStorage } from "node:async_hooks";

import type { CookieAPI } from "./cookie";

export interface FastServerContext {
  cookies: CookieAPI;
  headers: Record<string, string>;
  styles: Set<string>;
  session: unknown;
  user: unknown;
  locale: string;
  request: Request;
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
    return serverStorage.getStore() ?? null;
  },
};
