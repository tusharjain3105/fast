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
| T1 pending | The run `id` in the payload for `per: "visitor"` runs, and a signed-out visitor on a `per: "user"` page (500 today) | User questions 9 and 10 |
