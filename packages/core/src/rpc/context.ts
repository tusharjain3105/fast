// The request context an rpc call runs inside (PRD-47).
//
// The same AsyncLocalStorage scope an SSR render uses, built from the incoming
// request. That sameness is the point: if `Fast.server` meant something
// different inside a server function than inside a page, every authentication
// check would have two versions, and the second is the one nobody audits.

import { type FastServerContext, serverStorage } from "../server/context";
import { createCookieAPIFromHeader } from "../server/cookie";

/** The context withRequestContext runs in, for a caller that opens the scope itself. */
export function createRequestContext(request: Request): FastServerContext {
  return {
    cookies: createCookieAPIFromHeader(request.headers.get("cookie") ?? ""),
    headers: Object.fromEntries(request.headers),
    styles: new Set<string>(),
    // Left for the application to fill. A session layer reads the cookies above
    // and populates these; the framework does not guess who the caller is.
    session: null,
    user: null,
    locale: "en",
    request,
  };
}

/**
 * Runs `fn` with `Fast.server` populated from `request`.
 *
 * One AsyncLocalStorage instance serves the whole process, so the isolation
 * this provides is what keeps two users' concurrent requests from reading each
 * other's session.
 */
export async function withRequestContext<T>(request: Request, fn: () => Promise<T>): Promise<T> {
  return serverStorage.run(createRequestContext(request), fn);
}
