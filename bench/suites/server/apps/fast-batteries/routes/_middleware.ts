import { compose, cors, type Middleware } from "@fast/core/server";

import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  CORS_ORIGIN,
  INTERNAL_BODY,
  log,
  requestId,
  serverTiming,
  SESSION_COOKIE_NAME,
  verifySession,
} from "../../shared/batteries.ts";

// Outermost, so the preflight cors() answers still gets an id, a timing and a log line.
const requestLog: Middleware = async (ctx, next) => {
  const startedAt = performance.now();
  const id = requestId(ctx.request.headers.get("x-request-id"));
  const response = await next();
  response.headers.set("x-request-id", id);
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

// Inside cors(), so the 500 it replaces still gets the CORS headers on the way out.
const sessionAndErrors: Middleware = async (ctx, next) => {
  // Read back through Fast.server by the handlers beneath, /me among them.
  ctx.user = verifySession(ctx.cookies.get(SESSION_COOKIE_NAME));
  const response = await next();
  // Fast has no app-level error hook, and a handler's plain throw is answered with its
  // message. This is the one place every 500 passes through, so it is answered here.
  if (Object.is(response.status, 500)) return Response.json(INTERNAL_BODY, { status: 500 });
  return response;
};

export default compose(
  requestLog,
  cors({
    origin: CORS_ORIGIN,
    methods: CORS_METHODS.split(","),
    headers: CORS_HEADERS.split(","),
    maxAge: Number(CORS_MAX_AGE),
  }),
  sessionAndErrors,
);
