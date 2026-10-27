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
| Follow-up | A per-user flow answers 401 signed out where an unknown flow answers 404; a malformed body on a page event is a 400 after the lookup; a timer firing before a lost-first-answer resend orphans that run | Minor, from the T2 re-review |
