# PRD-149 solution note

## What shipped

- **Definitions, store, runs (task 1).** `@fast/core/flow`: `flow()` and `flow.steps()` with definition-time checks; tables in the app's `db/index.ts` database or `.fast/flows.db`; `per: "visitor" | "user" | fn` keys and opaque `run_` ids accepted anywhere a key is; `idle` ends untouched runs as the built-in `expired` state.
- **The step (task 2).** Event-id dedupe, allowed events, `from`, `cooldown`, input schema, handler and `enter` outside the transaction, a `rev`-checked commit with one rerun, `db.write((tx) => ...)` inside the commit, `fail()` and `ignore()`. `send` returns `{ applied, state, reason, runId, duplicate? }`.
- **Timers, effects, runner (task 3).** Effects are named once on the flow (`effects: { name: (args, { key, run, attempt }) => ... }`) and queued with `effect(name, args)`; JSON args are saved, so a restart still runs them. Transition and effect-only timers; retries 1 s doubling to 1 h, `failed` after 24 h; a runner with 30 s renewed leases, in-process wake plus 5 s poll, detached effects so a hung one blocks nothing. `fast dev` and `fast start` discover `flows/**/*.flow.ts` and run it only when flows exist. Off switch: `flows: false`.
- **Server API and pinning (task 4).** `start`, `send`, `get`, `list`, `erase`, `start(otherFlow)` inside a step; `userKey`. Each flow file is bundled at build, its normalized hash is the version, the code lives in `fast_flow_versions`, and runs execute their pinned version. `fast flows upgrade [--from] [--map]`, `migrate`, the start refusal for removed page-facing states, `fast dev` re-import without pinning. Off switches: `pin: false`, `flows: { pin: false }`.
- **testFlow, retention, masking, docs (task 5).** `testFlow` in `@fast/core/testing` (real engine and runner, in-memory store, fake clock, recorded effects); `retain` purges ended runs to stubs once their effects settle; `password`, `code`, `otp`, `token` and `secret: [...]` fields masked in history; the order, seller, login and onboarding case studies as tests; a step bench ceiling; `docs/server/flows.mdx` and a PRODUCT.md Flows section.

## Decided

| Decision | By |
|---|---|
| Option A states object; `per`; run ids; SQLite only; events server-only unless `from: "page"` | user, 2026-10-25 |
| Runs pinned to their bundled version (from Vercel Workflow) | user, 2026-10-25 |
| Named effects with JSON args (D1), idle ends as `expired` (D2), `userKey` (D3), effect-only timers get run data (D4), T2 defaults (D5) | PM on the recommended options, user asleep ("Get me done this completely with recommended choice"); open for review in `review-decisions.md` |
| About 60 implementer and review calls | logged per task in `review-decisions.md` |

## What running it found

- Reviews caught: a hung effect blocking boot and the runner, effects over 30 s running twice, version hashes changing with the cwd, a rolled-back version left without code, pinned code opening a second SQLite connection (now `db/index.*` stays shared and is not pinned), a late webhook retry applying to a new run, retention dropping effects still retrying.
- The case studies needed: a `duplicate` flag on replays, `expired` in the state type, and a lookup of ended runs for late retries.
- Open for later: `session` is typed `unknown` until PRD-150; `rateLimit`, `view` and `access` are stored but enforced only in PRD-150; masking matches exact names; retry limits are constants; a `fast start` build is not detected as stale when a helper outside `flows/` changes.

## Counts

- `bun run test`: 4483 pass, 15 skip, 2 fail (the pre-existing CSP nonce tests in `bench/harness/tests/fast-shell.test.ts`, also failing before this PRD). 334 flow and CLI flow tests.
- `bun run check`: clean. `CI=1 bun run test:e2e`: 241, 23 (1 skipped), 19, 20, 75, 49 passed.
- Bench: one step about 0.1 ms median on file SQLite (ceiling 1 ms); duplicate and load ceilings 0.5 ms.
