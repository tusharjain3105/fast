import { _setServerPathSource } from "../dom/active-link";
import { _setServerUrlSource } from "../router/url";
import { lazyRequestContext } from "../rpc/context";
import {
  _isIncomingRequest,
  type FastServerContext,
  type RouteUrl,
  serverStorage,
} from "../server/context";

// A page scope names its route; any other request scope (an API handler, an
// rpc() call, a socket, a middleware) still answers with its own request's URL,
// never the process-wide one the last page render set (PRD-117).
const routeUrlOf = new WeakMap<Request, RouteUrl>();

function serverUrl(): RouteUrl | null {
  const scope = serverStorage.getStore();
  if (scope === undefined) return null;
  if (scope.routeUrl !== undefined) return scope.routeUrl;
  // A bare renderToString() (a build, a test) has a placeholder request and
  // follows _setSSRUrl, as before.
  const request: unknown = scope.request;
  if (!_isIncomingRequest(request)) return null;
  let routeUrl = routeUrlOf.get(request);
  if (routeUrl === undefined) {
    const target = new URL(request.url);
    routeUrl = { href: target.pathname + target.search, pattern: "" };
    routeUrlOf.set(request, routeUrl);
  }
  return routeUrl;
}

_setServerUrlSource(serverUrl);

// The page path alone, for marking active links (PRD-133): a page render reads it
// once, and the full url store is more than it needs.
_setServerPathSource(() => {
  const href = serverUrl()?.href;
  if (href === undefined) return null;
  const end = href.search(/[?#]/);
  return end === -1 ? href : href.slice(0, end);
});

// A scope opened here belongs to one page request alone, so a render inside it
// can use it as is instead of opening a second scope.
const pageScopes = new WeakSet<FastServerContext>();

export function _isPageScope(context: FastServerContext): boolean {
  return pageScopes.has(context);
}

/**
 * Runs `fn` with `url` on the server answering for `request` and its matched
 * `pattern`. Inherits a scope a middleware already opened, so the session it
 * assigned is still there.
 */
export async function runWithServerUrl<T>(
  request: Request,
  pattern: string,
  fn: () => Promise<T>,
): Promise<T> {
  return serverStorage.run(_openPageScope(request, pattern, new URL(request.url)), fn);
}

/**
 * The scope runWithServerUrl runs in, for a caller that already parsed the
 * request's URL and runs the scope itself.
 */
export function _openPageScope(request: Request, pattern: string, target: URL): FastServerContext {
  const routeUrl = { href: target.pathname + target.search, pattern };
  const ambient = serverStorage.getStore();
  let context: FastServerContext;
  if (ambient === undefined) {
    context = lazyRequestContext(request);
    context.routeUrl = routeUrl;
  } else {
    context = { ...ambient, routeUrl };
  }
  pageScopes.add(context);
  return context;
}
