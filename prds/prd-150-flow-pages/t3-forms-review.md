# Review: PRD-150 task 3 part 2 (commit 5ef9557)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`. Review `git show 5ef9557` against `t3-forms-brief.md`, `prd.md` FR4 and review log (11a), and `review-decisions.md` (9a: visitor run ids never in URLs, payloads or cookies other than the run cookie).

Check hardest:
- Open redirect via `_return` (encoded slashes, `/\`, `%2F%2F`, tabs/newlines, unicode, `/..//`), and header or cookie injection via flow name, event name or messages.
- The message cookie: what it can hold, size cap, read-once, cleared on every path, `__Host-`/Secure rules, never `data`, values or run ids; spoofing impact.
- Plain-post detection: can a fetch from the JS handle, or a cross-site form, be misclassified? CSRF still checked before anything on a 303 path.
- The HTML rewrite pass (`htmlPasses` in `render.ts`): only forms whose action is this page's flow event; no effect on other forms or flow-free pages (no CSRF cookie set); PPR holes, nav partials, streaming; cost on pages without flows; regex/parse robustness (attributes order, quotes, nested forms, `action` with `?run=`).
- Duplicate native submit applied once; visitor cookie on the 303; first event failing before a run exists.
- Two existing tests changed to send `Accept: application/json`: is that hiding a behaviour change for real API clients posting forms to the flow endpoint?
- Tests assert behaviour and would fail without the feature.

Do not edit any file. Run the relevant unit tests yourself. Report findings ranked by severity with file:line, concrete failure scenario and fix. Say plainly if nothing blocks.
