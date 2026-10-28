# fast start perf, stage 2: measurements

Worktree `agent-a768c712f4701667d` at `d710206` (feat/export-routes). Every experiment is a throwaway patch in `patches/`, applied to the clean tree and reverted after its run. Nothing was committed.

## Machine, load and power

- Apple M1 Pro (10 cores), 32 GB, macOS (Darwin 27.0.0), Bun 1.4.3, k6 2.3.0, oha 1.16.0.
- Client and server on the same machine. Each Fast server is a single Bun process.
- Load guard: the 1-minute load average must be below 4 before every measured run. Each sample's load is recorded in `results*.jsonl`. Measured runs ran at 3.2 to 4.0.
- Protocol: 100 connections, 2s warmup, 3 x 10s k6 runs, median.
- Session 1 (2026-10-11, 17:35 to 19:10 UTC), all on battery (70% down to 34%).
  - At 19:10 UTC the laptop lid closed and the machine slept.
  - s09 and the closing baseline ran across that sleep. They are discarded (`invalid-during-sleep.jsonl`).
  - a09 overlapped the pre-commit test run (18:45 UTC), so it was rerun in session 2.
- Session 2 (2026-10-12, 16:57 to 19:45 UTC), every run under `caffeinate -i -s`.
  - Power went from battery (23%) to AC at about 17:03, and back to battery at about 17:20 (charger unstable).
  - AC or battery is recorded in every row of `results2.jsonl` (for example `AC31%`, `batt40%`).
  - Low power mode was off throughout. The battery never went below 22%.
  - Session-1 and session-2 baselines agree within 1 to 3%, so the power source made no measurable difference.
- Noise: in session 1 the spread of the baseline medians was ±1% on every route. In session 2 it was ±3% (plaintext and ssr), because of the power switch during the first baseline.
- Quick mode: `QUICK=1` is now in `driver.ts` and `ohadriver.ts`.
  - It runs a 1s warmup, one 5s run, and a load guard of < 6.
  - With target `fast`, it measures Fast and Elysia back to back per route and prints the Fast/Elysia ratio.
  - Use it for direction only (about ±3%). Gate claims need the full protocol above.

## Baseline (session 2, rps median; p50 / p99 ms)

| route | Fast | Elysia 1.4.30 | Fast / Elysia |
|---|---|---|---|
| plaintext | 39,881 (2.40 / 4.83) | 101,741 (0.88 / 2.52) | 0.39 |
| json | 40,629 (2.37 / 4.70) | 97,354 (0.91 / 2.55) | 0.42 |
| post-json | 37,185 (2.59 / 5.14) | 72,626 (1.26 / 3.11) | 0.51 |
| ssr | 8,234 (11.78 / 23.64) | 36,571 (2.68 / 5.29) | 0.23 |

Fast is the median of two session-2 baselines. Session 1 gave 40,201 / 40,172 / 36,721 / 8,199, and Elysia 100,625 / 96,488 / 72,221 / 36,177.

## Ablations (each alone on the baseline, Fast only)

The delta is against the baseline of the same session. Noise is ±1% (session 1) or ±1 to 3% (session 2, marked *). The run range is in `results.jsonl` and `results2.jsonl`.

