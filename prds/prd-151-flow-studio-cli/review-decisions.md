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
| T2 | Cancel, retry and advance are steps of their own: the run's `rev` moves on and the history gets `$cancel`, `$retry` or `$advance` (event id `<name>:<rev>`, sender `server`, actor `studio` or `cli`); a rev race reruns once, as `send()` does | E4 asks for writes that are safe beside a live runner, and a recorded step is how the engine already orders work on a run |
| T2 | Cancelling a run whose flow declares its own `cancelled` enters that state as a normal step (its `enter` runs, its timers start); otherwise the run ends in the built-in final `cancelled` with no `enter` | The flow's author decided what cancelling means for that flow; the built-in path follows E1 exactly |
| T2 | Retry takes an effect name or id and accepts failed effects and queued ones backing off after an error ("retry now"); it resets tries and the 24 h give-up window. Done, untried and running effects are refused, naming what is failing | An effect only reaches `failed` after 24 h, so "retry now" on a backing-off effect is the case a developer meets first |
| T2 | Advance also moves the run's idle time, refuses a run with nothing pending, and the engine throws under `NODE_ENV=production` | "Advance a run's clock" past an idle limit should expire the run; the engine-level check keeps a production clock untouched whoever calls it |
| T2 | Search matches a run id (exact or prefix), a key, or text in the run's data (LIKE, wildcards escaped), latest change first, 100 at most in Studio; with no text, the run list follows the flow and the state clicked in the graph | "User" is the key for `per: "user"` and usually in the data otherwise (an email) |
| T2 | Studio's Send is a server event (`sender: "server"`), so server-only events such as webhooks can be sent from Studio | Studio is dev-only and acts for the developer, not the browser |
| T2 | The panel polls every 3 s and only re-renders a region whose data changed | A redraw on every poll would take the focus from the Send input mid-typing |
| T3 | `fast flows` with no command now lists (it printed usage before); `help` or `--help` prints usage. `--db` and `--json` may come before or after the command | The PRD names bare `fast flows` as the list |
| T3 | Rule for `advance`: refused under `NODE_ENV=production`, and refused with `--db` unless the path is the app's own development store (`db/index.ts`'s database, else `.fast/flows.db`); without `--db` it uses that store | A production clock is never moved, even from a copied file, and the rule is one comparison anyone can predict |
| T3 | `--db` opens an existing SQLite file only: a missing file or one without flow tables is refused and nothing is created | Pointing the CLI at the wrong production file must not add tables to it |
| T3 | Without `--db`, the commands need the app to have flow files and refuse otherwise, naming `--db`; with `--db`, flows the app does not define are listed with no graph, and `send` is refused for them | The off switch, while still letting an operator inspect a production copy anywhere |
| T3 | `send` and `cancel` install the pinned versions (as `fast flows upgrade` does) before running handlers or `enter`; effects they queue are left for the app's runner, which the output says | Runs keep the code they started with; the CLI never runs outside calls itself |
| T3 | Plain output prints times as ISO 8601 UTC; `--json` prints the same objects Studio reads (overview plus failing effects, the run timeline, the action result) | Unambiguous times when reading a production database from another timezone; one shape for both tools |
| T3 | `fast --help` lists `flows` only when the current directory has flow files | The PRD's off switch for commands |
| T4 | Caught mail is kept in `.fast/dev-mail.jsonl` (one JSON line per message, the newest 200 kept once it passes 500), not in the flow store | The catcher must never add a table to the app's own database, and a file survives a dev server restart |
| T4 | `devMail.send()` is async, returns `{ id }`, requires `to`, `subject` and `text` or `html`; the run, flow and effect come from an AsyncLocalStorage scope the runner sets around each effect | Same call shape as a provider's send, so swapping one in changes no call site; the effect does not have to pass its context along |
| T4 | `fast dev` installs the sink for every app (with or without flows) before the runner starts; anywhere else the call throws, and an effect that calls it fails with that reason | E3; a route may use it too, and the first effects after a restart are caught |
| T4 | The Mail view is offered when the app has flows or something has been caught; HTML bodies render in a sandboxed iframe with no scripts; each message links to its run in the Flows view | The off switch, and caught HTML is shown, never run |
| T4 | The Studio docs live in the existing `docs/studio/overview.mdx` (Flows and Mail sections) rather than a new `docs/tooling/studio.mdx` | One Studio page already exists and is wired into `docs/README.md`; a second would split it |
| T4 | The e2e fixture's `signup` flow sends its code through `devMail` | The Mail panel e2e reads a message a real effect caught |
