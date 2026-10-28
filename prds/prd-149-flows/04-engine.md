# 04. The engine: how "once" and "survives a restart" are guaranteed

## Guarantees, stated precisely

| Guarantee | Meaning |
|---|---|
| G1 Events apply once | An event with a given id changes a run at most once. A retry gets the first attempt's result back |
| G2 Steps are atomic | A state change, its data patch, the event record, the timers it starts and cancels, and the effects it queues are saved together or not at all |
| G3 Order | Events on one run are applied one at a time, in arrival order. A stale event (sent from a state the run has left) is refused with the current state, not applied |
| G4 Effects run at least once, keyed for once | An effect runs after its step is saved and is retried with backoff until it succeeds or gives up. It receives a stable key (`run:step:effect`), so a provider that honours idempotency keys (most email, SMS and payment APIs) delivers once |
| G5 Timers fire | A timer fires at or after its due time, including when the server was down at that time (it fires on the next start). Leaving the state cancels it |
| G6 No memory state | Nothing about a run lives only in process memory. Kill the process at any line and the run continues correctly on the next start |

G4 is honest about the one hard limit: a side effect outside the database cannot be made exactly-once by Fast alone. The key is what lets the provider de-duplicate. The docs state this plainly.

## Data model

Four tables in the app's database, created by `fast db` migrations the first time a flow is defined:

```text
fast_flow_runs     id, flow, version, run_key, state, data (json), rev, idle_at, created_at, updated_at, ended_at
                   unique (flow, run_key) where ended_at is null
fast_flow_events   run_id, event_id, name, input (json, secrets masked), result (json), at
                   primary key (run_id, event_id)
fast_flow_timers   id, run_id, state_entry, due_at, target, lease_until, fired_at
fast_flow_effects  id, run_id, step, name, args (json), key, status, attempts, next_at, lease_until, last_error
fast_flow_versions flow, version, code, created_at, retired_at
fast_flow_links    token_hash, run_id, event, other_device, expires_at, used_at
```

`rev` is incremented on every step and used as an optimistic lock: `update ... where id = ? and rev = ?`.

## One event, step by step

```text
browser                         server                                                      after commit
-------                         ------                                                      ------------
send("verify", {code}, id=e9) -> event e9 already in fast_flow_events?  yes -> return stored result
                                 load run (rev 7), check `verify` allowed in `otp`, validate input
                                 run handle() -> to("done") | fail(...)    (outside the transaction)
                                 run enter() of the target state
                                 one transaction, only if rev is still 7:
                                 write: state, data, rev+1, event e9 + result, db.write callbacks,
                                        cancel timers of `otp`, add timers of `done`,
                                        queue effects from `done.enter`
                                 commit (on a rev conflict: reload, run the handler once more)
                              <- { state: "done", view, errors }                             runner picks up queued effects
                                 push the new state to the run's other open pages
```

- **The event id** is created in the browser when the user acts: one per submit. With JavaScript off it is a hidden field rendered into the form, so a resubmitted form carries the same id.
- **Handlers and outside calls.** Handlers may read from outside services (look up an account, check a password). They should not cause outside effects; that is what `effect()` is for. Dev mode warns when a handler calls `fetch` with a non-GET method or a known mail or payment SDK.
- **The handler runs outside the transaction**, so a slow lookup never holds SQLite's single writer. That is also why outside calls must be effects: a conflict runs the handler again.
- **App writes that must commit with the step** use `db.write((tx) => ...)`: a synchronous function run inside the commit, because `bun:sqlite` transactions cannot await.
- **`enter` hooks** run after the handler, also outside the transaction; the effects, timers and writes they declare commit with the step.

## The runner

- It runs inside `fast dev` and `fast start`; there is no separate worker to deploy.
- It polls due timers and queued effects every 5 s when idle and on start, and wakes early for the next due row (see Speed). It claims each row with a lease (`lease_until = now + 30s`), so several server processes can share one database without running the same timer twice. Postgres uses `FOR UPDATE SKIP LOCKED`. SQLite has a single writer, so the lease alone is enough.
- A timer firing is an internal event, with event id `timer:<id>`, so G1 covers it.
- **Effects survive a restart.** The function lives on the flow (`effects: { name: fn }`), and the row stores only its name and JSON args. After a crash the runner loads the run's pinned flow version, looks up the function by name and calls it with the saved args. Nothing is replayed.
- An effect is retried with exponential backoff: 1 s, doubling, up to 1 h between tries, for 24 h by default. After that it moves to `failed`, shows in Studio and `fast flows`, and can be retried by hand. A failing effect never blocks the run.
- On shutdown, leases are released so another process can pick the work up at once.
- The runner does not exist when no flow is defined.

## Which run a page sees

| `per:` | Run key | Where the id lives |
|---|---|---|
| `"visitor"` | A random id per browser and flow | HttpOnly, SameSite=Lax cookie `fast-flow-<name>` |
| `"user"` | The signed-in user's id | Nothing in the browser. Requires a session |
| function | Whatever it returns (an order id, a tenant id) | Up to the app |

The run id is never in the URL by default, so it does not leak through referrers, logs or shared links. A link from an email carries a random single-use token for one event on one run, not the run id (U12 in 03 has the rules for links opened on another device).

