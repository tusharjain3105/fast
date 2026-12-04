# PRD - PRD-153: Fast's server beats Elysia on every route again, and a check keeps it there

**Type:** performance fix
**Services:** `@fast/core` (request path, SSR, security headers, request boundary, validation), `@fast/cli` (`fast start`, compression), `bench/`
**Depends on:** PRD-68 (its "Fast wins every scenario" gate), PRD-79 (the `server` suite)
**Approved:** 2026-11-06 (user: "a", write a performance PRD for the gaps against Elysia). Re-planned 2026-11-17 (user: "Improvement is negligible. What's proper improvement plan?", then "1": compiled route pipeline, cost ledger first, rewrite only if the ledger shows parity). Rows marked *PM* were decided by the PM and are open to review.

## Overview

PRD-68 task 1 passed on 2026-10-14 with Fast ahead of Elysia on every server route. Its solution note records
Fast/Elysia throughput ratios of 1.05 to 1.11 on json, 1.10 on post-json and 1.08 to 1.11 on the SSR page.

The 2026-11-06 server run (`bench/next-solidstart`, `1be59038` plus the bench branch; not saved, because the
load guard tripped once) has Fast behind again. All numbers are requests per second at 50 connections:

| Route | Fast | Elysia | Ratio | PRD-68 ratio |
|---|---|---|---|---|
| plaintext | 81.1k | 73.0k | 1.11 | ahead |
| json | 57.7k | 69.3k | 0.83 | 1.05 to 1.11 |
| params (`/users/:id`) | 42.3k | 69.0k | 0.61 | ahead |
| ssr | 25.7k | 31.2k | 0.82 | 1.08 to 1.11 |
| batteries-plaintext | 31.6k | 41.0k | 0.77 | not measured with batteries |
| batteries-json | 32.7k | 41.2k | 0.79 | |
| batteries-ssr | 17.1k | 21.9k | 0.78 | |
| batteries-me | 32.3k | 41.6k | 0.78 | |

- **Elysia has not moved:** json was 70.4k on 2026-10-19 and 69.3k now. So Fast lost about 25% on json and
  the SSR page since PRD-68.
- **Suspects (unproven):** work added to every request after 2026-10-14:
  - PRD-77's per-response nonces and security headers. `fast start` emits nonces even with
    `security: { csp: false }`, which may be a bug of its own.
  - PRD-78's request boundary (body limits, CSRF, prototype-key guard).
  - PRD-145's runtime validation.
  - PRD-143's compression wrapper, which runs even when the client sends no `Accept-Encoding`.
  - The flows routes (PRD-149 to 151).
- **Batteries:** turning them on costs Fast 61% on plaintext and Elysia 44%.
- **No guard:** nothing caught the regression, because the server suite runs only by hand and nobody compared
  Fast with Elysia after PRD-68.
- **Where Fast still wins:** static files (2.4 to 3.5 times Elysia), WebSocket broadcast (+6%), and every route
  against SolidStart (3x on SSR) and Next.js (25x on SSR).

## Plan from 2026-11-17: a compiled route pipeline

