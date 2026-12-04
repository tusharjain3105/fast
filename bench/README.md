# bench

Fast's benchmarks (PRD-79). One harness, one suite per directory under `suites/`.

## Setup

`bench/` is not a root workspace. Its dependencies (happy-dom for the `self`
suite, and later every competitor framework) install here with their own
lockfile and never enter the workspace `bun.lock`.

```bash
cd bench && bun install && bun run check
```

`bun run check` runs oxlint, checks formatting and runs `tsc` with `bench/tsconfig.json`.
`bun run test` runs the harness and suite tests. The root `bun test` and
`bun run check` cover `bench/harness/` only, so they pass without
`bench/node_modules`.

## Running

From the repository root:

```bash
bun run bench               # every suite, Fast only
bun run bench self          # Fast against its own previous runs
bun run bench client        # js-framework-benchmark: Fast, Solid, Svelte, React, Vue
bun run bench server        # Fast, Elysia, Hono, Express (Node and Bun), Next.js, SolidStart, k6 at 50 and 200 connections
bun run bench server --only fast,elysia --runtime bun
bun run bench server --only fast,elysia,nextjs,solid-start
bun run bench server --only fast,elysia --routes ssr,json --connections 50 --duration 60 --no-batteries
bun run bench server --against elysia --quick   # PRD-153's ratio check, under 10 minutes
bun run bench server --against elysia --quick --like-for-like   # plus the internal row
```

The server suite can be narrowed for a targeted run:

- `--routes ssr,json`: only these routes (unknown names fail and list the known ones), including
  `ws-echo` and `ws-broadcast`.
- `--connections 50`: only these connection levels.
- `--duration 60`: seconds per measured run (default 5). Each scenario runs a warmup plus 3
  measured runs, so one scenario takes about 4 x the duration. A run with a non-default duration
  is compared with earlier runs but never becomes a baseline.
- `--no-batteries`: skip the batteries variants.

- `--quick`: 50 connections only and 2-second runs, recorded as `mode: "quick"` (the same as
  `FAST_BENCH_SERVER_QUICK=1`).
- `--against elysia`: see below.

Baselines are kept per scenario, so a narrowed run is compared only on the scenarios it ran.

### The ratio check: `--against`

```bash
bun run bench server --against elysia --quick
#   fast against elysia (rps, median of each run; ratio fast/elysia):
#     plaintext/c=50  fast  81.1k  elysia  73.0k  1.11 ±0.02   ok
#     json/c=50       fast  57.7k  elysia  69.3k  0.83 ±0.02   LOSS
#     ...
#     1 loss(es) beyond the spread, 0 missing, 0 failed: FAIL
```

PRD-153: Fast's throughput must be at least Elysia's on every HTTP route, with equal security.
`--against <rival>` runs Fast, that framework and its equal-security variant (`<rival>-secure`,
when the suite has one; see "The three comparison rows" below) only, bare and batteries
targets, interleaved as in every server run. After the usual output it prints, for the
headline (Fast against the variant, or the rival itself when it has none), one line per route: both medians in requests per
second, Fast's over the rival's, and the ratio's spread: the ratio times the two runs'
relative spreads (IQR over median) combined in quadrature, sqrt(a^2 + b^2). A single-sample
run has an IQR of 0, so any ratio below 1.0 is then a `LOSS`.

| Verdict | When |
|---|---|
| `ok` | ratio at least 1.0 |
| `within spread` | below 1.0, but 1.0 is within the spread |
| `LOSS` | below 1.0 beyond the spread |
| `MISSING` | one side did not run the route, e.g. it failed conformance |
| `FAILED` | one side ran the route but served 0 rps; the row names which |

It exits 1 on any `LOSS`, `MISSING` or `FAILED` row of the headline; the out-of-the-box and
internal rows never change the exit code. When the load guard trips, no verdict
table is printed: one line says the comparison is void, and it exits 1. With no suite named,
`--against` runs the server suite; naming any other suite is an error, as is a rival the
server suite does not know. It runs the HTTP routes only; `--routes`
can name `ws-echo` or `ws-broadcast` to add them. It combines with `--routes`,
`--connections`, `--duration` and `--no-batteries`, not with `--only`. With `--quick` it
takes under 10 minutes on a quiet machine. Run it before merging a PRD that touches the
request path; it is not a CI gate, since machine noise would make one flaky (PRD-79).

