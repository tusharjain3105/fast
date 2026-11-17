// The batteries floor: raw Bun.serve doing what every batteries app does (request id, CORS,
// a verified session on every request, server timing, a log line, the echo validator) with no
// framework around it. The shared work is the same functions the other apps call.
import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  CORS_ORIGIN,
  INTERNAL_BODY,
  INVALID_BODY,
  isEchoBody,
  log,
  requestId,
  serverTiming,
  SESSION_COOKIE_NAME,
  type SessionUser,
  UNAUTHORIZED_BODY,
  verifySession,
} from "../apps/shared/batteries";
import {
  BATTERIES_SHELL_TAIL,
  JSON_BODY,
  PLAINTEXT,
  SHELL_HEAD,
  userBody,
} from "../apps/shared/page";
import { renderItems } from "./floor";

interface Batteries {
  id: string;
  startedAt: number;
  user: SessionUser | null;
}

function open(req: Bun.BunRequest | Request): Batteries {
  const startedAt = performance.now();
  const id = requestId(req.headers.get("x-request-id"));
  const cookies =
    "cookies" in req ? req.cookies : new Bun.CookieMap(req.headers.get("cookie") ?? "");
  return { id, startedAt, user: verifySession(cookies.get(SESSION_COOKIE_NAME) ?? undefined) };
}

/** The path of an absolute request URL, without parsing the whole URL. */
export function pathOf(url: string): string {
  const start = url.indexOf("/", url.indexOf("//") + 2);
  if (start === -1) return "/";
  const query = url.indexOf("?", start);
  return query === -1 ? url.slice(start) : url.slice(start, query);
}

function respond(
  req: Request,
  state: Batteries,
  body: BodyInit | null,
  type: string | null,
  status = 200,
): Response {
  const headers: Record<string, string> = {
    "x-request-id": state.id,
    "access-control-allow-origin": CORS_ORIGIN,
    "server-timing": serverTiming(state.startedAt),
  };
  if (type !== null) headers["content-type"] = type;
  const response = new Response(body, { status, headers });
  log({
    method: req.method,
    path: pathOf(req.url),
    status,
    ms: performance.now() - state.startedAt,
    id: state.id,
  });
  return response;
}

const JSON_TYPE = "application/json";

function json(req: Request, state: Batteries, value: unknown, status = 200): Response {
  return respond(req, state, JSON.stringify(value), JSON_TYPE, status);
}

if (import.meta.main) {
  Bun.serve({
    port: Number(process.env.PORT ?? 3000),
    routes: {
      "/plaintext": {
        GET: (req) => respond(req, open(req), PLAINTEXT, "text/plain"),
      },
      "/json": { GET: (req) => json(req, open(req), JSON_BODY) },
      "/users/:id": { GET: (req) => json(req, open(req), userBody(req.params.id)) },
      "/echo": {
        POST: async (req) => {
          const state = open(req);
          let body: unknown;
          try {
            body = await req.json();
          } catch {
            return json(req, state, INVALID_BODY, 400);
          }
          return isEchoBody(body) ? json(req, state, body) : json(req, state, INVALID_BODY, 400);
        },
      },
      "/ssr": {
        GET: (req) =>
          respond(req, open(req), SHELL_HEAD + renderItems() + BATTERIES_SHELL_TAIL, "text/html"),
      },
      "/me": {
        GET: (req) => {
          const state = open(req);
          if (state.user === null) return json(req, state, UNAUTHORIZED_BODY, 401);
          return json(req, state, { id: state.user.id, name: state.user.name });
        },
      },
      "/boom": { GET: (req) => json(req, open(req), INTERNAL_BODY, 500) },
    },
    // Preflights for any path, and every other method or path.
    fetch: (req) => {
      const state = open(req);
      if (req.method !== "OPTIONS") return respond(req, state, "Not Found", "text/plain", 404);
      const response = respond(req, state, null, null, 204);
      response.headers.set("access-control-allow-methods", CORS_METHODS);
      response.headers.set("access-control-allow-headers", CORS_HEADERS);
      response.headers.set("access-control-max-age", CORS_MAX_AGE);
      return response;
    },
  });
}
