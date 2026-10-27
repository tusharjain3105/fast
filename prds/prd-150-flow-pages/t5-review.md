# Review: PRD-150 task 5 (commit d0bbbd6)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`. Review `git show d0bbbd6` against `t5-brief.md`, `prd.md`, `review-decisions.md`.

Check hardest:
- Starter auth security: account enumeration (does identify reveal whether an email exists beyond what the starter intends? The flow sends unknown emails to `create`, which itself reveals existence: note it, judge if the docs say so); password hashing; lockout bypass (per-browser counting: how trivial, is it documented); OTP code derivation (random value plus session secret: strength, single use, expiry, brute force); new-device approve-No: lock plus `sessionsValidAfter` really rejects older sessions everywhere `session.get()` is used, including `me` and drafts routes; locked account unlock via code only.
- Mail transports: `outbox` must never be the default in production; `.fast/outbox` not served; `none` disables the right paths; no secrets or codes logged in production.
- Migration 0003 up and down; seeds.
- Framework fixes: boolean attributes (`disabled="false"`) in core `h.ts` and the compiler static fold: correct for all boolean attributes, no regression for `aria-*` or `data-*` where "false" is a real value; `run.errors` type change.
- landing-v2 PAGE_JS re-measure: is the growth explained by this branch (flow client code leaking into a page with no flows would violate the off switch)? Check that a page without `use()` ships no flow client code.
- create-fast template copies the new starter correctly.
- e2e quality: U1 to U18 mapping claims; tests would fail without the feature; no sleeps-as-sync.

Do not edit any file. Run relevant unit tests yourself. Report findings by severity with file:line, concrete scenario and fix. Say plainly if nothing blocks.
