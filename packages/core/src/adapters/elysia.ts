import { resolve } from "node:path";

import type { Elysia } from "elysia";

import { matchPath, type RouteParams } from "../router/match-path";
import type { HttpMethod, RouteConfig, RouteHandler, RouteHandlerContext } from "../router/routes";
import { getRequestType } from "../server/request-type";
import { checkParsedBody, isJsonContainer, isJsonType } from "../validation/body-guard";
import { validationProblem } from "../validation/error";
import { invokeRouteHandler } from "./handler";

// Here rather than on @fast/core/server: the scanner parses with oxc, and the
// browser loads @fast/core/server's module graph whenever a page imports it.
export { scanRouteHandlers } from "../router/scanner";

/** A legacy socket module path for the Elysia adapter, which keeps the old open/message/close shape. */
export interface WebSocketRoute {
  path: string;
  filePath: string;
}

// The Elysia context shape we read from. Kept minimal — Elysia's full context
// type is large and version-specific.
interface ElysiaContext {
  request: Request;
  // oxlint-disable-next-line typescript/no-explicit-any -- Elysia params/query/body are loosely typed
  params: Record<string, any>;
  // oxlint-disable-next-line typescript/no-explicit-any -- Elysia query is loosely typed
  query: Record<string, any>;
  body?: unknown;
  set: { headers: Record<string, string> };
  [key: string]: unknown;
}

/**
 * An Elysia plugin that registers Fast page routes (RouteConfig) and file-based
 * API route handlers (RouteHandler from a GET/POST/... export).
 *
 * When a path has both a page and a GET export, the merged GET route serves
 * three audiences via getRequestType(): full SSR HTML (browser), a JSON partial
 * (Fast navigation), or the route handler's JSON (programmatic).
 *
 * Page rendering remains the PRD-11 stub; this PRD wires the request-type
 * branching and handler registration around it.
 */
export function fastElysiaPlugin(
  routes: RouteConfig[],
  wsRoutes: WebSocketRoute[] = [],
  apiHandlers: RouteHandler[] = [],
) {
  return (app: Elysia) => {
    // Index API handlers by path -> method -> handler for co-location lookups.
    const handlersByPath = new Map<string, Map<HttpMethod, RouteHandler["handler"]>>();
    for (const entry of apiHandlers) {
      let methods = handlersByPath.get(entry.path);
      if (!methods) {
        methods = new Map();
        handlersByPath.set(entry.path, methods);
      }
      methods.set(entry.method, entry.handler);
    }
    const pagePaths = new Set(routes.map((route) => route.path));

    // 1. Register all mapped explicit page routes
    for (const route of routes) {
      const apiGetHandler = handlersByPath.get(route.path)?.get("GET");

      app.get(toElysiaPath(route.path), async (context) => {
        const ctx = context as unknown as ElysiaContext;
        const params = paramsFor(route.path, ctx);
        if (params === null) return notFound();

        // Dual-response: branch only when a co-located GET export exists.
        if (apiGetHandler) {
          const type = getRequestType(ctx.request);
          if (type === "api") {
            return (
              refusedBody(ctx) ?? invokeRouteHandler(apiGetHandler, toHandlerContext(ctx, params))
            );
          }
          if (type === "nav") {
            const redirect = await runGuard(route, ctx, params);
            if (redirect) return redirect;
            return Response.json(renderPagePartial(route));
          }
          // type === "html" falls through to full SSR render below.
        }

        const redirect = await runGuard(route, ctx, params);
        if (redirect) return redirect;
        return renderPageHtml(route);
      });
    }

    // 2. Register API route handlers that are not a co-located page GET.
    //    Co-located GETs are served by the page branch above.
    for (const [path, methods] of handlersByPath) {
      for (const [method, handler] of methods) {
        if (method === "GET" && pagePaths.has(path)) continue;

        const verb = method.toLowerCase() as Lowercase<HttpMethod>;
        // oxlint-disable-next-line typescript/no-explicit-any -- dynamic Elysia verb dispatch
        (app as any)[verb](toElysiaPath(path), (context: ElysiaContext) => {
          const params = paramsFor(path, context);
          if (params === null) return notFound();
          return (
            refusedBody(context) ?? invokeRouteHandler(handler, toHandlerContext(context, params))
          );
        });
      }
    }

    // 3. Register WebSocket routes
    // Use WeakMaps to store per-connection heartbeat state without mutating ws objects.
    const pingIntervals = new WeakMap<object, ReturnType<typeof setInterval>>();
    const lastPongCallbacks = new WeakMap<object, () => void>();

    for (const wsRoute of wsRoutes) {
      // We lazily import the handler to avoid loading all handlers at once
      // and to support dynamic registration if needed.
      app.ws(toElysiaPath(wsRoute.path), {
        async open(ws) {
          const handler = await import(wsRoute.filePath);

          // Heartbeat implementation
          const interval = 30000;
          const timeout = 5000;
          let lastPong = Date.now();

          const pingInterval = setInterval(() => {
            if (Date.now() - lastPong > interval + timeout) {
              ws.close(1001, "Heartbeat timeout");
              clearInterval(pingInterval);
              return;
            }
            ws.ping();
          }, interval);

          pingIntervals.set(ws, pingInterval);
          lastPongCallbacks.set(ws, () => {
            lastPong = Date.now();
          });

          if (handler.open) {
            handler.open({
              ws: augmentWs(ws),
              data: ws.data,
            });
          }
        },
        async message(ws, data) {
          // Elysia parsed a JSON text frame into an object or array; the body guard refuses
          // it as the Fast server does. Binary frames and plain text pass as they are.
          const refused = isJsonContainer(data) ? checkParsedBody(data) : undefined;
          if (refused !== undefined) {
            ws.send(JSON.stringify({ error: "invalid message", issues: [refused.message] }));
            return;
          }
          const handler = await import(wsRoute.filePath);
          if (handler.message) {
            handler.message({
              ws: augmentWs(ws),
              data,
            });
          }
        },
        async close(ws, code, reason) {
          const pingInterval = pingIntervals.get(ws);
          if (pingInterval) clearInterval(pingInterval);
          pingIntervals.delete(ws);
          lastPongCallbacks.delete(ws);

          const handler = await import(wsRoute.filePath);
          if (handler.close) {
            handler.close({
              ws: augmentWs(ws),
              code,
              reason,
            });
          }
        },
        async pong(ws) {
          lastPongCallbacks.get(ws)?.();
        },
      });
    }

    // 4. Add fallback wildcard for Client-Side Routing (SPA mode)
    //    All unhandled GET requests will receive a generic index.html / SPA shell
    app.get("/*", (context) => {
      context.set.headers["Content-Type"] = "text/html; charset=utf-8";
      return `<html><body>SPA Fallback for ${context.request.url ? new URL(context.request.url).pathname : "/"}</body></html>`;
    });

    return app;
  };
}

