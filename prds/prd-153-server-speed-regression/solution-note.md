# PRD-153 solution note

Status: task 1 (attribution and the `--against` check) passes. Tasks 2 to 4 do not: Fast is
still behind Elysia on json, params, post-json and ssr, and on every batteries route, and no
load-guard-passing full run exists to prove anything either way.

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
