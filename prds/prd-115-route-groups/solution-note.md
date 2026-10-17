# PRD-115 solution note

Merged `9dd4abf` into `feat/prd-114` on 2026-10-17.

## What shipped

- A folder named `(name)` adds no URL segment: `routes/(auth)/login.tsx` is `/login`,
  `routes/shop/(auth)/login.tsx` is `/shop/login`. The scanner drops group segments, the layout chain
  keeps the group's `_layout.tsx`, and typed routes and the route map use the real URL.
- Group `_middleware.ts` covers exactly the URLs of the route files under the group (including
  `export const path` files), runs after folder middleware, and runs for an `rpc()` defined in the
  group. The build manifest carries group middleware for `fast start`.
- Two files resolving to the same URL across groups, or a URL split across groups (a page in one, a
  POST handler in another), fail at startup naming both files.
- Docs: route groups section with the auth example in `docs/routing/introduction.mdx`.

## Decided (implementer, accepted by the PM after review)

- A group with no URL prefix cannot cover 404s; documented.
- Folder middleware before group middleware; `rpc()` runs its group's middleware.

## What running it found

- Requested by the user while building `apps/sample` auth pages (`routes/auth/*` with `export const path`).
- Security review per path: nav partials, loader data, the static pre-render, `fast start` native
  responses (they bail when a chain applies), `rpc()`, the client outlet and WebSocket upgrades all run
  the group's middleware.
- Two first-run regressions caught by unit tests and fixed: the middleware scan pulled the route parser
  into the server barrel, and imported `sep` missing from the client `node:path` stub.
- The implementer's full runs hit random 900 s hangs while the machine load was 20+; the commit hook
  passed first time once load fell (3185 pass).
- Merged tree: check clean, unit 3185 pass 0 fail, e2e root 166, blog 21, prod 60, start 20, website 25.
  Review (Sonnet): PASS.
- Follow-ups (low): no test for a group route whose `export const path` points elsewhere; a guarded
  catch-all in a group also covers URLs that would otherwise 404, document it.
