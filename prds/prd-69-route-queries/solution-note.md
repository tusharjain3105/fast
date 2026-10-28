# PRD-69 solution note

Task 2 (apps/blog drafts private) is done. Task 1 (lazy client route modules) is
open, so this note covers task 2 only.

## What shipped (task 2)

- `apps/blog` ports `findVisibleArticle` from the blog template
  (`lib/articles.server.ts`). GET by slug, like and comments read the session
  viewer and answer a non-author's draft with the same 404 as a missing article.
- `/drafts` renders no drafts on the server; the browser fetches the
  session-checked `GET /api/articles?status=draft`, as the template does.
- The server-rendered article page passes no viewer, so it renders published
  articles only and the browser fetches the author's own draft.
- Merged into `feat/export-routes` as `0e5ef17` (commits `3dcce22`, `6c0f7fb`).

## Decided

- A non-author gets 404 for a draft, not 403, matching the template.
- The like route returns the loaded count plus one, as the template does; under
  concurrent likes the reported count can be one behind.

## What running it found

- The first pass fixed every slug route and missed `/drafts`: its module-level
  `query()` rendered every author's drafts into the server HTML for anonymous
  visitors. The independent review caught it; the implementer's own 20 passing
  tests did not cover it.
- The server-HTML test for the article page could not fail: the article query
  resolves once per server, so any earlier test fixed its value. It now starts
  its own server on an OS-chosen port and checks it is the blog before testing.
  Port 3398 was taken by another agent's website server, which made the first
  version pass against the wrong app.
- The author loading their own draft directly passes only because the browser
  refetches after the server render. Retest after task 1 changes client loading.
- `listArticles("draft")` and `loadArticles("draft")` still return every
  author's drafts if called on the server; nothing calls them that way now.
