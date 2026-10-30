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
| Who measured what is slow (2026-10-12) | Ablation found 14 proven causes and 7 disproven suspects; task 1 is rewritten around them in two streams. Goal set by the user: beat Elysia on every route without breaking a feature; internals may be rewritten | Plan to beat Elysia, prd.json task 1 |
| Where `ctx.session` comes from (2026-10-10) | PRD-70 FR1 adds `session` to the context, bound to the request and built on this PRD's explicit `get`/`set`/`destroy` | FR3 |


## Plan to beat Elysia (2026-10-12)

Measured on 2026-10-11 and 2026-10-12 (requests per second, 100 connections, median of 3):

| Route | Fast | Elysia 1.4.30 | Hono |
|---|---|---|---|
| plaintext | 39,222 | 101,741 | 101,182 |
| json | 40,450 | 97,354 | 94,145 |
| post-json | 37,168 | 72,626 | 70,881 |
| ssr | 8,088 | 36,571 | 22,190 |

The proven causes, with measured gains and file locations, are in the speed report
(https://claude.ai/artifact/XBc4xgiRAavRbshg6Qc3Z2) and the stage 2 `results.md`. The work
is in two streams, which can run in parallel:

**Stream A, the request path** (`@fast/cli`):
- Work done once at startup in `fast start`, not per request:
  - import every route module once;
  - build the route table once;
  - check whether `api.ts` exists once;
  - list the built files and CSS links once;
  - register routes once.
- Production wiring includes only what the app uses. The dev tracing and dry-run wrappers,
  Studio hooks, and the middleware chain when there is no middleware are not wired in at all
  (PRD-92's intent).
- Each route gets a precomposed handler, served through Bun.serve `routes`, with exact paths in
  a map. A handler that returns synchronously answers synchronously, with no async chain.
- No per-render `console.log` in production.

**Stream B, server rendering** (`@fast/core`, `@fast/compiler`):
- Single-pass HTML escaping, with an early return when nothing needs escaping.
- One AsyncLocalStorage scope per request instead of three.
- Per-element work in the string renderer cut: no `flat(Infinity)` unless a child is an array,
  and a cheaper prop loop.
- An SSR compile target. The compiler emits string concatenation for server builds: static
  parts become string literals, and dynamic parts are escaped interpolations. Hydration markers
  are byte-identical to what the runtime renderer emits today, proven by golden tests over every
  fixture.

**Ahead of time, not just at startup (user, 2026-10-12):** where Elysia compiles each route's
handler with `Function(...)` when the server starts, and guesses what it reads from
`toString()`, Fast does the work at `fast build`. @fast/compiler analyses each handler's AST for
what it reads (url, query, params, cookies, headers, body, locals, session, `Fast.server`) and
writes a per-route capability manifest. `fast start` composes each route from that manifest, with
real closures and no eval. SSR templates are compiled to strings at build. When there is no
manifest, every route is assumed to read everything, so correctness never depends on the
analysis.

**Batteries benchmark (user, 2026-10-12):** the same comparison with request id, CORS,
per-request logging, server timing, cookie session auth, body validation and an error handler
all on, in Fast, Elysia and Hono. FR5 applies to it too.

**Only the leader counts (user, 2026-10-12):** measurements compare Fast with Elysia only. The Hono
and Express apps stay in the PRD-79 suite, but they are not part of the FR5 gate or of routine runs.

**Multi-core workers (user, 2026-10-13, option B1):** `fast start` runs one worker process per
core by default, sharing the port through `reusePort`. `--workers=N` sets the count, and
`--workers=1` (or `server.workers: 1` in config) is the off switch. In-process state that must be
shared (the page cache, rate limits, sockets and pub/sub) goes through `@fast/cache` and Redis, or
is documented as per worker. The benchmark reports single process against single process and
clustered against clustered, with Elysia clustered as its docs show. This is built after streams
A and B land.

**Load generator:** k6 runs on the same machine, and three different servers cap at the same
~101k. The ceiling is cross-checked with `oha` (installed 2026-10-13); the FR5 gate uses whichever
tool does not saturate first.

**Quick runs while iterating (user, 2026-10-13):** `QUICK=1` on the driver runs 1 run of 5 s with
a 1 s warm-up, a load guard below 6, and Fast and Elysia alternated per route, then prints the
ratio. It shows direction (noise about ±3%). FR5 claims use the full protocol: 3 runs of 10 s with
the load guard below 4.

**Native limits measured (2026-10-13, oha, `native-results.jsonl`):**
- Bun `routes` with a JS function handles 107k plaintext. A pre-built static Response handles
  145k (+36%), and a pre-built 5 KB page 134k.
- reusePort workers do not scale on this laptop (1, 2, 4 and 6 workers all land near 115k), so
  the client and loopback are the limit. Single-process numbers are what count locally; the
  workers feature needs a separate client machine to show its gain.
- Static pages: Fast `renderMode = "static"` served by `fast start` handles 18.2k, Elysia
  returning a precomputed string 91.7k. So stream A serves pre-rendered static pages, and cache
  hits where simple, as pre-built Responses through Bun `routes`, with headers precomputed.

**Ground rules:**
- **Dev may stay on the general path.** The fast path is `fast start` and the built server.
- **Nothing is removed.** Every feature keeps working: the full unit suite and all five e2e
  configs pass after each stream.
- **The gate is FR5.** It is checked locally at 100 connections, with the PRD-79 server suite
  plus the ablation driver. The 1000-connection level is dropped locally (the macOS backlog).

## Functional requirements

**FR1 No Elysia in packages.** No `packages/*/src` file imports `elysia`;
no `packages/*/package.json` lists `elysia` or `@elysiajs/*`. The
`@fast/core/elysia` export and `fastElysiaPlugin` are deleted.

**FR2 Auth as a request handler.** `auth.plugin` is replaced by
`auth.handler(request: Request): Promise<Response>`, mounted from a catch-all route
file (`routes/api/auth/[...all].ts` exporting `GET` and `POST`). The auth tables migrate on first use as they do
on plugin mount today.

**FR3 Session without derive.** `deriveSession` is deleted. Handlers use
`session.get(request)`, `session.set(response, data)` and
`session.destroy(response, request)` directly; the docs show the pattern.
These three stay the primitive: PRD-70 FR1 builds `ctx.session` on them,
bound to the request so a handler calls `session.get()` with no arguments.

**FR4 Bench harness.** Moved to PRD-79 (2026-10-10): its `server` suite holds
these five scenarios with Elysia, Hono and Express. `bun run bench server`
reports per scenario requests per second, p50, p99 and error rate at 50 and 200
connections (1000 is dropped locally, see PRD-79 Decisions); this PRD's FR5 gate reads those numbers.

**FR5 Faster on every scenario.** For each of the 5 scenarios at each of the
concurrency levels (50 and 200 locally; a machine with a raised backlog may add 1000), Fast's median-of-3 requests per second is at least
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