| id | suspect | file:line | plaintext | json | post-json | ssr | verdict |
|---|---|---|---|---|---|---|---|
| a06 | dynamic `import()` per request (request-type, route-table) | `cli/src/index.ts:1544`, `:1700` | **+20.8%** | **+20.3%** | **+17.4%** | +4.1% | proven |
| a01 | `existsSync(routes/api.ts)` per request | `index.ts:1492-1493` | **+9.0%** | **+9.0%** | **+8.1%** | +3.4% | proven |
| a05 | route table rebuilt per request (`fromManifest`) | `index.ts:1694-1702`, `route-table.ts:118` | **+9.0%** | **+9.0%** | **+8.6%** | +3.7% | proven (overlaps a06: it also drops one import) |
| a08 | span label `relative(resolve())`, `annotateTrace`, empty-query `fromEntries` | `index.ts:1581-1587` | +5.3% | +4.3% | +4.0% | -1.0% | proven (API) |
| a02 | `withTracing` wrapper in prod | `index.ts:2737`, `studio/tracing.ts:57` | +4.5% | +4.6% | +4.1% | +2.5% | proven |
| a07 | linear `matchPath` routing (split/filter) | `index.ts:1560-1566`, `match-path.ts:16` | +4.0% | +3.4% | +2.2% | +3.5% | proven |
| a09* | middleware dispatch with zero middleware | `index.ts:1353`, `dispatch.ts:49` | +4.9% | +3.1% | +1.9% | +3.2% | proven, small |
| a10 | `studioHandler` in prod | `index.ts:1404` | +1.0% | +1.3% | +0.8% | +1.5% | at noise |
| a03 | async `span` / `runTraced` / `dryRunGate.wait` | `trace.ts:157,213`, `dry-run.ts:29` | +1.1% | +1.0% | +0.3% | 0.0% | disproven |
| a04 | five `new URL(req.url)` per request | tracing, studio, fetch, dispatch, server-url | +0.3% | +0.2% | +0.1% | -1.3% | disproven |
| a11 | `new Response(JSON.stringify())` vs `Response.json` | `index.ts:1600` | -0.2% | +0.9% | +1.4% | +0.3% | disproven |
| a12 | `req.json().catch()` | `index.ts:1584` | +0.1% | +1.1% | +1.1% | +1.6% | disproven |
| a13 | `getRequestType` on every API request | `index.ts:1570` | +0.4% | +1.0% | +0.6% | +2.0% | disproven |
| s01 | CSS `Bun.Glob` scan on every page render | `index.ts:2564-2577` | | | | **+26.7%** | proven |
| s02 | HTML escape with 3 chained regex replaces (`Bun.escapeHTML` stub) | `core/src/dom/h.ts:153-159` | | | | **+26.4%** | proven |
| s06 | 5 dynamic imports on the page path | `index.ts:2135,2138,2177,2374`, `render-modes.ts:44` | | | | **+11.3%** | proven |
| s03 | `_hSSR`: `flat(Infinity)`, `Object.entries`, `boundProp` per prop | `h.ts:274-276,339` | | | | **+10.0%** | proven |
| s05 | `file.exists()` x2 per page request | `index.ts:1830,1856` | | | | +6.2% | proven |
| s04 | `console.log` per page render | `index.ts:2600-2608` | | | | +5.0% | proven |
| s08 | `registerRoutes` re-run per request | `index.ts:2139-2140` | | | | +4.4% | proven |
| s09* | eager `Buffer.byteLength` / `JSON.stringify` for an off trace, discarded route-import strings, 2nd module load | `index.ts:2316,2405-2420,2609-2615` | | | | +4.3% | proven |
| s07 | 3 AsyncLocalStorage scopes per page render | `server-url.ts:17`, `render.ts:155` | | | | +3.4% | proven, small |
| s03b | jsx runtime straight to `_hSSR` (no rest copy) | `jsx-runtime.ts:19-30` | | | | +0.3% | disproven alone |

Stub notes (the stubs keep the four bench routes correct, but may break other features):
- a10 drops the hidden 404 for `/__studio` in prod.
- a11 and b01 add `;charset=utf-8` to the JSON content type.
- s02 also escapes `"` and `'`, which changes output for text that has quotes. The bench body has none.
- b01 bypasses middleware, so it is only valid with none.

## Cumulative ("ceiling with today's architecture")

`cum` = a01, a02, a05, a06, a07, a08, a09, s01 to s09 (without s03b).
`b01` = static, page-less API routes moved into Bun.serve `routes`, with a sync handler call. It bypasses the 1300-line `fetch`.
`x01` = the path-op residue the cumulative profile still showed, on top of `cum`.

