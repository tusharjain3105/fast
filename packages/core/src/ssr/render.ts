// ---------------------------------------------------------------------------
// ssr/render.ts — Server-side rendering pipeline for Fast.
//
// renderToString() executes the component factory in SSR string mode:
//   - h() produces HTML strings instead of DOM nodes
//   - compute() expressions are evaluated once; wrapping elements get
//     data-fast-id attributes for client hydration
//   - Fast.server is populated with request-scoped context for the duration
//     via AsyncLocalStorage, guaranteeing isolation between concurrent requests
// ---------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";

import { _pprModeNow } from "../dom/dynamic";
import { MIDDLEWARE_PREFIXES_KEY, middlewarePrefixes } from "../middleware/prefixes";
import {
  _getSSRRegistry,
  _newRenderIds,
  _resetEventRegistry,
  _resetSSRRegistry,
  _setRenderIdsProbe,
  _setSSR,
  _setSSRStringMode,
  _ssrRegistryIsEmpty,
  _ssrStringMode,
  isSSR,
} from "../reactivity/env";
import type { RenderIds } from "../reactivity/env";
import {
  _persistedCookiesRead,
  _setPersistCookieProbe,
  PERSISTED_COOKIES_KEY,
} from "../reactivity/persist-hook";
import { _setRequestKeyProbe } from "../reactivity/request-scope";
import { _ignoredServerWriteSites, IGNORED_WRITES_KEY } from "../reactivity/server-writes";
import { _setRenderScopeProbe } from "../reactivity/shared-state";
import { hasHeadersRecord } from "../rpc/context";
import type { FastServerContext } from "../server/context";
import { serverStorage } from "../server/context";
import type { CookieAPI } from "../server/cookie";
import { createCookieAPI } from "../server/cookie";
import { _isPageScope } from "./server-url";
import { _markTrackedFill, isTrackedFill } from "./tracked-fill";

// Re-export so consumers can import FastServerContext from this module path.
export type { FastServerContext };

// ---------------------------------------------------------------------------
// Backward-compatible server export — a live binding that mirrors the
// AsyncLocalStorage store. Sequential (non-concurrent) code that imports
// `server` directly continues to work. For concurrent-safe access use
// `Fast.server` from "@fast/core/server".
// ---------------------------------------------------------------------------
export let server: FastServerContext | null = null;

// ---------------------------------------------------------------------------
// SSR route registry — local API handlers called directly during SSR
// instead of going through the network. Populated via registerSSRRoute().
// ---------------------------------------------------------------------------
const _ssrRoutes = new Map<string, (req: Request) => Promise<Response>>();

export function registerSSRRoute(path: string, handler: (req: Request) => Promise<Response>): void {
  _ssrRoutes.set(path, handler);
}

// ssrFetch — during SSR, intercepts requests to registered local routes and
// calls the handler directly without making an HTTP request. Falls through to
// the global fetch() for unregistered / external URLs.
export async function ssrFetch(url: string, init?: RequestInit): Promise<Response> {
  const pathname = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  })();

  const handler = _ssrRoutes.get(pathname);
  if (handler) {
    const req = new Request(url, init);
    return handler(req);
  }

  // External URL — fall through to real fetch.
  return fetch(url, init);
}

// Accept cookies as a CookieAPI or a plain Record for convenience.
type CookiesInput = CookieAPI | Record<string, string>;

type RenderOptions = {
  cookies?: CookiesInput;
  headers?: Record<string, string>;
  session?: unknown;
  user?: unknown;
  locale?: string;
  request?: Request;
  styles?: Set<string>;
  /**
   * Extra hydration state to embed alongside the render's own bindings.
   *
   * The route pipeline puts module-level query() results here, keyed `q:<key>`,
   * so the client can adopt them at import time instead of starting empty and
   * rendering a different tree than the server did.
   */
  state?: Record<string, unknown>;
};

function normalizeCookies(input?: CookiesInput): CookieAPI {
  if (!input) return createCookieAPI();
  // Duck-type: if it has .get() it is already a CookieAPI.
  if (typeof (input as CookieAPI).get === "function") return input as CookieAPI;
  return createCookieAPI(input as Record<string, string>);
}

