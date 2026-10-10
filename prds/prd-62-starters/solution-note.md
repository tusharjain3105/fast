# Solution Note - PRD-62: Starters

**Type:** feature
**Packages:** `@fast/create-fast`, `scripts/release.ts`, `scripts/verify-scaffold.ts`, `apps/starters/blog`
**Date:** 2026-10-10

## What shipped

- **Starter modules** (`packages/create-fast/starters.ts`): `listStarters` reads and
  validates each `apps/starters/<name>/starter.json`; `copyStarter` copies a starter
  whole, skipping `starter.json`, `.env`, `*.db`, `*.db-*`, `e2e/`, `e2e-prod/`,
  `test-results/`, `dist/`, `.fast/`, `node_modules/` and `playwright*.config.ts`;
  `bundleStarters` copies them into create-fast; `startersRoot` reads from the
  checkout's `apps/starters` in the repo and from the bundled `starters/` outside it.
- **Pinning** (`packages/create-fast/manifest.ts`): `pinFastDeps` rewrites every
  `@fast/*` dependency (`workspace:*` in the repo, `file:` tarball outside) and writes
  `overrides` for every `@fast` package in the release.
- **CLI flow** (`packages/create-fast/index.ts`): a how-to-start prompt (tutorial,
  template, blank), a template picker, and `--tutorial` / `--template <name>` flags
  with conflict checks. A starter gets its `package.json` name, pinned deps, an
  `upgrade` script and README section from a release, and prints its `nextSteps`.
- **Release hook** (`scripts/release.ts`): bundles starters into the packed
  create-fast. `verify:scaffold` packs every `packages/*` into a temp `FAST_HOME`.
- **Blog template** (`apps/starters/blog`): derived from `apps/blog` (left
  untouched), with the shared Tailwind `_ui` kit (Button keeps a `data-testid`
  passthrough for the e2e), the base scaffold's tsconfig and oxc configs, a README
  table of what each part demonstrates, and its own Playwright e2e on port 3398,
  wired into the root `test:e2e`.
- **verify:scaffold** covers starters: a `blog` combo scaffolds with
  `--template blog`, runs `nextSteps`, and checks the home list, an article page and
  console errors under dev and under build + start.

## What was decided

- **Starters are copied whole**, not assembled from overlays: each one runs in the
  repo as a workspace app with its own e2e, and the scaffold is that app minus local
  state.
- **`.gitignore` is stored as `_gitignore` in bundles**: packers drop a nested
  `.gitignore` or apply it to the pack, so the bundle renames it and `copyStarter`
  restores it.
- **`overrides` pin every `@fast` package to its tarball outside the repo**, so a
  `@fast` package that depends on another resolves locally rather than from the
  registry (where it 404s).
- **Feature flags imply Blank**: any of `--tailwind`, `--db`, `--auth` or their
  `--no-` forms skips the how-to-start prompt, so existing scripts behave as before.
- **Closed stdin during a question exits 1** instead of hanging or picking a default.
- **The blank flow aborts when a release lacks a tarball for a base `@fast`
  package.** It used to fall back silently to `workspace:*`, which produced an app
  that could not install outside the repo.
- **The blog starter refuses to start in production without a real `SESSION_SECRET`.**
  An unset or empty value falls back to a dev-only secret outside production (Bun loads
  `SESSION_SECRET=` as an empty string, so the check is explicit, not `??`); in
  production an unset, empty or under-32-character value throws at startup with an
  `openssl rand -base64 48` hint. The dev secret is public in every scaffold, so it must
  never sign production cookies.
- **The blog's drafts page fetches only in the browser**, from a query created
  inside the component. Two reasons, both found by running it (below).
- **The blog template declares `elysia` as a devDependency**, only so `tsc` passes
  outside the repo (see below).

## What running it found

- **Anonymous SSR of `/drafts` leaked every author's drafts.** The API route checks
  the session, but the page's server branch read the DB directly with no user, so
  `GET /drafts` without a cookie rendered draft titles and author emails. A page
  renders without the session, so the template now returns no drafts on the server
  and the browser fetches them through the API. `apps/blog` still has this leak; it
  is out of this PRD's scope (it must not change here) and should get its own fix.
  New e2e: "the server-rendered /drafts page leaks no drafts to an anonymous visitor".
- **Drafts were also readable by slug (found in review).** `GET /api/articles/:slug`
  and the page loader selected by slug with no status check, and the like and
  comment routes acted on any slug. So an anonymous visitor could read
  `/api/articles/draft-ideas` (the seeded draft, body and author email included),
  like it, and comment on it. `findVisibleArticle(slug, viewer)` in
  `lib/articles.server.ts` now returns a draft only to its author. All three slug
  routes check it against the session and return 404 otherwise. The page loader
  passes `null` (no session on the server), so the server only renders published
  articles, and the author's browser fetches their draft through the API. New e2e
  `draft-articles.spec.ts`: anonymous API GET, like and comment on a draft are 404,
  the page HTML carries none of it, and the author still sees their own draft.
  `apps/blog` has the same hole.
- **Every page load fired the drafts query and logged a 401.** The client imports
  every route module on boot, so a module-level `query()` runs on every page (the
  known bug pinned by `apps/blog/e2e/eager-route-queries.spec.ts`). `verify:scaffold`'s
  "no console errors" check caught the 401. Moving the query into the component
  avoids it for drafts; the framework bug itself is unchanged. New e2e: "an
  anonymous visit to home makes no drafts request".
- **`@fast/session` does not type-check outside the repo.** `src/derive-session.ts`
  imports types from `elysia`, which `@fast/session` lists only as a devDependency.
  Inside the repo it is hoisted; in a release install it is missing and `tsc` fails
  with TS2307. The template adds `elysia` to its devDependencies; the real fix is for
  `@fast/session` to declare `elysia` as an optional peer dependency (or stop
  exporting `deriveSession` from its root), which would let the template drop it.
- **verify:scaffold results.** `--only blog`, both modes: `30/30 checks passed`
  (before the two template fixes above it was 25/30: four "no console errors" 401s
  and the release type-check). The full matrix: `213/214 checks passed`; the one
  failure was `release/tailwind-full dev no console errors: net::ERR_NETWORK_CHANGED`,
  a host network blip, and a rerun of `--mode release --only tailwind-full` passed
  `31/31`.

## Follow-up: production by default

- `fast start` now sets `NODE_ENV=production` unless it is already set, so the blog's secret check and the `Secure` session cookie apply to a plain `bun run start`.
- `fast start` exits 1 when the built manifest fails to import. Before, it logged a warning and served 500s, so a missing production secret looked like a running app.
- Verified: blog start without `SESSION_SECRET` exits 1 with the secret error; with one, home is 200 and the login cookie carries `Secure`. Riffline production e2e 13/13, `verify:scaffold --only blog` 30/30.
