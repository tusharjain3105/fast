---
title: "API routes, request context and cookies"
---

# API routes, request context and cookies

What a handler receives, how to reach request state from anywhere on the server, and how cookies are read and written.

## API

A handler that takes input declares a schema for it with `route()`, from `@fast/core/server`:

```ts
export const POST = route({ params?, query?, headers?, body?, response? }, (ctx) => Response | value)
```

Each part is any Standard Schema (Zod 4, Valibot, ArkType). It is checked after CSRF and middleware and before the handler runs; the handler receives the schema's output, typed from it. Input that fails answers 422 `application/problem+json` with `issues`, a body that cannot be read 400. With `response`, what the handler returns is sent as that schema's output, undeclared fields removed. Under the default `validation: "required"`, `fast build` fails for a handler that reads `body`, `query`, `params` or `headers` without one. The rules, the error format and the off switches are in [validation](/docs/server/validation).

A plain handler, for one that takes no input (or an app on `validation: "optional"`):

```ts
export async function GET(ctx: RouteHandlerContext): Promise<Response>;

interface RouteHandlerContext {
  request: Request;
  url: URL; // the request URL: pathname, searchParams
  params: Record<string, string | string[]>; // a catch-all is string[]
  query: Record<string, string>;
  body?: unknown; // parsed by Content-Type, when the handler reads it
  [key: string]: unknown;
}
```

Inside `route()`, `params`, `query` and `body` are the schemas' outputs instead, and `headers` (lowercase names) exists when a headers schema is given. A plain handler's `query` keeps the last value of a repeated key; a query schema receives repeated keys as an array.