| route | baseline | cum | cum + x01 | cum + b01 | Elysia | raw-routes | cum+b01 / Elysia |
|---|---|---|---|---|---|---|---|
| plaintext | 39,881 | 74,573 (+87%) | 78,926 (+98%) | **99,815 (+150%)** | 101,741 | 101,803 | **0.98** |
| json | 40,629 | 73,628 (+81%) | 77,352 (+90%) | **100,306 (+147%)** | 97,354 | 101,873 | **1.03** |
| post-json | 37,185 | 60,701 (+63%) | 62,764 (+69%) | **78,257 (+110%)** | 72,626 | 80,415 | **1.08** |
| ssr | 8,234 | 21,239 (+158%) | (skipped) | 21,430 (+160%) | 36,571 | 95,201 (static string) | **0.59** |

p50 / p99 ms for cum+b01: plaintext 0.89 / 2.50, json 0.88 / 2.49, post-json 1.15 / 2.96, ssr 4.56 / 8.79. Elysia: 0.88 / 2.52, 0.91 / 2.55, 1.26 / 3.11, 2.68 / 5.29.

- **API routes reach Elysia only with b01.** Without it, `cum` stops at 0.73 to 0.84 of Elysia.
- **SSR stays at 0.59 of Elysia** after every ablation. What is left is the render pipeline itself (see the profile).

### Raw Bun ceilings (session 2, same driver and guard)

| server | plaintext | json | post-json | ssr |
|---|---|---|---|---|
| raw-fetch (`fetch` with a pathname switch) | 99,201 | 101,263 | 80,235 | 92,152 (precomputed body) |
| raw-routes (Bun.serve `routes`, function handlers) | 101,803 | 101,873 | 80,415 | 95,201 (precomputed body) |
| raw-ssr-template (`routes`, per-request string template, single-pass escape) | | | | **45,096** |

- Elysia and raw Bun are equal on the API routes. `routes` versus `fetch` is worth only 0 to 3% in raw Bun.
- For SSR, a hand-written string render per request reaches 45k. Elysia with kitajs reaches 36.6k. Fast's best is 21.4k.

### Client cross-check: oha vs k6 (QUICK=1 guard, 3 x 5s, plaintext)

| server | oha rps | k6 rps | client %CPU (oha / k6) | server %CPU (oha / k6 runs) |
|---|---|---|---|---|
| raw-routes | 104,119 | 99,716 | 182-189 / 545-622 | 89-98 / 94-98 |
| Elysia (rerun, back to back) | 109,287 | 94,869 | 176-262 / 565-605 | 95-100 / 94-100 |

The first Elysia pair (oha 108,170; k6 87,272 with one sample at 66k) overlapped an outside Chrome load spike. Its raw k6 row is kept in `results-clients.jsonl` marked `disturbed`.

- The ceiling moves 4% (raw-routes) to 15% (Elysia) with oha.
- In both cases the server sits at about one full core: a single Bun process is the bottleneck, not the client.
- k6 burns 4 to 6 cores to generate the load, which leaves fewer cores and more noise. oha needs about 2.
- **Recommendation for PRD-68's gate: use oha.** Its numbers are steadier and its own CPU cost is about a third of k6's. Keep k6 only for the scenario features oha lacks.

## CPU profiles (`bun --cpu-prof`, 10s under k6 at 100 connections, self time)

`fast start <path>` re-execs itself inside the app directory (`cli/src/run-in-app.ts`). A profiler on the outer process sees only the idle wrapper. The profiles were therefore taken from inside the app dir (`start .`), stopped with a `SIGUSR2` preload hook, because SIGINT and SIGTERM do not exit cleanly with a profile written. Raw output and markdown are in `profiles/`, and `topself.ts` aggregates them.

**Baseline /plaintext**

| self % | function | suspect |
|---|---|---|
| 25.9 | `importModule` (native) | a06 / s06 dynamic import |
| 8.0 | `Response` (native) | unavoidable |
| 6.6 | `matchPath` | a07 |
| 6.0 | `path.relative` | a08 |
| 5.3 | `Array.filter` (in matchPath) | a07 |
| 5.0 | `existsSync` | a01 |
| 4.6 | `path.resolve` | a08 and the remaining per-request resolves |
| 3.4 | `fetch` index.ts:1392 | the giant handler (see below) |
| 3.2 / 2.8 | `isAbsolute`, `Object.values` | a05 route table rebuild |
| 3.1 | `URL` | a04 (cheap: matches the disproven ablation) |

