# PRD-151 decisions taken overnight, for your review

You said on 2026-10-26: "Get me done this completely with recommended choice (maintain a review file for later changes)". These were open in the PRD and taken on the PM's recommendation.

| # | Decision | Taken | Other options | Cost to change later |
|---|---|---|---|---|
| E1 | What "cancel a run" does | Moves it to a new built-in final state `cancelled` (like `expired`), cancels its timers, leaves queued effects to finish, recorded with the actor | Delete the run; a flow-declared cancel event | Low |
| E2 | What dev "advance a run's clock" does | Moves that run's pending timers earlier by the duration and lets the runner fire them; no global clock | A per-run virtual clock | Low |
| E3 | How an effect sends through the dev mail catcher | `devMail.send({ to, subject, text?, html? })` from `@fast/core/flow`; in `fast dev` it stores the message and shows it in Studio; anywhere else it throws, so it can never silently swallow production mail | A `mail` provider abstraction; a config switch that reroutes a real provider | Medium: a provider abstraction is a bigger API |
| E4 | `fast flows` against production | `--db <path>` opens a SQLite file directly; without it, the app's flow store is used. Works on a running or stopped app: write commands (retry, cancel, send) go through the engine's `rev`-checked step, so they are safe beside a live runner | Refuse writes while the app runs | Low |
| E5 | Studio in production | Stays dev-only, as today | | |

## Decisions made during the build

| Task | Decision | Why |
|---|---|---|
