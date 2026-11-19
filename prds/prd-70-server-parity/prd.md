# PRD - PRD-70: Server code style and feature parity with Express and Elysia

**Type:** feature (plan for PRD-74, 69, 68, 70 to 73, 75 and 76)
**Services:** `@fast/core`, `@fast/cli`, `@fast/session`, `@fast/auth`, `@fast/cache`, docs
**Approved:** 2026-10-10, all review decisions as proposed ("let's go")
**Updated:** 2026-10-10, from review comments (see Review log)

## Overview

PRD-68 removes Elysia and proves Fast's server is faster. Speed alone does not
win a developer who already knows Express (the most used Node server) or
Elysia (the Bun-native one). This plan compares the three side by side, picks
Fast's code style, lists every gap, and orders the work across nine PRDs (see Roadmap).

Inventory source: the code on `main` at 63ed145 (file refs below are to
`packages/cli/src/index.ts` as `cli`, unless a path is given).

## Review log

Comments from review and what changed in this plan:

| Comment | Decision | Where |
|---|---|---|
| Routes should be declared by named exports, not `route.ts` / `page.tsx` | A file under `routes/` is a route; its exports decide what it serves. `page` and `route` stop being special names | Principle 1, block 1, PRD-74 |
| Keep a file-based option | The URL comes from the file path by default; `export const path` overrides it | Block 1, PRD-74 |
| Only `_layout` is a reasonable special file; keep `_middleware.ts` | Special files are `_layout` and `_middleware` only. 404 and error pages are `_layout` exports, not new files | Principle 5, blocks 4 and 5 |
| Routing change first | PRD-74 lands before the rest of 69, 68 and this series | Roadmap |
| Why always `Ctx<path>`? | TypeScript cannot see a file's path, so the string carries it. Proposed: a generated route map makes the string a checked key (a typo or a stale path after a rename is a type error), and plain `Ctx` works when params are not needed. Approved | Principle 3, Type safety |
| Is everything type safe? | No. Proposed table of what is typed today and the target, below. Approved | Type safety |
| Is it crash proof? Error handlers and process hooks must be optional, a feature like Express's | No: a stray rejection or a throw in a timer kills the server (probe below). Proposed FR6: the server survives every app error with no setup; `onError` and `ErrorPage` stay optional. Approved | Block 5, FR6 |
| `ctx.locals`, `requestId`, `ip` and the like should be built in, e.g. a request identifier and request timeline metrics | Built in, no setup: every request gets an id and an automatic timeline (routing, each middleware, loader, handler or render, db, cache, rpc), surfaced as a log line, `Server-Timing`, a Studio waterfall and per-route metrics. FR7, block 11. Approved | Block 11, FR7 |
| Why is an Express `req`/`res` layer out of scope? Won't it block third-party middleware? | Yes, it would. Proposed: an opt-in `fromExpress(mw)` wrapper (PRD-75) so Express and Connect middleware run in `_middleware.ts` or a `use` list, paying the shim cost only on routes that use one. Approved | Roadmap, Out of scope |
| Add request encryption to target gRPC users | All three meanings: mutual TLS, encrypted payloads, protobuf. gRPC users get `.proto` services over the Connect protocol (Connect, gRPC-Web, and native gRPC on an HTTP/2 listener). PRD-76, last in the series. Approved | Roadmap |
| All these things should not be forced | Principle 8: every built-in can be switched off in `fast.config.ts`; every protocol and security extra is opt-in. Approved with all other decisions as proposed | Principle 8 |
| Explain ws; why better than Elysia? | Today it is not better. Proposed: typed messages, typed `ws.data` from `upgrade`, server-wide `publish`, and a typed reactive client. Approved | Block 8 |
| Which PRD lands `Ctx` and `error()` first (2026-10-10) | PRD-74 lands a minimal `Ctx` (`params`, `query`, `url`, `request`, `locals`) and `error()`/`HttpError`; FR1 and FR4 here extend them | FR1, FR4, PRD-74 |
| Who owns security headers, CSP, the body cap and hidden errors (2026-10-10) | PRD-77 owns headers and CSP; PRD-78 owns the body-size cap and hiding production error messages. Each has an off switch or relaxation in `fast.config.ts`. `rateLimit()` stays opt-in in PRD-72. FR4 keeps `HttpError`, `error()` and `onError` | Principles 6 and 8, blocks 5 and 7, FR2, FR4, Feature matrix, Roadmap |
| Where `ctx.session` comes from (2026-10-10) | FR1 adds `session`, bound to the request, built on PRD-68's `session.get(request)`, `session.set(response, data)` and `session.destroy(response, request)` | FR1, block 6, PRD-68 |
| One `LoaderArgs` field list (2026-10-10) | PRD-74 FR5 holds the canonical list; FR1 and FR7 add `requestId`, `ip`, `startedAt`, `timeline`, `cookies` and `session` on top | FR1, FR7 |
| PRD-50 retired (2026-10-10) | Delivered by PRD-74 (route map, typed params) and PRD-73 (typed `navigate()`, `<a href>` checking) | Type safety, Roadmap |
| Drop `Ctx<"...">`; the path should be self-derived (2026-10-11) | Generated `./$types` per route; `Ctx<"/path">` stays for shared helpers | Principle 3, all snippets, PRD-88 FR2 |
| Is `publish("chat")` typed? (2026-10-11) | Not yet. Topic names and message types generated from each socket's `ws.join` literals and `send` schema; dynamic names stay untyped | Block 8, PRD-88 FR3 |
| `getQuery`/`getBody` to make it faster? (2026-10-11) | Same API, parsed only if the handler reads `body` (found by the route scan), by Content-Type; `query` lazy | FR2, PRD-88 FR4 |
| `path` should use `[id]` like file names (2026-10-11) | `path` takes `[id]` and `[...rest]`; `:id` refused | PRD-88 FR1 |
| How will prerendering work? Loader should return a query (2026-10-11) | `params()` plus build-time loaders under static, ISR and PPR; a loader may return a `query()` | PRD-89 |
| New-app defaults: error reporting and logging hooks (user, 2026-10-18, picked from the production-defaults list) | No new PRD: FR6's optional `onError` export and FR7's request id and log line are the hooks. When this PRD ships, create-fast writes a `_middleware.ts` with a commented `onError` stub | FR6, FR7, Migration |
| Who types `fast.config.ts` (2026-10-18) | PRD-126 owns `FastConfig` and its validator; PRD-73's server section adds its keys to that type | PRD-73 row in Roadmap |