**Baseline /ssr**

| self % | function | suspect |
|---|---|---|
| 22.4 | `escapeHtml` h.ts:153 | s02 |
| 9.7 | `importModule` | s06 / a06 |
| 6.7 | `Buffer.byteLength` | s09 |
| 5.5 | `escapeAttr` | s02 |
| 5.2 / 5.1 / 3.7 / 2.7 | `_hSSR`, `Object.entries`, `copyDataProperties`, `flat` | s03 / s03b |
| 2.8 / 2.2 | `exists`, `__scan` (glob) | s05 / s01 |
| 1.0 | `console.log` | s04 |

**cum /plaintext** (what is left)
- `fetch` index.ts:1417, 43% self.
- `Response` 17%, `path.resolve` 13%, `URL` 5%, `loadExport` 4.5%.

**cum /ssr** (what is left)
- `_hSSR` 18.5%, `Response` 18.2%, native `escapeHTML` 16.3%, `copyDataProperties` (object rest/spread in jsx and `_hSSR`) 9.1%, `h` 4.9%.
- `path.relative` + `path.resolve` 7%, `Bun.file` 2%.

What stage 1 missed:
1. **The 1300-line `fetch` closure is the largest single cost once the obvious waste is gone (43% self time).**
   - It declares inner functions (`toClientSource`, `routeTableFor`, `remapImports`) and closures (`routeFailed`, `answer`) on every call.
   - It is likely too large for JSC to optimize well. That last point is a hypothesis: no ablation split it.
   - b01, which answers API routes before entering it, lands exactly on raw Bun.
2. Per-request `pathResolve(routesDir, "api.ts")` and the dist and static path resolves were still running after a01 and s05.
   - x01 removed them: +5.8% / +5.1% / +3.4% on top of `cum`.
3. `fast start` runs as 2 processes (the run-in-app re-exec). It is harmless for throughput, but profilers and signals hit the wrong one.
4. Native `Response` construction for the 5 KB SSR body costs 18% in the cumulative ssr profile.
   - raw-routes builds the same body at 95k rps, so this is probably the string's representation (built by `+=` / rope concatenation) being flattened at send time, not `Response` itself.
   - Unproven. Worth one ablation: return a pre-flattened or `Buffer` body.

## How Elysia 1.4.30 serves these routes

Source: `bench/suites/server/apps/elysia/node_modules/elysia/dist/adapter/bun/index.mjs` and `compose.mjs`.
- `.listen()` builds a Bun.serve `routes` map:
  - `mapRoutes` covers every non-wildcard route, per method.
  - `createStaticRoute` turns handlers that are plain values into prebuilt `Response`s.
  - `fetch` is only the fallback.
- AOT is on by default. Each route handler is compiled with `Function()` (`createBunRouteHandler`), lazily on its first request unless `precompile` is set.
- Sucrose analysis passes a minimal context when the handler reads nothing. GET handlers return a `Response` synchronously.
- It serves with `reusePort: true` and `development: false` in production.
- SSR uses `@kitajs/html`, which builds plain strings and escapes with native `Bun.escapeHTML`.

## Proven blockers, ranked (measured gain when removed alone)

1. **Per-request dynamic `import()`.** +17 to 21% on API routes (a06), +11% on ssr (s06). Profile: 26% self on plaintext.
   - Fix: static top-level imports for everything the request path uses. Keep dev-only modules lazy, but hoist them out of `fetch`, loaded once.
   - Difficulty: easy.
2. **CSS link discovery by glob on every page render.** +26.7% ssr (s01).
   - Fix: read the CSS list from the build manifest (or one scan at startup) and cache the `<link>` string.
   - Difficulty: easy.
