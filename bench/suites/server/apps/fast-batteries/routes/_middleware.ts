import type { Middleware } from "@fast/core/server";

import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  CORS_ORIGIN,
  INTERNAL_BODY,
  log,
  requestId,
  SESSION_COOKIE_NAME,
  serverTiming,
  verifySession,
} from "../../shared/batteries.ts";

function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-methods": CORS_METHODS,
      "access-control-allow-headers": CORS_HEADERS,
      "access-control-max-age": CORS_MAX_AGE,
    },
  });
}

const middleware: Middleware = async (ctx, next) => {
  const startedAt = performance.now();
  const id = requestId(ctx.request.headers.get("x-request-id"));
  // Read back through Fast.server by the handlers beneath, /me among them.
  ctx.user = verifySession(ctx.cookies.get(SESSION_COOKIE_NAME));

  let response = Object.is(ctx.request.method, "OPTIONS") ? preflight() : await next();
  // Fast has no app-level error hook, and a handler's plain throw is answered with its
  // message. This is the one place every 500 passes through, so it is answered here.
  if (Object.is(response.status, 500)) response = Response.json(INTERNAL_BODY, { status: 500 });

  response.headers.set("x-request-id", id);
  response.headers.set("access-control-allow-origin", CORS_ORIGIN);
  response.headers.set("server-timing", serverTiming(startedAt));
  log({
    method: ctx.request.method,
    path: ctx.url.pathname,
    status: response.status,
    ms: performance.now() - startedAt,
    id,
  });
  return response;
};

export default middleware;
