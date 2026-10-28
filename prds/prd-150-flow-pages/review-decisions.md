# PRD-150 decisions made during the build, for your review

Choices the PRD and the PRD-149 design docs did not cover, taken by the PM on the implementer's or reviewer's recommendation.

| Task | Decision | Why |
|---|---|---|
| T1 | `per: "user"` takes its key from `Fast.server.user.id` | Fast has no standard user shape; `id` is the convention, one function (`pageUserKey`) to change |
| T1 | `fast build` renders a static page that uses a flow per request, with a warning; only a prebuilt export (`buildStaticPages()`) fails with `FLOW_PREBUILT` | "Prebuilt export" means output with no Fast server behind it |
| T1 | `access()` and `view()` answer synchronously inside a page render; a Promise throws `FLOW_PAGE` | A Fast render cannot wait |
| T1 | `errors` is `{}` on a render; `fail()` errors come back on the event that caused them | Task 3 decides how errors survive a no-JS 303 |
| T1 | Payload: `cooldowns` (event to epoch ms), `timers` (`[{ to, dueAt }]`, transition timers only), `now` (server epoch ms) | Countdowns correct for clock offset with `now` |
| T1 | `view()` receives `{ data, state }` | |
| T1 | A page importing a `.flow` file is server-navigated; a flow reached only through a layout or component needs `export const navigation = "server"`, and `fast dev` warns once per page when it is missing; the client handle throws a clear error without its payload | Loud, never stale |
| T1 | PPR holes carry their flow payload in a `<script id="fast-flow-state" type="application/json">` block | Holes did not receive the page state |
| T1 review | Every page that calls `use()` is rendered per request (BYPASS), whatever the `per` mode | A keyed run on an ISR or static page was cached for every visitor |
| T1 review | `error()` with status below 500 during a page render answers its own status and page; a 5xx keeps the generic hidden-error handling with a request id | Task 1 had made `error(500, detail)` show its detail |
| T2 | `error` is `"offline" \| "unauthorized" \| "refused" \| null`; `notice` is "This step was already completed" on a 409 | Plain values a page can switch on |
| T2 | Resends after 1 s, 2 s, 4 s, then `offline`; 15 s with no full answer (body included) is a failed attempt; 5xx and network errors resend, 4xx do not; `slow` per request after 8 s; going offline clears `pending` and `slow` | The design's slow-network table, with numbers |
| T2 | `cooldown()` and `timeLeft` in whole seconds, rounded up, corrected by the payload's `now` | One unit for both |
| T2 | `send()` resolves `{ applied, state, errors }`; the same event and input while in flight is one send with one id | U2: a double click applies once |
| T2 | `event(name)` is the form action; with JavaScript the handle sends the form as JSON, except forms with a file input, multipart, or an already prevented submit, which post natively | Files are never dropped silently |
| T2 | Wire: JSON `{ eventId, state, input }` or a form with `_event`, `_state`; event ids 22 to 64 of `[A-Za-z0-9_-]`; 409 when the page's state is stale unless the id was applied; 429 for a cooldown | |
| T2 | Endpoint order: CSRF, the flow file's middleware chain, lookup, body; an unknown flow or event, a server-only event, a refused run and a keyed first event all answer the same 404 | No name probing before the app's own checks |
| T2 | The run cookie is `__Host-fast-flow-<name>` and Secure in production and over https, `fast-flow-<name>` in dev over http; it lasts as long as `retain` | A sibling subdomain cannot plant a run |
| T2 | A lost first answer: the first run's key comes from its event id, and the cookie is re-issued only while the run's `rev` is still 2; replaying it later answers 409 `initial` | No second run (no second code sent), no handing out an ended run |
| T2 | A final state offers the flow's start events; sending one starts a new run and replaces the cookie | A returning visitor can start over |
| T2 | Keyed runs (`per` is a function) are started by the server only; a page cannot create one | Their key comes from server data |
| T2 | The endpoint exists only when the app has flows; `?run=<id>` only for keyed or `{ id }` pages | Off switch; visitor ids stay in the cookie (9a) |
| T2 | The compiler treats `const run = x.use()` on a `.flow` import as a store, so `{run.state}` updates in place; destructuring loses that (documented) | Fine-grained updates |
| T2, user | `pending` stays a boolean (any send in flight); `run.isPending("verify")` is true while that event is in flight. Built in T3 | User, 2026-10-27 |
| T3 live | Stream `GET /_fast/flow/<name>` on the existing `sse()`; first message is the current run, so reconnect catches up; pushes never carry `errors` or `data` | FR5 |
| T3 live | Order by `[started, rev]`, not `rev` alone | A restarted visitor run starts at rev 1 again |
| T3 live | Same step keeps the page's errors, a new step clears them; an answer older than a shown push does not roll the step back | Errors belong to the sender |
| T3 live | No run to follow answers an `idle` stream, not 404; flow names are probeable this way (already in the client bundle, documented) | Avoid browser retry loops |
| T3 live | `moved` tells other tabs to reconnect after a visitor restart; a per-user stream follows the user's key | Next run reaches open tabs |
| T3 live | Redial 1, 2, 5, 10, then 30 s, stop after 10 failures; heartbeat 8 s (Bun idle timeout 10 s) | Bounded |
| T3 live | `flows.pubsub` in `fast.config.ts` takes an `@fast/cache` instance; only `{flow, runId, key}` crosses it; publish errors logged | Several processes |
| T3 review | Access, session and middleware re-run before every push, 5 s limit; a refusal closes the stream with nothing sent (documented) | Revoked access stops pushes |
| T3 review | A visitor's run is never opened by id, whatever `access()` says (stream, endpoint, `use({ id })`); `use(key)` on a visitor flow renders only the cookie's run, id hidden, else 404 | 9a holds everywhere |
| T3 review | An answer naming an erased run (rev 0) is adopted | No stale page |
| T3 forms | `run.event()` forms get POST plus hidden `_event` (per form per render), `_state`, `_csrf`, `_return`, added by an HTML pass only on pages that used a flow; other forms and flow-free pages untouched | Off switch; works with string-compiled pages, PPR holes, nav partials |
| T3 forms | A plain post is `Sec-Fetch-Dest: document`, or, without that header, Accept naming `text/html`; it gets 303 on every outcome, including 5xx as `refused`. Others keep JSON | curl and server clients unchanged |
| T3 forms | Return path: same-origin path, normalised, then refused if it starts with `//` or `/\`; else `/` | No open redirect (review blocker) |
| T3 forms | Message cookie `fast-flow-msg-<flow>`: HttpOnly, Lax, 60 s, `__Host-` on https; holds step, field errors, notice; 2 KB cap; read once; errors for an old step dropped. No cookie on CSRF failure or unknown flow | 11a; no cross-site plant |
| T3 forms | CSRF runs before any field is read | T2 order kept |
| Follow-up | Schema messages that quote input put it in the message cookie (documented); a form post into an iframe gets JSON | From the T3 forms review |
| T4 links | `/_fast/link/<token>`: 190-bit token, only a prefixed SHA-256 stored, written in the step's transaction, purged a day after use or expiry and on erase. GET applies nothing; POST checks CSRF; event id from the token | FR6 |
| T4 links | A link is claimed atomically before its event is sent; a losing click gets the used page with no cookie | Review: two devices could hold one run |
| T4 links | continue-here (visitor flows only): the clicking device gets `<runId>.<secret>`; the starting device's plain cookie shows the first step and "Finished on another device", never the final step or redirect. Per-user and keyed runs just apply (documented) | Design's security rule; PM, not asked |
| T4 links | code mode: 6 digits derived from the token, typed into the step's `code` field (16a), 5 wrong use it up; approve: one event `{ approved }` (14b), applies as Yes in the starting browser (15b); UA-parsed device, place from `view().place` (13a, 18a) | User |
| T4 links | `link()` needs a server-only event (17a); production needs `server.origin` (throws `FLOW_LINK`), dev falls back to the request origin with a warning | Review: Host header poisoning |
| T4 links | Landing page recorded with the token (`X-Fast-Page`, else `_return`, else same-origin Referer, else `/`); default pages plain HTML, server-rendered, replaceable by `routes/_flow-link.tsx` (12a) | PM, not asked |
| T4 urls | Every step has `<page>/<step>` (19a), bare page and wrong step 302 to the current; history entry per step (20a). Matching only for pages importing a `urls` flow; other subpaths stay the cheap 404; real-route collisions fail the build; unreadable `states` warn | Review: junk-path renders |
| T4 a11y | Only explicit `title`s set the page title (21a); first heading of the new step focused and announced on step change, never on first render | U15 |
| T4 | Screens must be imported components, not inline in the `.flow.ts`; `redirect` applies on transitions only | Flow files never reach the browser |
| Follow-up | Default link pages unstyled; a barrel re-exporting flows from a non-`.flow` file hides `urls` steps from the scan; a crash between claim and apply burns the link (documented) | From T4 reviews |
| T5 starter | Sign-up lives in the login flow (unknown email goes to `create`); identify reveals account existence (documented, how to change it) | PM, not asked |
| T5 starter | Mail via `lib/mail.ts`: `outbox` outside production, `none` in production (no code path, one start log line; warning if `outbox` is forced) | No paid provider added |
| T5 starter | Per-address limit: 5 wrong passwords or codes in 15 min, each try claimed before the check, stale pending tries ignored after 30 s, a throwing check counts as wrong; code emails capped at 5 per 15 min | Reviews: lockout bypass and races |
| T5 starter | "Not me" locks the account, ends sessions via `sessionsValidAfter`, deletes its devices; approve is its own flow since `done` is final | Reviews |
| T5 starter | Onboarding starts for new accounts only; publishing a first article sends `finished` | PM, not asked |
| T5 framework | Boolean attributes no longer render `="false"`; `run.errors` types every state's fields; `column().default()` added; step-focus code ships only with a flow handle | Found while building |
| T5 e2e | U11 and U13 covered by CLI tests, not e2e (two builds; a real outage) | Not stageable in e2e |
| Follow-up | `started` is the server clock, so a restart across processes with clock skew can be ignored by open tabs until reload; a fix needs a per-key sequence in the schema | From the T3 review |
| Follow-up | A keyed page subscribed with `?run=` does not follow a new run for the same key until reload | Builder note |
| Follow-up | A per-user flow answers 401 signed out where an unknown flow answers 404; a malformed body on a page event is a 400 after the lookup; a timer firing before a lost-first-answer resend orphans that run | Minor, from the T2 re-review |
