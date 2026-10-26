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
| T1 | Every flow gets a built-in final `cancelled` state at definition, like `expired`; a flow that declares its own `cancelled` keeps it, final or not | The case studies and docs have a non-final `cancelled` (an order refunds a late payment from it), so refusing or overriding one would break a documented pattern |
| T1 | The graph puts states left to right in declaration order (built-ins last); forward moves arc above the boxes, backward ones below, timers dashed | Handler targets are unknown statically, so a reachability layout would leave most states unconnected; declaration order is how authors already read a flow |
| T1 | Events a handler decides and effect-only timers are written inside their state's box; flow-wide events are listed once as "Any state" chips, not drawn from every state | Only `to` targets the definition names are drawn (describeFlow), and n arcs per flow-wide event would bury the graph |
| T1 | The Flows view is offered through a `data-views` attribute the shell computes per request; `/api/flows` answers 404 when the app has no flows | The off switch: no flows, no panel and no endpoint |
| T1 | The e2e fixture app gains `flows/signup.flow.ts` and `GET /api/signup` | Studio's e2e needs a real flow under `fast dev`; it lives in the fixture's existing database |
