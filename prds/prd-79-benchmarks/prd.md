# PRD - PRD-79: Fast is measured against the frameworks people would pick instead

**Type:** feature (dev tooling)
**Services:** `bench/`, apps/website, docs
**Depends on:** PRD-68 for published server numbers (the server suite can be built before it)
**Approved:** 2026-10-10 (answers 1a 2a 3a 4b 5a 6a 7a)

## Overview

Fast is named for speed and has no numbers. The comparison material says so on
purpose (`docs/README.md` Known gaps: "No benchmark harness, which is why the
comparison material comes with no numbers"), and the launch roadmap makes
"numbers published with their method" a launch criterion.

Two plans each cover a slice, and neither compares Fast with anything a user
would actually choose instead:

- PRD-55 (gap-closure roadmap) measures Fast against its own past commits:
  update cost, hydration cost, cold start, bundle size, SSR time.
- PRD-68 FR4 measures Fast's server against Elysia only, on five routes.

Both planned a `bun run bench`, and no `bench/` directory exists. This PRD owns
one harness with suites, absorbs both plans, and adds the head-to-head work:
the public client benchmark, a server comparison wider than Elysia, and one
reference app built in each full-stack framework.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Approach | Staged: public suites and one harness first, then a reference app across the closest competitors | Public suites only (no full-stack numbers); own reference app only (slower to credibility) |
| Full-stack competitors | Next.js, SvelteKit, SolidStart, TanStack Start, Astro | A smaller set; also Nuxt, Qwik, React Router |
| Server competitors | Elysia, Hono, Express | Elysia only (PRD-68 as planned) |
| What is measured | Client update and hydration cost, SSR throughput and latency, TTFB, LCP and INP, JS bytes, build time, dev cold start, HMR latency | Runtime only |
| Runtime | Each framework on its recommended runtime, plus Bun where supported; both reported | Everything on Bun |
| Where it runs | Locally, on one named machine; no CI gate and no cloud box | Fixed cloud machine; CI regression gate |
| PRD-55 and PRD-68 | One `bench/` owned here. PRD-55 is the `self` suite; PRD-68's Elysia scenarios are part of the `server` suite, and PRD-68 keeps its "Fast wins" gate | Separate harnesses (two `bun run bench` scripts) |
| Publishing | A website `/benchmarks` page with method, machine, versions, raw data, and where Fast loses | Internal until launch |
| Competitor code | Built from each framework's official starter, idiomatic, production build; that community is invited to correct it | We write all of them |
| Harness details (2026-10-11) | Spread is the interquartile range; regressions print but never fail the run; the machine key ignores the OS release; the hostname is never recorded; a bare `bun run bench` runs Fast only; the baseline is the latest result per scenario, framework and runtime on the same machine | Standard deviation; failing on regression |
| Simulated DOM (2026-10-11) | The `self` suite measures update and hydration in happy-dom, for Fast against itself only, with the happy-dom version recorded; those numbers are never published. Published comparisons use Chromium (task 4) | Chromium for `self` too |
| Regression threshold (2026-10-11) | Timing metrics flag a regression only beyond the larger of the spread and 20% of the previous median; byte counts use 0. A change beyond the spread but under 20% prints as "drift (within 20%)". A baseline from a different happy-dom version prints a warning | Spread only (clean reruns flagged about 1 in 15); about 5% |
| Connection levels (2026-10-11) | Local runs use 50 and 200 connections; 1000 is dropped because macOS caps the listen backlog at 128 (`kern.ipc.somaxconn`) and raising it needs sudo. A machine with a raised backlog may add it back, recorded in the result | Keep 1000 with 90% connection resets |
| Off switch | None needed: dev tooling, nothing ships to users. Bench dependencies live in `bench/` only | |

## The shape

```bash
bun run bench                     # every suite, Fast only, compared with the last saved run
bun run bench self                # PRD-55: Fast against its own previous results
bun run bench client              # js-framework-benchmark: Fast keyed entry vs Solid, Svelte, React, Vue
bun run bench server              # Fast, Elysia, Hono, Express: same routes, k6
bun run bench app                 # reference app in Fast, Next.js, SvelteKit, SolidStart, TanStack Start, Astro
bun run bench app --only next,fast --runtime bun
```

```
bench/
  harness/            runner, stats, result schema, comparison with the last run
  suites/self/        update cost vs bindings, hydration vs tree size, cold start, bundle, SSR time
  suites/client/      Fast entry for js-framework-benchmark, plus the script that runs the suite
  suites/server/      fast/, elysia/, hono/, express/  (same five routes and bodies) + k6 scripts
  suites/app/         SPEC.md, conformance.spec.ts, fast/, next/, sveltekit/, solidstart/, tanstack/, astro/
  results/            one JSON file per run (gitignored except published runs)
```

## Functional requirements

**FR1 One harness.** `bun run bench [suite] [--only a,b] [--runtime node|bun]`
runs the chosen suites and writes one JSON result per run: suite, scenario,
framework and version, runtime and version, machine (CPU model, cores, memory,
OS), commit, and per metric the sample count, median, p95 and spread. Each
scenario does warmup runs before measured runs. A run is compared with the
previous saved run of the same suite and machine, and a change beyond the
measured spread is printed as a regression.

**FR2 `self` suite (PRD-55).** Update cost against binding count, hydration
cost against tree size, cold start, client bundle size, SSR time per request.
A deliberate regression, introduced in a test fixture, shows up in the output.

**FR3 `client` suite.** A keyed Fast implementation for js-framework-benchmark,
following that project's rules, run locally against the suite's Solid, Svelte,
React and Vue entries at pinned versions. Results are imported into the FR1
schema.

**FR4 `server` suite.** Fast, Elysia, Hono and Express serve the same five
routes with identical bodies (plaintext, JSON, route params, POST JSON body, an
SSR page; PRD-68's scenarios). k6 reports requests per second, p50, p99 and
error rate at 50, 200 and 1000 connections. Express runs on Node and on Bun.

**FR5 `app` suite.** `suites/app/SPEC.md` defines one small app: an article
list, an article page, a form that posts, and sign-in. Each competitor is built
from its official starter in that framework's idiomatic style, with a
production build. One Playwright `conformance.spec.ts` must pass against every
implementation before any number is taken, so they are the same app. Measured:
SSR requests per second and latency, TTFB, LCP and INP (Playwright with
Chromium tracing), hydration time, JS bytes shipped per page, build time, dev
server cold start, and HMR latency for one component edit.

**FR6 Publishing.** A results file promoted to `bench/results/published/`
renders the website `/benchmarks` page: method, machine, every version, the raw
data download, and a "where Fast loses" section written from the numbers. The
compare pages (`docs/compare/*`) link to it. `bench/README.md` explains how a
framework's community submits a correction to its entry.

## Non-functional requirements

- Reproducible: every competitor pins its versions with its own lockfile, and
  the results record them.
- Fair: production builds, same data, same machine, nothing else running; the
  runner refuses to publish a run whose spread is above a threshold it prints.
- Contained: competitor dependencies install inside `bench/` only and never
  enter the workspace's `bun.lock`.

## Testing

- Harness unit tests: stats (median, p95, spread), result schema validation,
  regression detection against a saved run, machine capture.
- `self`: the deliberate-regression fixture is flagged.
- `server` and `app`: conformance passes for every implementation; a broken
  implementation fails conformance and is excluded from the run with a message.
- Website: an e2e test renders `/benchmarks` from a fixture results file.

## Migration

- `ROADMAP-gap-closure.md` PRD-55 section: delivered by PRD-79's `self` suite.
- `ROADMAP-launch.md`: the PRD-55 rows become PRD-79.
- PRD-68: FR4 and task 1 move here. PRD-68 runs `bun run bench server` for its
  FR5 gate, so PRD-79 tasks 1 and 3 land before PRD-68 task 2.
- `docs/compare/*` and the website comparison page link to `/benchmarks`.

## Out of scope

- A cloud benchmark machine and any CI gate.
- Submitting Fast's entry upstream to js-framework-benchmark or other public
  suites (a follow-up, on the user's word).
- Nuxt, Qwik, React Router and other frameworks beyond the lists above.
- Optimizing Fast to win (PRD-68 owns the server gate; client work gets its own PRDs).
