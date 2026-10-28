# PRD-151 solution note

## What shipped

- **Flow graph (task 1).** A Studio Flows panel, shown only when the app has flows. Each flow is drawn from its definition: states left to right, events (moves a handler decides are written in the state), dashed timers, flow-wide events as "Any state" chips, built-in `expired` and `cancelled`, and the live run count per state.
- **Runs and actions (task 2).** Search by run id, key or data (masked fields excluded); a run's timeline of events with masked inputs, state changes, effects with attempts and last error, and pending timers. Actions retry, cancel, send and (dev only) advance, each a recorded step (`$retry`, `$cancel`, `$advance`) with actor `studio`. Core gains `engine.cancel()`, `retryEffect()`, `advance()` and a built-in final `cancelled` state; a flow's own `cancelled` state wins.
- **CLI (task 3).** `fast flows` lists flows, runs per state and failing effects; `show`, `retry`, `cancel`, `send`, `advance`; plain and `--json`; `--db <path>` opens list and show read-only and never creates or upgrades a schema. Actions recorded with actor `cli`.
- **Dev mail catcher (task 4).** `devMail.send({ to, subject, text?, html? })` from `@fast/core/flow` stores mail in `.fast/dev-mail.jsonl` under `fast dev` and throws anywhere else; a Studio Mail panel renders HTML in a script-less sandbox and links each message to its run. Docs: `docs/studio/overview.mdx`, `docs/getting-started/studio.mdx`, `docs/tooling/cli-and-compiler.mdx`, `docs/server/flows.mdx`.

## Decided

| Decision | By |
|---|---|
| Studio in a second PRD; dev-only Studio, CLI with `--db` for production | user, 2026-10-25 |
| Cancel to built-in `cancelled` (E1), advance moves one run's timers (E2), `devMail` from `@fast/core/flow` (E3), `--db` safe beside a live runner (E4) | PM on the recommended options, user asleep; open for review in `review-decisions.md` |
| About 25 implementer and review calls | `review-decisions.md` |

## What running it found

- Review caught: effect args and run data shown unmasked (now masked on display; stored values stay real), `--db` read commands able to upgrade a production schema, `advance` trusting `NODE_ENV` alone, Studio write routes open to cross-origin POSTs (one shared Origin check now covers every Studio write, including the older database actions), a repeat cancel re-running `enter`.
- The blank `create-fast` scaffold had no `.gitignore`; it now ignores `.fast`, `.env` and `*.db`, since caught mail holds one-time codes.
- Not fixed: a five-state graph needs horizontal scroll at 1440 px; `devStorePath` imports `db/index.ts` to learn its path, which can create the app's dev database; `send` and `cancel` with `--db` write version rows.

## Counts

- `bun run test`: 4562 pass, 15 skip, 2 fail (the pre-existing CSP nonce tests in `bench/harness/tests/fast-shell.test.ts`). 505 flow, CLI, Studio, dev mail and create-fast tests.
- `bun run check`: clean. `CI=1 bun run test:e2e`: 246, 23 (1 skipped), 19, 20, 75, 49 passed; 5 new Studio flows specs.
