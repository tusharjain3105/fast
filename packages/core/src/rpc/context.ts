// The request context an rpc call runs inside (PRD-47).
//
// The same AsyncLocalStorage scope an SSR render uses, built from the incoming
// request. That sameness is the point: if `Fast.server` meant something
// different inside a server function than inside a page, every authentication
// check would have two versions, and the second is the one nobody audits.

import { AsyncLocalStorage } from "node:async_hooks";

import { _markIncomingRequest, type FastServerContext, serverStorage } from "../server/context";
import { _cookiesForRequest, type CookieAPI } from "../server/cookie";

export const requestSignals = new AsyncLocalStorage<AbortSignal>();

/** The context withRequestContext runs in, for a caller that opens the scope itself. */
export function createRequestContext(request: Request): FastServerContext {
  _markIncomingRequest(request);
  return {
    cookies: _cookiesForRequest(request),
    headers: Object.fromEntries(request.headers),
    styles: new Set<string>(),
    // Left for the application to fill. A session layer reads the cookies above
    // and populates these; the framework does not guess who the caller is.
    session: null,
    user: null,
    locale: "en",
    request,
    signal: requestSignals.getStore() ?? request.signal,
  };
}

// Contexts from lazyRequestContext whose headers record nobody has read yet.
const unreadHeaders = new WeakSet<FastServerContext>();

/**
 * createRequestContext for a request nothing has run before, such as a page
 * request with no middleware: the headers record and the cookie jar are built
 * on first read, so a page that reads neither pays for neither. Nothing could
 * have changed the request's headers in between, so the values are the same.
 */
export function lazyRequestContext(request: Request): FastServerContext {
  _markIncomingRequest(request);
  let headers: { value: Record<string, string> } | undefined;
  let cookies: { value: CookieAPI } | undefined;
  const context: FastServerContext = {
    get cookies(): CookieAPI {
      cookies ??= { value: _cookiesForRequest(request) };
      return cookies.value;
    },
    set cookies(value: CookieAPI) {
      cookies = { value };
    },
    get headers(): Record<string, string> {
      unreadHeaders.delete(context);
      headers ??= { value: Object.fromEntries(request.headers) };
      return headers.value;
    },
    set headers(value: Record<string, string>) {
      unreadHeaders.delete(context);
      headers = { value };
    },
    styles: new Set<string>(),
    session: null,
    user: null,
    locale: "en",
    request,
    signal: requestSignals.getStore() ?? request.signal,
  };
  unreadHeaders.add(context);
  return context;
}

/** Whether the context has a headers record, without building one that is still unread. */
export function hasHeadersRecord(context: FastServerContext): boolean {
  if (unreadHeaders.has(context)) return true;
  return context.headers !== undefined && context.headers !== null;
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
