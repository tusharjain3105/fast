# PRD - PRD-107: `cors()` for cross-origin requests

**Type:** feature
**Services:** `@fast/core` (server entry), `@fast/cli` (startup checks), docs
**Depends on:** nothing. It is built after PRD-106, because both touch `fast start`'s routing.
**Approved:** 2026-10-14 (PM, on the user's delegation, option A: one small PRD for CORS now;
rate limiting, compression and ETag become their own PRDs later). This takes `cors()` out of the
planned "PRD-72, production defaults" row in PRD-70's parity table, which was never written.

## Overview

Fast has no CORS support. An app whose API is called from another origin (a separate frontend,
a mobile web view, a partner site) must write the headers and the preflight answer by hand in a
`_middleware.ts`, as the batteries benchmark app does. Elysia, Hono and Express each ship a
`cors` plugin or middleware.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Shape | `cors(options)` from `@fast/core/server` returns a `Middleware`. Use it as a `_middleware.ts` default export, or inside one with `compose(cors(...), mine)` | A `fast.config.ts` key |
| Scope | Folder scoping, as for all middleware: `routes/api/_middleware.ts` covers `/api/**` only | App-wide only |
| On or off | Opt-in: nothing happens unless an app uses it | On by default |
| Origin | Required: a string, a list, a RegExp or `(origin) => boolean`. `"*"` is allowed only without credentials; `credentials: true` with `"*"` throws at startup | Default to `"*"` |
| Response headers | `Access-Control-Allow-Origin` echoes the matched origin (never a list), plus `Vary: Origin`. `Allow-Credentials` only when set. `Expose-Headers` from options | Always `*` |
| Preflight | `OPTIONS` with `Access-Control-Request-Method` gets 204 with `Allow-Methods`, `Allow-Headers` (the requested ones if `headers` is unset, else the list) and `Max-Age` (default 600 s). The preflight answer for fixed options is built once | Pass preflight to the route |
| Disallowed origin | No CORS headers; the request is otherwise served as normal (the browser blocks it). A preflight from a disallowed origin gets 204 with no CORS headers | 403 |
| `rpc` endpoint | `/__fast/rpc` stays same-origin even under a root `cors()`, because it uses cookie auth and its CSRF guard. A separate `rpc: { cors }` option is out of scope | Let `cors()` cover it |
| Speed | Composed into the precomposed per-route handlers like any middleware (PRD-68). The batteries benchmark uses `cors()` instead of hand-written headers, and the bar is no slower than the hand-written version | |

## Functional requirements

**FR1** `cors({ origin })` in a `_middleware.ts` adds the right headers to responses for matching
origins under that folder, in `fast dev` and `fast start`, including error and 404 responses
from routes under it.
**FR2** Preflight requests are answered with 204 and the decision table's headers. Responses
from route handlers keep their own headers, and CORS headers are added, not replaced.
**FR3** `credentials: true` with `origin: "*"` fails at startup with a clear message.
**FR4** `/__fast/rpc` never gets CORS headers from `cors()`.
**FR5** The batteries benchmark app uses `cors()`, and its throughput is no lower than with the
hand-written headers (within noise). The docs have a CORS page in the five-section format.

## Testing

- Unit tests for origin matching (string, list, RegExp, function), headers, `Vary`, credentials
  and preflight.
- CLI tests against a real `fast dev` and `fast start`: a cross-origin GET, a preflight, a
  disallowed origin, folder scoping, rpc excluded, and the credentials-with-star startup error.
- An e2e test that a page on one origin can call an API on another (two ports) with `fetch`.