### The three comparison rows (PRD-153)

Fast ships security on by default; most frameworks ship none. `--against elysia` therefore
prints three kinds of rows, each labelled:

| Row | Fast | Against | Where |
|---|---|---|---|
| **equal security** (headline) | Fast with its defaults | `elysia-secure`: the same Elysia apps with Fast's default security added | the verdict and exit code; published |
| **out of the box** | Fast with its defaults | plain `elysia`, as its apps come | printed beside it, not in the verdict; published |
| internal | `fast-defaults-off`: Fast with its security switched off | plain `elysia` | only with `--like-for-like`; never in the verdict, never saved, never published |

```bash
bun run bench server --against elysia --quick
#   equal security: fast against elysia-secure (rps, median of each run; ratio fast/elysia-secure):
#     json/c=50  fast  57.7k  elysia-secure  52.1k  1.11 ±0.02  ok
#     ...
#   out of the box, not in the verdict: fast against elysia:
#     json/c=50  fast  57.7k  elysia  69.3k  0.83 ±0.02  LOSS
bun run bench server --against elysia --quick --like-for-like   # adds the internal rows
```

**`elysia-secure`** (`apps/elysia-secure/`, `server.tsx` bare and `batteries.tsx` batteries) is
the Elysia apps written the way an Elysia developer would add what Fast does by default:
`elysia-helmet` 3.1.0 for the fixed headers (the maintained Elysia port of helmet, its other
headers switched off so the set is Fast's), and by hand what no maintained Elysia plugin does:
`Permissions-Policy`, a strict CSP with a fresh nonce per HTML response on the page's inline
blocks, the double-submit CSRF check on what a cross-site page can send (form, multipart,
text/plain or untyped bodies on POST, PUT, PATCH, DELETE), the 1 MiB body limit by
Content-Length and counted when chunked (Bun's `maxRequestBodySize` does not refuse a chunked
body), and the JSON guard (`__proto__`, `constructor`, `prototype`, depth 64, 1000 keys, 1 MiB
strings). `security.ts` names the Fast source each piece matches.

**Security conformance.** Every target in the equal-security comparison (`fast`,
`fast-batteries`, `elysia-secure`, `elysia-secure-batteries`; `equalSecurity` in `servers.ts`)
must pass `checkSecurityConformance` (`src/security-conformance.ts`) before it is measured, on
top of the body conformance: the same security headers as Fast's defaults on `/json` and
`/ssr` (values may differ only in a nonce; a header Fast does not send counts as a
difference), a different nonce on each `/ssr` load that is the one every inline block
carries, a cross-site form post to `/echo` refused with 403 (form-encoded and text/plain), a
body over 1 MiB refused with 413 by Content-Length and chunked, and a `__proto__` or
`constructor` key refused with 400. A target that fails is reported line by line and excluded,
as a failed body check is. The ledger applies the same check to its `fast` and
`elysia-secure` targets.

**The internal row.** `fast-defaults-off` and `fast-batteries-defaults-off` are the two Fast
bench apps with `security.headers`, `security.csp`, `security.csrf` and `security.bodyLimit`
set to `false` in their config, nothing else changed. The suite generates each per run as a
gitignored copy next to its app (`apps/fast-defaults-off/`, `apps/fast-batteries-defaults-off/`)
whose `fast.config.ts` imports the app's own; the apps are never edited. Both are opt-in (a
plain run leaves them out; `--only fast-defaults-off` names them), and their scenarios are
dropped from the saved result, so no published run can carry them. They show the cost of
Fast's defaults for Fast's own work.

Each run is saved to `bench/results/` (gitignored) and compared with the latest
earlier run of the same suite, machine and mode. The threshold is the larger of
the wider spread (IQR) of the two runs and, for timing metrics, 20% of the
previous median; byte counts have no tolerance. Each line says which one set it.

- Worse than the threshold: `REGRESSION`. Better: `improved`.
- Beyond the spread but within the tolerance: `drift (within 20%)`, worth a look.
- A scenario whose baseline ran in another environment (a different happy-dom
  version) gets a warning naming both versions; its comparison is still printed.

## The self suite

