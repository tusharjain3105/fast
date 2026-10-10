# PRD - PRD-68: Fast's own server, no Elysia, proven faster

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/auth`, `@fast/session`
**Depends on:** PRD-79 tasks 1 and 3 (the `bench/` harness and its `server` suite)
**Approved:** 2026-10-10 (in chat)

## Overview

`fast dev` and `fast start` already serve every app on Fast's own `Bun.serve`
server. Elysia survives only as an optional adapter (`@fast/core/elysia`), the
`auth.plugin` mount, `deriveSession`, and type imports that make
`@fast/session` and `@fast/auth` depend on it. The blog template had to add
`elysia` as a dependency just to type-check.

This PRD removes Elysia from every package and proves, with committed numbers,
that Fast's server is faster than Elysia on the same machine and stays healthy
under sustained and spiking load.

## Decisions

| Question | Decision |
|---|---|
| What is compared | API and SSR: plaintext, JSON, route params, POST JSON body, an SSR page |
| Elysia side | A minimal Elysia app with the same routes; SSR via `@elysiajs/html` |
| If Fast loses a scenario | Gate: optimize until it wins; an unclosable loss goes back to the user with a profile |
| Load testing | Throughput and latency, soak, spike |
| Where results live | PRD-79's `bun run bench server`, results in `solution-note.md`; no CI gate (machine noise) |
| Tool | k6 (installed) |
| Compatibility | Breaking removal: Fast has no users, so no deprecation period |

## Review log

| Comment | Decision | Where |
|---|---|---|
| One benchmark harness, against existing players (2026-10-10) | The harness and the Elysia comparison move to PRD-79's `server` suite; this PRD keeps the "Fast wins" gate | Header, Decisions, FR4, prd.json |
| Where `ctx.session` comes from (2026-10-10) | PRD-70 FR1 adds `session` to the context, bound to the request and built on this PRD's explicit `get`/`set`/`destroy` | FR3 |

## Functional requirements

**FR1 No Elysia in packages.** No `packages/*/src` file imports `elysia`;
no `packages/*/package.json` lists `elysia` or `@elysiajs/*`. The
`@fast/core/elysia` export and `fastElysiaPlugin` are deleted.

**FR2 Auth as a request handler.** `auth.plugin` is replaced by
`auth.handler(request: Request): Promise<Response>`, mounted from a catch-all route
file (`pages/api/auth/[...all].ts` exporting `GET` and `POST`). The auth tables migrate on first use as they do
on plugin mount today.

**FR3 Session without derive.** `deriveSession` is deleted. Handlers use
`session.get(request)`, `session.set(response, data)` and
`session.destroy(response, request)` directly; the docs show the pattern.
These three stay the primitive: PRD-70 FR1 builds `ctx.session` on them,
bound to the request so a handler calls `session.get()` with no arguments.

**FR4 Bench harness.** Moved to PRD-79 (2026-10-10): its `server` suite holds
these five scenarios with Elysia, Hono and Express. `bun run bench server`
reports per scenario requests per second, p50, p99 and error rate at 50, 200
and 1000 connections; this PRD's FR5 gate reads those numbers.

**FR5 Faster on every scenario.** For each of the 5 scenarios at each of the 3
concurrency levels, Fast's median-of-3 requests per second is at least
Elysia's, and its p99 is no worse than Elysia's by more than 5%.

**FR6 Soak.** 10 minutes at 200 connections on the JSON and SSR scenarios:
zero errors, server RSS after the run within 10% of RSS after the 1-minute
warmup, and p99 in the last minute within 20% of the first minute.

**FR7 Spike.** Ramp from 10 to 2000 connections in 5 seconds, hold 30
seconds, drop to 10: the server does not crash, non-2xx responses stay under
0.1%, and p99 returns to within 20% of the pre-spike value within 30 seconds.

## Non-functional requirements

- **NFR1 Fair runs.** Both servers run with the same Bun version, the same
  `NODE_ENV=production`, a warmup before measuring, and alternate order across
  the 3 runs. The script records the machine, the Bun version and the 1-minute
  load average with each result, and refuses to run when the load average is
  above half the core count.
- **NFR2 No regressions.** The full suite, all e2e suites and
  `verify:scaffold` pass after the removal.

## Testing

- Port `packages/core/tests/adapters/*elysia*` coverage that still applies to
  the CLI server's tests; delete the rest with the adapter.
- `@fast/auth` tests call `auth.handler(request)` instead of mounting a plugin.
- `@fast/session` tests cover get/set/destroy on plain Request/Response.
- A test that greps package sources and manifests for `elysia` (FR1).
- `bun run bench` output committed in `solution-note.md`, with the raw k6 JSON
  summaries under `bench/results/`.

## Out of scope

- Hono or Express adapters.
- Publishing benchmark numbers on the website (a later docs task).