## Code style principles

Fast keeps what already makes it different and closes the rest:

1. **Files are the router, exports decide.** A file under `routes/` is a route;
   its URL is its path (or `export const path`), and its exports (`default`,
   `GET`, `loader`, `socket`) decide what it serves (PRD-74). No `app.get(...)`
   chains in app code.
2. **Web standards in, Web standards out.** Handlers take a context built on
   `Request` and return a `Response` or a plain value. No `res.send` mutation
   (Express) and no `set.status` side channel (Elysia).
3. **One context object, typed from the path.** `fast dev` and `fast build`
   generate a `./$types` module per route from its file path or `path` export,
   so `import type { Ctx } from "./$types"` types `params` with no path written
   (PRD-88). `Ctx<"/users/[id]">` stays for shared helpers and only accepts a
   path in the route map.
   `body` and `query` types come from a schema when one is given, and are
   `unknown` (never `any`) when not.
4. **Throw to fail.** `throw error(404, "Not found")` anywhere in the request
   path, rendered by one error convention.
5. **Two special files, no more.** `_layout` (UI shell, plus `NotFound` and
   `ErrorPage` exports) and `_middleware` (per directory, applies below it).
   Per-route middleware is a `use` list on the export. Any other `_` file or
   folder is private to the app and never a route.
6. **Batteries are functions, not plugins.** `cors()` and `rateLimit()` are
   middleware factories from `@fast/core/server`. Security headers and CSP are
   a framework default (PRD-77), tuned in `fast.config.ts`, not a factory.
7. **The server is a value too.** `createApp()` returns `{ fetch, listen,
   stop }` so tests and embedding need no CLI.
