# PRD-150 task 3, part 1: live updates and isPending

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`, branch `feat/prd-150`. Read `prd.md` (FR2, FR5, Decisions "Live updates"), `review-decisions.md`, and `prds/prd-149-flows/02-developer-experience.md` slow-network table.

Not in this part: forms without JavaScript (FR4), waiting on a user question. Do not build it.

## isPending (user decision, 2026-10-27)

- `run.isPending(event)`: true while a send of that event is in flight (including resends), false after its answer, 409, error or going offline.
- `run.pending` stays a boolean, unchanged.
- Reactive per event: a node reading `isPending("verify")` does not update when only `resend` changes. Typed: accepts only `from: "page"` event names.

## Live updates (FR5)

- Every applied event, timer or server-side transition of a run pushes `{ rev, state, view, cooldowns, timers, now }` to every open page of that run over Fast's existing SSE channel (`packages/core/src/sse.ts`; find how the CLI serves it). No `errors` in pushes: errors belong to the sender's answer.
- The client applies a push only when its `rev` is newer than the handle's; older or equal pushes are ignored. On reconnect, fetch the current `rev` and state.
- Subscribing must be authorized exactly like an event: visitor runs by the cookie, `per: "user"` by the session, keyed runs by key plus `access()`. Unknown or refused: same answer as the endpoint's 404. A run id alone grants nothing; visitor run ids never appear in URLs or payloads (decision 9a).
- One process: in-memory fan-out. Several processes: `@fast/cache` pub/sub when Redis is configured. Test the Redis path only if the repo already has a Redis test setup; otherwise unit-test the adapter seam and say so.
- No flows used on a page: no subscription, no client code (off switch).
- Target: a push reaches another open tab in under 1 s.

## Tests (first, see them fail)

- Unit: isPending per event and reactivity; rev ordering (older push ignored, reconnect catches up); subscription auth for visitor, user, keyed; fan-out to two subscribers; no subscription without `use()`.
- e2e (U4): two tabs on the fixture app flow page; acting in one updates the other within 1 s; a stale tab acting gets the current step (409 path) without a reload.

## Done

- `bun run check` (git add new files first), `bun run test` (only the 2 known bench failures), full `CI=1 bun run test:e2e`.
- One commit: `feat: flow pages update live over SSE, isPending per event (PRD-150 task 3)` with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `--no-verify` only if the 2 bench tests are the sole hook failures.
- Do not edit `prds/`. Do not push. Use `HUSKY=0 bun install` if needed; any pkill must match only this worktree path.
- Report: what you built, decisions you made (each with a reason), test counts, anything left out.
