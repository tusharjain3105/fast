# PRD-68 solution note

Task 1 ("Fast wins every scenario") is done. Tasks 2 to 4 (soak and spike, Elysia removal, docs) are open.

## Merged into `feat/export-routes`

- **Stream B** (`c8afbf4`): an SSR compile target that folds static JSX into string literals, with
  output identical byte for byte (a golden test over every page of the fixture, blog, website
  and bench apps, with exact page lists), single-pass escaping, and one request scope per render.
  The off switch is `ssr: { templates: false }`, recorded at `fast build`, with
  `FAST_SSR_TEMPLATES` as an override.
- **Stream A** (`a7bc5e6`): `fast start` plans routes at startup and serves every route through
  Bun.serve `routes`, with middleware composed in. Handlers that return synchronously are called
  synchronously, and the context is built lazily. There are no dev wrappers in production, and
  pre-rendered pages are served from memory. The parity check sent about 1,700 requests to the
  old and new servers on three apps, and the responses were identical.

## Merged rounds

- **Round 1** (`a7bc5e6`, `c8afbf4`): streams A and B, the request path and the SSR compile
  target.
- **Round 2** (`894a076`): SSR pages skip the general pipeline, per-method Bun routes, inline
  renderers, a pinned fill origin.
- **Round 3** (`eb1d684`): constant handlers served as pre-built Bun responses, under strict
  rules: inline literals and primitive consts only; objects that could be mutated stay dynamic.
  Pre-rendered pages are served natively, through a new navigation URL protocol
  (`/__fast/nav/<path>`, `/__fast/data/<path>`; the old headers still work for one release).

## Task 1 result: Fast is faster than Elysia on every route (2026-10-14)

Merged `ecf0010` (rounds 1 to 4).

Later work (PRD-77 CSP and nonces, PRD-78 request boundary) put Fast behind Elysia again on
several routes; the regression, its attribution and the fixes are in
`prds/prd-153-server-speed-regression/solution-note.md`.

**Throughput (FR5):** oha, Fast and Elysia 1.4.30 interleaved, 3 runs of 10 s each, median,
load guard below 7 (macOS background load), Fast / Elysia:

| route | 50 conn | 100 conn | 200 conn |
|---|---|---|---|
| plaintext | 1.24 | 1.29 | 1.27 |
| json | 1.11 | 1.05 | 1.04 to 1.08 |
| post-json | 1.10 | 1.10 | 1.09 |
| ssr (page per request) | 1.11 | 1.09 | 1.08 |
| pre-rendered static page | 1.47 | 1.49 | 1.40 to 1.44 |
| robots.txt (PRD-106) | 5.68 | 5.61 | 5.43 |

At 100 connections the absolute numbers were:

| route | Fast | Elysia |
|---|---|---|
| plaintext | 140,668 | 108,663 |
| json | 109,994 | 104,902 |
| post-json | 81,476 | 74,266 |
| ssr | 41,051 | 37,570 |
| static page | 132,072 | 88,606 |
| robots.txt | 141,608 | 25,259 |

**p99 (FR5, no worse than Elysia by more than 5%):**
- At 50 and 100 connections, Fast's p99 is lower on every route.
- At 200 connections, round 5 ran 5 interleaved runs of 30 s each, with raw Bun as the control:
  - json: Fast's median p99 is 1.8% above Elysia's (4.82 ms against 4.73 ms), and its p999 is
    lower;
  - static page: Fast's p99 is lower in every run and 25% lower at the median.
- An earlier gap of 4 to 13% at 200 connections was machine state: this laptop flips between two
  speed states, and raw Bun alone swings about 60%.

**What did it, by round:**
1. Work moved from every request to startup; Bun's router; a sync fast path; the SSR compile
   target; one-pass escaping.
2. SSR pages skip the general pipeline; per-method routes; inline renderers.
3. Constant handlers and pre-rendered pages served as pre-built Bun responses (primitive consts and
   inline literals only), and the navigation URL protocol.
4. A plain context for handlers proven to read only `request`, `params`, `body` and `locals`; one
   async step for POST; shared JSON headers; HEAD fixed.

Every round was reviewed by a fresh reviewer and verified on the merged tree: check, the unit
suite and all 5 e2e configs.

**Honest notes:**
- The json bench handler returns an imported object, so it stays dynamic. The bench apps were
  never changed to suit Fast.
- Ratios are the headline result: absolute numbers vary with machine load.

## Measurements and method

- `ablation-results.md`: the stage 2 ablation of 14 proven and 7 disproven causes.
- `native-results.jsonl`: raw Bun ceilings, workers, static Responses, Elysia clustered.
