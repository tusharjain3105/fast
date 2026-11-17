# PRD-153 solution note

Status: task 1 (attribution and the `--against` check) and the cost ledger (re-plan step 1)
pass. The ledger's verdict is stop for the compiled pipeline as planned: see "Cost ledger"
below. Fast is still behind Elysia on json, params, post-json and ssr, and on every batteries
route.

## Attribution (task 1, PR #32)

Bisected from `693608d` (2026-10-14) to main with `bench server --against elysia --quick`.
Machine load stayed at 5 to 14, so no run was saved; the per-commit shape was consistent.

| Cause | Routes | Cost (ratio) |
|---|---|---|
| PRD-77 CSP headers and per-response nonces | ssr, json | ssr -0.20, json -0.10 |
| PRD-78 `req.clone()` in the parsed body | post-json | -0.30 |
| PRD-78 CSRF and body-limit wrappers | every GET | about -0.05 |
| params | params | already 0.72 before the window |
| PRD-143 compression, PRD-145 validation, flows routes | | within the spread |

## Round 1 (PR #33, merged)

Fixes: csp-off nonce bug (`978dbd82`), JSON body read once (`ced8ca0e`), route planning once
(`c50ef6d6`, `4bea1532`, `048e7204`), page shell split once and sealed with a fresh nonce
(`37ef7fff`), Fast-made responses built with their headers (`cc275de0`), no body-limit header
reads on bodyless GET (`0a9f8a52`), no tracing frame when off, cookies straight into the jar, one
response scope, one GET/HEAD wrapper (`c50ffbea`, `fcfcc2d3`, `0ffa2769`, `81bb4f44`).

`--against elysia --quick`, c=50, guard passing on the final run:

| Route | Bare before | Bare after | Batteries before | Batteries after |
|---|---|---|---|---|
| plaintext | 1.18 | 1.08 | 0.80 | 0.77 |
| json | 0.85 | 0.92 | 0.80 | 0.75 |
| params | 0.62 | 0.88 | 0.71 | 0.79 |
| post-json | 0.59 | 0.76 | 0.56 | 0.72 |
| ssr | 0.82 | 0.97 | 0.82 | 0.83 |

## Round 2 (branch `feat/prd-153-round2`)

### What shipped

- `e5c1d8df` a pattern route's handler is answered from Bun's match, not the whole table.
- `7e9f9ffe` middleware dispatch passes promises through instead of an await per layer, and
  resolves a path's chain once per set of entries (a dev rescan's new list resets it).
- `da0ba9cb` a bodied request that CSRF does not apply to and whose declared length is within
  the cap takes the same one closure a GET does; body read and API call without async frames.
- `6c3beed4` with any `_middleware.ts`, a static path's resolved handlers and a pattern's own
  match now run inside the chain instead of falling back to the planned route.