A run keyed by a function (an order id) can be opened by a page only when the flow defines `access({ data, session })` and it returns true. Without it, the run is reachable from the server only.

## Security

- Every event goes through CSRF (PRD-78), its input schema (PRD-145) and its rate limit (PRD-146).
- A client can only send events the current state lists. The state machine is the authorization for step order.
- An event is server-only unless it, or the flow, says `from: "page"`. A payment webhook's `paid` can never be sent from a browser.
- `data` never leaves the server. `view()` is the only projection the browser gets, and it is checked by a response schema in dev.
- Secrets in event input (`password`, `code`) are masked in the event log. Schema fields can be marked `.meta({ secret: true })`, and fields named `password`, `code`, `otp` or `token` are masked by default.
- Event history is kept for 30 days after a run ends, configurable, then deleted.

## Changing a flow after deploy: runs are pinned

A run finishes on the flow code it started with, as Vercel Workflow does. A seller who started verification three weeks ago is not moved onto today's rules halfway through.

- **What a version is.** At `fast build`, and at `fast start` for unbuilt apps, each flow file is bundled with what it imports into one self-contained module. The hash of that bundle is the version. Bun built-ins and native modules stay external.
- **Where old versions live.** In the database, table `fast_flow_versions (flow, version, code, created_at, retired_at)`, written the first time a server starts with that version. A new machine or a fresh container can therefore still run a three-week-old run: nothing depends on old build folders.
- **Which code runs.** New runs use the latest version. Events, timers and effects for an existing run load its pinned version (loaded once per process, cached). A version is retired when no live run uses it, and its code is deleted after `retain`.
- **Moving runs forward on purpose.** A bug in a pinned version should not wait three weeks. `fast flows upgrade <flow> [--from <version>] [--map old:new]` moves live runs to the latest version as a recorded event; `migrate: { oldState: "newState" }` in the flow is the same map kept in code and applied by that command. Studio offers the same action (PRD-151).
- **Pages always run the latest code.** A page renders a pinned run with today's components, so it must still know the run's state. A deploy whose latest definition lacks a state that live page-facing runs (any event `from: "page"`) occupy fails to start until `migrate` maps it, as before. Server-only states (a review queue, a schedule) have no such limit.
- **Development.** `fast dev` does not pin: every edit applies to existing runs at once, and an occupied state that disappears prints a warning naming the runs and moves them to `initial`.
- **Off switch.** `pin: false` on a flow, or `flows: { pin: false }` in config, runs every run on the latest code with the `migrate` rules above.
- **Data schema.** A pinned run keeps its `data` shape; upgrading it checks the data against the new schema and refuses runs that do not fit, listing them.
- **Limits, stated plainly.** Old code still talks to today's database tables and today's outside services. Pinning protects the flow's logic, not a table the app has since dropped.

## Speed: the database is the truth, memory only gives hints

Measured on this machine (bun:sqlite, WAL, `synchronous=NORMAL`, file on disk, 20,000 runs, load average about 12), with the exact writes from the diagram above:

| Operation | Time |
|---|---|
| One full step: duplicate check, load, update with `rev`, event row, cancel timers, add timer, queue effect | 0.08 ms |
| The same event again (double click, retry): answered from the event row | 0.003 ms |
| Load a run to server-render the page | 0.003 ms |
| The runner's due-timer query | 0.003 ms |

- One SQLite writer handles about 12,000 steps a second. A login is three or four steps, so 100 sign-ins a second uses about 3% of it.
- Postgres was not measured here: one round trip per step, about 0.5 to 2 ms in the same region, with steps on different runs running in parallel.
- A login already reads the account and writes a session, so a flow adds about one small transaction per click.
- Contention is per run (one person's clicks), never across runs.

**Why not Redis as the store.** Its default persistence writes to disk once a second, so a crash loses the last second of steps, and a lost step is a lost "paid" or a second OTP. It cannot share a transaction with the app's own tables (see `handle({ db })` in the case studies), and it is one more service to run. G6 would become "usually".

**Where memory and Redis do help:**

- **Wake-ups.** The runner keeps an in-process timer for the next due row, so a `"10s"` timer fires on time without fast polling. The database poll (every 5 s when idle) is the safety net after a crash.
- **Live updates.** One process pushes in memory. Several processes use `@fast/cache` Redis pub/sub when it is configured, otherwise the poll.
- **No read cache in v1.** Reads take 3 microseconds; a cache would only add stale reads across processes.
- **Large schedules.** A million onboarding runs are a million timer rows on a partial index of `due_at`; the runner claims them 100 at a time.
- **Durability setting.** `synchronous=NORMAL` survives a process crash. A power cut can drop the last commits; `flows: { durability: "full" }` trades speed for that.

## What this costs

- Per event: one transaction with about four writes. On SQLite this takes well under 1 ms; on Postgres, one round trip.
- At rest: one indexed query every 5 s while flows exist, plus an in-process timer for the next due row.
- Bundle: the client handle is planned at under 2 KB gzip. The definition stays on the server.

## Not in the first version

- Flows that call other flows and wait for their result (sub-flows). `start()` and `send()` between flows cover login and onboarding.
- Parallel states.
- Serverless deployment, where no process stays alive to run timers. Fast runs its own server (PRD-68), so this is out of scope until a deploy target needs it.
- Moving runs to a different database or region.
