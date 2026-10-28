# PRD - PRD-150: A page shows a flow run's real step on first paint and sends its events safely over any network, with or without JavaScript

**Type:** feature (USP), part 2 of 3: the page side of flows
**Services:** `@fast/core` (`flow.use()`, the client handle, the event endpoint, `link()`), `@fast/compiler` (the client build replaces a `.flow.ts` with a typed handle), `@fast/cli` (endpoint, cookie, live updates), `apps/starters/blog`, docs
**Depends on:** PRD-149 (the engine), PRD-78 (CSRF before handlers), PRD-145 (problem+json input errors). PRD-146 adds `rateLimit` on events when it lands.
**Approved:** 2026-10-25 (same approval as PRD-149: design docs in `prds/prd-149-flows/`, option A plus B's `urls` and `screen` opt-ins, run ids)

## Overview

PRD-149 makes runs durable on the server. People reach them through pages, and every page-side failure in `prd-149-flows/01-problem.md` (refresh sends you back, double clicks send twice, two tabs disagree, a link opened on a phone knows nothing) happens here. This PRD gives a page a typed, reactive handle to its run, rendered on the server so the first paint is the real step, and an event path that is safe to retry.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| The handle | `const run = login.use(key?)`: `state`, `view`, `errors`, `event()`, `send()`, `can()`, `pending`, `isPending(event)`, `slow`, `error`, `retry()`, `notice`, `cooldown()`, `timeLeft`, `id`, `Screen` (property reference on the API options page) | Hooks per field |
| First render | `state` is real on the first render, with no loading value; no run yet means `initial` and no row (02 table) | Client fetch after load |
| Run key on a page | `per: "visitor"`: HttpOnly, SameSite=Lax cookie `fast-flow-<name>` holding the run id, set when the first event creates the run. `per: "user"`: the session's user id. A function: the page passes the key and `access({ data, session })` must allow it, else 404. `use({ id })` is accepted only when the id passes the same check (run ids grant nothing alone) | Run id in the URL |
| Event path | `POST /_fast/flow/<name>/<event>` with the event id; CSRF (PRD-78) and input errors as problem+json (PRD-145); refuses events not marked `from: "page"`; 409 with the current state and view when the tab is stale | rpc() per event |
| Slow network | Same event id on every resend; 3 automatic resends with backoff, then `error: "offline"` and `retry()`; resend on `online`; sends queued per run; `slow` after 8 s; countdowns from the server's due time and clock offset (02 table) | Optimistic transitions |
| Without JavaScript | `run.event(name)` is a real form action with a hidden event id; the server applies it and redirects back with 303 (PRD-49's pattern, built here for flows only) | JS required |
| Live updates | Pushed over the existing SSE channel to every open page for the run, each with `rev`; older pushes ignored; reconnect fetches the current `rev`. Several processes use `@fast/cache` pub/sub when Redis is configured | Polling |
| Email links | `link(event, { expires: "15m", otherDevice: "continue-here" \| "code" \| "approve" })`: a random single-use token stored hashed; a GET shows a confirm page and never applies the event; reuse shows the first result (03, U12 in detail) | Signed run id in the URL |
| Static pages | `use()` reads the request, so a static or ISR page goes BYPASS with the existing dev warning; PPR with `<Dynamic>` is the documented way; a prebuilt export with a flow fails the build (02) | Render `initial` at build |
| Opt-ins from option B | `urls: true` gives each state a path under the page (`/login/otp`), and a request for a step the run is not on redirects to the current one; `screen` per state with `run.Screen` | Required |
| Accessibility | A step change moves focus to the new step's heading and announces the state's `title` (U15) | |
| Off switch | Opt-in: no `use()` means no endpoint traffic, no cookie, no client code | |

## The shape

`prd-149-flows/02-developer-experience.md`, "The page", plus the slow-network and static-page sections.

## Functional requirements

**FR1 Server render.** `use()` in a server render resolves the run (cookie, session or key plus `access()`), renders its current state, and puts `{ state, view, errors, rev, id, cooldowns, timers }` in the hydration payload. Client navigation carries the same payload in the route partial.

**FR2 Client handle.** The handle is reactive: only nodes that read a changed field update. Event ids are created once per user action. `send` and form submits follow the slow-network table. Types: `state` is the union of state names; `send` and `event` accept only events marked `from: "page"`, with input typed from the schema; `errors` keys come from the schemas; `view` from `view()`.

**FR3 Endpoint and cookie.** The event endpoint sets the visitor cookie when it creates a run, checks CSRF, `from`, `access()`, input, and answers with the new state, view and errors, or 409 with the current ones, or problem+json.

**FR4 Forms without JavaScript.** A form posts natively with its hidden event id; the response is a 303 to the page, which renders the new state with errors.

**FR5 Live updates.** Pushes reach every open page of the run in under a second; stale pushes are ignored by `rev`.

**FR6 Links.** `link()` tokens, the confirm page, the three `otherDevice` modes, single use, expiry, and a clear page for used and expired links.

**FR7 Opt-ins and focus.** `urls`, `screen` and `Screen`, `redirect` on final states, focus and announcement on step change.

## Testing

- Unit and CLI tests for FR1 to FR7.
- e2e for U1 to U18 in `prd-149-flows/03-user-experience.md` on the fixture app and in `tests/e2e-prod`.
- The blog starter's login rebuilt as a flow (password or OTP, new-device email, onboarding emails), with its own e2e; `verify:scaffold` passes.

## Migration

- `apps/starters/blog` login, its e2e, the create-fast template that copies it.
- `docs/server/flows.mdx` gains the page part; `docs/rendering/isr-ppr-static.mdx` gains a flows note.

## Out of scope

- Studio and `fast flows` (PRD-151).
- A general forms layer (PRD-49 stays its own PRD).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-27 | For a `per: "visitor"` run the run id is the only credential, held in an HttpOnly cookie; FR1 also put it in the page payload where any script can read it | `run.id` is `null` for visitor runs; events find the run through the cookie (user: 9a) | FR1, FR3, "The handle" |
| 2026-10-27 | A `per: "user"` page opened while signed out threw a 500 | It renders `initial` with no run; the first event answers 401 until the visitor signs in (user: 10a) | FR1, FR3 |
| 2026-10-27 | The design shows `run.pending("verify")` for a per-button spinner, but `pending` is a boolean | Keep `pending` as a boolean and add `run.isPending(event)` (user) | "The handle" |
| 2026-10-27 | FR4: errors are not stored on the run, so after the 303 a JavaScript-off page lost its field errors | Errors ride in a one-time HttpOnly cookie the next render reads and clears; typed values are not refilled (PRD-49) (user: 11a) | FR4 |
| 2026-10-27 | FR6 did not say whose page the link confirm, used and expired pages are | Fast's plain default, replaceable by one app route file (user: 12a) | FR6 |
| 2026-10-27 | The approve email's place ("Pune") needs an IP lookup Fast lacks | Fast gives device and time; the flow's `view()` may add a place from the app's own lookup (user: 13a) | FR6 |
| 2026-10-27 | Approve links have two answers but `link()` names one event | One event with input `{ approved: boolean }`; the handler branches (user: 14b) | FR6 |
| 2026-10-27 | Approve link opened in the starting browser | Applies directly as Yes (user: 15b) | FR6 |
| 2026-10-27 | `otherDevice: "code"`: where the code is typed | The step's existing 6-digit `code` field accepts it; 5 wrong codes use the link up (user: 16a) | FR6 |
| 2026-10-27 | A link's event could be sent by any page | `link()` needs a server-only event (user: 17a) | FR6 |
| 2026-10-27 | Identifier on start-again, place on approve | `view().identifier` and `view().place` (user: 18a) | FR6 |
| 2026-10-27 | `urls: true` first step and Back | Every step has a path, bare page redirects to the current step; one history entry per step, Back shows the current step and fixes the URL (user: 19a, 20a) | FR7 |
| 2026-10-27 | State without `title` | Only explicit titles set the page title and are announced; otherwise the first heading is announced (user: 21a) | FR7 |