Every change is pinned by tests that pass before and after it (runChain and dispatch answers,
`passesUnread()` against `limitBody()`, handlers inside a root middleware's chain on the wire).

### Results

Every `--against elysia --quick` attempt tripped the load guard: the machine idles at a
1-minute load of 6 to 9 (Spotlight indexing, a browser) against a threshold of 5. No ratio
run is reported. The numbers below are server CPU per request instead: 100k requests at 50
connections (oha, no compression, as k6 sends none), median of 3, Fast and Elysia
interleaved, server process tree CPU from `ps`. A dev signal, not a bench result; Elysia's
numbers held within 0.5 us across runs, so the ratio tracks throughput closely.

Elysia CPU / Fast CPU (above 1.0 is Fast ahead), main `4bb076a9` against `6c3beed4`:

| Route | main | round 2 | Fast us main -> round 2 | Elysia us |
|---|---|---|---|---|
| plaintext | 1.22 | 1.20 | 10.6 -> 10.4 | 12.5 |
| json | 0.88 | 0.90 | 15.1 -> 14.7 | 13.3 |
| params | 0.80 | 0.83 | 18.1 -> 16.6 | 13.7 |
| post-json | 0.84 | 0.86 | 20.9 -> 20.3 | 17.5 |
| ssr | 0.95 | 0.94 | 33.5 -> 34.0 | 32.1 |
| batteries-plaintext | 0.81 | 0.85 | 29.2 -> 27.1 | 23.1 |
| batteries-json | 0.82 | 0.85 | 28.5 -> 27.5 | 23.4 |
| batteries-params | 0.79 | 0.83 | 29.6 -> 28.0 | 23.2 |
| batteries-post-json | 0.80 | 0.77 | 35.9 -> 33.5 | 25.8 (28.7 on main's run) |
| batteries-ssr | 0.79 | 0.77 | 58.2 -> 58.6 | 45.4 |
| batteries-me | 0.80 | 0.82 | 29.1 -> 28.7 | 23.4 |

Round 2 attribution (Fast CPU per request, same method):

| Commit | Effect |
|---|---|
| `e5c1d8df` pattern route from Bun's match | params 17.35 -> 16.65 us |
| `7e9f9ffe` + `da0ba9cb` dispatch and bodied requests | batteries-post-json about -2 us; GET batteries within noise |
| `6c3beed4` handlers inside the chain | batteries plaintext -1.2, params -1.0, json -0.6 us |

### What running it found

- Where the batteries gap is (plaintext, a temporary copy of the batteries app, never the
  bench app): no middleware 11.3 us (a constant route, served as a static Response), a
  pass-through middleware 19.8 us, the full batteries middleware 28.6 us. Of the pass-through
  cost, the dispatch itself (context, chain, promises) is about 2.6 us, the planned route was
  about 1.4 us (now gone), and the rest is the handler running per request instead of as a
  pre-built Response, which a middleware rightly forces.
- A lazy `Fast.server` headers record under middleware would save about 1.2 us on a
  pass-through chain and about 0.3 us on the batteries chain, but it would change what
  `Fast.server.headers` shows when a middleware edits `request.headers` (Bun's incoming
  headers are mutable). Not done: app-visible.
- Security headers cost about 0.4 us on json and post-json, 0.8 on params and 3.7 on ssr
  (CSP nonce and policy). They stay.
- `AsyncLocalStorage.run` costs 15 to 25 ns in Bun, and a WeakSet add about 45 ns: neither
  explains the gap. What is left is spread over many sub-microsecond steps (URL parse, context
  objects, header reads, response wrapping).
- PRD-159 Autopatch adds nothing per request with no active shield: `shieldStage.wrap()`
  returns the server options unchanged (pinned in `shield-stage.test.ts`), the feed loader
  runs on a 6-hour timer, and the supervisor only starts with `autoPatch.code` on (off by
  default).
- `oha` asks for compression by default; without `--disable-compression` Fast compresses and
  Elysia does not, which made ssr look 4x slower.

### Not met

- FR2: json, params, post-json and ssr are still behind Elysia (0.83 to 0.94 by CPU).
- FR3: every batteries route is behind (0.77 to 0.85).
- Task 4: no full saved run; the load guard cannot pass on this machine as it is.

### Testing

- `bun run check` passes; `bun run test`: 7013 pass, 0 fail.
- e2e: dev 342, production 92, start 95, binary 89 pass.

## Cost ledger (re-plan step 1, branch `feat/prd-153-ledger`)

### Method

- `bench/suites/server/ledger/` (tests in `bench/suites/server/tests/ledger.test.ts`). Server CPU
  per request: process tree CPU from `ps` over N requests at 50 connections (oha, no
  compression), every target interleaved, the order rotated each round, median of the rounds.
- Targets: the floor (raw `Bun.serve`, `floor.ts` and `floor-batteries.ts`: the least work that
  returns the same bytes, the batteries work done inline with the same shared functions), the
  unchanged Elysia and Elysia-batteries apps, Fast's base build, and one scratch build of Fast
  per ablated stage. Every target passes the server suite's conformance check before it is
  loaded, and every request must answer 200.
- Stage cost by ablation, not instrumentation: each scratch build (`ablations.ts`,
  `scratch.ts`) is a copy of `packages/` and the two Fast bench apps with one stage turned off
  (Fast's own config switch where one exists, else a source edit) and its own `fast build`. A
  stage's cost is the paired per-round saving against the base build. An identical copy (A/A)
  measures the method's noise. Nothing in `packages/` or the bench apps changed
  (`git diff main -- packages/ bench/suites/server/apps/` is empty), so there is no
  instrumentation whose off cost needs proving.
- Cross-checks: `all` (every stage off at once) against the sum of the singles, `pipeline` and
  `defaults` groups, the A/A copy, and `profile.ts` (Bun's sampler) for anything above 0.3 us.
- Runs (all at a 1-minute load of 6 to 32, Bun 1.4.4, M1 Pro): pass 1 every single stage, 5
  rounds of 200k requests (`ledger-r1.json`); pass 2 groups, 9 rounds of 150k
  (`ledger-r2.json`); pass 3 the JSON body prototype on the post routes, 9 rounds of 150k
  (`ledger-r3.json`). `ps` resolves 10 ms, so 0.07 us at 150k requests.

```bash
bun bench/suites/server/ledger/ledger.ts --rounds 9 --requests 150000 --variants aa,pipeline,defaults,all
bun bench/suites/server/ledger/profile.ts <scratch build> batteries /ssr
```

### Stages ablated

| Column | Stage | Ablation |
|---|---|---|
| compr | compression wrapper | `server.compression: false` |
| hdrs | security headers | `security.headers: false` |
| csp | CSP header and per-response nonce | `security.csp: false` |
| csrf | CSRF check and body limit | `security.csrf: false`, `bodyLimit: false` |
| req | request context (handler's ALS scope, lazy context; a page's `serverStorage.run`) | removed |
| resp | cookie jar and response scope (`_runInResponseScope`) | removed |
| plan | route planning on a pattern route (URL parse, framework-path check, Fast's match) | prototype: params from Bun's match |
| guard | validation: PRD-145's JSON guard walk | removed |
| body | JSON body read (bytes kept for replay, prototype swap) | prototype: `req.text()`, guard kept |
| ctx | middleware context (eager headers record and cookie jar) | made lazy |
| span | tracing span per middleware layer, tracing off | removed |
| chain | middleware dispatch (`runChain`, store lookup, reserved check) | prototype: one-entry chain called directly |
| render | SSR render | rendered once and reused |

Tracing spans on the bare routes cost nothing by construction: with tracing off `fast start`
routes through `prodRoutes`, whose direct handlers open no span.

### The ledger

Microseconds of server CPU per request. floor, Elysia, Fast, gap and the groups from pass 2
(9 rounds); single stages from pass 1 (5 rounds, noise about plus or minus 0.5, so read them
as attribution, not as exact costs); body from pass 3. `left` is Fast minus everything `all`
removes, minus Elysia: positive means still behind with every ablated stage gone.

| Route | floor | Elysia | Fast | gap | compr | hdrs | csp | csrf | req | resp | plan | guard | body | ctx | span | chain | render | pipeline | defaults | all | A/A | left |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| plaintext | 12.00 | 12.53 | 10.20 | -2.33 | | | | | | | | | | | | | | 0.00 | 0.07 | 0.00 | 0.07 | -2.33 |
| json | 11.80 | 13.27 | 14.67 | 1.40 | -0.20 | 0.35 | | -0.05 | 0.35 | -0.50 | | | | | | | | 0.73 | 1.47 | 2.00 | 0.33 | -0.60 |
| params | 12.20 | 13.53 | 16.53 | 3.00 | 0.15 | 0.45 | | -0.05 | 0.15 | 0.25 | 1.20 | | | | | | | 2.00 | 1.60 | 3.33 | 0.00 | -0.33 |
| post-json | 16.20 | 17.67 | 20.40 | 2.73 | -0.05 | 0.40 | | 0.30 | 0.20 | 0.10 | | 0.45 | 0.47 | | | | | 0.47 | 1.27 | 1.80 | 0.13 | 0.93 |
| ssr | 22.47 | 31.73 | 33.53 | 1.80 | -0.80 | 0.10 | 1.15 | -0.45 | -1.35 | -0.35 | | | | | | | 10.40 | -1.07 | 1.80 | 12.07 | 0.07 | 0.00 (1) |
| batteries-plaintext | 22.27 | 23.27 | 27.13 | 3.87 | 0.40 | 1.35 | | -0.05 | 0.30 | 0.50 | | | | 0.55 | 0.50 | 0.50 | | 0.73 | 1.40 | 1.93 | 0.13 | 1.94 |
| batteries-json | 22.20 | 23.53 | 26.80 | 3.27 | 0.50 | 0.85 | | 0.15 | 0.35 | 0.45 | | | | 0.40 | 0.40 | 0.55 | | 0.33 | 0.93 | 1.53 | 0.07 | 1.74 |
| batteries-params | 22.60 | 24.07 | 27.93 | 3.87 | 0.20 | 0.70 | | -0.50 | -0.05 | 0.35 | 0.20 | | | 0.20 | 0.00 | 0.30 | | 0.73 | 0.93 | 1.87 | -0.13 | 2.00 |
| batteries-post-json | 26.00 | 26.87 | 32.67 | 5.80 | 0.90 | 0.90 | | 0.90 | 0.50 | 0.65 | | 1.25 | 0.47 | -0.25 | -1.10 | 0.75 | | 1.13 | 2.07 | 2.53 | 0.13 | 3.27 |
| batteries-ssr | 31.60 | 46.00 | 57.60 | 11.60 | 1.45 | 1.85 | 2.20 | 0.70 | 0.55 | 2.75 | | | | -1.25 | 1.60 | 0.90 | | -0.27 | 3.20 | 2.60 | -2.20 | 9.00 |
| batteries-me | 22.80 | 24.33 | 27.93 | 3.60 | 0.75 | 0.70 | | 0.15 | 0.00 | 0.35 | | | | 0.10 | 0.00 | 0.95 | | 0.40 | 1.27 | 1.80 | 0.07 | 1.80 |

(1) ssr: `all` includes the render; with the defaults group alone (no render change) Fast is
level with Elysia (1.80 saved of 1.80).

`pipeline` = req + resp + plan + span + chain (what a compiled pipeline drops or replaces
without touching a default). `defaults` = compr + hdrs + csp + csrf + guard (what only an off
switch removes). Pass 3: `pipeline` plus body saved 0.93 on post-json and 0.87 on
batteries-post-json; `all` with body 1.67 and 2.47, so body does not move `left` past noise.

### What the ledger says

- **Singles do not add up.** On every batteries route the singles sum to 2 to 3 times what
  `all` saves (batteries-json: 3.65 against 1.53, every round). The groups and `all` are measured
  directly and are what a pipeline would deliver; the singles only rank the stages.
- **Bare plaintext** is a constant route served as a static Response: Fast is 2.33 us ahead and
  nothing runs per request.
- **json, params:** the pipeline saves 0.73 and 2.00 (the pattern prototype is most of params).
  Parity also needs 0.67 (json) and 1.00 (params) of the defaults' 1.47 and 1.60 without
  turning a default off. Shrinkable without a behaviour change, by reasoning: compression's
  wrapper on a request with no Accept-Encoding (one header read instead of the wrapper,
  about 0.1 to 0.4 of r1's compr), the GET CSRF and body-limit check (Bun gives a GET no body,
  so it can be dropped per route: up to the csrf column), header blocks built once (already
  so for `ownJson`; the bytes of seven headers on the wire stay, about 0.35 to 0.85 per the
  hdrs column, and that part cannot shrink). Estimate: 0.4 to 0.8 us shrinkable. So json lands
  between 0.3 behind and 0.1 ahead, params between 0.6 behind and 0.2 behind: within the spread of
  the method, not a win.
- **post-json:** even `all` leaves 0.93 (pass 3: 1.20 with the body prototype). The rest is in
  the body path and handler call that no ablation isolated (candidates, not measured: `req.body`
  read before parsing, two content-type parses, the `passesUnread` regex).
- **ssr:** the pipeline makes it worse (-1.07: the page reads its scope, so dropping the
  `serverStorage.run` makes the render's fallbacks run). The defaults group is exactly the gap
  (1.80): the CSP header and nonce (1.15 single) plus headers. Fast's render is 10.4 us
  (render-once); the floor's whole list with `Bun.escapeHTML` is 6.5 us and kitajs's 11.3 us in
  process (Fast's escaper is within 10% of `Bun.escapeHTML`, so the difference is the render's
  objects, not escaping). Parity without weakening CSP needs a cheaper nonce and policy
  (precomputed parts, pooled random bytes) or about 2 us off the render.
- **Batteries, every route:** with every ablated stage off, Fast is still 1.7 to 2.0 us behind
  on the GET routes, 3.3 on post-json and 9.0 on ssr. The pipeline group saves 0.33 to 1.13.
  What is left is outside the named stages: the profile of batteries-json shows it spread over
  native `has`, `next`, `get` and `set` calls, `compose()` and `cors()`, the dispatch's URL
  parse and the `async` middleware layers. In-process, three header writes after the Response
  is built cost 0.2 us and three `async` layers 0.15 us, so no single item explains it.
- **batteries-ssr** is the largest gap. With a root `_middleware.ts` the page takes the general
  render path instead of the compiled page path bare ssr uses. From the same run: bare ssr
  costs 18.9 us more than bare json; batteries-ssr costs 30.8 us more than batteries-json, so
  the premium grows by 11.9 us. Elysia's grows by 4.0 (18.5 bare, 22.5 batteries), which is
  the batteries work on a large page; the other 8 us or so is Fast's general path. The profile names it:
  `_fillMarks` scanning the whole document twice per response, and `relative`, `resolve`,
  `dirname` and `projectRelative` per request (layout lookup and client paths). The page path
  under middleware would close most of it; it is an SSR change, not a route pipeline.
- **Open for the user (unchanged):** a lazy middleware context (`ctx`) is worth 0.1 to 0.55 us
  and changes what `Fast.server.headers` shows after a middleware edits `request.headers`.

### Go or stop

**Stop: a compiled route pipeline that keeps every default reaches parity on no route Fast
loses today.** Measured, the pipeline saves 0.33 to 2.0 us against gaps of 1.4 to 11.6.

- json and params: parity needs the pipeline plus shrinking the default stages by 0.7 and
  1.0 us without turning them off. The estimate (0.4 to 0.8) puts both within the method's
  spread of Elysia, so at best a tie.
- ssr: parity needs weakening default W = the CSP nonce and policy plus security headers
  (exactly the gap), or a faster renderer (about 2 us), which the pipeline does not touch.
- post-json and every batteries route: parity needs Z = work outside the ablated stages:
  the JSON body path (about 1 us), the middleware execution path (1.7 to 2.0 us left on every
  batteries route with everything ablated), and for batteries-ssr the compiled page path
  under middleware (about 8 us after the batteries work every framework pays, the one large
  item).

What the numbers support instead, in order of size: the compiled page path under middleware
(batteries-ssr), a profile-led look at the middleware path's residual, cheaper default stages
(0.4 to 0.8 on every route), and the pattern route from Bun's match (1.2 on params). Tasks 2
to 4 of `prd.json` stay open until that re-plan is decided.

### Uncertain

- CPU per request is a proxy for throughput, as in round 2; nothing here was run with the load
  guard passing.
- The singles are noisy (A/A within 0.33 on bare, up to 2.2 on batteries-ssr) and not additive;
  the per-stage columns rank, the group columns decide.
- The prototypes (plan, body, chain) drop work a real implementation would keep in a cheaper
  form (Fast's matcher rules, the dropped-request check), so their savings are upper bounds.
- The shrink estimate for the default stages is reasoning from the single columns, not a
  prototype measurement.