8. **Nothing is forced.** Two kinds of feature:
   - *Defaults you can switch off* in `fast.config.ts`: request id, timeline,
     log line, security headers and CSP (PRD-77), the body-size cap and hidden
     production errors (PRD-78), compression, ETag, crash protection's process
     handlers, the dev `Server-Timing` header.
   - *Opt-in, absent until you use them*: schemas and `route()`, `/__fast/metrics`
     in production, `Server-Timing` in production, CORS, rate limiting,
     `fromExpress`, gRPC services, protobuf, mutual TLS, payload encryption,
     the native gRPC listener.
   A plain `export async function GET()` with no config keeps working.

## Side by side

Each block shows the same feature in Express 5, Elysia 1.4, Fast today, and
Fast proposed.

### 1. Declaring a route

```ts
// Express: the path is a string in code, the app object collects routes
app.get("/users/:id", async (req, res) => {
  res.json(await findUser(req.params.id));
});

// Elysia: same idea, chained
app.get("/users/:id", ({ params: { id } }) => findUser(id));

// Fast today: the file path is the URL, exports decide (PRD-38). Works, kept.
// The older pages/users/[id]/route.ts and page.tsx names are aliases PRD-74 removes.
// routes/users/[id].tsx
export async function GET({ params }: RouteHandlerContext) {
  return findUser(params.id);
}

// Fast proposed: one file serves every audience of one URL
// routes/users/[id].tsx  ->  /users/[id]
import type { Ctx, LoaderArgs } from "./$types";   // generated, typed from this file's path
export async function loader({ params }: LoaderArgs) {   // page data, per request
  return { user: await findUser(params.id) };
}
export default function UserPage({ data }: PageProps<typeof loader>) {  // HTML
  return <h1>{data.user.name}</h1>;
}
export async function GET({ params }: Ctx): Promise<User> {  // JSON
  return findUser(params.id); // params.id: string
}
export async function PUT({ params, body }: Ctx) { ... }

// routes/legacy-profile.tsx  ->  /u/[id]   (override the file path)
export const path = "/u/[id]";
export default function Profile() { ... }

// routes/index.tsx -> /      routes/blog/index.tsx -> /blog
// routes/files/[...rest].tsx -> /files/*  (params.rest: string[])
// routes/_layout.tsx, routes/_middleware.ts, routes/_ui/*: not routes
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

// Fast today: routes/admin/_middleware.ts, applies to everything under admin/ (kept)
const middleware: Middleware = async (ctx, next) => {
  if (ctx.user === null) return redirectResponse("/login");
  return next();
};
export default middleware;

// Fast proposed: the same file, plus per-export use and ctx.locals
// routes/posts/[id].tsx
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

// Express and Elysia: a throw or rejection inside a handler is caught. A stray
// rejection or a throw in a timer kills the process in both; the usual fix is
// process.on("unhandledRejection") plus a supervisor such as PM2.

// Fast today: a throw in a handler, middleware or page is a 500 and the server
// lives, but the 500 shows the error message in production and the 404 is plain
// text. A stray rejection or a throw in a timer kills the server.

// Fast proposed: nothing to write. Every app error is caught, logged with its
// request id, and answered; the server keeps serving.
throw error(404, "Post not found");          // anywhere in the request path

// Optional, like Express's error middleware: routes/_middleware.ts
export function onError(err: unknown, ctx: Ctx) {
  reportToSentry(err, { requestId: ctx.requestId });   // observe; the response is already handled
}

// Optional: routes/_layout.tsx exports. Defaults exist when these are missing.
export function NotFound() { ... }
export function ErrorPage({ status, message }: ErrorProps) { ... }
// Production hides 500 messages (PRD-78); dev shows the overlay as today.
```

### 6. Cookies and sessions

```ts
// Express (cookie-parser)
res.cookie("theme", "dark", { httpOnly: true });  req.cookies.theme;

// Elysia
cookie.theme.value = "dark";

// Fast today: cookies only readable; setting one from a handler means
// writing Set-Cookie yourself. Session works on Request/Response.

// Fast proposed: a staged jar on the context, applied to the response, and a
// session bound to the request (built on PRD-68's session.get/set/destroy)
export async function POST({ cookies, session }: Ctx) {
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

// Fast proposed: routes/_middleware.ts
export default compose(
  cors({ origin: ["https://app.example.com"] }),
  rateLimit({ window: "1m", max: 100, store: cache }),   // opt-in (PRD-72; `cors()` is PRD-107)
);
// Security headers and strict CSP are on with no code (PRD-77); relax or switch
// them off in fast.config.ts. Compression, ETag/304 and public/ are server
// defaults, configured in fast.config.ts
```