| Scenario | Measures |
|---|---|
| `update/bindings=N` | One signal write among N text bindings (`updateOne`), and a batch write to all of them (`updateAll`) |
| `hydrate/rows=N` | `hydrateApp` over server-rendered rows, each with a click handler and a reactive text |
| `cold-start` | A new Bun process importing Fast: time to listening and to the first SSR response |
| `bundle/counter-app` | Every JS file `fast build` writes for the browser, for a one-route JSX counter app |
| `ssr/rows=N` | `renderToString` of the hydration page |

Update and hydration run on happy-dom, not a real browser, so they include
happy-dom's own cost. Its version is recorded in each result's `environment`.

### The cost ledger (PRD-153)

```bash
bun bench/suites/server/ledger/ledger.ts [--rounds 5] [--requests 100000] [--routes json,params]
  [--variants aa,pipeline,defaults,all|none] [--before <git ref>] [--skip-build] [--out file.json]
bun bench/suites/server/ledger/ledger.ts --guard [--routes json,params] [--budget file.json]
bun bench/suites/server/ledger/ledger.ts --write-budget [--routes json,params]
bun bench/suites/server/ledger/profile.ts <scratch build> <bare|batteries> <path> [--post]
```

Server CPU per request (process CPU from `ps` over N requests at 50 connections, oha with no
compression, targets interleaved, median of the rounds) for raw `Bun.serve` (`floor.ts`,
`floor-batteries.ts`), Elysia, Elysia-secure (its gap to Fast is the `gap-secure` column), Fast and one scratch build of Fast per ablated stage
(`ablations.ts`). The scratch builds are copies under the temp directory; the repository and the
bench apps are never edited. It needs no quiet machine, which the throughput suite does, but it
is a proxy for throughput, not a result. Output is saved to `bench/results/ledger-*.json`.

- `--variants none`: the base build, the floor and Elysia only.
- `--before <ref>`: adds a build of the same two apps on that git ref's `packages/` (for
  example `main`), measured next to this tree in every round. Its column is this tree's CPU
  per request minus the ref's, the median of the per-round differences: negative means this
  tree is cheaper than the ref (-1.3 is 1.3 us saved), positive a regression. A perf commit
  records this run, Elysia alongside.

#### The CPU guard: `--guard`

```bash
bun run bench:guard                      # from the repository root; `bun run guard` in bench/
bun run bench:guard --routes json,params # only the routes named
#   CPU per request, fast/elysia, against the budget (fails above it by more than 5%):
#     json              1.098  budget 1.102  ok
#     params            1.301  budget 1.226  OVER
#     FAIL: params over budget
```

What it measures: server CPU per request (process tree CPU from `ps`, as the ledger reads it)
for Fast's base build (this tree's `packages/` and the unchanged Fast bench apps) and plain
Elysia, on every ledger route (bare and batteries) or those `--routes` names, the two
interleaved and their order rotated each round, median of the rounds (5 rounds of 100k
requests at 50 connections by default; `--rounds` and `--requests` change it). Nothing else
is started: no floor, no Elysia-secure, no ablation. Fast must still pass the body and
security conformance first, and every request must answer 200.

The verdict: each route's Fast/Elysia CPU ratio against its budget. A route more than 5% over
its budget (ratio above budget times 1.05) is `OVER`; a route whose Fast or Elysia side could
not be measured (excluded by conformance, no samples) is `NOT MEASURED`. Either fails the
guard: the last line is `FAIL:` with every such route named, and it exits 1. A route with
no budget yet is printed as `no budget` and passes. Bad arguments (an unknown route,
`--variants` or `--before` with `--guard`) exit non-zero before anything is built.

**The budget file** is `suites/server/ledger/budget.json`: one Fast/Elysia CPU ratio per
route name, three decimals. It is a ratio to Elysia measured in the same run, not
microseconds, because absolute CPU per request moves with the machine and its load (the
ledger idles at a load of 6 to 9 on the dev machine) while the ratio holds within about
0.5 us on either side.

**Updating budgets.** After a change that makes a route cheaper (or a deliberate one that
makes it dearer), run `bun bench/suites/server/ledger/ledger.ts --write-budget` (optionally
with `--routes` and more `--rounds`): it measures as `--guard` does and writes the run's
ratios to the budget file: each route it measured gets the run's ratio, every other route
keeps its budget. Commit the file with the
change that earned it, and put the before and after ratios in the commit message. A budget
is never raised to make a regression pass without the commit saying why.

