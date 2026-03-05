// ---------------------------------------------------------------------------
// ssr/render.ts — Server-side rendering pipeline for Fast.
//
// renderToString() executes the component factory in SSR string mode:
//   - h() produces HTML strings instead of DOM nodes
//   - compute() expressions are evaluated once; wrapping elements get
//     data-fast-id attributes for client hydration
//   - Fast.server is populated with request-scoped context for the duration
// ---------------------------------------------------------------------------

import {
  _getSSRRegistry,
  _resetEventRegistry,
  _resetSSRRegistry,
  _setSSR,
  _setSSRStringMode,
  _ssrStringMode,
  isSSR,
} from "../reactivity/env";

// ---------------------------------------------------------------------------
// Server context — populated per request, null on client.
// Live export: importers always see the current value.
// ---------------------------------------------------------------------------
export interface FastServerContext {
  cookies: Record<string, string>;
  headers: Record<string, string>;
  session: unknown;
  request: Request;
}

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

// ---------------------------------------------------------------------------
// renderToString — executes the component factory in SSR string mode.
// Always async: the factory may await ssrFetch() calls.
// ---------------------------------------------------------------------------
export async function renderToString(
  factory: () => Node | Promise<Node>,
  ctx?: Partial<FastServerContext>,
): Promise<string> {
  // Save current environment flags so we can restore after rendering.
  const prevIsSSR = isSSR;
  const prevStringMode = _ssrStringMode;

  _setSSR(true);
  _setSSRStringMode(true);
  _resetSSRRegistry();
  _resetEventRegistry();

  server = {
    cookies: {},
    headers: {},
    session: null,
    request: new Request("http://localhost/"),
    ...ctx,
  };

  let html: string;
  try {
    const result = await Promise.resolve(factory());
    // In string mode, h() returns SafeHtml objects cast as Node.
    // SafeHtml.toString() returns the serialized HTML — String() unwraps it.
    html = String(result);
  } finally {
    _setSSR(prevIsSSR);
    _setSSRStringMode(prevStringMode);
    server = null;
  }

  const stateData = _getSSRRegistry();
  const stateScript = `<script id="fast-state" type="application/json">${JSON.stringify(stateData)}</script>`;
  return html + stateScript;
}
