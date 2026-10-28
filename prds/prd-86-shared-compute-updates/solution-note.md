# PRD-86 solution note

Done: merged as `59054dc` (commits `9898a79` to `2096c81`).

## What shipped

- Each compute subscriber is a `{ cb, last, active }` record; a flush notifies a
  subscriber only when the current value differs from the one it last received
  (`Object.is`). An early reader during a flush can no longer swallow a pending
  notification. A `Map` from callback to record keeps "the same callback
  subscribed twice registers once"; the flush loop does no lookups.
- `forEachSnapshot` stays Set-only and allocation-free; the stale check runs once
  per flush (a subscriber's write finishes this compute's nested flush before it
  returns, inside `batch()` too).

## Decided

- A callback re-added during a flush counts as already having the current value
  and is not re-notified for that flush.

## What running it found

- Speed against the base, microseconds per write (median of 5 interleaved
  rounds): 1 subscriber 1.12x, 100 1.05x, 10k 1.12x, a 1000-node chain 1.01x,
  a chain with a subscriber on every node 0.93x. The first version was 6x slower
  at 10k because a shared iteration helper had become polymorphic.
- A reviewer's timing loop left running in the background contaminated a
  benchmark for half an hour; the PM skill now forbids stray processes.
- Older leak found in review: re-running effects pile up in subscriber sets
  (PRD-91).
- A getter that throws mid-flush now leaves later subscribers on the last good
  value instead of throwing out to the original writer.
