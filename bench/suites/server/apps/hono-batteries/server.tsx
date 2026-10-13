/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import type { RequestIdVariables } from "hono/request-id";

import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  CORS_ORIGIN,
  INTERNAL_BODY,
  INVALID_BODY,
  isEchoBody,
  log,
  SESSION_COOKIE_NAME,
  serverTiming,
  UNAUTHORIZED_BODY,
  verifySession,
} from "../shared/batteries.ts";
import type { SessionUser } from "../shared/batteries.ts";
import {
  JSON_BODY,
  PLAINTEXT,
  SHELL_HEAD,
  BATTERIES_SHELL_TAIL,
  SSR_ITEMS,
  userBody,
} from "../shared/page.ts";

function Items(): JSX.Element {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        {SSR_ITEMS.map((item) => (
          <li data-id={item.id}>{item.name}</li>
        ))}
      </ul>
    </main>
  );
}

type Env = { Variables: RequestIdVariables & { user: SessionUser | null } };

const app = new Hono<Env>();

// Outermost, so the log line and the timing cover every middleware below and the
// error handler's answer as well.
app.use(async (c, next) => {
  const startedAt = performance.now();
  await next();
  c.header("server-timing", serverTiming(startedAt));
  log({
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    ms: performance.now() - startedAt,
    id: c.get("requestId"),
  });
});
app.use(requestId());
app.use(
  cors({
    origin: CORS_ORIGIN,
    allowMethods: CORS_METHODS.split(","),
    allowHeaders: CORS_HEADERS.split(","),
    maxAge: Number(CORS_MAX_AGE),
  }),
);
app.use(async (c, next) => {
  c.set("user", verifySession(getCookie(c, SESSION_COOKIE_NAME)));
  await next();
});

app.onError((_error, c) => c.json(INTERNAL_BODY, 500));

app.get("/plaintext", (c) => c.text(PLAINTEXT));
app.get("/json", (c) => c.json(JSON_BODY));
app.get("/users/:id", (c) => c.json(userBody(c.req.param("id"))));
app.post("/echo", async (c) => {
  const body: unknown = await c.req.json().catch(() => undefined);
  if (!isEchoBody(body)) return c.json(INVALID_BODY, 400);
  return c.json(body);
});
app.get("/ssr", async (c) =>
  c.html(SHELL_HEAD + (await (<Items />).toString()) + BATTERIES_SHELL_TAIL),
);
app.get("/me", (c) => {
  const user = c.get("user");
  if (user === null) return c.json(UNAUTHORIZED_BODY, 401);
  return c.json({ id: user.id, name: user.name });
});
app.get("/boom", () => {
  throw new Error("boom");
});

Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: app.fetch });
