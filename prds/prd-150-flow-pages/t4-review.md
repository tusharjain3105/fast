# Review: PRD-150 task 4 (commit 31c73a4)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`. Review `git show 31c73a4` against `t4-brief.md`, `prd.md` FR6/FR7 and the Review log rows dated 2026-10-27 (12a, 13a, 14b to 21a), and `review-decisions.md` (9a).

Check hardest (security first):
- Link tokens: entropy, hashing, single use under concurrent clicks, expiry, nothing identifying in the URL, timing-safe lookup, deletion on erase/retention.
- GET never applies anything; POST checks CSRF; a mail scanner following every link and form cannot apply or use up a link.
- continue-here: the click must never sign in or advance the STARTING device; the `<runId>.<secret>` cookie: can someone holding only a run id (or the old plain cookie) reach the run, its view, or its final redirect? Is the secret compared safely?
- code mode: 6 digits derived from the token: brute force (5 wrong uses it up, across parallel requests too?), derivation not reversible to the token, only the starting device's run accepts it.
- approve: `{ approved }` cannot be forged by a page (server-only event); starting-browser Yes cannot be triggered cross-site.
- `X-Fast-Page` header and Referer fallback: can it make a link land off-site (open redirect) or on another app page unexpectedly?
- `urls: true`: the new matching of `<page>/<x>` on any server-nav page that imports a flow: does it shadow real routes, change 404 behaviour, or cost anything for apps without `urls`? Redirect loops?
- The fix to task 3's live re-check context (now uses the stream's own request): correct, and tested?
- Focus and live region: not on first render; no focus steal on pushes that don't change step.
- Tests assert behaviour and would fail without the feature.

Do not edit any file. Run the relevant unit tests yourself. Report findings ranked by severity with file:line, concrete failure scenario and fix. Say plainly if nothing blocks.
