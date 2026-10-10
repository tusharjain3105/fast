import { _setServerUrlSource } from "../router/url";
import { withRequestContext } from "../rpc/context";
import { serverStorage } from "../server/context";

_setServerUrlSource(() => serverStorage.getStore()?.routeUrl ?? null);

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
  if (ambient !== undefined) return serverStorage.run({ ...ambient, routeUrl }, fn);
  return withRequestContext(request, () => {
    const created = serverStorage.getStore();
    return created === undefined ? fn() : serverStorage.run({ ...created, routeUrl }, fn);
  });
}
