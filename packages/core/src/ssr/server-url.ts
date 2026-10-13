import { _setServerUrlSource } from "../router/url";
import { createRequestContext } from "../rpc/context";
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
  const target = new URL(request.url);
  const routeUrl = { href: target.pathname + target.search, pattern };
  const ambient = serverStorage.getStore();
  let context: FastServerContext;
  if (ambient === undefined) {
    context = createRequestContext(request);
    context.routeUrl = routeUrl;
  } else {
    context = { ...ambient, routeUrl };
  }
  pageScopes.add(context);
  return serverStorage.run(context, fn);
}
