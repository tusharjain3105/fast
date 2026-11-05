import express from "express";
import type { NextFunction, Request, Response } from "express";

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
  UNAUTHORIZED_BODY,
  verifySession,
} from "../shared/batteries.ts";
import type { SessionUser } from "../shared/batteries.ts";
import {
  BATTERIES_SHELL_TAIL,
  JSON_BODY,
  PLAINTEXT,
  SHELL_HEAD,
  SSR_ITEMS,
  userBody,
} from "../shared/page.ts";

interface Locals {
  requestId: string;
  user: SessionUser | null;
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function itemsHtml(): string {
  const items = SSR_ITEMS.map(
    (item) => `<li data-id="${item.id}">${escapeText(item.name)}</li>`,
  ).join("");
  return `<main><h1>Items</h1><ul>${items}</ul></main>`;
}

// Express has no cookie parser of its own (cookie-parser is a separate package), so the
// one cookie is read here.
function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

const app = express();

app.use((req: Request, res: Response<unknown, Locals>, next: NextFunction) => {
  const startedAt = performance.now();
  const id = requestId(req.get("x-request-id"));
  res.locals.requestId = id;
  res.set("x-request-id", id);
  res.set("access-control-allow-origin", CORS_ORIGIN);
  // The timing header has to be on before the head is written; the log line waits for it.
  const writeHead = res.writeHead;
  res.writeHead = function timedWriteHead(this: Response, ...args: unknown[]) {
    res.set("server-timing", serverTiming(startedAt));
    return Reflect.apply(writeHead, this, args) as Response;
  } as typeof res.writeHead;
  res.on("finish", () => {
    log({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: performance.now() - startedAt,
      id,
    });
  });
  if (req.method !== "OPTIONS") {
    next();
    return;
  }
  res.set({
    "access-control-allow-methods": CORS_METHODS,
    "access-control-allow-headers": CORS_HEADERS,
    "access-control-max-age": CORS_MAX_AGE,
  });
  res.status(204).end();
});
app.use((req: Request, res: Response<unknown, Locals>, next: NextFunction) => {
  res.locals.user = verifySession(readCookie(req.get("cookie"), SESSION_COOKIE_NAME));
  next();
});
app.use(express.json());

app.get("/plaintext", (_req, res) => {
  res.type("text/plain").send(PLAINTEXT);
});
app.get("/json", (_req, res) => {
  res.json(JSON_BODY);
});
app.get("/users/:id", (req, res) => {
  res.json(userBody(req.params.id));
});
app.post("/echo", (req, res) => {
  if (!isEchoBody(req.body)) {
    res.status(400).json(INVALID_BODY);
    return;
  }
  res.json(req.body);
});
app.get("/ssr", (_req, res) => {
  res.type("html").send(SHELL_HEAD + itemsHtml() + BATTERIES_SHELL_TAIL);
});
app.get("/me", (_req, res: Response<unknown, Locals>) => {
  const user = res.locals.user;
  if (user === null) {
    res.status(401).json(UNAUTHORIZED_BODY);
    return;
  }
  res.json({ id: user.id, name: user.name });
});
app.get("/boom", () => {
  throw new Error("boom");
});

// Four arguments is how Express tells an error handler from a middleware.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  // express.json() rejects a body that is not JSON; that is a bad shape, not a crash.
  const parseFailed =
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.parse.failed";
  if (parseFailed) res.status(400).json(INVALID_BODY);
  else res.status(500).json(INTERNAL_BODY);
});

app.listen(Number(process.env.PORT ?? 3000));