### 8. WebSockets

```ts
// Express: needs ws or socket.io

// Elysia
app.ws("/chat", { message(ws, msg) { ws.publish("room", msg); } });

// Elysia also has: message schemas, an upgrade hook, typed ws.data, a typed
// Eden client. Fast today has none of these.

// Fast today: routes/chat/ws.ts exports open/message/close; ws adds
// join/leave/broadcast/broadcastAll over Bun pub/sub, 30s heartbeat, a throwing
// handler drops the connection not the server. Messages are untyped strings,
// an upgrade cannot be refused, and handlers cannot publish (riffline keeps a
// Set of sockets to work around it).

// Fast proposed: a socket export on the route file (PRD-74), schemas both ways
// routes/chat.tsx  ->  GET /chat is the page, an Upgrade on /chat is the socket
export const socket = defineSocket({
  receive: z.object({ text: z.string().max(500) }),          // client -> server
  send: z.object({ from: z.string(), text: z.string() }),    // server -> client
  async upgrade({ session }) {
    const user = await session.get();
    if (user === null) throw error(401);
    return { user };                                          // becomes ws.data, typed
  },
  open(ws) { ws.join("lobby"); },
  message(ws, msg) {                                          // msg: { text: string }
    ws.broadcastAll("lobby", { from: ws.data.user.name, text: msg.text }); // checked against send
  },
});

// Any handler, loader or rpc can publish (no socket in hand needed):
publish("lobby", { from: "system", text: "Deploy finished" }); // "lobby" and the message checked (PRD-88)

// Browser: typed by the route map, reactive, reconnects with backoff
const chat = socket("/chat");          // types come from routes/chat.tsx's socket export
chat.status;                           // state: "connecting" | "open" | "closed"
chat.last;                             // state: last { from, text } received
chat.send({ text: "hi" });             // type error if the shape is wrong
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

### 11. Request ID and timeline

```ts
// Express: assembled from packages
app.use(requestId());                         // express-request-id
app.use(morgan("combined"));                  // access log, total time only
app.use(responseTime());                      // one number, no phases
// metrics: prom-client plus a middleware per route; timeline: OpenTelemetry setup

// Elysia: plugins
app.use(serverTiming()).use(opentelemetry({ ... }));

// Fast today: Studio's dev log has method, path, status and total time. No
// request id, no phases, nothing in production.

// Fast proposed: nothing to install or write. Every request already has:
export async function GET({ requestId, timeline, ip }: Ctx) {
  // requestId: from x-request-id (or traceparent) when trusted, otherwise generated
  // The timeline already holds routing, each _middleware, loader, this handler,
  // every @fast/db query, @fast/cache hit or miss, and rpc call, with durations.
  const quote = await timeline.span("stripe.quote", () => stripe.quote(...)); // optional extra span
  return json(quote);
}

