---
title: "CORS"
---

# CORS

`cors()` lets pages on other origins call your API: a separate frontend, a mobile web
view, a partner site. It is a middleware, so it covers the folder its `_middleware.ts`
sits in and nothing else.

## API

```ts
import { compose, cors } from "@fast/core/server";

cors(options: CorsOptions): Middleware;
compose(...middlewares: Middleware[]): Middleware;

interface CorsOptions {
  origin: string | RegExp | readonly (string | RegExp)[] | ((origin: string) => boolean);
  credentials?: boolean;
  methods?: readonly string[];
  headers?: readonly string[];
  exposeHeaders?: readonly string[];
  maxAge?: number;
}
```

| Option          | Default                               | Meaning                                                                                            |
| --------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `origin`        | required                              | `"*"` for anyone, one origin, a list of origins and RegExps, a RegExp ending in `$`, or a function |
| `credentials`   | `false`                               | Sends `Access-Control-Allow-Credentials: true`, so the browser sends cookies                       |
| `methods`       | `GET, HEAD, PUT, PATCH, POST, DELETE` | A preflight's `Access-Control-Allow-Methods`                                                       |
| `headers`       | the requested ones                    | A preflight's `Access-Control-Allow-Headers`                                                       |
| `exposeHeaders` | none                                  | `Access-Control-Expose-Headers`: response headers the page's script may read                       |
| `maxAge`        | `600`                                 | A preflight's `Access-Control-Max-Age`, in whole seconds, 0 or more                                |

What a request gets:

| Request                                                             | Answer                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Allowed origin                                                      | The route's response, plus `Access-Control-Allow-Origin` with the caller's origin (never the list), `Vary: Origin`, and the credentials and expose headers when set. CORS headers the route set itself are kept; `exposeHeaders` is merged into the route's own list |
| `origin: "*"`                                                       | The route's response, plus `Access-Control-Allow-Origin: *`, with or without an `Origin` header                                                                                                                                                                      |
| Disallowed origin, or no `Origin`                                   | The route's response with no CORS headers; the browser blocks the page from reading it                                                                                                                                                                               |
| Preflight (`OPTIONS` with `Access-Control-Request-Method`), allowed | `204` with the origin, methods, headers and max age. The route does not run                                                                                                                                                                                          |
| Preflight, disallowed                                               | `204` with no CORS headers                                                                                                                                                                                                                                           |
| `OPTIONS` without `Access-Control-Request-Method`                   | Not a preflight: the route answers, with the headers added                                                                                                                                                                                                           |
| `POST /__fast/rpc`                                                  | Never touched, even by a root `cors()`                                                                                                                                                                                                                               |

Refused at startup, with a message naming the fix:

- `credentials: true` with `origin: "*"`
- `"*"` inside a list
- no `origin`
- an `http` or `https` string that is not written as a browser sends an origin:
  uppercase, a trailing slash, a path or a default port (`"https://App.example.com/"`,
  `"https://app.example.com:443"`), or a Unicode host where the browser sends punycode.
  The message gives the right spelling. `"*"`, `"null"` and other schemes
  (`"chrome-extension://<id>"`, `"capacitor://localhost"`, `"tauri://localhost"`) are
  taken as written
- a RegExp whose source does not end with an unescaped `$`.
  `/^https:\/\/app\.example\.com/` would also admit `https://app.example.com.evil.test`;
  the message gives the anchored form. A suffix pattern such as `/\.example\.com$/` is
  allowed; `/example\.com\$/` ends in a literal `$` and is not
- a RegExp with a `|` outside any group, such as `/^https:\/\/a\.com$|b\.com$/`: each
  side is anchored on its own, so the second matches `https://evil-b.com`. Group it as
  `^(?:...)$`, which the message suggests
- a `maxAge` that is not a whole number of seconds, 0 or more

A RegExp's `g` and `y` flags are dropped: with them, `test()` keeps its position
between calls and the same origin would pass one request and fail the next.

## Why

**A browser blocks cross-origin reads unless the server says otherwise.** Without
this, every app with a separate frontend wrote the headers and the preflight answer by
hand in a `_middleware.ts`, and the details are easy to get wrong: echoing a list,
forgetting `Vary`, or answering a preflight with the route's own `405`.

**The origin is required.** A default of `"*"` would open an API to every site the
moment someone added the middleware to try it. Naming who may call is one line.

**Echo the origin, then `Vary: Origin`.** `Access-Control-Allow-Origin` holds one
origin or `*`, never a list, so a list is matched and the caller's own origin is sent
back. Because the answer then depends on the caller, `Vary: Origin` tells a shared
cache not to hand one origin's answer to another. It is added to a route's own `Vary`,
not over it.

**A disallowed origin is served, not refused.** The browser is what enforces CORS: it
reads the headers and blocks the page. A `403` would also break tools that send an
`Origin` but are not browsers, and would protect nothing a `curl` could not reach.

**The preflight never reaches the route.** A route that exports no `OPTIONS` answers
one with `204` and an `Allow` header, which a browser does not accept as a preflight
answer. `cors()` answers it first. With `origin: "*"` and a fixed `headers` list the
answer is built once at startup.

