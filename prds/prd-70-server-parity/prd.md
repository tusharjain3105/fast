# PRD - PRD-70: Server code style and feature parity with Express and Elysia

**Type:** feature (plan for PRD-70 to PRD-73)
**Services:** `@fast/core`, `@fast/cli`, `@fast/session`, `@fast/auth`, `@fast/cache`, docs
**Approved:** pending

## Overview

PRD-68 removes Elysia and proves Fast's server is faster. Speed alone does not
win a developer who already knows Express (the most used Node server) or
Elysia (the Bun-native one). This plan compares the three side by side, picks
Fast's code style, lists every gap, and splits the work into four PRDs.

Inventory source: the code on `main` at 63ed145 (file refs below are to
`packages/cli/src/index.ts` as `cli`, unless a path is given).

## Code style principles

Fast keeps what already makes it different and closes the rest:

1. **Files are the router, exports decide.** A file under `pages/` is a route;
   its URL is its path (or `export const path`), and its exports (`default`,
   `GET`, `loader`, `socket`) decide what it serves (PRD-74). No `app.get(...)`
   chains in app code.
2. **Web standards in, Web standards out.** Handlers take a context built on
   `Request` and return a `Response` or a plain value. No `res.send` mutation
   (Express) and no `set.status` side channel (Elysia).
3. **One context object, typed from the path.** `params` types come from the
   folder names; `body`, `query` types come from a schema when one is given.
4. **Throw to fail.** `throw error(404, "Not found")` anywhere in the request
   path, rendered by one error convention.
5. **Middleware is a file.** `_middleware.ts` per directory stays the global
   mechanism; per-route middleware is a `use` list on the route.
6. **Batteries are functions, not plugins.** `cors()`, `rateLimit()`,
   `securityHeaders()` are middleware factories from `@fast/core/server`.
7. **The server is a value too.** `createApp()` returns `{ fetch, listen,
   stop }` so tests and embedding need no CLI.

## Side by side

Each block shows the same feature in Express 5, Elysia 1.4, Fast today, and
Fast proposed.

### 1. Route with params and JSON

```ts
// Express
app.get("/users/:id", async (req, res) => {
  res.json(await findUser(req.params.id));
});

// Elysia
app.get("/users/:id", ({ params: { id } }) => findUser(id));

// Fast today: pages/users/[id].tsx (works, kept)
export async function GET({ params }: RouteHandlerContext) {
  return findUser(params.id);
}

// Fast proposed: params typed from the path
export async function GET({ params }: Ctx<"/users/[id]">): Promise<User> {
  return findUser(params.id); // params.id: string
}
```

### 2. Body, validation and types

```ts
// Express: no built-in validation
app.post("/users", express.json(), (req, res) => {
  const parsed = UserSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json(parsed.error);
  res.status(201).json(createUser(parsed.data));
});

// Elysia: TypeBox schema, typed body, 422 on failure
app.post("/users", ({ body }) => createUser(body), {
  body: t.Object({ name: t.String(), email: t.String({ format: "email" }) }),
});

// Fast today: body is `any`, a bad JSON body silently becomes undefined
export async function POST({ body }: RouteHandlerContext) {
  return createUser(body);
}

// Fast proposed: any Standard Schema library (zod, valibot, arktype)
import { route } from "@fast/core/server";
import { z } from "zod";

export const POST = route(
  { body: z.object({ name: z.string(), email: z.email() }) },
  async ({ body }) => created(createUser(body)), // body typed; 422 with issues on failure
);
```

### 3. Responses

```ts
// Express
res.status(201).json(user);  res.redirect("/login");  res.sendFile(path);

// Elysia
set.status = 201; return user;   redirect("/login");   file(path);

// Fast today: plain Response, each app writes its own json() helper
return new Response(JSON.stringify(user), { status: 201, headers: { ... } });

// Fast proposed: small functions from @fast/core/server
return json(user, { status: 201 });  // or created(user)
return redirect("/login");
return file("uploads/report.pdf");   // Bun.file, correct MIME, Range support
return stream(readable);
```

### 4. Middleware and auth

```ts
// Express
app.use("/admin", requireAuth);

// Elysia
app.derive(({ cookie }) => ({ user: readUser(cookie) }))
   .onBeforeHandle(({ user }) => { if (!user) return status(401); });

// Fast today: pages/admin/_middleware.ts (works, kept)
const middleware: Middleware = async (ctx, next) => {
  if (ctx.user === null) return redirectResponse("/login");
  return next();
};
export default middleware;

// Fast proposed: the same file, plus per-route use and ctx.locals
export const DELETE = route({ use: [requireRole("admin")] }, async ({ params, locals }) => {
  await deletePost(params.id, locals.user);
  return noContent();
});
```