// What comes out, with no code:
// 1. Response headers:  x-request-id: 01J9Z...   Server-Timing: mw;dur=1.2, loader;dur=8.4, db;dur=6.1, render;dur=3.0
// 2. One log line:       {"id":"01J9Z...","method":"GET","route":"/orders/[id]","status":200,"ms":14.2,"phases":{...}}
// 3. Studio (dev):       a waterfall per request, filterable by route, status, id
// 4. /__fast/metrics:    per-route counts, error rate, p50/p95/p99, in-flight (Prometheus text)
// 5. Error pages and 500 JSON carry the id: "Reference 01J9Z..." for support tickets
```

## Type safety

What is typed today and the target. "Generated" means the route map from
principle 3.

| Surface | Today | Target | PRD |
|---|---|---|---|
| Route params | `Record<string, string>`; catch-all type says `slug: string[]`, runtime gives a string | from the route map, checked path string (74); runtime catch-all gives `string[]` (70) | 74, 70 |
| `loader` data into the page | n/a | `PageProps<typeof loader>` infers it | 74 |
| Request body | `any` | schema type, else `unknown` | 70, 71 |
| Query | `Record<string, string>`, repeats lost | schema type, else `Record<string, string \| string[]>` | 70, 71 |
| Handler return to a browser `fetch` | untyped | untyped; a route client is deferred (Out of scope), `rpc()` covers typed calls | - |
| `rpc()` server functions | typed end to end | kept | - |
| `ctx.locals` from middleware | n/a | declared once with interface merging (`declare module "@fast/core/server" { interface Locals { user: User \| null } }`); `use` lists add their own types per export | 70, 71 |
| WebSocket messages and `ws.data` | untyped strings | schemas both ways, `upgrade` return types `ws.data` | 74 |
| `<a href>` and `navigate()` | strings | checked against the route map (from retired PRD-50) | 73 |
| Env vars (`process.env`) | strings | out of scope | - |

## Feature matrix

| Capability | Express 5 | Elysia 1.4 | Fast today | Fast target | PRD |
|---|---|---|---|---|---|
| How a route is declared | `app.get(path)` | `app.get(path)` | file path, exports decide; `page`/`route` aliases | file path or `export const path`, exports decide | 74 |
| Per-request page data | n/a | n/a | module-level `query()`, stale per process | `loader` export | 74 |
| Typed params from path | no | yes | declared type wrong for catch-all | yes: typed from the route map (74), catch-all runtime fixed (70) | 74, 70 |
| Multi-value query | yes | yes | lost (`Object.fromEntries`) | `query` plus `url.searchParams` | 70 |
| JSON / form / multipart / text body | via middleware | yes | JSON only, bad JSON is `undefined` | all four, bad input 400; size cap is PRD-78's | 70, 78 |
| Response helpers | yes | yes | redirect only | json, text, html, file, stream, redirect, created, noContent | 70 |
| Writable cookies in handlers | yes | yes | no | yes | 70 |
| `ctx.locals`, `ctx.requestId`, `ctx.ip`, `ctx.session` | partial | yes | no | yes: `locals` in 74, the rest in 70 (`ip` honours `trustProxy`) | 74, 70 |
| HttpError / `error()` | via libs | yes | no | yes: minimal in 74, `details` in 70 | 74, 70 |
| Custom 404/500 | yes | yes | no | `NotFound`/`ErrorPage` exports of `_layout` | 70 |
| 500 message hidden in prod | yes | yes | exposed | hidden, off switch in config | 78 |
| Schema validation | no | TypeBox | no | Standard Schema | 71 |
| Per-route middleware | yes | yes | no | `route({ use })` | 71 |
| Typed client for routes | no | Eden | rpc() only | `rpc()` stays; route client deferred | 71 |
| OpenAPI | by hand | plugin | no | generated, opt-in | 71 |
| CORS | lib | plugin | no | `cors()` | 107 |
| Security headers and CSP | helmet | plugin | no | on by default, relaxed or off in `fast.config.ts` | 77 |
| Rate limiting | lib | plugin | no | `rateLimit()`, opt-in, memory or Redis store | 72 |
| Compression | lib | plugin | no | default for text types | 72 |
| ETag / 304 | yes | partial | hashed assets only | default for GET | 72 |
| `public/` static dir, full MIME | yes | plugin | no, 4 MIME types | yes | 106 |
| Request id | lib | plugin | no | built in, echoed, on errors and logs | 70 |
| Request timeline (phases, db, cache, rpc) | OpenTelemetry setup | plugins | dev total time only | built in, `Server-Timing`, Studio waterfall | 70 |
| Per-route metrics | prom-client | plugin | no | `/__fast/metrics`, token in production | 70 |
| Request logging | morgan | plugin | dev only | built in, JSON in production | 70 |
| WebSocket auth on upgrade | lib | yes | no | `socket.upgrade` (PRD-74) | 74 |
| Server-wide publish | lib | yes | no | `publish()` | 74 |
| Graceful shutdown | manual | yes | no | SIGTERM drains, closes sockets | 72 |
| Survives stray errors (timers, un-awaited promises) | no, process.on plus PM2 | no | no, the server dies | yes, no setup | 70 |
| Restart after out-of-memory or a native crash | PM2 | no | no | `fast start` supervises its worker | 72 |
| Optional error hook | `app.use((err, ...))` | `onError` | no | `onError` export of `_middleware` | 70 |
| Programmatic app | yes | yes | no | `createApp()` | 73 |
| Test without a server | supertest | `app.handle` | handler only | `app.fetch` | 73 |
| Server config file | code | code | studio only | `fast.config.ts` `server` | 73 |
| SSE | manual | generator | `sse()` | kept | - |
| Server functions | no | no | `rpc()` | kept | - |
| gRPC / Connect services from `.proto` | grpc-js, separate server | no built-in | no | `defineService`, all three protocols | 76 |
| Protobuf bodies | lib | lib | no | `proto(Type)` schema | 76 |
| Mutual TLS, `ctx.peer` | `https` options | Bun TLS options | no | config plus `requirePeer()` | 76 |
| Encrypted payloads (JWE) | lib | lib | no | opt-in per route or folder, key rotation | 76 |

## Functional requirements (this PRD: request and response)

**FR1 Context.** PRD-74 lands the minimal `Ctx<Path>` (`params`, `query`,
`url`, `request`, `locals`, plus today's `body`); this PRD extends it, and
PRD-74 FR5's `LoaderArgs` list, with `cookies` (readable and writable,
applied to the response), `requestId` (from `x-request-id` only
when `trustProxy` is on, otherwise generated, as in FR7; echoed on the
response), `ip`, and `session`: bound to the request, built on PRD-68's
`session.get(request)`, `session.set(response, data)` and
`session.destroy(response, request)`, with writes staged onto the response
like `cookies`. Typing `params` from the route map is PRD-74's; this PRD makes
the runtime match it: a catch-all is `string[]` under its own name
(`[...rest].tsx` gives `params.rest`).

**FR2 Body parsing.** By content type: JSON, `application/x-www-form-urlencoded`,
`multipart/form-data` (files as `File`), text. Malformed input is a 400. The body is
parsed only if the handler reads `body` (found by the route scan; PRD-88 FR4); `query` is lazy. The
body-size cap (default, configurable, off switch, 413) is PRD-78's; the
parser applies it and does not define its own.

**FR3 Response helpers.** `json`, `text`, `html`, `file`, `stream`, `redirect`,
`created`, `noContent` from `@fast/core/server`, each returning a `Response`.

**FR4 Errors.** Extends PRD-74's `error(status, message?)` and `HttpError`
with `details`: `error(status, message?, details?)` throws an `HttpError`.
`NotFound` and `ErrorPage` exported from the nearest `_layout` render 404 and 500 for browsers; fetch clients get
`{ error, details? }` JSON. The optional `onError` hook is FR6's. Hiding a
500's message in production is PRD-78's error-response discipline; this PRD
renders through it.

**FR5 Fixes.** Repeated query keys are kept (`query.tag` is `string[]` when
repeated). Catch-all params use their own name, not `slug`.

**FR6 Crash proof with no setup.** No app code (handler, middleware, page,
`loader`, stream body, socket callback, `rpc`, timer, un-awaited promise)
can stop `fast dev` or `fast start`. The app writes no error handler and no
`process.on` hook for this:
- In the request path: the client gets a 500 (the `ErrorPage` or a default
  page for browsers, `{ error }` JSON for fetch), and the error is logged with
  its request id.
- A stream that throws mid-body ends that response; others are unaffected.
- Outside the request path (a timer, a stray rejection): the framework's own
  `unhandledRejection` and `uncaughtException` handlers log it, with the
  request id when it started inside a request, and the server keeps serving.
- `onError(err, ctx)` exported from a `_middleware.ts` is optional and only
  observes (logging, reporting). It cannot crash the server either.
- What a process cannot survive (out of memory, a native crash) is PRD-72's:
  `fast start` restarts its worker automatically.

Probe on 2026-10-10 (`fast dev` and `fast start`, Bun 1.4.2): sync throw 500
and server up; async throw 500 and up; page render throw 500 and up; stream
throw drops that response and server up; un-awaited rejection kills the
server; throw in a `setTimeout` kills the server. These six become the tests.

**FR7 Request identity and timeline, built in.** No setup, no import:
- **Identity.** Every request gets `ctx.requestId`: the incoming `x-request-id`
  or W3C `traceparent` trace id when `trustProxy` is on, otherwise a generated
  sortable id. It is echoed as `x-request-id`, attached to every log line and
  error from that request (including FR6's out-of-request errors started by
  it), and shown on error pages and in 500 JSON.
- **Timeline.** `ctx.timeline` records phases automatically: routing, each
  `_middleware` (by file), `loader`, handler or page render, serialization,
  first byte, end of stream. `@fast/db` queries, `@fast/cache` reads and
  writes (hit or miss), and `rpc` calls add spans themselves.
  `timeline.span(name, fn)` adds one by hand; it is optional.
- **Outputs.** A structured log line per request (pretty in dev, JSON in
  production). A `Server-Timing` header (on in dev; in production only when
  `server.timing` is set, since it reveals internals). Studio shows a waterfall
  per request. `/__fast/metrics` serves per-route request counts, error rate,
  p50/p95/p99 latency and in-flight requests in Prometheus text: open in dev,
  and in production only with `FAST_METRICS_TOKEN` set.
- **Context fields.** Extending PRD-74 FR5's canonical list (`params`,
  `query`, `url`, `request`, `locals`), `requestId`, `ip`, `startedAt`,
  `timeline`, `cookies` and `session` (FR1) are always present on `Ctx`,
  middleware context and `LoaderArgs`.
- **Cost.** With everything on, PRD-68's bench drops no more than 3%, a
  sub-budget inside NFR1's 5% per PRD.

**Migration.** When this PRD ships, `create-fast` writes a `_middleware.ts` with a commented
`onError` stub, so new apps see the hook (FR6, FR7).

## Non-functional requirements

- **NFR1 Speed.** Each PRD in this series reruns PRD-68's `bun run bench`;
  no scenario drops more than 5% and Fast still beats Elysia on all of them.
- **NFR2 Compatible.** Existing handlers (`GET({ request, params, query, body })`) keep working unchanged.
- **NFR3 Documented.** Each feature gets a docs page section with the Fast
  snippet from this plan, and the docs gain an "Express and Elysia to Fast"
  page built from the side-by-side blocks above.

## Roadmap

| Order | PRD | Scope |
|---|---|---|
| 1 | 74 | Routes from exports: `path` override, `socket`, `loader`, no `page`/`route` aliases |
| 2 | 69 | Rest of it: browser loads only the visited route (the `apps/blog` drafts part shipped, app since removed) |
| 3 | 68 | Remove Elysia, benchmark and load test. Runs PRD-79's `bench server`, so PRD-79 tasks 1 and 3 land first |
| 4 | 70 | This: context (extending PRD-74's), body parsing, response helpers, errors (extending PRD-74's) and crash safety, request id and timeline, query and catch-all fixes. The body cap and hidden errors are PRD-78's |
| 5 | 71 | `route()` with Standard Schema validation, per-export `use`, OpenAPI |
| 6 | 72 | Production middleware and defaults (opt-in `rateLimit()`, compression, ETag), graceful shutdown, worker supervision. `cors()` moved to PRD-107 and `public/` to PRD-106. Security headers and CSP are PRD-77's |
| 7 | 73 | `createApp()`, `app.fetch` testing, `fast.config.ts` server section, migration guide, typed `navigate()` and `<a href>` checking against the route map (from retired PRD-50) |
| 8 | 75 | `fromExpress(mw)`: run Express and Connect middleware, with a tested compatibility list |
| 9 | 76 | gRPC services over Connect (Connect, gRPC-Web, native gRPC on HTTP/2), protobuf, mutual TLS, encrypted payloads |

### PRD-75 sketch: Express middleware

```ts
// routes/_middleware.ts
import { fromExpress } from "@fast/core/express";
import passport from "passport";
import { expressMiddleware } from "@apollo/server/express4";

