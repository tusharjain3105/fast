# PRD - PRD-149: A multi-step activity is one flow whose runs survive restarts and retries, and schedule their own follow-ups

**Type:** feature (USP), part 1 of 3: the engine. PRD-150 is the page side, PRD-151 Studio and the CLI.
**Services:** `@fast/core` (`flow()`, `flow.steps()`, the engine, `testFlow`), `@fast/cli` (flow discovery and the runner in `fast dev` and `fast start`), docs
**Depends on:** nothing unbuilt. Input checks use the Standard Schema helper the socket layer already has (`packages/core/src/socket/standard-schema.ts`); PRD-145 later swaps in its shared adapter. `rateLimit` waits for PRD-146.
**Approved:** 2026-10-25 (user: "Lock all as recommended but implement runId as well for reference later... make sure it can also be used to identify a flow apart from per"; "Engine first, no deps"; "3 PRDs"; `per` "looks natural"; design docs below "looks good")

## Read in this order

| File | What it holds |
|---|---|
| [01-problem.md](./01-problem.md) | What goes wrong today, from the developer's and the end user's side |
| [02-developer-experience.md](./02-developer-experience.md) | The login flow end to end, onboarding emails, first-render state, slow network, static pages, testing |
| [03-user-experience.md](./03-user-experience.md) | U1 to U18: every end-user situation the flows must get right (most are PRD-150's e2e) |
| [04-engine.md](./04-engine.md) | Guarantees G1 to G6, data model, the step, the runner, speed, security, versioning |
| [05-approaches-and-questions.md](./05-approaches-and-questions.md) | Approaches, the answered questions, changes C1 to C10 from the case studies |
| [API options](https://claude.ai/artifact/TC6nQKTf8KyW5QNbJRRHcE) | The same login written four ways; option A chosen; the **property reference** this PRD implements |
| [Case studies](https://claude.ai/artifact/4RjYS6qLBmup5ektYfDRFH) | An order and a seller verification pushed through their hard situations; the Vercel Workflow comparison |

Where the design docs and this file differ, this file wins.

## Overview

One activity a person thinks of as one thing (log in, check out, verify a seller) is several requests, branches and side effects spread over minutes or weeks. Today each Fast app rebuilds it from a session flag, a few tables, a failure counter and a job queue, and gets double sends, skipped steps and lost follow-ups (01). This PRD builds the server engine: a flow definition, runs saved in the database, steps applied once, timers and effects that survive restarts, a server API, and a test harness with a fake clock. Nothing here touches the browser; PRD-150 adds the page handle on top.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Name | `flow()` (Q1a) | `journey()`, `machine()`, `workflow()` |
| Shape | Option A: one object of `states` with `on`, `enter`, `after`; `flow.steps()` for linear schedules (Q2a, API options page). B's `urls` and `screen` opt-ins are PRD-150 | Folder per flow (B), compiled script (C), reducer (D) |
| Which run | `per: "visitor" \| "user" \| (key) => string`, default `"visitor"`. The engine takes the resolved key; PRD-150 reads the cookie or session | `run:` (renamed in review) |
| Run id | Every run has an opaque id, `run_` plus 22 random base62 characters, unguessable and stable for the run's life. Every server call accepts `{ id }` in place of the `per` key, `ctx.run.id` is available in handlers and effects, and history, logs and errors carry it. Knowing an id grants nothing from a page: PRD-150 still applies the cookie, session or `access()` check (user: "implement runId as well... can also be used to identify a flow apart from per") | Key only |
| Storage | The app's database when `db/index.ts` exports a `createDb()` instance, else `.fast/flows.db`. SQLite only in v1, because Fast's database layer is SQLite only; a store interface keeps Postgres open (Q3a, narrowed to what Fast supports today) | Separate file always; Redis |
| Guarantees | G1 to G6 in 04: an event id applies once, a step saves state, data, event, timers and effects together, events on a run apply in order, effects run at least once with a stable key, timers fire after downtime, nothing lives only in memory (Q4a) | Exactly-once promise |
| Who sends | Events are server-only unless the event or the flow says `from: "page"` (C1). The engine records the sender kind; PRD-150 enforces it at the HTTP edge | Page by default |
| Handler and transaction | The handler runs before the write transaction, so a slow lookup never blocks other runs; the commit checks `rev` and on a conflict reloads and runs the handler once more. App writes that must commit with the step go through `db.write((tx) => ...)`, a synchronous function run inside the commit (C4, refined: `bun:sqlite` transactions cannot await) | Handler inside the transaction |
| Late outside events | `external: [...]`: every state must handle each listed event or mark it `ignore`; checked when the flow is defined (C5) | Unchecked |
| Server sends | `send(key, event, input?, { eventId, actor })` returns `{ applied, state, reason, runId }` and does not throw on a stale or refused event (C3) | Throw |
| Timers | Rows with a due time; transition timers and effect-only timers (`{ effect }`, C6); cancelled on leaving the state; overdue ones fire on start | `setTimeout` |
| Effects | Queued in the step, run after commit with key `run:<id>:<step>:<name>`, retried from 1 s doubling to 1 h for 24 h, then `failed` and kept for a manual retry | Fail the step |
| Runner | Inside `fast dev` and `fast start`; leases so several processes can share a database; an in-process wake for the next due row plus a 5 s poll; absent when no flow exists | A separate worker |
| Changing a flow | Runs are pinned: a run finishes on the bundled flow code it started with, stored in `fast_flow_versions` so any machine can load it. `fast flows upgrade` (and `migrate` in code) moves runs forward on purpose. Pages render with the latest code, so a removed state that live page-facing runs occupy still needs `migrate`. `fast dev` never pins. Off switch: `pin: false` per flow or `flows: { pin: false }` (user: "let's take" pinning from Vercel Workflow, 2026-10-25) | Migrate only (the earlier Q7a) |
| Queries and privacy | `flow.list({ state, order, limit })` (C7); `flow.erase(key)` and `retain` (default 30 days of history after a run ends) (C8); input fields named `password`, `code`, `otp`, `token` or marked secret are masked in history | None |
| Not in v1 | Parallel states and sub-flows that wait for children (C9), Postgres, serverless | |
| Off switch | Opt-in: no flow defined means no tables, no runner, nothing loaded | |

## The shape

The login and onboarding in `02-developer-experience.md`, server side only, plus:

```ts
const r = await login.send({ id: "run_4f9Kq2..." }, "verify", { code: "123456" }, { eventId: "e9" });
// { applied: true, state: "done", runId: "run_4f9Kq2...", reason: undefined }

await order.send({ orderId: "1042" }, "paid", { paymentId }, { eventId: evt.id });   // by per key
const run = await order.get({ id: r.runId });                                          // or by id
```

## Functional requirements

**FR1 Definition.** `flow(name, options)` validates at definition time: `initial` and every `to` target that can be read statically name a state; every `external` event is handled or ignored in every non-final state; `after` keys parse as durations; names are unique. A bad definition throws with the flow and state named. `data` is a Standard Schema; defaults apply when a run starts. `flow.steps(name, options, list)` compiles functions and durations into the same states, with `until` as a flow-level event.

**FR2 Runs.** A run is created by `start()` or by its first event, never by a read. It is addressed by its `per` key or by `{ id }`. One live run per flow and key (a unique index ignoring ended runs). `start()` for a key with a live run returns that run. `idle` moves an untouched run to the built-in `expired` state; the next visit starts a fresh run. `per: "user"` flows may name `userKey: "userId"`, so `start({ userId })` keys the run by that field; without it, server calls pass the key explicitly.

**FR3 The step.** `send` applies an event in this order: an event id already recorded returns its stored result; the run must exist (or be creatable by this event) and its state must accept the event (or the flow's `on` does); a `from: "page"` check when the caller says the send came from a page; `cooldown`; input checked against the event's schema (issues returned, nothing saved); the handler runs with `input`, `data`, `to`, `fail`, `ignore`, `effect`, `db`, `key`, `run` (`id`, `state`), `actor`, `request` and `session` as passed by the caller; `enter` of the target state runs; then one transaction checks `rev`, writes the state, merged data (checked against the `data` schema), the event and its result, cancels the old state's timers, adds the new state's, queues effects and runs `db.write` callbacks. A `rev` conflict reloads and runs the handler once more, then reports `reason: "conflict"`. `fail()` saves its patch and the errors and keeps the state. A final state ends the run and cancels its timers.

**FR4 Timers and effects.** Transition and effect-only timers are rows; a fired timer is an event with id `timer:<id>`, so FR3 covers it. Effects are named once in the flow's `effects: { name: (args, { key, run, attempt }) => ... }` and queued with `effect(name, args)`; args must be JSON and are saved in the effect row, so a restart can still run them (an unknown name or non-JSON args throws `FLOW_EFFECT`, and `after: { effect }` names are checked at definition). An effect-only timer calls its effect with the run's data at fire time. Effects run after commit with their key; failures back off as decided; `failed` effects never block the run. The runner claims rows with a 30 s lease, releases them on shutdown, fires overdue rows on start, wakes in-process for the next due row and polls every 5 s. It runs in `fast dev` and `fast start` when the app has flows, found under `flows/**/*.flow.ts`.

**FR5 Server API.** `flow.start(input, options?)`, `flow.send(keyOrId, event, input?, options?)`, `flow.get(keyOrId)` (state, data, version, timers, effects, history), `flow.list(query)`, `flow.erase(keyOrId)`. `start(otherFlow, input)` inside a handler or `enter` is queued in the step and is idempotent.

**FR6 Pinned versions.** `fast build` (or `fast start` for an unbuilt app) bundles each flow file with its imports; the bundle's hash is the version, saved with its code in `fast_flow_versions` on first start. New runs use the latest version; every event, timer and effect of an existing run runs its pinned version. Retired versions (no live runs) are deleted after `retain`. `fast flows upgrade <flow> [--from] [--map]` moves live runs to the latest version as recorded events, checking `data` against the new schema and listing runs that do not fit. A start whose latest definition lacks a state occupied by live page-facing runs, with no `migrate` entry, refuses to start and names the flow, state and count. `fast dev` runs everything on the latest code and moves orphaned runs to `initial` with a warning. `pin: false` restores latest-code behaviour.

**FR7 Retention and masking.** History older than `retain` after a run ends is deleted by the runner. Masked fields are stored as `"[masked]"`. `erase` deletes data and inputs and keeps `{ id, flow, erasedAt }`.

**FR8 Testing.** `testFlow(flow, { key, data, effects: "record" | "run" })` from `@fast/core/testing` runs the same engine on an in-memory SQLite store with a fake clock: `send`, `advance(duration)` (fires due timers in order), `state`, `data`, `run.id`, `effects.names()`, `effects.run(name)`.

## Non-functional requirements

- A step on file SQLite stays under 1 ms on a quiet machine (measured design target: 0.08 ms, 04 Speed); a duplicate event and a run load stay under 0.05 ms. A bench test in `packages/core/tests` guards a generous ceiling.
- No flow defined: no tables created, no runner timer, no import of the engine from the request path.

## Testing

- Unit (`packages/core/tests/flow/`): definition checks, every FR3 branch, rev conflict, data schema, timers, effects with backoff on the fake clock, runner leases with two runners on one file, overdue timers on start, pinned versions (a run started on v1 keeps v1's handler after v2 is deployed), `upgrade` and `migrate`, retention, masking, `erase`, `flow.steps`, run ids.
- CLI: build, change a handler, rebuild, restart; an old run uses the old handler, a new run the new one, and `fast flows upgrade` moves the old one.
- CLI (`packages/cli/tests/`): `fast dev` and `fast start` find `flows/`, start the runner only when flows exist, refuse to start on an unmapped removed state, and fire a due timer after a restart.
- The case studies (order, seller) as unit tests through `testFlow`, including the late payment after cancel and the stale identity result.

## Migration

- New docs page `docs/server/flows.mdx` (five sections, engine and server API; PRD-150 adds the page part).
- `PRODUCT.md`: a Flows section.
- `prds/ROADMAP-launch.md`: started 2026-10-25 ahead of Q9's post-beta slot, on the user's word.
- No app changes; the blog starter's login becomes a flow in PRD-150.

## Out of scope

- Everything in the browser (PRD-150): `use()`, cookies, the HTTP endpoint, forms, links, live updates, `urls`, `screen`.
- Studio and `fast flows` (PRD-151).
- Parallel states, waiting on child flows, Postgres, serverless.

## Review log

| Comment | Decision | Where |
|---|---|---|
| U12 unclear | Three link kinds, never sign in the starting device from another, GET never applies | 03, PRD-150 |
| U10 perf, memory or Redis? | Database is the truth; memory wakes the runner; Redis only for fan-out | 04 Speed |
| Normal OTP still works? | Yes; links are optional | 03 |
| `run` property unclear | Renamed to `per` | 02, 04, 05 |
| Default `state`, slow internet | Real state on first render; resend with the same id | 02, 03 U16 to U18, PRD-150 |
| Static pages | PPR hole recommended; BYPASS otherwise | 02, PRD-150 |
| Other API shapes | A, plus B's `urls` and `screen` as PRD-150 opt-ins | API options page |
| Why `effect` | Atomic with the step, survives crashes, retried, keyed; handler runs outside the transaction | 04, this file FR3 |
| Run id | Opaque `run_` id usable anywhere a key is | Decisions, FR2, FR5 |
| Take pinning from Vercel | Runs pinned to their bundled version, kept in the database; `upgrade` moves them on purpose; `pin: false` off switch | Decisions, FR6, 04 |