// A render inside a page request's own scope (runWithServerUrl) runs in that
// scope rather than a copy, when the copy would hold exactly what the scope
// already does: no caller overrides, the scope's own styles set (or none), and
// nothing the copy would default. Running in it means a write to Fast.server
// during the render (a session assigned, say) persists for the rest of the
// request, where a copy would have dropped it. A tracked cache fill's scope is
// never a page scope, so a fill always gets its own context.
function canReuseScope(ambient: FastServerContext, ctx: RenderOptions | undefined): boolean {
  return (
    _isPageScope(ambient) &&
    (ctx?.styles === undefined || ctx.styles === ambient.styles) &&
    ctx?.cookies === undefined &&
    ctx?.headers === undefined &&
    ctx?.session === undefined &&
    ctx?.user === undefined &&
    ctx?.locale === undefined &&
    ctx?.request === undefined &&
    hasHeadersRecord(ambient) &&
    ambient.session !== undefined &&
    ambient.user !== undefined &&
    ambient.locale !== undefined &&
    ambient.locale !== null &&
    ambient.request !== undefined &&
    ambient.request !== null
  );
}

// ---------------------------------------------------------------------------
// renderToString — executes the component factory in SSR string mode.
// Always async: the factory may await ssrFetch() calls.
// Uses AsyncLocalStorage to guarantee request isolation under concurrency.
// ---------------------------------------------------------------------------
// Depth counter for concurrent renderToString calls.
// We save the pre-render env flags once (outermost call) and restore them
// only when the last concurrent render completes. Without this, concurrent
// calls corrupt the shared module-level isSSR / _ssrStringMode variables:
// call[0] saves prevIsSSR=false, sets isSSR=true; call[1] then saves
// prevIsSSR=true and restores to true on exit, permanently flipping isSSR.
let _renderDepth = 0;
let _prevIsSSRBeforeRender = false;
let _prevStringModeBeforeRender = false;

type SharedContext = Pick<
  FastServerContext,
  "cookies" | "headers" | "styles" | "request" | "routeUrl"
>;

// Explicit options win only when set, as `??` does in the plain context.
function boxed<T>(value: T | null | undefined): { value: T } | null {
  return value === undefined || value === null ? null : { value };
}

/**
 * The render context inside a cache fill: session, user and locale are read from
 * the fill's scope only when the page reads them, because the fill records reads
 * and copying them up front would count as reading them. An assignment replaces
 * the value for the render. Only fills pay for the accessors.
 */
function lazyFillContext(
  shared: SharedContext,
  ctx: RenderOptions | undefined,
  scope: FastServerContext,
): FastServerContext {
  let session = boxed(ctx?.session);
  let user = boxed(ctx?.user);
  let locale = boxed(ctx?.locale);
  return _markTrackedFill({
    ...shared,
    get ip() {
      return scope.ip;
    },
    get protocol() {
      return scope.protocol;
    },
    get session(): unknown {
      return session === null ? (scope.session ?? null) : session.value;
    },
    set session(value: unknown) {
      session = { value };
    },
    get user(): unknown {
      return user === null ? (scope.user ?? null) : user.value;
    },
    set user(value: unknown) {
      user = { value };
    },
    get locale(): string {
      return locale === null ? (scope.locale ?? "en") : locale.value;
    },
    set locale(value: string) {
      locale = { value };
    },
  });
}

// The render's own context: the caller's options over what the scope holds.
// A tracked cache fill gets the lazy accessors; anything else a plain copy.
function copyContext(
  ambient: FastServerContext | undefined,
  ctx: RenderOptions | undefined,
): FastServerContext {
  const shared: SharedContext = {
    cookies:
      ctx?.cookies === undefined && ambient !== undefined
        ? ambient.cookies
        : normalizeCookies(ctx?.cookies),
    headers: ctx?.headers ?? ambient?.headers ?? {},
    styles: ctx?.styles ?? new Set<string>(),
    request: ctx?.request ?? ambient?.request ?? new Request("http://localhost/"),
    routeUrl: ambient?.routeUrl,
  };
  if (ambient !== undefined && isTrackedFill(ambient)) return lazyFillContext(shared, ctx, ambient);
  return {
    ...shared,
    ip: ambient?.ip,
    protocol: ambient?.protocol,
    session: ctx?.session ?? ambient?.session ?? null,
    user: ctx?.user ?? ambient?.user ?? null,
    locale: ctx?.locale ?? ambient?.locale ?? "en",
  };
}

