# PRD - PRD-149: A multi-step activity is one typed flow that survives refreshes, restarts and double clicks, and schedules its own follow-ups

**Type:** feature (USP candidate)
**Services:** `@fast/core` (`flow()`, client handle), `@fast/cli` (runner in `fast dev` and `fast start`, `fast flows`), Studio (flow graph and live instances), docs
**Depends on:** PRD-145 (event input schemas), PRD-146 (rate limits per event), PRD-49 (events from forms without JavaScript), the SSE/socket layer (live updates). None of these is required for a first slice.
**Status:** Draft, decisions pending approval. Not wired into a roadmap.

## Read in this order

| File | What it holds |
|---|---|
| [01-problem.md](./01-problem.md) | What goes wrong today, from the developer's and the end user's side |
| [02-developer-experience.md](./02-developer-experience.md) | The login flow written end to end, the onboarding emails, testing, Studio |
| [03-user-experience.md](./03-user-experience.md) | Every end-user situation the flow must get right (refresh, two tabs, back, new device, outage) |
| [04-engine.md](./04-engine.md) | How exactly-once and survive-a-restart are guaranteed: data model, runner, versioning, security |
| [05-approaches-and-questions.md](./05-approaches-and-questions.md) | Three approaches, the recommendation, the questions, and the changes C1-C10 found by the case studies |
| [API options](https://claude.ai/artifact/TC6nQKTf8KyW5QNbJRRHcE) | The same login written four ways: states object, folder per flow, compiled script, pure reducer |
| [Case studies](https://claude.ai/artifact/4RjYS6qLBmup5ektYfDRFH) | An order and a marketplace seller verification written in the API and pushed through their hard situations |

## One-paragraph pitch

Write the activity as states and events in one server file. Fast stores each run, so a refresh renders the current step from the server (no spinner, no lost place), a retried or double-clicked event is applied once, a server restart loses nothing, and `after("1h", ...)` timers fire even if the server was down at that hour. The page gets a typed, reactive handle that only offers the events the current state allows, and Studio draws the machine and shows every live run. No replay, no determinism rules, no new infrastructure: it runs on the app's own database.

## Decisions (all Proposed)

| Question | Proposed | Alternatives |
|---|---|---|
| Model | Explicit states and events, plain async code in each transition; a `steps()` shorthand for linear chains that compiles to the same states (Approach C in 05) | Replayed imperative code (B); states only (A) |
| Storage | The app's database: SQLite by default (a `.fast/flows.db` file when the app has none), Postgres through `Bun.sql`; one adapter interface | Redis; a hosted service |
| Exactly once | Every event carries an id; a transition commits state, event record and scheduled effects in one transaction with a version check; effects run after commit with a stable idempotency key | At-least-once, documented |
| Timers | Stored rows with a due time, picked up by the runner under a lease; overdue timers fire on boot | `setTimeout` |
| Which run a page sees | A run id in an HttpOnly cookie scoped to the flow, or bound to the signed-in user; never only in `localStorage` | URL parameter |
| Definition changes | Each run records the flow's version hash; a deploy that removes a state a live run sits in fails the build unless the flow declares a `migrate` for it | Old runs keep old code |
| Off switch | Opt-in: no `flow()`, no tables, no runner | |
