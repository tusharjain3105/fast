# PRD-149 decisions taken overnight, for your review

You said on 2026-10-26: "Get me done this completely with recommended choice (maintain a review file for later changes)". Every choice below was the recommended one, taken without a fresh answer from you. Each row says what changing it later would cost.

| # | Decision | Taken | Other options | Cost to change later |
|---|---|---|---|---|
| D1 | How effects survive a restart | a) Named once on the flow, `effects: { sendCode: (args, { key, run, attempt }) => ... }`, queued with `effect("sendCode", { accountId })`. Args must be JSON and are saved in the effect row | b) inline `effect(name, fn)` with replay after a crash; c) both, inline only safe while the process is up | Low for c (add the inline form back as an in-memory extra); high for b (replay model) |
| D2 | Idle runs | a) End as `expired`; the next visit starts fresh | b) resumable | Low: a flag on `idle` |
| D3 | Starting a `per: "user"` flow from server code | a) The flow names `userKey: "userId"`, so `start({ userId })` works; without it the key is passed explicitly | b) always pass the key | None: b still works |
| D4 | Effect-only timers (`after: { "48h": { effect: "escalate" } }`) | The effect is called with the run's data at fire time | Fixed args in the timer entry | Low |
| D5 | T2 defaults | `fail()` counts as applied; refused or ignored events save nothing; developer errors (`FLOW_DATA`, `FLOW_HANDLER`) throw | `fail` as not applied; record refused events | Low |

## Decisions made during the build

Implementers' smaller calls land here as they come up (task, decision, why).

| Task | Decision | Why |
|---|---|---|
| T3 | `effect()` is typed from `effects`: names are its keys, args each function's first parameter. Timer names in `after: { "x": { effect } }` are typed `string` and checked when the flow is defined | Naming the effects inside `after` makes TypeScript fix their inference early, which leaves every effect's `{ key, run, attempt }` untyped. The definition-time check catches a wrong name before anything runs |
| T3 | Effect args are deep-copied at queue time; `undefined` args are stored as SQL NULL and passed back as `undefined`; an `undefined` object field is dropped, as JSON does. Dates, Maps, functions, NaN, BigInt and cycles throw `FLOW_EFFECT` naming the field | A restart must call the effect with exactly what the step saved |
| T3 | A fired timer is a step: event name `$timer`, event id `timer:<timerId>`, sender `timer`. Caller event ids starting with `timer:` are now refused like `$` ones | Dedupe (G1) covers a double fire, and a caller cannot pre-empt a timer by reusing its id |
| T3 | Timer steps keep the run's `idle_at` where the last event set it | A timer is not a visit; an untouched run should still expire on time |
| T3 | An effect-only timer bumps `rev`, records its `$timer` event and queues the effect at that rev; its row stays with `fired_at` set until the state is left | Gives the effect a unique key `run:<id>:<rev>:<name>` and a history entry, and the row cannot fire twice |
| T3 | Retry limits are module constants (`EFFECT_RETRY_FIRST_MS` 1 s, `EFFECT_RETRY_MAX_MS` 1 h, `EFFECT_GIVE_UP_MS` 24 h), not a flow option. An effect is `failed` once its next try would land more than 24 h after it was queued (new `created_at` column) | The PRD docs specify no per-flow option. Adding `effectRetry` later is additive |
| T3 | An effect whose run is gone or whose name the flow no longer declares counts as a failed try (backoff, then `failed`) | It surfaces in `last_error` instead of vanishing, and a later deploy that restores the name can still run it |
| T3 | The runner claims only timer and effect rows of flows this process defines | A process that does not know a flow would otherwise lease its rows and stall them |
| T3 | A timer whose step throws keeps its lease, so it is retried when the 30 s lease lapses; a rev conflict releases it at once | No hot loop on a broken flow, quick retry on a race |
| T3 | One in-process `setTimeout` set to the earlier of the next due row and the 5 s poll. A commit that queued effects wakes it at once; any other commit recomputes it from the database | One timer covers both the wake-up and the safety net |
| T3 | `stop()` waits for the tick in progress (running effects finish), releases the leases of rows it had not reached, then returns. The CLI waits up to 5 s on SIGINT or SIGTERM, then exits 130 or 143 | Work already started is not run twice; work not started moves to another process at once |
| T3 | Off switch: `flows: false` in fast.config.ts (key `flows`, boolean, default true). Task 4 may widen it to an object for `flows: { pin: false }` | Follows the `studio` key's pattern; a boolean now keeps the validator strict |
| T3 | `fast dev` and `fast start` start the runner before the server listens, and install its engine as the default, so a route's `flow.start()` wakes it. Discovery reads `flows/` at any depth for `.flow.ts`, `.flow.tsx`, `.flow.js`, `.flow.jsx`, skipping `node_modules`, `.git`, `.fast`, `dist` | Requests and the runner share one engine; no request can commit through an engine the runner does not hear |
| T3 | `fast dev` does not re-import flow files on edit yet; a restart picks up changes | Dev re-import belongs with task 4's "fast dev never pins" rule |
| T3 | Runner option is `now` (as on the engine), not `clock`; the runner creates its own engine (`runner.engine`) wired to wake it | Matches the existing engine option names |
| T3 review | Retry limits are fixed constants in v1: 1 s first wait, doubling, 1 h cap, give up 24 h after the first try. They apply to effects and to timers whose step throws. No per-flow option | Nothing in the PRD asks for one; adding it later is additive |
| T3 review | The runner starts timers and effects detached from the tick and tracks them; a tick returns once it has claimed, `start()` never waits on an effect, `settle()` waits for started work and `stop()` drains it. Timer steps are detached too | A hung effect or `enter` hook can no longer stall the runner or hold up `fast dev` / `fast start` before the server listens |
| T3 review | A running effect renews its lease every `leaseMs / 3` (option `renewMs`); a failed renewal or a finish after the lease was lost is reported through `onError` and not written | An effect over 30 s is not run again by another runner while this one is still on it |
| T3 review | A try is counted when claimed, and the claim's lease lasts at least that try's retry wait. A row first tried more than 24 h ago is failed at its next claim. Give-up is measured from the first try (`first_attempt_at`), not from queueing | A process that dies during every try still backs off and ends `failed`; an effect or timer due during a long outage still gets its full 24 h of tries |
| T3 review | A timer whose step throws keeps `attempts`, `first_attempt_at`, `last_error` and, when given up, `failed_at` on its row; the backoff wait is held in `lease_until` | Visible like a failed effect, without a second "next try" column |
| T3 review | `nextDueAt` runs five small queries, each ordered along one partial index (unleased due time, lease end, idle time) and stopping at the first row of a known flow; commits and finished work ask for it once per microtask | Uses the indexes instead of scanning; a burst of commits costs one query |
| T3 review | The same effect queued more than once in one step: the first key stays `run:<id>:<rev>:<name>`, later ones get `:2`, `:3` | A provider deduping on the key must not drop the second send |