### 5. Errors

```ts
// Express
app.use((err, req, res, next) => res.status(err.status ?? 500).json({ error: err.message }));

// Elysia
app.onError(({ code, error }) => (code === "NOT_FOUND" ? "Not here" : error));

// Fast today: throws become 500 with the message exposed in production; plain-text 404

// Fast proposed
throw error(404, "Post not found");          // anywhere in the request path

// pages/_layout.tsx exports: HTML for browsers, JSON for fetch clients
export function NotFound() { ... }
export function ErrorPage({ status, message }: ErrorProps) { ... }
// Production hides 500 messages; dev shows the overlay as today.
```

### 6. Cookies and sessions

```ts
// Express (cookie-parser)
res.cookie("theme", "dark", { httpOnly: true });  req.cookies.theme;

// Elysia
cookie.theme.value = "dark";

// Fast today: cookies only readable; setting one from a handler means
// writing Set-Cookie yourself. Session works on Request/Response.

// Fast proposed: a staged jar on the context, applied to the response
export async function POST({ cookies, session }: Ctx<"/prefs">) {
  cookies.set("theme", "dark", { httpOnly: true });
  await session.set({ userId: 1 });
  return noContent();
}
```

### 7. Production middleware

```ts
// Express
app.use(cors(), helmet(), rateLimit({ windowMs: 60_000, max: 100 }), compression());

// Elysia
app.use(cors()).use(rateLimit()).use(staticPlugin());

// Fast today: none built in

// Fast proposed: pages/_middleware.ts
export default compose(
  securityHeaders(),                            // on by default in fast start
  cors({ origin: ["https://app.example.com"] }),
  rateLimit({ window: "1m", max: 100, store: cache }),
);
// Compression, ETag/304 and public/ are server defaults, configured in fast.config.ts
```

### 8. WebSockets

```ts
// Express: needs ws or socket.io

// Elysia
app.ws("/chat", { message(ws, msg) { ws.publish("room", msg); } });

// Fast today: pages/chat/ws.ts with open/message/close;
// no way to reject an upgrade, no server-wide publish

// Fast proposed: a socket export on the route file (PRD-74)
export const socket = {
  async upgrade({ session }: Ctx<"/chat">) {
    if ((await session.get()) === null) throw error(401);
  },
  message(ws, data) { ws.publish("room:1", data); },
};
// from any handler:
import { publish } from "@fast/core/server";
publish("room:1", { type: "message", text });
```

### 9. Testing and embedding

```ts
// Express (supertest)
await request(app).get("/users/1").expect(200);

// Elysia
await app.handle(new Request("http://localhost/users/1"));

// Fast today: call the handler function with a fabricated context;
// routing and middleware need the CLI

// Fast proposed
import { createApp } from "@fast/core/server";
const app = await createApp({ root: import.meta.dir });
const res = await app.fetch(new Request("http://localhost/api/users/1"));
// app.listen(3000) and app.stop() for embedding; fast start uses the same createApp
```

### 10. API docs

```ts
// Express: swagger-jsdoc comments, by hand
// Elysia: .use(openapi()) generates from t schemas

// Fast proposed: generated from route() schemas, opt-in
// fast.config.ts
export default { server: { openapi: { path: "/__fast/openapi.json" } } };
```

## Feature matrix