3. **Regex-chain HTML escaping.** +26.4% ssr (s02). Profile: 28% self.
   - Fix: a single-pass escaper with a no-match fast path (`/[&<>]/` test, then a charCode loop), or `Bun.escapeHTML` if escaping quotes is acceptable. The latter is a product decision: it changes output for text with quotes.
   - Difficulty: easy.
4. **Prod state recomputed per request**: route table (a05, +9%), `existsSync(api.ts)` (a01, +9%), `registerRoutes` (s08, +4.4%), dist `exists()` probes (s05, +6.2%), path resolves (x01, +3 to 6%).
   - Fix: one prod-server init that builds the route table, page registry, dist file set and path constants once. Re-run it on dev rescan only.
   - Difficulty: easy to medium.
5. **API requests run through the giant `fetch` and async layers.** b01 on top of `cum`: +34% plaintext, +36% json, +29% post-json, which closes the API gap.
   - Fix: at startup, register every static API route in Bun.serve `routes`.
   - Use a compact per-route handler: call the handler synchronously, return its `Response` directly, `Response.json` otherwise.
   - Compose the middleware chain per route at startup instead of bypassing it. Keep the dual-response GET (page wins for HTML), 405 / OPTIONS and HEAD semantics. Dynamic routes stay in `fetch`.
   - Difficulty: medium.
6. **Per-element allocation in the SSR runtime.** s03 +10%. Profile after `cum`: `_hSSR` 18.5%, object copies 9%, `h` 5%.
   - Fix: `for...in` over props, skip `flat` when no child is an array, look up bindings only for `bind:` keys, no rest-copy in `jsx`, fewer `SafeHtml` objects.
   - The real step to kitajs speed is compiler-emitted string templates for static JSX subtrees.
   - Difficulty: medium for the runtime part, hard for the compiler part.
7. **Dev tooling and logging in prod**: per-render `console.log` (s04, +5%), the tracing wrapper (a02, +4.5%), eager trace attrs and discarded strings (s09, +4.3%), zero-middleware dispatch (a09, +2 to 5%), span label path ops (a08, +4 to 5%).
   - Fix: a prod path that leaves out tracing, Studio, dry-run and per-request logs (PRD-92's split), with every trace attr behind `isTracing()`.
   - Difficulty: easy to medium.
8. **Three AsyncLocalStorage scopes per page render.** s07 +3.4%.
   - Fix: one context with `routeUrl`, reused by `renderToString`.
   - Difficulty: easy.

Disproven (within noise): a03 (async span/trace/gate layers), a04 (repeated URL parsing), a10 (studio handler), a11 (`Response.json`), a12 (`.catch` on the body), a13 (`getRequestType`), s03b (jsx rest copy, alone).

## Skipped or not done

- The `cum+x01` ssr run and the `cum+x01+s03b` ssr run (x02): stopped to unblock the other agents. Both patches exist and are checked correct.
- A profile of the `cum+b01` build: not taken. The four profiles above (baseline and cum, plaintext and ssr) were already done.
- The oha cross-check on Fast and on json / post-json: the PM narrowed it to raw-routes and Elysia plaintext.
- No ablation of the "giant fetch" hypothesis or of the SSR `Response` flattening; both are listed above as next ablations.
- Per PM decision, Hono is out of the comparison from now on (footnote below).

## Files

All under `scratchpad/perf/`:
- `patches/*.patch`: every ablation, `cum`, `b01`, `x01`, `x02`.
- `edits/*.py`: the scripts that regenerate each patch on a clean tree.
- `results.jsonl` (session 1), `results2.jsonl` (session 2), `results-clients.jsonl` (oha / k6), `invalid-during-sleep.jsonl`.
- `profiles/`.
- `driver.ts`, `ohadriver.ts` (QUICK=1 documented at the top), `ablate.sh`, `check.ts` + `golden.json`, `rawserver.ts`, `profile.sh`, `topself.ts`, `summarize.ts`.

---

Footnote, Hono 4.13.13 (measured before it was dropped, rps):
- Session 1: plaintext 101,182, json 94,145, post-json 70,881, ssr 22,190.
- Session 2: plaintext 100,111, json 91,341, post-json 70,418, ssr 22,511.
