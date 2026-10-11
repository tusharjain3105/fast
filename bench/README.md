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
```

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

## Environment variables

| Variable | Effect |
|---|---|
| `FAST_BENCH_RESULTS_DIR` | Save and compare runs here instead of `bench/results/` |
| `FAST_BENCH_SELF_QUICK=1` | Drop the largest size of each sweep. Recorded as `mode: "quick"`, compared only with other quick runs |
| `FAST_BENCH_SELF_CORE` | A module exporting `core` to measure in place of `packages/core`. Recorded in `overrides`; such a run is compared but never becomes a baseline |
