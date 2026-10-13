# PRD - PRD-105: Cached pages are correct

**Type:** bug fix
**Services:** `@fast/cli`, `@fast/core`, docs
**Depends on:** nothing. PRD-103 (hydration of cached pages) follows it and touches the same render path,
so the two run one after the other, not in parallel.
**Approved:** 2026-10-12 (PM, on the user's delegation; the first PRD of the rendering and caching
direction in `ROADMAP-launch.md`, report https://claude.ai/artifact/Vd8utkGvyuQjC3PaGzB7yT)

## Overview

Reading the code for the rendering and caching report found bugs in the static, ISR and PPR modes.
They need no new design, and the later design PRDs build on them:

1. **The loader runs before the cache check** (`packages/cli/src/index.ts` ~2302 vs ~2385). A cache hit
   saves the render but still runs the loader, so the database call happens on every request.
2. **Prerender skips the loader** (inferred from `packages/cli/src/build.ts` ~212). If confirmed, a
   static page built from data renders without it.
3. **`revalidate = 0` becomes 60 seconds**, because the default uses `||` (`index.ts` ~2201).
4. **The ISR and PPR cache key ignores the query string**, so `/search?q=a` and `/search?q=b` share one
   entry. The cache is also an unbounded `Map`.
5. **Cache headers are dropped.** `handleISRRequest` builds `Cache-Control` and `X-Cache`;
   `renderForMode` keeps only the HTML (`packages/cli/src/render-modes.ts` ~82-87).
6. **Failures**: what happens when a render or a background regeneration throws is unverified.
7. **The docs are wrong.** `docs/rendering/isr-ppr-static.mdx` shows signatures the code does not have
   and never mentions the `renderMode`, `revalidate`, `params()` and `pprPatchDelay` exports.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Loader on a cache hit | The loader's result is cached with the HTML (as part of the hydration state) and the loader does not run on a hit. Middleware still runs on every request. | Run the loader every time (today) |
| Loaders on static, ISR and PPR pages | Allowed. The scanner rule that rejected them (`router/scanner.ts` ~325) is lifted, found by the implementer: without that, FR1 and FR2 could not run | Keep the rule and drop FR1 and FR2 |
| Loader at prerender | `fast build` runs the loader for each prerendered path, with the path's params | Leave it out |
| `revalidate = 0` | Never cached: rendered on every request, like SSR. A missing value still defaults to 60. | Treat 0 as 60 (today) |
| Static pages and the query string | Ignored by design: a static page is one file per path. Documented. Varying by query is the ISR/SSR job. | Key static pages by query |
| ISR and PPR key | Path plus the query string, with its parameters sorted | Path only (today); only the parameters the page reads, which comes with the tracked-reads PRD later |
| Unbounded growth | ISR and PPR caches are LRU-bounded, default 1000 entries, `cache.maxEntries` in config (the off switch for the bound is a large value) | No bound (today) |
| Response headers | Cached page responses carry `X-Fast-Cache: HIT, STALE or MISS` and `Cache-Control` from the mode: static `public, max-age=0, must-revalidate`; ISR `public, s-maxage=<revalidate>, stale-while-revalidate=86400` (RFC 5861 needs seconds; the lifetimes PRD replaces 86400); SSR unchanged | No headers (today) |
| `Set-Cookie` on a cacheable response | If the response sets a cookie (middleware, auth), `Cache-Control` becomes `private, no-store`, so a CDN never shares one visitor's cookie | Let it through |
| A loader reads the request on a cached page (review finding) | Request reads during a cache fill are tracked. If the loader reads cookies, auth, the session or any header, the result is not cached: `private, no-store`, `X-Fast-Cache: BYPASS`, and a one-time dev warning. This is the first slice of the "request reads as tracked reads" design | Strip cookies silently; reject loaders again |
| Static pages and the query string, at the loader | The loader gets `query: {}` and a URL without its search part. The hydration `href` is the path only | Pass the raw query (it poisons the cache) |
| A render or loader throws | Nothing is cached. On a first render the request gets the normal error page; on a background regeneration the stale copy stays and the next request retries | Cache the error page |

## Functional requirements

**FR1** A cache hit on a static, ISR or PPR page runs neither the loader nor the render. The client
still receives the loader data.
**FR2** `fast build` runs each prerendered page's loader, and the built HTML contains the data.
**FR3** `revalidate = 0` renders on every request. A missing value is 60.
**FR4** ISR and PPR entries are keyed by path plus the sorted query string, and the cache keeps at most
`cache.maxEntries` entries (default 1000), evicting the least recently used.
**FR5** Cached page responses carry `X-Fast-Cache` and the `Cache-Control` above, in `fast dev` and
`fast start`. A response that sets a cookie is `private, no-store`.
**FR6** A throwing render or loader is never cached, and a failed background regeneration keeps the
stale copy.
**FR7** `docs/rendering/isr-ppr-static.mdx` matches the code: the page exports, their defaults, and
the real signatures of any function it shows.

## Testing

- Unit tests in `packages/core/tests/ssr/` for the ISR cache: keys, LRU bound, `revalidate = 0`,
  failure handling.
- CLI tests: a loader counter proving FR1, a prerender test for FR2, header assertions for FR5
  including the `Set-Cookie` case.
- An e2e in the root and production configs: an ISR page shows `X-Fast-Cache: MISS` then `HIT`.