/** Elysia's wildcard is a bare trailing `*`; Fast names it (`*slug`) so params carry the name. */
function toElysiaPath(path: string): string {
  return path.replace(/\/\*[^/]*$/, "/*");
}

/**
 * Params come from matchPath, not Elysia, so a catch-all is a decoded string[]
 * under its name and every param decodes exactly as the Fast server and client do.
 */
function paramsFor(pattern: string, context: ElysiaContext): RouteParams | null {
  return matchPath(pattern, new URL(context.request.url).pathname);
}

function notFound(): Response {
  return new Response("Not Found", { status: 404 });
}

/**
 * The body guard (PRD-145 FR4) on the body Elysia parsed: a 400 like Fast's server
 * answers, or null when it passes.
 */
function refusedBody(context: ElysiaContext): Response | null {
  // Only a body Elysia parsed as JSON: a binary, text or form body is not the guard's.
  if (!isJsonType(context.request.headers.get("content-type"))) return null;
  const issue = checkParsedBody(context.body);
  if (issue === undefined) return null;
  return validationProblem(400, [{ path: ["body", ...issue.path], message: issue.message }]);
}

/**
 * Normalises an Elysia context into the loose RouteHandlerContext that
 * file-based handlers destructure (params/query/body + raw request).
 */
function toHandlerContext(context: ElysiaContext, params: RouteParams): RouteHandlerContext {
  return {
    ...context,
    request: context.request,
    url: new URL(context.request.url),
    params,
    query: (context.query ?? {}) as Record<string, string>,
    body: context.body,
  };
}

/**
 * Runs a route guard if present and returns a redirect Response, or null when
 * the request may proceed.
 */
async function runGuard(
  route: RouteConfig,
  context: ElysiaContext,
  params: RouteParams,
): Promise<Response | null> {
  if (!route.guard) return null;
  const guardCtx = {
    pathname: context.request.url ? new URL(context.request.url).pathname : route.path,
    query: context.query as Record<string, string>,
    params,
    request: context.request,
  };
  // oxlint-disable-next-line typescript/no-explicit-any -- guard generic over route params
  const result = await route.guard(guardCtx as any);
  if (result?._isRedirect) return Response.redirect(result.url, 302);
  return null;
}

function htmlResponse(html: string): Response {
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/**
 * Renders a full HTML document for a page route. Serves a pre-built static file
 * when render === "static"; otherwise returns the PRD-11 SSR stub.
 *
 * Returns an explicit Response (rather than mutating `set.headers`) so the
 * Content-Type is deterministic regardless of handler async timing.
 */
async function renderPageHtml(route: RouteConfig): Promise<Response | ReturnType<typeof Bun.file>> {
  if (route.render === "static") {
    const pathSuffix = route.path === "/" ? "index.html" : `${route.path.replace(/^\//, "")}.html`;
    // Relies on the Bun runtime fs; reads from `dist` when built (PRD-09 stub).
    try {
      const file = Bun.file(resolve(process.cwd(), "dist", pathSuffix));
      if (await file.exists()) return file;
    } catch {
      // fall through to static fallback
    }
    return htmlResponse(`<html><body>Static Fallback for ${route.path}</body></html>`);
  }

  // Dynamic rendering (SSR/ISR) — integrates with the PRD-11 pipeline eventually.
  return htmlResponse(`<html><body>SSR Output for ${route.path}</body></html>`);
}

/**
 * Produces the JSON partial returned for a Fast client navigation. `head`
 * carries minimal page-level updates (title/meta); full head-diffing is future
 * work (PRD-25 out of scope).
 */
function renderPagePartial(route: RouteConfig): { html: string; head: { title: string } } {
  return {
    html: `<div data-fast-partial="${route.path}">SSR Partial for ${route.path}</div>`,
    head: { title: route.path },
  };
}

// Minimal interface for the Elysia WebSocket object used in augmentWs.
// We only declare the methods we rely on; the full Elysia WS type is opaque here.
interface ElysiaWs {
  subscribe(room: string): void;
  unsubscribe(room: string): void;
  publish(room: string, data: unknown): void;
  [key: string]: unknown;
}

/**
 * Augments the Elysia WS object with pub-sub helpers.
 */
function augmentWs(ws: ElysiaWs) {
  return {
    ...ws,
    join(room: string) {
      ws.subscribe(room);
    },
    leave(room: string) {
      ws.unsubscribe(room);
    },
    broadcast(room: string, data: unknown) {
      // Elysia's publish(room, data) excludes the sender by default.
      ws.publish(room, data);
    },
  };
}