Like `--against elysia`, the guard is run by hand before merging a PRD that touches the
request path, not in CI. The two answer different questions: `--against elysia --quick`
says whether Fast's throughput is at least Elysia's (it needs a quiet machine, load under
half the cores); the guard says whether a route got more expensive than it was, and works
at the load the dev machine usually has.

## The load guard

`client` and `server` read the 1-minute load average before and after each
framework's run (each server scenario, each framework's jfb driver run). Each reading
waits up to 90 seconds for the load to fall to the threshold, half the core count
(PRD-68's rule), so the suite's own load generator has drained. A reading still above
it means something else is using the machine: the run prints every such reading with
the threshold, is not saved, and `bun run bench` exits 1. Saved runs carry the readings
in `load`.

## The client suite

[js-framework-benchmark](https://github.com/krausest/js-framework-benchmark) (jfb),
run locally. The first run clones it at the commit pinned in
`suites/client/src/jfb.ts` into `bench/vendor/` (gitignored), installs its server
and driver with `npm ci`, and builds the Solid, Svelte, React (`react-hooks`) and
Vue keyed entries from their own lockfiles at that commit. Later runs reuse them.

- `suites/client/fast-entry/` is Fast's keyed entry, written to jfb's rules. `@fast/core`
  is not on npm, so the runner copies it into the checkout and bundles it from this
  repository's packages the way `fast build` does (compiler, builtin stubs, minified).
- The driver runs headless with the Playwright runner, on the repository's Playwright
  Chromium, for every standard benchmark (CPU 01 to 09, memory 21, 22, 25, sizes 41 to 43).
- Its result files are imported as `jfb/<benchmark>` scenarios with jfb's own samples and
  warmup counts. The driver log path is printed; a framework with no results is named
  and left out.

## The server suite

The apps under `suites/server/apps/` serve PRD-68's five routes: `GET /plaintext`,
`GET /json`, `GET /users/:id`, `POST /echo` and `GET /ssr`, and PRD-106's two static
files, `GET /robots.txt` (`static-text`) and a 50KB `GET /hero.png` (`static-image`).
The files live in the Fast app's `public/` folder; the others serve the same folder
with `express.static`, Hono's `serveStatic` and, in Elysia (no static plugin
installed), a `Bun.file` response. Next.js and SolidStart serve them from their own
`public/`, which their build step copies from the Fast app's. Before any load, each one
must return exactly the bodies in `apps/shared/page.ts` and the files' bytes; one that
does not is excluded with the routes it got wrong.

| Target | Runs | SSR | `/ssr` check |
|---|---|---|---|
| `fast` | `fast build`, then `fast start`, on Bun | a page route | exact |
| `elysia` | Bun | `@elysiajs/html` | exact |
| `hono` | Bun | `hono/jsx` | exact |
| `express-node`, `express-bun` | one app, on Node and on Bun | a template literal | exact |
| `nextjs` | `next build`, then `next start`, on Node | an App Router page with `dynamic = "force-dynamic"` | full-stack |
| `solid-start` | `vite build` (Nitro, `node-server` preset), then `node .output/server/index.mjs` | a page route, SolidStart's default streamed SSR | full-stack |

`fast start` wraps every page in its document shell, so the other apps write the same
shell around the list they render; the bodies match byte for byte, but for the `nonce`
attributes `fast start` puts on its inline blocks, new for every response (with or without
a CSP), which are dropped before comparing. Competitors install
from their own `bun.lock`, inside bench/ only.

### Full-stack targets: Next.js and SolidStart

Both run as they deploy by default: their own production build, made before conformance
on every suite run as `fast build` is, and their own production server on Node. The JSON,
params and echo routes are Next route handlers (`app/**/route.ts`) and SolidStart API
routes (`src/routes/**/*.ts`); `/ssr` is a page. Neither gets WebSocket routes.

- `/ssr` is rendered on every request in both. Next: `export const dynamic = "force-dynamic"`
  on the page, so it is never prerendered or served from the full-route cache (`next build`
  lists it as `ƒ`, server-rendered on demand). SolidStart: SSR is on by default
  (`ssr: true`), and its pages are always rendered per request; nothing is prerendered.
- The relaxed check. Both frameworks write their own document around a page, with their
  scripts and hydration data (Next's RSC payload, Solid's `$R` serialization), which cannot
  be Fast's shell byte for byte. Such a target is checked in full-stack mode: its `/ssr`
  must contain the rendered list from `apps/shared/page.ts` (`expectedSsrMarkup()`, the
  `<main>` element), not the shell. Two spellings of the same DOM are made one first:
  Solid's hydration keys (`data-hk`) are dropped, and a `>` in text is compared bare (React
  writes `&gt;`, Solid leaves it, as HTML allows). Every other route stays byte-exact, and
  every other target keeps the exact check.