| Capability | Express 5 | Elysia 1.4 | Fast today | Fast target | PRD |
|---|---|---|---|---|---|
| File-based routes | no | no | yes | yes | - |
| Typed params from path | no | yes | declared type wrong for catch-all | yes | 70 |
| Multi-value query | yes | yes | lost (`Object.fromEntries`) | `query` plus `url.searchParams` | 70 |
| JSON / form / multipart / text body | via middleware | yes | JSON only, bad JSON is `undefined` | all four, bad input 400, size limit | 70 |
| Response helpers | yes | yes | redirect only | json, text, html, file, stream, redirect, created, noContent | 70 |
| Writable cookies in handlers | yes | yes | no | yes | 70 |
| `ctx.locals`, `ctx.requestId`, `ctx.ip` | partial | yes | no | yes (`ip` honours `trustProxy`) | 70 |
| HttpError / `error()` | via libs | yes | no | yes | 70 |
| Custom 404/500 | yes | yes | no | `NotFound`/`ErrorPage` exports of `_layout` | 70 |
| 500 message hidden in prod | yes | yes | exposed | hidden | 70 |
| Schema validation | no | TypeBox | no | Standard Schema | 71 |
| Per-route middleware | yes | yes | no | `route({ use })` | 71 |
| Typed client for routes | no | Eden | rpc() only | `rpc()` stays; route client deferred | 71 |
| OpenAPI | by hand | plugin | no | generated, opt-in | 71 |
| CORS | lib | plugin | no | `cors()` | 72 |
| Security headers | helmet | plugin | no | `securityHeaders()`, on in production | 72 |
| Rate limiting | lib | plugin | no | `rateLimit()`, memory or Redis store | 72 |
| Compression | lib | plugin | no | default for text types | 72 |
| ETag / 304 | yes | partial | hashed assets only | default for GET | 72 |
| `public/` static dir, full MIME | yes | plugin | no, 4 MIME types | yes | 72 |
| Request logging | morgan | plugin | no | built in, JSON in production | 72 |
| WebSocket auth on upgrade | lib | yes | no | `socket.upgrade` (PRD-74) | 74 |
| Server-wide publish | lib | yes | no | `publish()` | 72 |
| Graceful shutdown | manual | yes | no | SIGTERM drains, closes sockets | 72 |
| Programmatic app | yes | yes | no | `createApp()` | 73 |
| Test without a server | supertest | `app.handle` | handler only | `app.fetch` | 73 |
| Server config file | code | code | studio only | `fast.config.ts` `server` | 73 |
| SSE | manual | generator | `sse()` | kept | - |
| Server functions | no | no | `rpc()` | kept | - |

## Functional requirements (this PRD: request and response)

**FR1 Context.** `Ctx<Path>` adds `url`, `cookies` (readable and writable,
applied to the response), `locals`, `requestId` (from `x-request-id` or
generated, echoed on the response) and `ip` to today's `request`, `params`,
`query`, `body`. `params` is typed from the path; a catch-all is
`string[]` under its folder's name.

**FR2 Body parsing.** By content type: JSON, `application/x-www-form-urlencoded`,
`multipart/form-data` (files as `File`), text. Malformed input is a 400. A
default 1 MB limit (configurable) returns 413.

**FR3 Response helpers.** `json`, `text`, `html`, `file`, `stream`, `redirect`,
`created`, `noContent` from `@fast/core/server`, each returning a `Response`.

**FR4 Errors.** `error(status, message?, details?)` throws an `HttpError`.
`NotFound` and `ErrorPage` exported from the nearest `_layout` render 404 and 500 for browsers; fetch clients get
`{ error, details? }` JSON. Production never sends a 500's message.

**FR5 Fixes.** Repeated query keys are kept (`query.tag` is `string[]` when
repeated). Catch-all params use the folder name.

## Non-functional requirements

- **NFR1 Speed.** Each PRD in this series reruns PRD-68's `bun run bench`;
  no scenario drops more than 5% and Fast still beats Elysia on all of them.
- **NFR2 Compatible.** Existing handlers (`GET({ request, params, query, body })`) keep working unchanged.
- **NFR3 Documented.** Each feature gets a docs page section with the Fast
  snippet from this plan, and the docs gain an "Express and Elysia to Fast"
  page built from the side-by-side blocks above.

## Roadmap

| PRD | Scope |
|---|---|
| 68 | Remove Elysia, benchmark and load test (already approved) |
| 70 | This: context, body parsing, response helpers, errors, query and catch-all fixes |
| 71 | `route()` with Standard Schema validation, per-route `use`, OpenAPI |
| 72 | Production middleware and defaults, `public/`, logging, WebSocket upgrade and publish, graceful shutdown |
| 73 | `createApp()`, `app.fetch` testing, `fast.config.ts` server section, migration guide |

| 74 | Routes from exports: path override, `socket`, `loader`, no `page`/`route` aliases |

Order: PRD-74, then the rest of 69, then 68, then 70 to 73. 68 comes before the parity work so the
benchmark exists to catch slowdowns as features land.

## Out of scope

- An Express-compatible `req`/`res` layer, or running Express middleware.
- A typed client for method handlers like Eden (revisit after PRD-71;
  `rpc()` already covers typed calls).