export default compose(
  fromExpress(passport.initialize()),
  fromExpress(expressMiddleware(apollo)),  // a middleware that ends the response works too
);
// req.user set by passport is readable as ctx.locals.user
```

- The wrapper builds Node-style `req` and `res` on Bun's `node:http` objects,
  runs the middleware, then copies headers, status, body and `req` additions
  back (`req.user` and friends land in `ctx.locals`). If the middleware ends
  the response, that response is returned.
- Native routes never pay for it: the shim only exists on paths whose
  middleware uses `fromExpress`. PRD-68's bench must not move.
- A compatibility suite runs real packages: passport (local and one OAuth
  strategy), helmet, cors, morgan, express-rate-limit, multer, cookie-parser,
  express-session, compression, Apollo Server, swagger-ui-express, and a
  Stripe webhook check that needs the raw body. Each one passes or the docs
  list it as unsupported with the reason.
- Not supported: anything that needs the Express `app` object (`app.set`,
  `req.app`), Express `Router` trees, and view engines.
- Precedent: h3 (Nuxt, Nitro) ships `fromNodeMiddleware()` for the same job.

### PRD-76 sketch: gRPC services, mutual TLS, encrypted payloads

```ts
// orders.proto -> `fast proto` generates gen/orders_pb.ts (protobuf-es)

