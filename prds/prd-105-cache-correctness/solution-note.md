# PRD-105 solution note: cached pages are correct

Merged into `feat/export-routes` as `836d528`, from three commits: `b41bcd3` (the PRD), `97af77c`
(review 1) and `c6dcec4` (review 2).

## What shipped

- **Loaders are allowed on static, ISR and PPR pages.** The scanner rule that rejected them is
  gone. The loader is part of the cached unit: a hit runs neither the loader nor the render, and
  the client still gets the data. `fast build` runs the loader for every pre-rendered path. A
  path whose loader redirects, errors or throws is skipped with a warning, and the build prints
  a summary of the skipped paths.
- **Keys and lifetimes.**
  - `revalidate = 0` means never cached; a missing value means 60.
  - ISR and PPR entries are keyed by the path plus the sorted query.
  - Static pages ignore the query by design: neither the loader nor components see it.
  - Static pages and PPR shells have separate LRU caches. ISR has its own. Each holds at most
    `cache.maxEntries` (default 1000).
- **Headers.**
  - `X-Fast-Cache` is HIT, STALE, MISS or BYPASS.
  - Static pages send `public, max-age=0, must-revalidate`.
  - ISR sends `public, s-maxage=<revalidate>, stale-while-revalidate=86400`, with `s-maxage`
    capped at one year.
  - PPR sends `X-Fast-Cache` only.
  - A response that sets a cookie becomes `private, no-store`.
- **Per-user data never reaches a shared cache.** During a cache fill (loader and render),
  every request read is recorded: any header, cookies, the session, the user, and any
  `Fast.server` field a middleware added. A fill that read anything is not cached
  (`X-Fast-Cache: BYPASS`, `private, no-store`), and `fast dev` warns once per page. A
  regeneration that reads the request drops the entry. This is the first slice of the
  "request reads as tracked reads" design in the rendering and caching direction.
- **Failures are never cached.** A regeneration that crashes keeps the stale copy and retries.
  One that ends in a loader answer (404, redirect) drops the entry.
- **Navigation.** `X-Fast-Loader` requests are served from the cache on a hit. In `fast start`,
  a navigation to a pre-rendered page reaches the data path.
- **Docs.** `docs/rendering/isr-ppr-static.mdx` is rewritten to match the code, and
  `docs/routing/loaders.mdx` covers loaders on cached pages and the BYPASS rule.

## Decided along the way

These are recorded in the Decisions table of `prd.md`:
- the scanner rule was lifted;
- `stale-while-revalidate` carries seconds;
- PPR gets no `Cache-Control`;
- BYPASS is used instead of stripping cookies;
- the query is stripped on static pages;
- each cache has its own LRU bound.

## What running it found

- **Review 1** found that lifting the scanner rule let one visitor's data be cached for everyone.
  That led to the read tracking.
- **Review 2** found the tracking covered only four named fields and missed `request.clone()`,
  the query on the raw request, and reads during the render. All were fixed.
- **Final review:** merge, with low-severity follow-ups, which are in `ROADMAP-launch.md`:
  - `in` and `Object.hasOwn` checks on headers, and `request.body`, are not tracked;
  - module-level code runs outside the fill;
  - the lazy getters add a small cost to every SSR render;
  - production gives no warning when a page goes to BYPASS;
  - reading back a key the fill set, or logging `Fast.server`, counts as a read.
- **Verification on the merged tree:**
  - `bun run check` passes;
  - the unit suite: 2611 pass, 15 skip, 0 fail;
  - e2e: root 122 passed (1 skipped), blog starter 21, production 28, `fast start` 18.
