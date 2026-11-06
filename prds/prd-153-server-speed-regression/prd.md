# PRD - PRD-153: Fast's server beats Elysia on every route again, and a check keeps it there

**Type:** performance fix
**Services:** `@fast/core` (request path, SSR, security headers, request boundary, validation), `@fast/cli` (`fast start`, compression), `bench/`
**Depends on:** PRD-68 (its "Fast wins every scenario" gate), PRD-79 (the `server` suite)
**Approved:** 2026-11-06 (user: "a", write a performance PRD for the gaps against Elysia). Rows marked *PM* were decided by the PM on that answer and are open to review.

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
