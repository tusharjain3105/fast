# PRD-150 solution note

## What shipped

- **Server render (task 1).** `flow.use(key?)` resolves the run (visitor cookie, session, or key plus `access()`), renders its real state on the first paint and puts `{ state, view, errors, rev, id, cooldowns, timers, now, started }` in the hydration payload and route partials. A page that uses a flow is always BYPASS; `buildStaticPages` fails with `FLOW_PREBUILT`.
- **Handle and endpoint (task 2).** A typed reactive handle (`state`, `view`, `errors`, `event()`, `send()`, `can()`, `pending`, `isPending(event)`, `slow`, `error`, `retry()`, `notice`, `cooldown()`, `timeLeft`, `id`, `Screen`) and `POST /_fast/flow/<name>/<event>`: CSRF, middleware, lookup, body in that order; event ids resent on 1, 2, 4 s, then offline; 409 with the current state for a stale tab; `__Host-` cookie in production.
- **Live updates and forms without JavaScript (task 3).**
  - `GET /_fast/flow/<name>` streams pushes over the existing SSE. Pushes are ordered by `[started, rev]`, re-authorized before each push and never carry errors or data.
  - `flows.pubsub` fans out across processes through `@fast/cache`.
  - `run.event()` forms post natively and answer 303. Errors ride a one-time HttpOnly cookie.
- **Links, step URLs, screens, focus (task 4).**
  - `link(event, { expires, otherDevice })`: hashed single-use tokens claimed atomically, GET never applies anything, three other-device modes, and plain default pages replaceable by `routes/_flow-link.tsx`.
  - `urls: true` gives each step a path, and Back corrects to the current step.
  - `screen`/`run.Screen`, `redirect` on final states, explicit `title`s, and focus plus announcement on step change.
- **Blog starter and e2e (task 5).**
  - The starter's sign-in is now three flows (login, new device, onboarding), with a mail outbox for dev and tests.
  - Limits: a per-address limit of 5 tries in 15 minutes, claimed before each check, and at most 5 code emails per 15 minutes.
  - "Not me" locks the account, ends its sessions and forgets its devices.
  - e2e covers U1 to U18 except U11 and U13, which have CLI tests.
  - Docs: `docs/server/flows.mdx` and `docs/rendering/isr-ppr-static.mdx`.
- **Framework fixes found on the way:**
  - The server rendered `disabled="false"`.
  - `run.errors` typing was wrong for events shared across states.
  - The schema builder gained `column().default()`.

## Decided

| Decision | By |
|---|---|
| 9a run id hidden for visitor runs; 10a signed-out per-user page renders initial | User, 2026-10-27 |
| `run.isPending(event)` beside boolean `pending` | User, 2026-10-27 |
| 11a one-time error cookie; 12a replaceable default link pages; 13a device and time, place from the app | User, 2026-10-27, tracker |
| 14b approve as one `{ approved }` event; 15b applies in the starting browser; 16a to 21a link codes, server-only link events, view fields, step URLs, Back, titles | User, 2026-10-27, tracker |
| Everything after "don't ask questions again" | PM, not asked; each row in `review-decisions.md` |

## What running it found

- **Reviews caught:**
  - **Visitor run ids:**
    - a visitor's run opened by id through `access()`;
    - a keyed `use()` leaking a visitor run id.
  - **Live updates:**
    - a live stream that kept pushing after access was revoked;
    - a live re-check run in the wrong request's context, which closed other tabs' streams.
  - **Forms without JavaScript:**
    - an open redirect through `/..//host` in the no-JS return path;
    - curl and server clients answered with 303s.
  - **Email links:**
    - a link usable twice by concurrent clicks;
    - Host-header poisoning of emailed links;
    - junk subpaths rendering whole pages.
  - **Blog sign-in:**
    - a lockout reset by "use another email";
    - an attacker's device still trusted after "not me";
    - parallel guesses racing past the lockout.
- **Not fixed, for later:**
  - **Live updates:**
    - Ordering by the server clock: with clock skew between processes, a restart can be ignored by open tabs until reload.
    - A keyed page on `?run=` does not follow a new run for its key.
  - **Flow endpoint:**
    - A per-user flow answers 401 signed out, where an unknown flow answers 404.
    - A malformed page body gets a 400 after the lookup.
    - A timer firing before a lost-first-answer resend orphans that run.
  - **Forms without JavaScript:**
    - Schema messages that quote input end up in the error cookie.
    - A form posted into an iframe gets JSON.
  - **Links and step URLs:**
    - The default link pages are unstyled.
    - A barrel re-exporting flows from a non-`.flow` file hides `urls` steps.
    - A crash between claiming a link and applying it uses the link up.
  - **Blog sign-in:**
    - A handler re-run after a conflict counts one guess twice.
    - The per-address limits let anyone pause an address for 15 minutes (documented).
  - The 2 bench CSP nonce tests still fail, as on main.

## Counts

- `bun run test`: 5340 pass, 16 skip, 2 fail (the known bench CSP nonce tests, also failing on main).
- `bun run check`: clean. `CI=1 bun run test:e2e`: 288, 35, 19 (1 skipped), 20, 80, 56 passed. `verify:scaffold`: 318/318.
- 16 code commits, 152 files, about 16,700 lines added, on `feat/prd-150` at `bdb1c37`.
