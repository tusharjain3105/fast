# PRD-150 task 3, part 2: flow forms without JavaScript (FR4)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`, branch `feat/prd-150`. Read `prd.md` (FR4, Decisions "Without JavaScript", Review log rows 11a), `review-decisions.md`, and `prds/prd-149-flows/02-developer-experience.md` (the page example and the slow-network row "Clicked before JavaScript loaded"). Part 1 (live updates, isPending) is done; build on it.

## Behaviour

- `run.event(name)` used as `<form action={...}>` renders a real form: method POST, action `/_fast/flow/<name>/<event>` (plus `?run=` only where part 1 allows it), a hidden event id created at render, the CSRF field (PRD-78), and a hidden return path.
- Same event id on a second native submit of the same rendered form (refresh-resubmit is a duplicate, applied once).
- A native (non-fetch) post answers 303 to the return path in every case: applied, input errors, 409 stale, 4xx. The JS handle keeps its JSON answers; tell them apart the way the codebase already does (Accept header or similar), and say which.
- Return path: same-origin path only; anything else falls back to `/`. No open redirect.
- Errors (user decision 11a): field errors and the error/notice for that answer go in a one-time HttpOnly, SameSite=Lax cookie, scoped to that flow, short-lived (e.g. 60 s), Secure on https. The next server render of that flow's `use()` reads it into `errors`/`notice` and clears it. Values typed are not refilled (PRD-49's job). The cookie never holds `data`, input values, or a visitor run id; keep it small and refuse oversized content.
- Works before any run exists (first event fails validation).
- The visitor cookie is set on the 303 when the event creates the run.
- The page renders the new state after the redirect with no client JS needed; with JS loaded, forms are still intercepted as in task 2 (unchanged).
- Off switch: nothing renders or runs unless a page uses `run.event()`.

## Tests (first, see them fail)

- Unit/CLI: form markup (hidden fields), 303 on each outcome, return-path validation, error cookie set/read once/cleared, no secrets in it, duplicate native submit applied once, visitor cookie on 303.
- e2e (U5) with JavaScript disabled on the fixture flow page: walk the steps by plain forms; a wrong input shows the field error after the redirect and is gone on reload; refresh after a submit does not apply twice. One case in `tests/e2e-prod`.

## Done

- `bun run check` (git add new files first), `bun run test` (only the 2 known bench failures), full `CI=1 bun run test:e2e`.
- Docs: `docs/server/flows.mdx` gains a "Without JavaScript" section.
- One commit `feat: flow forms work without JavaScript (PRD-150 task 3)` with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `--no-verify` only if the 2 bench tests are the sole hook failures.
- Do not edit `prds/`. Do not push. `HUSKY=0 bun install` if needed; pkill only this worktree path.
- Report: what you built, decisions with reasons, test counts, anything left out.