- `bytes`, printed beside `rps` for every HTTP scenario of every target, is the size of one
  response body. On `/ssr` it shows what the full-stack documents carry beyond the list;
  it is the uncompressed size, which is what k6 receives: k6 sends no `Accept-Encoding`, so
  no server under load compresses.

Each scenario is one route at 50 or 200 connections (k6 virtual users, keep-alive)
for one server: it starts the server alone, does one warmup and 3 measured 5-second
runs, and stops it. Frameworks take turns per route and level. Requests per second
and p50/p99 count successful responses only; the error rate counts the rest. The
levels driven are recorded in the result's `environment.connections`.

### WebSocket scenarios

Only the bare `fast` and `elysia` apps serve WebSockets; the other targets run without them,
nothing is excluded. Fast uses a route's `socket` export, Elysia its `.ws()` routes.

| Route | Load | Measures |
|---|---|---|
| `ws-echo` (`/ws-echo`) | each k6 VU holds one connection, sends `{"id":n,"text":"hello"}` and waits for the same text back before the next, at the suite's levels | round trips per second, round-trip p50/p99 |
| `ws-broadcast` (`/ws-broadcast`) | 100 clients in one room (`ws-broadcast/c=100`, whatever the levels); only VU 1 sends `{"id":n,"sentAt":ms}`, the next once its own copy is back | deliveries per second across all clients, send-to-receive p50/p99 on the receivers |

Both report `rps` in `msg/s`. The error rate counts failed connections, replies that differ
from the message, deliveries a receiver never got or got twice, and sends whose own copy never
came back to the broadcast sender within 500ms (it then sends the next). A run where nothing
came back reports the window as its latency rather than 0. The script is `k6/ws.js` (`k6/websockets`);
it times with k6's test-run clock, which has microseconds and is shared by every VU, since
`Date.now()` has whole milliseconds. The broadcast sender waits 1 second for the room to fill
before its measured window. Before any load, the echo must come back byte for byte and a
broadcast must reach 3 test clients, the sender included (the check resends every 200ms for up
to 2 seconds, as a first connection can join the room late); an app that fails is excluded from
the ws scenarios with its reasons and still runs the HTTP routes.

1000 connections are off by default (PM decision, 2026-10-11). macOS caps a listen
backlog at `kern.ipc.somaxconn`, 128 unless raised with sudo, and resets the
connections beyond it while k6 opens them, so a local 1000 measures the kernel. On a
machine with a raised backlog, `FAST_BENCH_SERVER_1000=1` adds the level. The run
warns whenever the backlog is below the largest level and records it.

## Environment variables

| Variable | Effect |
|---|---|
| `FAST_BENCH_RESULTS_DIR` | Save and compare runs here instead of `bench/results/` |
| `FAST_BENCH_SELF_QUICK=1` | Drop the largest size of each sweep. Recorded as `mode: "quick"`, compared only with other quick runs |
| `FAST_BENCH_CLIENT_COUNT` | jfb's `--count`: that many samples per benchmark. Recorded as `mode: "quick"` |
| `FAST_BENCH_SERVER_QUICK=1` | 50 connections only, 2-second runs, as `--quick`. Recorded as `mode: "quick"` |
| `FAST_BENCH_SERVER_1000=1` | Also drive 1000 connections. Only meaningful where `kern.ipc.somaxconn` (or Linux `net.core.somaxconn`) was raised above 1000 |
| `FAST_BENCH_SELF_CORE` | A module exporting `core` to measure in place of `packages/core`. Recorded in `overrides`; such a run is compared but never becomes a baseline |