// The request scopes a render runs in, so the dev shared-state warning (PRD-116)
// can tell a write during a render from one in an API handler or at import.
const renderScopes = new WeakSet<FastServerContext>();

_setRenderScopeProbe(() => {
  const scope = serverStorage.getStore();
  return scope !== undefined && renderScopes.has(scope);
});

// The request rather than the scope object: a render may run in a copy of the
// request's scope, and both must see the same per-request values.
_setRequestKeyProbe(() => {
  const scope = serverStorage.getStore();
  return scope === undefined ? undefined : (scope.request ?? scope);
});

// PRD-140: cookie-persisted state reads the request's cookie, as preference() does. A
// cache fill is served to every visitor, so it reads nothing and renders the initial value.
_setPersistCookieProbe((name) => {
  const scope = serverStorage.getStore();
  if (scope === undefined || isTrackedFill(scope)) return undefined;
  return { value: scope.cookies.get(name) };
});

// Each render numbers its elements and records its bindings in ids of its own,
// so renders interleaving at an await (concurrent requests, a render inside a
// render) cannot shift each other's ids or leak bindings into each other's state.
const renderIds = new AsyncLocalStorage<RenderIds>();
_setRenderIdsProbe(() => renderIds.getStore());

export async function renderToString(
  factory: () => Node | Promise<Node>,
  ctx?: RenderOptions,
): Promise<string> {
  return renderMaybeSync(factory, ctx, false);
}

/**
 * renderToString for a page request's own scope (runWithServerUrl or
 * _openPageScope): the same markup and hydration state, returned without a
 * promise when the factory returns without one. `fast start` answers a page
 * whose render is synchronous with no await between Bun and the Response.
 */
export function _renderPageInScope(
  factory: () => Node | Promise<Node>,
  ctx?: RenderOptions,
): string | Promise<string> {
  return renderMaybeSync(factory, ctx, true);
}

function beginRender(): void {
  // Save env flags only at the outermost concurrent call so concurrent
  // callers all see the same restore target.
  if (_renderDepth === 0) {
    _prevIsSSRBeforeRender = isSSR;
    _prevStringModeBeforeRender = _ssrStringMode;
  }
  _renderDepth++;

  _setSSR(true);
  _setSSRStringMode(true);
  _resetSSRRegistry();
  _resetEventRegistry();
}

function endRender(): void {
  _renderDepth--;
  if (_renderDepth === 0) {
    _setSSR(_prevIsSSRBeforeRender);
    _setSSRStringMode(_prevStringModeBeforeRender);
  }
  server = null;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

// The hydration state of a render with no caller state, no binding and no
// middleware: what JSON.stringify would write for an empty object.
const EMPTY_STATE_SCRIPT = `<script id="fast-state" type="application/json">{}</script>`;

// A render writes its state script last, and its JSON escapes "<", so only a script
// that ends the output is Fast's; one earlier came from innerHTML content (PRD-163).
const TRAILING_STATE_SCRIPT = /<script id="fast-state" type="application\/json">([^<]*)<\/script>$/;

/**
 * Splits renderToString output into the markup and the JSON of Fast's own state
 * script, never a forged one inside innerHTML content. Internal.
 */
export function _splitStateScript(html: string): { markup: string; stateJson: string | null } {
  const match = TRAILING_STATE_SCRIPT.exec(html);
  if (match === null) return { markup: html, stateJson: null };
  return { markup: html.slice(0, match.index), stateJson: match[1] as string };
}

function hasOwnKeys(record: Record<string, unknown> | undefined): boolean {
  if (record === undefined) return false;
  for (const _ in record) return true;
  return false;
}

// The state's own keys (ids, query keys, the loader's) in one order however they
// were inserted, so the script's bytes, and a CSP hash over them, depend only on
// what the page holds (PRD-77). The values are left as they are: the client must
// see each object's keys in the order the server rendered them.
function sortedKeys(record: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) sorted[key] = record[key];
  return sorted;
}