In a plain handler, `body` is parsed by `Content-Type`: `application/json` or a `+json` type (any case, any parameters) as JSON, a form (`application/x-www-form-urlencoded` or `multipart/form-data`) as an object with repeated names as arrays, files as `File` and no `_csrf` field, and `text/*` as a string. Any other type, or a body that does not parse, leaves it undefined; a body the guard refuses (prototype keys, the JSON limits) is a 400. Inside `route()` with a `body` schema the schema receives the same shapes; see [validation](/docs/server/validation#forms). The body is read from a copy, so a handler can still read the request itself: `await request.formData()`, `await request.text()` (within `security.bodyLimit`).

The body is parsed only for a handler that reads it. The route scan looks at each handler: one that destructures `body` or reads `ctx.body` gets it parsed; one that provably never does (`POST({ request })`, `POST(ctx)` reading only `ctx.params`) gets the request untouched, so `request.formData()`, `request.text()` and streaming `request.body` work on the original stream and nothing is buffered first. When the scan cannot tell, because the whole context is passed to another function or the handler is a `route()` call, the body is parsed before the handler runs. `query` is built on first read. The body cap and the CSRF check run before any handler either way. `Fast.server` is set inside a handler as in a page.

`Ctx` from the route's own `./$types` is the same context with `params` typed from the file path; `Ctx<"/users/[id]">` from `@fast/core` does the same for code outside the route file. See [export-based routing](/docs/routing/export-based-routing). A `loader` and a socket's `upgrade` receive `url`, `params`, `query` and `request` too.

Errors with a status, from `@fast/core` or `@fast/core/server`:

```ts
import { error, type HttpError, isHttpError } from "@fast/core";

function error(status: number, message?: string): HttpError; // throw it
function isHttpError(value: unknown): value is HttpError;

interface HttpError extends Error {
  readonly status: number;
}
```

`throw error(404, "No such riff")` from a handler, a `loader` or an `upgrade` hook answers with that status. A handler answers `{ error: message }` JSON; a page load gets a plain status page; an `upgrade` answers the message as text. Without a message, the status's standard text is used (`error(401)` is "Unauthorized"). Any other throw is a 500. `fast dev` sends its message (a page gets the error overlay); `fast start` sends `{ error: "Internal Server Error", requestId }` (a page gets a plain 500 page with the id) and logs the message, stack and cause under that id. `security.hideErrors: false` sends the message from handlers, `rpc()` and middleware in production; a page then shows a plain "Internal Server Error" page.

Ambient request state, from `@fast/core/server`:

```ts
import { Fast, serverStorage } from "@fast/core/server";

Fast.server; // FastServerContext | null
```

`Fast.server` is `null` in the browser (a `typeof window` guard, so a leaked import cannot expose server state) and `null` outside an active `serverStorage.run()` scope. It is backed by `AsyncLocalStorage`.

Cookies, from `@fast/core/server`:

```ts
interface CookieAPI {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieSetOptions): void;
  delete(name: string): void;
}

interface CookieSetOptions {
  maxAge?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "strict" | "lax" | "none";   // defaults to "lax"
  path?: string;
  domain?: string;
}

createCookieAPI(initial?)          // a fresh store
createCookieAPIFromHeader(header)  // seeded from a Cookie header
parseCookieHeader(header)          // Record<string, string>
createElysiaCookieAPI(...)         // the Elysia adapter's version
```

Headers and derived values:

```ts
import { deriveLocale, deriveUser, getHeader, setHeader } from "@fast/core/server";
```

Constant handlers, in `fast start`. A `GET` handler that always answers the same response is called once at startup, and its `Response` is handed to Bun's router as a static route: no JavaScript runs per request, and Bun answers `HEAD` and `If-None-Match` (with a `304`) itself. The response is the one the handler returns, byte for byte, with the same status and headers, plus the `ETag` Bun adds. A handler counts as constant only when its source proves it, read with oxc-parser:

- it is a function declaration, a function expression or an arrow, not `async` and not a generator, exported under the method's name and never assigned to;
- its parameters are plain identifiers with no default value, and none is ever referenced;
- its body is a single `return` (or an arrow's expression body) of `new Response(<lit>, <init>)`, `Response.json(<lit>, <init>)` or a `<lit>` on its own (sent as JSON, as any returned value is), where `Response` is the global one;
- `<lit>` is a string, number, boolean or `null` literal, a template literal with no `${}`, an object or array literal made only of `<lit>`s and written in the return itself (no spread, computed key, method, getter or `__proto__`), or a name bound to a top-level `const` whose initializer is a primitive: a string, number, boolean or `null` literal or a template literal with no `${}`, in the route module or imported from another module by a named import;
- `<init>`, when present, is an object literal of `status` (a number literal), `statusText` (a string literal) and `headers` (an object literal of string literals).

Anything else is not constant and takes the general path. The route also needs nothing that could answer the request differently: no `_middleware.ts` covering the path (a `cors()` middleware included), no socket at the path, no page at the same path (a dual-response GET), no `HEAD` export, no `api.ts` hook and no tracing. The standalone server bundle (`.fast/dist/server`) keeps the general path, since the sources it reads would not be the ones it was built from. A name may stand only for a primitive because a `const` object or array is one shared value that any code can change after startup (`stats.hits++` in a `POST`), while an object written in the return is a fresh value on every call. So `return { message: TEXT }` with `TEXT` a string const is constant, and `return BODY` with `BODY` an object const, imported or not, stays dynamic.

The off switch:

```ts
// fast.config.ts
export default { server: { constantRoutes: false } };
```

## Why

**Two ways to reach the request, on purpose.** The handler argument is explicit and testable: call the function with a fabricated context and assert on the response, no scaffolding. `Fast.server` is ambient, for code three layers down that needs the locale or the current user and should not have the `Request` threaded through five signatures to get it.

The ambient path is the one that needs a guard, and it has one. Returning `null` in the browser rather than throwing means an accidental import degrades to "no context" rather than exposing server state, and the `typeof window` check is cheap enough to be unconditional.

**Constant handlers are proven, then run.** The source check is only the permission: the response itself comes from calling the handler once, so it is exactly what the handler returns rather than a reconstruction of it. Proving it from the AST, rather than guessing from `toString()` at runtime, means a handler either matches the rules above or keeps the general path; nothing in between is cached. Bun serves a static Response about a third faster than a JavaScript handler.

**`sameSite` defaults to `lax`** because that is the value that blocks the common CSRF shape (a cross-site form POST carrying your cookie) without breaking the common legitimate one (a link from another site landing on your page while signed in). `strict` breaks that second case, which is why it is not the default, and `none` requires `secure` and should be a deliberate choice.

**Cookie writes are staged, not immediate.** The API accumulates entries and the framework serialises them onto the response at the end, so a handler can set a cookie, then decide to return a different response, without having half-written a header.

## How to use

```ts
// routes/api/riffs.ts
import { route } from "@fast/core/server";
import { z } from "zod";

import { errorResponse, json } from "../../../lib/http";

export const GET = route(
  { query: z.object({ limit: z.coerce.number().int().max(100).default(20) }) },
  async ({ query }) => json(await listRiffs(db, { limit: query.limit })),
);

export const POST = route(
  { body: z.object({ title: z.string().trim().min(1).max(80), bpm: z.number().int() }) },
  async ({ body, request }) => {
    try {
      const user = await requireUser(request);
      return json(await createRiff(db, user, body), 201);
    } catch (error) {
      return errorResponse(error);
    }
  },
);
```

`params` and `query` reach the schema as raw strings, so a number needs `z.coerce.number()`. Normalise in the schema too (`.trim()`, `.toLowerCase()` on an email), so the handler only sees clean values. A handler that returns a `Response`, as `json()` does here, skips a response schema: return the value itself when you want the schema to cut it to the declared fields, and keep `Response` for streams, files, redirects and cookies set on the response.

A handler can authenticate itself, as above. To cover a whole directory at once, put the check in a `_middleware.ts` beside the routes: it runs on the server for every page, route handler and `rpc()` call beneath it. A client-side [guard](/docs/routing/navigation) does not count: a guard runs in the browser and an attacker is not using your browser.

```ts
// routes/admin/_middleware.ts
import { type Middleware, redirectResponse } from "@fast/core/server";

const middleware: Middleware = async (ctx, next) => {
  if (ctx.session === null) return redirectResponse("/login");
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;
```

One function per file, composed by directory depth with the root outermost. A `_middleware.ts` inside a `(name)` route group covers the routes filed under that group rather than a URL prefix, and runs after the URL middleware above it; see [route groups](/docs/routing/introduction#route-groups). `ctx` is the same object `Fast.server` returns further down, so a root middleware that assigns `ctx.session` fills it for every page, handler and server function beneath it. Returning a `Response` stops the chain; a middleware that throws becomes a 500, its message hidden behind a request id in `fast start` as for a handler. A `_middleware.ts` that fails to load makes the paths it covers refuse to serve rather than serve unguarded: `fast start` exits, and `fast dev` shows the error.

A page under a middleware is rendered per request, since Fast never runs a middleware to find out what it reads: a page that declares no `renderMode` is SSR with the reason "middleware runs per request". `cors()`, `compose()` of pure middleware, and a `_middleware.ts` with `export const pure = true` are the exceptions, and leave the pages beneath them free to be [static by default](/docs/rendering/static-by-default).

Cookies:

```ts
const cookies = createCookieAPIFromHeader(request.headers.get("cookie") ?? "");
const theme = cookies.get("theme") ?? "light";
cookies.set("theme", "dark", { maxAge: 31_536_000, sameSite: "lax", path: "/" });
```

`Fast.server.cookies` is the request's own jar: a cookie set or deleted through it, from a
page, a loader, a handler, a middleware or an `rpc()` call, reaches the response as one
`Set-Cookie` header each, after any the response set itself. Such a response is sent with
`Cache-Control: private, no-store` unless it already says `private` or `no-store`, and a
static, ISR or PPR page whose fill writes a cookie is not cached (BYPASS, as for a read).

```ts
import { Fast } from "@fast/core/server";

export function POST() {
  Fast.server.cookies.set("theme", "dark", { maxAge: 31_536_000, path: "/" });
  return { ok: true };
}
```

`set` defaults to `Path=/`, `HttpOnly`, `SameSite=Lax`, and `Secure` when `NODE_ENV` is
`production` (as under `fast start`); an option you pass wins. `delete` expires the cookie
at `Path=/`. A cookie the browser's JavaScript has to
read says `httpOnly: false`.

For sessions, use [`@fast/session`](/docs/data/auth-and-session) rather than setting cookies by hand. It signs the payload, forces `httpOnly`, and turns `secure` on in production.

## Compared with

|                                           | Fast                                                                    | Next.js                                                                                                              | Astro                               | TanStack Start                                     |
| ----------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------- |
| Handler signature                         | `(ctx) => Response`, params and body pre-parsed                         | `(request, { params }) => Response`, body parsed by you                                                              | `({ request, params }) => Response` | `({ request, params })`                            |
| Ambient request                           | `Fast.server`, AsyncLocalStorage                                        | `headers()`, `cookies()`, request-scoped functions                                                                   | `Astro.request`, `Astro.locals`     | `getWebRequest()`                                  |
| Cookies                                   | `CookieAPI`, staged writes                                              | `cookies()` read and write                                                                                           | `Astro.cookies`                     | `getCookie` / `setCookie`                          |
| Middleware                                | `_middleware.ts`, chosen by directory                                   | `proxy.ts` (renamed from `middleware.ts` in v16, which is deprecated), one file at the project root with a `matcher` | `middleware.ts`                     | Route `beforeLoad`, server middleware on functions |
| Body parsing                              | A JSON body, automatically into `ctx.body`                              | `await request.json()`                                                                                               | Manual                              | Depends                                            |
| Input schemas (official docs, 2026-10-27) | `route({ params, query, headers, body })`, required where input is read | Not built in: read `request.json()`; the docs suggest `zod-form-data` for forms                                      | Not built in for endpoints          | Not built in for server routes                     |

Middleware is where the designs differ most. Next's `proxy.ts` (formerly `middleware.ts`) is one file for the application with a `matcher` deciding what it covers ([Next.js `proxy.js` reference](https://nextjs.org/docs/app/api-reference/file-conventions/proxy), checked 2026-10-27). Fast's is chosen by the directory a route lives in, so moving a route into a protected directory protects it, and a 404 under that directory is covered too. It wraps `rpc()` calls as well as pages and handlers, so the server functions and the routes share one security model rather than two.

`Astro.locals` plus its middleware is the same pattern and works well: middleware populates `locals`, handlers read it.

The place Fast's version is nicer is testing. A handler is a plain function of a plain object, so a unit test constructs the context and calls it. Next's request-scoped `cookies()` and `headers()` read from ambient storage, which means testing a handler in isolation needs that storage set up.

## Examples

Reading params and body in one route, with the row cut to what the client may see:

```ts
// routes/riff/[id].ts
const Riff = z.object({ id: z.number(), title: z.string(), bpm: z.number() });

export const PATCH = route(
  {
    params: z.object({ id: z.coerce.number().int() }),
    body: z.object({ title: z.string().trim().min(1).max(80) }),
    response: Riff,
  },
  async ({ params, body, request }) => {
    const user = await requireUser(request);
    const riff = await findRiff(db, params.id);
    if (riff.authorId !== user.id) throw error(403, "Not your riff.");
    return updateRiff(db, riff.id, body); // authorId and any other column stay here
  },
);
```

A theme cookie read during SSR and used in the rendered output:

```ts
export async function GET({ request }: RouteHandlerContext) {
  const cookies = createCookieAPIFromHeader(request.headers.get("cookie") ?? "");
  const theme = cookies.get("theme") ?? "light";
  return new Response(await renderToString(() => <App theme={theme} />), {
    headers: { "content-type": "text/html" },
  });
}
```

Ambient access from a function that was never given the request:

```ts
// lib/logger.server.ts
import { Fast } from "@fast/core/server";

export function logEvent(name: string, data: Record<string, unknown>) {
  const ctx = Fast.server;
  console.log(JSON.stringify({ name, ...data, requestId: ctx?.requestId ?? null }));
}
```

The same discipline the codebase already follows: log context, never PII.

Clearing a cookie on sign-out:

```ts
export async function POST({ request }: RouteHandlerContext) {
  const response = json({ ok: true });
  await session.destroy(response);
  return response;
}
```
