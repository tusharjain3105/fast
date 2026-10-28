# PRD-77 solution note

## What shipped

- **Byte-stable inline content (task 1).** Every inline block Fast emits renders to identical bytes for the same input; `fast-state` top-level keys are sorted; equal-depth middleware runs in name order. Found a cross-request leak: hydration id counters, the bindings registry and the PPR shell flag were process-wide, so overlapping renders shared ids and one visitor's state could reach another's page. Each server render now keeps its own (AsyncLocalStorage). Shipped to `main` early as a hotfix, `36c7a10` (user, 2026-10-23).
- **Nonces and hashes (task 2).** Fast marks each inline block it emits with a per-process placeholder; `_sealInline` turns it into a fresh 128-bit nonce on `ssr` and `client` pages, or strips it and hashes the served bytes on `static`, `isr` and `ppr` (the PPR hole patch gets its own nonce). Fast's external scripts get the nonce, or a hashed inline loader on hash pages, so `'strict-dynamic'` trusts them. Caches hold only the placeholder. `fast build` writes `inline-sources.json`; `fast start` hashes prebuilt pages missing from it, with a startup warning.
- **Headers and typed config (task 3).** Fast wraps its whole request handler (pages, prebuilt and ssr fast paths, Studio, API routes, static files, 404, 500, SSE, RPC), so every response gets the headers and a user middleware that copies the response keeps the nonce. Default policy: `default-src 'self'; script-src 'nonce-X' 'strict-dynamic' 'self' https:; style-src 'self' 'nonce-X'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`, plus HSTS (`fast start` only), nosniff, Referrer-Policy, Permissions-Policy, COOP and CORP. `security` in `fast.config.ts` is fully typed and in `CONFIG_KEYS`: 13 directive keys, `reportOnly`, `reportTo`, `styleAttributes`, per-header settings and `false` switches; `'unsafe-inline'`, `'unsafe-eval'`, `*`, `data:`/`blob:` in `scriptSrc` are type errors and refused at load; HSTS `preload` checked against the preload list's rules; `fast config` prints the headers.
- **App scripts.** A JSX `<script src>` is trusted when, at render time, its value resolves (browser URL rules) to this origin or matches a `scriptSrc` host source; raw HTML is never trusted. SSR and the client skip invalid attribute names on every element (cached per name).
- **Dev violations (task 4).** The dev overlay script (first in `<head>`) listens for `securitypolicyviolation`, shows each in the error overlay and posts it to a dev-only `/__fast_csp`, which prints one deduplicated line with the `security.csp.<key>` that would allow it. The endpoint refuses cross-site and non-JSON posts and oversized bodies; browser-extension violations are dropped. In dev, hash pages also carry a per-response nonce for dev style tags and the HMR client, so CSS edits and imports work. Production HTML byte-identical to before.
- **Sweep, docs, apps, scaffold (task 5).** e2e across all five render modes in dev and start with the policy enforced (hydrate, navigate, no violation, hashes recomputed from served bytes), Studio and HMR, `reportOnly`. `docs/server/security-headers.mdx`; `PRODUCT.md` security section. `apps/website` (`/sse` keyframes moved to CSS) and the blog starter run clean with no extra origins. create-fast writes a commented `security` example; `verify:scaffold` checks headers in dev and start (306/306).

## Decided

| Decision | By |
|---|---|
| Style attributes allowed by default (`style-src-attr 'unsafe-inline'`), `styleAttributes: false` to tighten | user, 2026-10-23 |
| `reportOnly` | user, 2026-10-23 |
| Everything typed in `fast.config.ts` | user, 2026-10-23 |
| Leak fix hotfixed to `main` ahead of the PRD | user, 2026-10-23 |
| App JSX `<script src>` trusted by origin, decided at render time | user (a) then PM after review |
| Browser-created scripts trusted by `'strict-dynamic'` whatever their origin: documented limit | user, 2026-10-23 |
| Delivery wraps the request handler rather than a root middleware | PM, on task 3 review |
| `base-uri 'self'`, `worker-src 'self'`, an app-set CSP header left alone with a dev warning | implementer, reviewed |

## What running it found

- The cross-request leak (task 1), the most serious finding; hotfixed.
- `'strict-dynamic'` ignores host sources, so the PRD's own CDN example could not work until app scripts were trusted by origin.
- Three rounds of review on app-script trust: HTML scanning was bypassable (whitespace, entities, duplicate `src`); attribute-name injection from spread props (`SRC` before `src`, keys with quotes) on every element; both closed.
- A leak of the per-process placeholder in server-navigation partials, never on `main`, fixed in task 4.
- `onClick={props.onClick}` with no handler rendered `onclick="undefined"`, blocked on every click under the policy; fixed (task 5).

## Follow-ups (not built here)

- `Map` and `Set` in page state serialize as `{}`.
- A legacy module-level `server` binding in `render.ts` is shared across overlapping renders (not page state; `Fast.server` is the supported path).
- A JSX `<script src>` on a server-navigation page does not run after client navigation (pre-existing).
- Hydrated content cleanup is PRD-141; create-fast templates are behind on a full sync audit.
- SSR benchmark on a quiet machine before merge (two runs during development were within spread, taken under load).

## Counts (task 5 tree)

- `bun run test`: 4001 pass, 15 skip, 0 fail. `bun run check`: clean.
- `CI=1 bun run test:e2e`: dev 239, blog starter 23, production 75, start 47. Website e2e 42/42. `verify:scaffold` 306/306.
