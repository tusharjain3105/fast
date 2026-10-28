# Review: PRD-150 task 3 part 1 (commit 71025a6)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`. Review `git show 71025a6` against `t3-live-brief.md`, `prd.md` FR2/FR5 and `review-decisions.md` (9a: visitor run ids never in URLs or payloads; 10a).

Check hardest:
- Subscription auth: can a stream reach a run it should not (visitor id via `?run=`, keyed run without `access()`, per-user signed out, a run whose access is revoked mid-stream)? Same 404 for every refusal?
- Leaks: does any push carry `errors`, `data`, or a visitor run id? Does `moved` or `idle` leak anything?
- Ordering by `[started, rev]`: stale pushes, a restart after a final state, answers older than a push.
- `isPending(event)`: per-event reactivity, cleared on every exit path (answer, 409, 4xx, offline), true again on `retry()`.
- Resource leaks: streams, heartbeats, pubsub subscriptions closed on disconnect; reconnect backoff bounded; no stream when a page has no `use()`.
- `flows.pubsub`: only `{flow, runId, key}` crosses the channel; bad config refused at startup.
- Tests assert behaviour and would fail without the feature.

Do not edit any file. Run the relevant unit tests yourself. Report findings ranked by severity, each with file:line, a concrete failure scenario, and a suggested fix. Say plainly if nothing blocks.
