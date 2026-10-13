import { _setServerUrlSource } from "../router/url";
import { lazyRequestContext } from "../rpc/context";
import { type FastServerContext, serverStorage } from "../server/context";

_setServerUrlSource(() => serverStorage.getStore()?.routeUrl ?? null);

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
