# PRD-69 solution note

## What shipped

- Route modules load when their route is visited. The dev boot script imports the current page and its layouts; every other route loads on navigation. In production the client entry holds no route code, each route and layout is its own chunk, and a built page preloads its route's and layouts' chunks with `<link rel="modulepreload">`, carrying the response's nonce on SSR pages and added by one hashed script on static, ISR and PPR pages.
- Navigation keeps the current page until the next route's code arrives, and starts the route's data (loader or server-nav partial) at the same time; the newest navigation wins. A failed chunk load does exactly one full page load.
- `<a prefetch>` preloads a route's code without running it, so its queries wait for the visit; server-rendered links prefetch too.
- Every client file from `fast build` has a content hash; `.fast/dist/client.json` maps entry, page and layout chunks. `fast start` serves only hashed files as `immutable`; anything else gets `no-cache` with an ETag.
- Blog starter first-load JS: every page shipped 139,165 B (50,401 B gzip); now `/` is 101,038 B (37,258 B gzip) and other pages 100,279 to 120,028 B, each firing only its own queries. `apps/starters/blog/e2e/eager-route-queries.spec.ts` pins it.

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- In production every route loads lazily, the landing page included; preload tags replace a static import.
- Prefetch fetches code only, never runs it.
- The blog article page no longer imports the home module; a shared value in `lib/article-list.ts` refreshes like counts.
- A build without `client.json` (older output) boots from the unhashed entry without preloads.

## What running it found

- Review: route chunks had stable names but were cached `immutable` for a year, so a redeploy could mix old and new code (two copies of `@fast/core`) or 404; fixed with content hashes everywhere. Preload links lacked the nonce mark (browsers allowed them under `'strict-dynamic'`, but the policy should not depend on that); fixed. First visits fetched code then data in sequence; now in parallel.
- The 404 test found that under a layout each layout level triggered its own full load (two page loads); now one.
- `tests/e2e-prod/ssr-hydration.spec.ts` was checking an empty 404 body at the old fixed entry URL; it now finds the real entry in the page.
