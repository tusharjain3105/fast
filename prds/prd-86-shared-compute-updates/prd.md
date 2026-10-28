# PRD - PRD-86: A compute shown in two places updates in both

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** nothing
**Approved:** 2026-10-11

## Overview

A compute read in two places can stop updating in one of them. Found by the
PRD-84 review; it fails the same way before and after PRD-84.

```ts
const s = state(1);
const open = compute(() => s.value > 1);
const label = compute(() => "n=" + s.value);
h("div", null,
  Show({ when: open, children: () => h("i", null, label) }),
  h("b", null, label),
);
s.value = 2; // <b> stays "n=1"; <i> appears with "n=2"
```

The mechanism the review isolated: while subscriber notifications are flushing,
a subscriber that reads another compute (`.value`, `peek()`, or `subscribe()`'s
forced evaluation) re-evaluates it and clears its stale flag before that
compute's own notification has run. When the notification runs, the compute
sees no change and its own subscribers (here the `<b>` text) never get the new
value. Here `open` flips first, `Show` mounts its branch, the branch reads
`label`, and `label`'s pending notification to `<b>` is lost.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | A compute that recomputes during a flush, while a notification for it is pending, still delivers its new value to its subscribers. The implementer proposes the mechanism (for example comparing against the last delivered value, not the last computed one); the reviewer judges | Forbid reads during a flush (breaks Show, For and every branch that mounts) |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1 No lost update.** Every subscriber of a compute receives the compute's
latest value after a write, however many other subscribers read that compute
first during the same flush.

**FR2 No extra updates.** A subscriber is notified at most once per flush for a
given compute, and not at all when the value did not change (`Object.is`).
`batch()` deduplication and the stable `notify` reference rules hold.

## Testing

- Core unit tests: the repro above; the same with `peek()` and with
  `subscribe()` as the early reader; a chain of three computes; inside
  `batch()`; notification count per subscriber.
- Core and CLI suites, every e2e config.

## Out of scope

- The SSR `peek()` caching itself (PRD-84, shipped as decided 2026-10-11).