**`/__fast/rpc` stays same-origin.** Server functions authenticate with the session
cookie, and their CSRF defence assumes the browser keeps other sites out. Opening them
to another origin is a different decision from opening an API folder, so `cors()`
leaves the endpoint alone.

**Speed.** `cors()` runs in the same per-route handlers as any middleware under
`fast start`. The batteries benchmark app uses it in place of hand-written headers.
Measured with oha under `fast start` (3 alternating rounds of 10 s at 50 connections,
on a loaded machine), the two were within noise of each other: 13,292 against
13,351 requests a second on `/plaintext`, 13,344 against 13,195 on `/json`. In
process, `cors()` costs about 0.25 µs a request more than the same headers written by
hand, and each extra `compose()` layer a little more.

## How to use

Put it in the `_middleware.ts` of the folder that serves other origins:

```ts
// routes/api/_middleware.ts
import { cors } from "@fast/core/server";

export default cors({ origin: "https://app.example.com" });
```

To run it with your own middleware, `compose()` them. The first runs outermost:

```ts
// routes/api/_middleware.ts
import { compose, cors, type Middleware } from "@fast/core/server";

const timing: Middleware = async (_ctx, next) => {
  const started = performance.now();
  const response = await next();
  response.headers.set("server-timing", `app;dur=${performance.now() - started}`);
  return response;
};

export default compose(timing, cors({ origin: "https://app.example.com" }));
```

Caveats:

- Order inside `compose()` matters. A middleware outside `cors()` also sees the
  preflight answer; one inside it does not run for a preflight. A middleware that
  replaces the response with a new one should sit inside `cors()`, or the CORS headers
  are lost with the old response.
- An error thrown by a middleware below `cors()`, in the same `compose()` or in a
  `_middleware.ts` deeper in the tree, is answered with a `500` that never passes back
  through `cors()`, so the browser reports a CORS failure instead of the `500`. A throw
  from a route handler is fine: Fast turns it into a response, and that response gets
  the headers. Put middleware that can throw outside `cors()` in `compose()`, or have
  it catch and return a `Response`.
- Files in `public/` skip middleware, so `cors()` does not cover them.
- `cors()` is pure: it reads nothing a page renders from, so a page under it, or under a
  `compose()` of pure middleware, can still be [static by default](/docs/rendering/static-by-default).
  `compose(timing, cors(...))` above is not pure, so the pages under it render per
  request, unless the file says otherwise with `export const pure = true`.
- A route that sets its own `Access-Control-Allow-Origin` keeps it.
- With `credentials: true`, `fetch` must also pass `credentials: "include"`, and the
  session cookie needs `SameSite=None; Secure` to be sent cross-site.
- `credentials: true` with a function or RegExp that matches everything, such as
  `() => true` or `/^.*$/`, reflects any origin back with credentials: every site can
  read your users' data with their cookies. Only `"*"` is refused at startup; a
  match-all function cannot be detected, so name the origins.
- Listing `"null"` admits every page whose origin is opaque: sandboxed iframes,
  `file://` pages and some redirects. Any site can put itself in a sandboxed iframe, so
  `"null"` is close to `"*"`, and with `credentials` it is worse.

## Compared with

|                | Fast                        | Next.js                                            | Astro                                      | TanStack Start                                      |
| -------------- | --------------------------- | -------------------------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| Built in       | `cors()` middleware         | No: headers in `next.config` or middleware by hand | No: headers in middleware by hand          | No: headers in a server route or middleware by hand |
| Scope          | Folder, by `_middleware.ts` | `matcher`                                          | Whole app                                  | Per route or global                                 |
| Origin default | None, required              | None: no CORS headers until you write them         | None: no CORS headers until you write them | None: no CORS headers until you write them          |
| Preflight      | Answered before the route   | By hand                                            | By hand                                    | By hand                                             |

Elysia, Hono and Express each ship a `cors` plugin or middleware with similar options;
`cors()` follows the same names where they agree.

## Examples

A list of origins, with cookies:

```ts
export default cors({
  origin: ["https://app.example.com", "https://admin.example.com"],
  credentials: true,
});
```

Any localhost port, for a frontend dev server:

```ts
export default cors({ origin: /^http:\/\/localhost:\d+$/ });
```

A decision per origin:

```ts
const partners = new Set(await loadPartnerOrigins());
export default cors({ origin: (origin) => partners.has(origin) });
```

A public, read-only API, with a header the page may read and a day-long preflight cache:

```ts
export default cors({
  origin: "*",
  methods: ["GET", "HEAD"],
  headers: ["content-type"],
  exposeHeaders: ["x-total-count"],
  maxAge: 86400,
});
```

Checking it by hand:

```bash
curl -si -X OPTIONS localhost:3000/api/items \
  -H "origin: https://app.example.com" \
  -H "access-control-request-method: POST"
# HTTP/1.1 204 No Content
# access-control-allow-origin: https://app.example.com
# access-control-allow-methods: GET,HEAD,PUT,PATCH,POST,DELETE
# access-control-max-age: 600
# vary: Origin, Access-Control-Request-Headers
```
