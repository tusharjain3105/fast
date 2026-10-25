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
