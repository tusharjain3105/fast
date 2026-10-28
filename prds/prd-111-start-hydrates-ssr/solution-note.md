# PRD-111 solution note

Merged `f56f633` into `feat/prd-110` on 2026-10-15.

## What shipped

- SSR pages in `fast start` carry `data-fast-hydrate` on both render paths (the general one and the
  PRD-68 plain-SSR fast path), so the built client entry hydrates them instead of clearing the root and
  rendering again. `hydrate = false` still sends no mark and no script.
- The production client entry calls `initRouter()` and registers `serverNav` per route from the route
  scan, so links are SPA navigations on every page mode and `navigation = "server"` routes fetch
  partials, as in dev.

## Decided by the implementer, accepted by the PM

- Dev SSR pages carry the mark too, so one condition holds in both modes; the dev boot script ignores it.

## What running it found

- Root cause: the mark was never set for SSR pages, and the production entry never started the router.
- Client JS on an SSR page in start: 93,523 to 94,656 bytes (gzip 35,812 to 36,160), the router code.
- The bug hid itself: a client re-render makes clicks and `bind:` look fine, so the first "server node
  survives" test passed on broken code. The test now tags server nodes at `readystatechange`
  "interactive", before deferred module scripts run.
- Tests seen failing first (3 unit, 3 e2e). Merged tree: check clean, unit 3065 pass 0 fail, e2e root
  146, blog 21, prod 53, start 20, website 25. Review (Sonnet): PASS.
- Follow-ups: stale comment in `build.ts:45`; no app-wide off switch for link interception (decide
  with prefetch config).
