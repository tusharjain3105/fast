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
fast_flow_effects  id, run_id, step, name, key, status, attempts, next_at, lease_until, last_error
```

`rev` is incremented on every step and used as an optimistic lock: `update ... where id = ? and rev = ?`.

## One event, step by step

```text
browser                         server (one transaction)                                    after commit
-------                         ------------------------                                    ------------
send("verify", {code}, id=e9) -> event e9 already in fast_flow_events?  yes -> return stored result
                                 load run, check `verify` allowed in `otp`, validate input (PRD-145)
                                 run handle() -> to("done") | fail(...)
                                 write: state, data, rev+1, event e9 + result,
                                        cancel timers of `otp`, add timers of `done`,
                                        queue effects from `done.enter`
                                 commit (rev check; on conflict reload and retry the handler once)
                              <- { state: "done", view, errors }                             runner picks up queued effects
                                 push the new state to the run's other open pages
```

- **The event id** is created in the browser when the user acts: one per submit. With JavaScript off it is a hidden field rendered into the form, so a resubmitted form carries the same id.
- **Handlers and outside calls.** Handlers may read from outside services (look up an account, check a password). They should not cause outside effects; that is what `effect()` is for. Dev mode warns when a handler calls `fetch` with a non-GET method or a known mail or payment SDK.
- **`enter` hooks** run inside the same transaction as the step that enters the state. The effects they declare are only queued there.

## The runner

- It runs inside `fast dev` and `fast start`; there is no separate worker to deploy.
- It polls due timers and queued effects every second, and on start. It claims each row with a lease (`lease_until = now + 30s`), so several server processes can share one database without running the same timer twice. Postgres uses `FOR UPDATE SKIP LOCKED`. SQLite has a single writer, so the lease alone is enough.
- A timer firing is an internal event, with event id `timer:<id>`, so G1 covers it.
- An effect is retried with exponential backoff: 1 s, doubling, up to 1 h between tries, for 24 h by default. After that it moves to `failed`, shows in Studio and `fast flows`, and can be retried by hand. A failing effect never blocks the run.
- On shutdown, leases are released so another process can pick the work up at once.
- The runner does not exist when no flow is defined.

## Which run a page sees

| `run:` | Run key | Where the id lives |
|---|---|---|
| `"visitor"` | A random id per browser and flow | HttpOnly, SameSite=Lax cookie `fast-flow-<name>` |
| `"user"` | The signed-in user's id | Nothing in the browser. Requires a session |
| function | Whatever it returns (an order id, a tenant id) | Up to the app |

The run id is never in the URL by default, so it does not leak through referrers, logs or shared links. A link from an email carries a short-lived signed token for one event on one run, not the run id.

## Security

- Every event goes through CSRF (PRD-78), its input schema (PRD-145) and its rate limit (PRD-146).
- A client can only send events the current state lists. The state machine is the authorization for step order.
- `data` never leaves the server. `view()` is the only projection the browser gets, and it is checked by a response schema in dev.
- Secrets in event input (`password`, `code`) are masked in the event log. Schema fields can be marked `.meta({ secret: true })`, and fields named `password`, `code`, `otp` or `token` are masked by default.
- Event history is kept for 30 days after a run ends, configurable, then deleted.

## Changing a flow after deploy

- Each run records a version: a hash of the flow's states, events and timers. Handler bodies are not part of it.
- **Adding** states or events is safe.
- **Removing or renaming** a state that live runs occupy fails `fast build`, listing the counts, unless the flow declares `migrate: { oldState: "newState" }`. The build reads live counts only when `fast build --check-flows` is given database access. Otherwise it warns, and `fast start` refuses to start with the list.
- **Changing `data`'s schema** works like any migration: new fields need defaults, and removed fields are ignored.

## What this costs

- Per event: one transaction with about four writes. On SQLite this takes well under 1 ms; on Postgres, one round trip.
- At rest: a poll per second while flows exist, one indexed query.
- Bundle: the client handle is planned at under 2 KB gzip. The definition stays on the server.

## Not in the first version

- Flows that call other flows and wait for their result (sub-flows). `start()` and `send()` between flows cover login and onboarding.
- Parallel states.
- Serverless deployment, where no process stays alive to run timers. Fast runs its own server (PRD-68), so this is out of scope until a deploy target needs it.
- Moving runs to a different database or region.
