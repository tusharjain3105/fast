# 05. Approaches, recommendation, questions

## Approach A: a state machine only

Explicit `states` / `on` / `after`, as in 02, and nothing else.

- **Gives:** the clearest mental model, a graph Studio can draw exactly, step-order checks by construction, and easy versioning (compare state names).
- **Costs:** a linear schedule ("email, wait 1h, email, wait 3d, email") takes five states to write.
- **Rules out:** nothing.

## Approach B: durable functions (replayed imperative code)

```ts
export const onboarding = workflow(async ({ userId }) => {
  await step("welcome", () => mail.welcome(userId));
  await sleep("1h");
  await step("nudge", () => mail.nudge(userId));
  const finished = await waitFor("finished", { timeout: "3d" });
  if (!finished) await step("follow-up", () => mail.followUp(userId));
});
```

- **Gives:** the shortest code for linear schedules, and it reads like a script.
- **Costs:**
  - The function is replayed from its log after every wait, so code outside `step()` runs many times. `Date.now()`, random values and plain reads must be wrapped or they break replay.
  - Changing the code while runs are mid-flight can derail the replay.
  - A login UI does not fit naturally: "which screen is this user on?" has no direct answer, because the state is a position inside a function.
  - This is the model the user found confusing.
- **Rules out:** a simple Studio graph, since the steps are only known by running the code, and a typed `run.state` for the page.

## Approach C: the state machine, plus a linear shorthand (recommended)

A as the core, with `flow.steps([...])` compiling a linear list of effects and waits into the same states (02 shows both forms).

- **Gives:** A's model, graph and types; B's brevity for schedules. There is one engine and one data model, with no replay and no determinism rules.
- **Costs:** two ways to write a flow, so the docs must say when to use each: the shorthand for schedules and pipelines, states for anything a person clicks through.
- **Rules out:** branching inside the shorthand. Once a flow branches, write states.

**Recommendation: C.** The page needs to know which state a run is in, and B cannot answer that. A alone is verbose for the follow-up emails that motivated this.

## Why this can be a Fast USP

| Fast already has | Which makes flows better than elsewhere |
|---|---|
| SSR on the same server as the data | A refresh renders the current step directly, with no client fetch and no spinner |
| Fine-grained reactivity | `run.state`, `run.errors` and `run.cooldown()` are signals; only the changed step re-renders |
| Typed routes, `rpc()`, `searchParam()` | Events are typed per state, end to end, with no codegen step |
| PRD-145 schemas, PRD-146 rate limits, PRD-78 CSRF | Every event is validated, limited and protected without extra code |
| PRD-49 forms without JavaScript | Every step works with JavaScript off |
| Studio | A live graph of every flow and its runs, a per-run timeline, and retry buttons |
| Its own long-running server | Timers and effects run in-process, so there is no queue, worker or cron to deploy |

## Questions

Answer in one batch. My pick is marked on each.

**Q1. Name.** It is what developers type and what the marketing page says.
- a) `flow()` *(pick: short, reads well in "the login flow")*
- b) `journey()`
- c) `machine()`
- d) `workflow()`, which collides with Vercel's term and their replay model

**Q2. Approach.**
- a) C: states, plus the linear shorthand *(pick)*
- b) A: states only
- c) B: replayed functions

**Q3. Storage.**
- a) The app's database: SQLite by default, Postgres through `Bun.sql`, with a `.fast/flows.db` file when the app has no database *(pick)*
- b) Always a separate `.fast/flows.db`
- c) Redis through `@fast/cache`

**Q4. Effects guarantee.**
- a) At least once, with a stable key handed to the provider, and the docs say so plainly *(pick)*
- b) Promise exactly once and route all email and SMS through a Fast integration that guarantees it. This is a much bigger scope.

**Q5. First version scope.**
- a) Engine, `flow()` and `flow.steps()`, the page handle with SSR, the forms path, `testFlow`, and the CLI. The Studio graph and timeline come in a second PRD. *(pick)*
- b) All of the above plus Studio in one PRD.
- c) Server-only first (timers, effects, `send`), with the page handle later.

**Q6. Live updates to other tabs and devices.**
- a) On by default over the existing SSE channel, only while a page for that run is open *(pick)*
- b) Opt-in per flow
- c) Not in v1

**Q7. A deploy that removes a state with live runs.**
- a) `fast start` refuses to start and lists the runs until a `migrate` entry exists. `fast build --check-flows` catches it earlier when given database access. *(pick)*
- b) Warn, and send those runs to the flow's `initial` state
- c) Keep the old definition running for old runs. That means keeping old code, which is complex.

**Q8. Proof app.**
- a) Rebuild the blog starter's login as a flow, with OTP and a new-device email, plus onboarding emails sent through a dev mail catcher shown in Studio *(pick)*
- b) A separate demo app
- c) Docs examples only

**Q9. Where it sits in the roadmap.**
- a) After PRD-145, PRD-146 and PRD-49, since it builds on all three, as the first post-beta headline feature *(pick)*
- b) Before the beta, as the launch USP. That delays the beta by the size of this work, roughly 3 PRDs.

## Changes found by the case studies (Proposed, folded into the draft)

The order and seller-verification case studies stress the design harder than login. They found these gaps. Each is my recommended answer, applied to the draft for review, not yet approved.

| # | Gap the case study hit | Proposed answer | Where |
|---|---|---|---|
| C1 | A browser could send `paid` | Events are server-only unless marked `from: "page"`, per event or for the whole flow | 02 rules, 04 Security |
| C2 | Anyone with an order URL could open its run | A function-keyed run opens from a page only through `access({ data, session })`; no `access`, no page | 04 Which run a page sees |
| C3 | Webhooks retry with their own ids, and arrive late | `send(key, event, input, { eventId })`; a server `send` returns `{ applied, state, reason }` instead of throwing on a stale event | case studies |
| C4 | Reserving stock must commit with the step | `handle({ db })` is the step's own transaction when flows use the app database | case studies |
| C5 | A payment can succeed after the order was cancelled by its timer | `external: ["paid", ...]`: each listed event must be handled or `ignore`d in every state, checked at type-check and dev start | case studies |
| C6 | A reviewer SLA needs a reminder without changing state | `after: { "48h": { effect: "escalate" } }` | case studies |
| C7 | Reviewers need a queue | `flow.list({ state, order, limit })`, indexed on flow and state | case studies |
| C8 | A privacy request arrives mid-flow | `flow.erase(key)` deletes data and event inputs and keeps a stub; retention per flow | case studies |
| C9 | Identity and bank checks could run in parallel | Not in v1: two child flows that `send` to the parent; a `join` helper later | 04 Not in v1 |
| C10 | Email links opened on another device (U12) | `link(event, { expires, otherDevice: "continue-here" \| "code" \| "approve" })`, single-use, GET never applies it | 03 U12 in detail |

Two smaller details the case studies also use: an effect receives its idempotency key as an argument (`effect("refund", (key) => ...)`), and a handler can return `ignore()` to drop an event without an error.

## Decided in review

- The option that says which run a request belongs to is `per:` (`per: "visitor"`, `per: "user"`, `per: ({ orderId }) => orderId`). `run` means only the run itself, as in `const run = login.use()`.
- **Q7 changed:** runs are pinned to the flow code they started with (taken from Vercel Workflow), stored in the database; `migrate` and `fast flows upgrade` move runs on purpose. Details in 04.