// routes/rpc/orders.ts  (served at /orders.v1.OrderService/<Method>)
import { OrderService } from "../../gen/orders_pb";

export const service = defineService(OrderService, {
  async createOrder(req, { peer, requestId }) {      // req typed from the .proto
    return { id: await insertOrder(req) };
  },
  async *watchOrders(req) {                          // server streaming
    yield* orderEvents(req.customerId);
  },
});
// Callers: grpcurl, any gRPC stub (Go, Java, Python), @connectrpc clients,
// and browsers through Connect-Web. No proxy such as Envoy needed.

// Protobuf on ordinary routes too, negotiated by content type
export const POST = route(
  { body: proto(CreateOrder), response: proto(Order) },   // JSON still accepted
  async ({ body }) => createOrder(body),
);

// fast.config.ts: mutual TLS and payload encryption
export default {
  server: {
    tls: { cert: "server.pem", key: "server.key" },
    clientCerts: { ca: "ca.pem", require: true },          // mTLS
    grpc: { port: 50051 },                                 // native gRPC listener
    encryption: { keys: env.PAYLOAD_KEYS },                // key ring, rotated by kid
  },
};

// handlers see who called
export async function POST({ peer }: Ctx) {
  if (peer.subject !== "CN=billing") throw error(403);
}
// or for a folder: _middleware.ts -> requirePeer("CN=billing")
```

- **Protocols.** Connect and gRPC-Web run on Fast's existing server, which
  speaks HTTP/1.1. Native gRPC needs HTTP/2 with trailers, which `Bun.serve`
  cannot serve, so `fast start` opens a second listener on Bun's
  `node:http2`; the same handlers back both. Probe on 2026-10-10: Bun 1.4.2
  served h2c and delivered a `grpc-status` trailer. Unary and server streaming
  work on every protocol; client and bidirectional streaming need HTTP/2.
- **Protobuf.** Generated types from `.proto` with protobuf-es. `proto(Type)`
  is a schema like zod's, so ordinary routes get binary bodies by content type
  (`application/proto`), with JSON still accepted.
- **Mutual TLS.** Client certificates checked against a CA, on both listeners.
  `ctx.peer` carries subject, issuer, fingerprint and whether it was
  verified; `requirePeer()` restricts a folder. Task 1 confirms `Bun.serve`
  exposes the peer certificate; if it does not, TLS terminates on `node:https`.
- **Encrypted payloads.** JWE, so clients in any language interoperate.
  Service-to-service uses a shared key (`dir` + `A256GCM`) from a key ring with
  rotation by `kid`. Browsers encrypt to the server's public key
  (`ECDH-ES+A256KW`) and get responses encrypted back, since a browser cannot
  hold a shared secret. Opt-in per route or folder. Logs, the timeline and
  Studio never record decrypted bodies.
- **Built-ins carry over.** Request id travels as gRPC metadata, the timeline
  records each call, errors map to gRPC status codes, and FR6 crash safety
  applies.
- **Tests.** The Connect conformance suite (connectrpc/conformance) on all
  three protocols; e2e calls from grpcurl, a grpc-js client and Connect-Web in
  a browser; mTLS accept and reject cases; JWE round trips, wrong key, key
  rotation; bench shows no change for routes not using these features.

68 comes before the parity work so the benchmark exists to catch slowdowns as
features land.

## Out of scope

- Running Express middleware in this PRD. It is planned as PRD-75 above,
  approved, because every native handler stays on `Request`/`Response`.
- A typed client for method handlers like Eden (revisit after PRD-71;
  `rpc()` already covers typed calls).