Rounds 1 and 2 trimmed single steps (params 18.1 to 16.6 us of server CPU per request against Elysia's 13.3) and are exhausted: what is left is spread over many sub-microsecond steps that every request runs whether its route needs them or not. Elysia compiles each route ahead of time into a handler that only does what that route uses. Fast decides per request.

1. **Cost ledger (decides the rest).** Server CPU per request for raw `Bun.serve`, Elysia and Fast on every bench route, and Fast broken down by stage (context, cookie jar, nonce and security headers, CSRF and body limit, middleware, validation, response building, SSR). Output: a per-route budget and the list of stages whose removal or reduction reaches parity. If the ledger shows parity is not reachable without weakening a default, stop and report.
2. **Compiled route pipeline.** At start, each route gets one specialised handler built from what it provably uses (its middleware, whether it reads cookies, session or body, whether it can return HTML). A bare JSON route runs no context scope, cookie parse, nonce or CSRF step. A test asserts each generated handler holds only the stages its route needs.
3. **Cheap stages when needed.** Header blocks precomputed; the CSP header joined from fixed parts plus the nonce; nonces only on HTML responses from a reused buffer; request context and cookies created on first read; middleware chained into one function with sync middleware skipping promises; validation compiled per route; SSR built from fixed template parts.
4. **A guard that works on a loaded machine.** Server CPU per request, interleaved with Elysia in the same run (stable within 0.5 us at load 6 to 9, where the requests-per-second check cannot run), against a per-route budget file; a PR that regresses a route by more than 5% fails it.

Security behaviour is unchanged: the same headers, a fresh nonce per HTML response, CSRF, body limits and validation. A stage is skipped only where it provably cannot apply.

Open for the user when reached: snapshotting request headers lazily changes what a middleware that edits `request.headers` sees through `Fast.server.headers` (saves about 0.3 to 1.2 us).

### Re-plan after the ledger (2026-11-18, user: "A")

The ledger said stop for the compiled pipeline. Work now follows the measured costs, in order:
1. **SSR under middleware.** With any `_middleware.ts`, pages take the general render path: the HTML is scanned twice for nonce marks and paths are looked up per request (about 8 us of batteries-ssr's 11.6 us gap). Pages under middleware take the compiled page path bare ssr uses.
2. **Cheaper default stages, kept on.** The compression check, CSRF and body-limit work on bodiless GET and HEAD, and headers built once: 0.4 to 0.8 us per route, with behaviour unchanged.
3. **Pattern routes from Bun's match** where it is provably the same route (about 1.2 us on params), and the remaining middleware path cost investigated.
4. **Fair comparison rows (user, 2026-11-18, option A).** The headline compares Fast with its defaults against Elysia with the same security written the way an Elysia developer would (its plugins where they exist; hand-written per-response CSP nonce, CSRF, body limit and JSON prototype-key guard where they do not). The server conformance check verifies both sides do the same: the same security headers, a different nonce per page, a cross-site POST refused, an oversized body refused, a `__proto__` key refused. Published alongside: Fast with defaults against plain Elysia ("out of the box"). Fast with security off is an internal row only, never published.
5. **(superseded)** **A like-for-like row in the bench.** Alongside the default comparison, Fast and Fast-batteries run with security defaults off (`security` off switches only, no app edits), labelled as such, so readers see the cost of Fast's defaults separately from its core speed.

Success: batteries-ssr closes most of its gap; json and params reach parity within the method's spread; the remaining batteries gap is measured and reported. Every security default stays on by default.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Goal | Fast's throughput is at least Elysia's on every bare HTTP route, at 50 and 200 connections, as PRD-68 required; Fast-batteries is at least Elysia-batteries on every batteries route (*PM*) | Close only the largest gaps |
| Security defaults | Stay on. The fix makes them cheap, not optional: strict CSP, headers, the request boundary and validation keep their current defaults and behaviour (*PM*, the "nothing forced" off switches already exist) | Turn them off in the bench app |
| The bench apps | Unchanged, as PRD-68 ruled: the apps are never edited to suit Fast | Tune the Fast bench app |
| First step | Attribute before fixing: measure the Fast/Elysia ratio at commits between `693608d` (2026-10-14) and `main`, and name the commits that cost each route (*PM*) | Profile `main` only |
| Nonces with CSP off | If `fast start` emits nonces when CSP is off, that is a bug and is fixed here (*PM*) | Separate PRD |
| WebSocket echo | Within noise today (-2 to -4%); in scope only if attribution shows a real cost (*PM*) | Always in scope |
| Keeping it | A ratio check: `bun run bench server --against elysia --quick` runs the bare and batteries routes for Fast and Elysia only, interleaved, and exits non-zero when any Fast/Elysia ratio falls below 1.0 beyond the run's spread. It is run by hand before merging a PRD that touches the request path, and every such PRD's solution note records it. Not a CI gate, because machine noise (PRD-79) (*PM*) | CI gate; nothing |
| Off switch | Not a feature: no new user-facing behaviour. The check is opt-in tooling | |

## The shape

```bash
# Before merging anything on the request path:
bun run bench server --against elysia --quick
#   json/c=50     fast 71.2k  elysia 69.8k  1.02  ok
#   params/c=50   fast 70.1k  elysia 69.3k  1.01  ok
#   ...
#   exit 0
```

## Functional requirements

**FR1 Attribution.** A table in the solution note gives the Fast/Elysia ratio per route at each measured commit
from `693608d` to `main`, and names the commits that moved each route by more than the run's spread. Every
suspect in the Overview is either confirmed with its measured cost or ruled out.

**FR2 Bare routes.** On `fast start` with default config, Fast's throughput is at least Elysia's on plaintext,
json, params, post-json, ssr, static-text and static-image, at 50 and 200 connections. p99 is no worse than Elysia's
by more than 5% (PRD-68 FR5). Security headers, CSP nonces, the request boundary and validation behave exactly
as before; their existing tests are unchanged.

**FR3 Batteries routes.** Fast-batteries is at least Elysia-batteries on every batteries route, at 50 and 200
connections, with the same security behaviour.

**FR4 The check.** `bun run bench server --against elysia [--quick]` runs only Fast and Elysia (bare and
batteries) with frameworks interleaved, prints each route's ratio, and exits non-zero on a loss beyond the
spread. `--quick` uses shorter runs and one level and finishes in under 10 minutes. It is documented in
`bench/README.md`, and the PRD template's testing section points request-path PRDs to it.

## Non-functional requirements

- Every claim is measured with the load guard passing and saved as a baseline: a full run that the guard trips is
  repeated, never reported as the result.
- No fix moves work into a cache that changes behaviour for apps (for example, sharing a nonce or a CSRF token
  across responses).

## Testing

- Unit tests for every changed fast path, proving behaviour is identical (headers, nonce per response, CSRF,
  body limits, validation errors) with and without the fast path.
- `bench/` tests for the `--against` mode (target filter, ratio maths, exit code).
- The full suite: `bun run test`, `bun run check`, every e2e config.
- A full saved server run on a quiet machine after the fixes; numbers in the solution note.

## Migration

- `bench/README.md`: the `--against` and `--quick` options.
- `prds/prd-68-own-server/solution-note.md`: a line pointing to this PRD for the regression and its fix.
- No app, template or public API changes.

## Out of scope

- Next.js and SolidStart: Fast already leads them by a wide margin.
- Static files, where Fast already leads.
- 1000 connections (PRD-79 keeps them off by default on macOS).
- A CI performance gate.

## Review log (closing)

| Date | Comment | Decision |
|---|---|---|
| 2026-12-04 | Tasks 4 and 5 still open after the targeted fixes; json 1.6 us and params 3.6 us behind plain Elysia, the rest spread over sub-microsecond header traffic | One bounded round: ship only fixes worth at least 0.3 us that change nothing an app can see; stop when none is left, and close task 4 with the measured gap (PM, not asked) |
| 2026-12-04 | The lazy middleware context (0.1 to 0.55 us) changes what `Fast.server.headers` shows after a middleware edits `request.headers` | Rejected: app-visible (PM, not asked) |
| 2026-12-04 | Review of the pattern-params fix: a static segment the URL parser encodes (`/a^b/:id`) became reachable on the fast path | Fixed before merge: the fast path is chosen per route only when every static segment is kept as written by the URL parser |