// Must run before endRender: the registry belongs to this render until then.
function stateScriptFor(ctx: RenderOptions | undefined): string {
  const prefixes = middlewarePrefixes();
  const ignoredWrites = _ignoredServerWriteSites();
  const persistedCookies = _persistedCookiesRead();
  if (
    prefixes.length === 0 &&
    ignoredWrites.length === 0 &&
    persistedCookies.length === 0 &&
    !hasOwnKeys(ctx?.state) &&
    _ssrRegistryIsEmpty()
  ) {
    return EMPTY_STATE_SCRIPT;
  }
  // Caller-supplied state (module-level query() results, keyed by the route
  // pipeline) is merged in alongside the render's own binding values. Rendered
  // ids win a collision: they describe what is actually in the HTML.
  const stateData: Record<string, unknown> = { ...(ctx?.state ?? {}), ..._getSSRRegistry() };
  // Only when something is covered, so an app without middleware ships the
  // payload it always did.
  if (prefixes.length > 0) stateData[MIDDLEWARE_PREFIXES_KEY] = prefixes;
  // `fast dev` only: what a hydration mismatch warning names as its likely cause.
  if (ignoredWrites.length > 0) stateData[IGNORED_WRITES_KEY] = ignoredWrites;
  // The cookies this render read, so the browser hydrates from the same values.
  if (persistedCookies.length > 0) stateData[PERSISTED_COOKIES_KEY] = persistedCookies;
  // Loader and query values are user content; escaping "<" keeps "</script>" inside the JSON.
  const stateJson = JSON.stringify(sortedKeys(stateData)).replace(/</g, "\\u003c");
  return `<script id="fast-state" type="application/json">${stateJson}</script>`;
}

function renderMaybeSync(
  factory: () => Node | Promise<Node>,
  ctx: RenderOptions | undefined,
  allowSync: boolean,
): string | Promise<string> {
  return renderIds.run(_newRenderIds(_pprModeNow()), () => renderInOwnIds(factory, ctx, allowSync));
}

// The page's markup after the passes its render asked for; the state script is added after.
function finished(node: unknown, ids: RenderIds | undefined): string {
  const html = String(node);
  if (ids?.htmlPasses === undefined) return html;
  let rewritten = html;
  for (const pass of ids.htmlPasses.values()) rewritten = pass(rewritten);
  return rewritten;
}

function renderInOwnIds(
  factory: () => Node | Promise<Node>,
  ctx: RenderOptions | undefined,
  allowSync: boolean,
): string | Promise<string> {
  beginRender();
  const ids = renderIds.getStore();

  // A render inside a request scope (a middleware chain) inherits what that
  // scope holds, so a session a middleware assigned is the session the page
  // reads. Explicit options still win, for callers that render in isolation.
  const ambient = serverStorage.getStore();
  const reuseAmbient = ambient !== undefined && canReuseScope(ambient, ctx);
  const context = reuseAmbient ? ambient : copyContext(ambient, ctx);
  renderScopes.add(context);

  // Keep the backward-compat let binding in sync for sequential callers.
  server = context;

  if (!reuseAmbient) {
    // A scope of the render's own isolates Fast.server per concurrent request.
    return serverStorage
      .run(context, async () => {
        const result = await Promise.resolve(factory());
        // In string mode, h() returns SafeHtml objects cast as Node.
        // SafeHtml.toString() returns the serialized HTML, so String() unwraps it.
        return finished(result, ids) + stateScriptFor(ctx);
      })
      .finally(endRender);
  }

  let result: Node | Promise<Node>;
  try {
    result = factory();
  } catch (e) {
    endRender();
    return Promise.reject(e);
  }
  if (isThenable(result) || !allowSync) {
    return Promise.resolve(result).then(
      (node) => {
        try {
          return finished(node, ids) + stateScriptFor(ctx);
        } finally {
          endRender();
        }
      },
      (e: unknown) => {
        endRender();
        throw e;
      },
    );
  }
  try {
    return finished(result, ids) + stateScriptFor(ctx);
  } finally {
    endRender();
  }
}
