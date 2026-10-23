# PRD - PRD-77: A new app serves a strict CSP and the recommended security headers with no setup

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `create-fast`, docs
**Depends on:** PRD-48 (middleware, done), PRD-126 (`FastConfig`, where `security` is typed)
**Approved:** 2026-10-18 (the user asked for security headers in new-app defaults; this promotes the design in [ROADMAP-security-by-default.md](../ROADMAP-security-by-default.md) "PRD-77", adopted by the PM under the 2026-10-11 delegation)

## Overview

Fast sends no security headers. There is no CSP, HSTS, `nosniff`, `Referrer-Policy` or
`Permissions-Policy` anywhere in `packages/` (checked 2026-10-18). Fast renders the HTML
and emits its own inline state script, boot script, importmap and style blocks, so it
knows exactly which inline content is legitimate. That makes a strict CSP possible by
default, where frameworks that do not own the HTML can only offer it as an option. The
roadmap's "The hard part" section is the design of record for nonces and hashes.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Wanted in new-app defaults | Yes (user, 2026-10-18: "Security headers and body-size cap") | Leave as an opt-in middleware |
| Dev and production | The same strict policy in both; development adds only the origins Fast's own tooling needs (Studio, HMR) (roadmap decision 2) | Permissive in dev, strict in production |
| Relaxing | A `security` block in `fast.config.ts`; a directive adds to the baseline, never replaces it. Turning a protection off is its own named setting (roadmap decision 3) | A full policy string the app supplies |
| Delivery | Fast wraps its whole request handler (`fetch`, routes, the prebuilt and ssr fast paths, Studio, 404, 500 and static files), outside the PRD-48 chain, so every path gets the headers and a user middleware that copies the response keeps the nonce (built in task 3; stronger than a root middleware, which error, 404 and static paths bypass) | A root middleware in the PRD-48 chain (roadmap decision 4); a special case in the dispatcher |
| Nonce or hash | `'nonce-<per-request>'` for `ssr` and `client` pages; `'sha256-<digest>'` for `static`, `isr` and `ppr`, whose HTML is generated once (roadmap, "The hard part") | Nonces everywhere (a constant nonce in static HTML protects nothing) |
| COEP | Not defaulted on; it breaks third-party embeds and nothing in Fast needs it (roadmap) | On |
| Scaffold | create-fast writes a commented `security` example in `fast.config.ts` showing how to add one script origin (PM, 2026-10-18; answers the roadmap's open question 2) | Nothing in the scaffold |
| Style attributes | `<style>` blocks need the nonce or hash; style attributes are allowed (`style-src-attr 'unsafe-inline'`), since an attribute cannot run script or select other elements and server-rendered `style={{...}}` must keep working. `csp.styleAttributes: false` makes them strict too (user, 2026-10-23: 1a) | Fully strict (breaks `style={{...}}` in every app); compile static styles to classes |
| Report-only | `csp.reportOnly: true` sends the same policy as `Content-Security-Policy-Report-Only`: violations are reported, nothing is blocked, so an existing app can see what would break first (user, 2026-10-23: 2a) | On or `false` only |
| Violations in dev | Reported in the terminal and the error overlay, never fatal (roadmap open question 3) | Halt the render |
| Typed config | Every header, directive, relaxation and off switch is set in `fast.config.ts` under `security`, typed on `FastConfig` with a doc comment and default each, listed in `CONFIG_KEYS` (`packages/core/src/config/keys.ts`) so the validator, `fast config` and the docs table cover them. Literal unions where the value set is closed (`referrerPolicy`, COOP, CORP, Permissions-Policy features); source lists typed so `'unsafe-inline'` and `'unsafe-eval'` cannot be added to `scriptSrc` (each is its own named setting). A bad value is refused at load with the key path (user, 2026-10-23) | Untyped header map |
| App scripts under `'strict-dynamic'` | Browsers ignore host sources once `'strict-dynamic'` is present, so a `<script src>` the app writes in JSX gets the response nonce (hashed loader on hash pages) when its origin is same-origin or listed in `csp.scriptSrc`. Injected HTML, inline `<script>` bodies and unlisted origins stay blocked (user, 2026-10-23: a) | An explicit `trusted` prop; a documented limit |
| Scripts created in the browser | A `<script src>` created by Fast's runtime in the browser (client-rendered pages, client navigation) is trusted by `'strict-dynamic'` whatever its origin. Documented as a limit of `'strict-dynamic'`; no client-side origin check (user, 2026-10-23: a) | Ship the allowed origins to the client and check there |
| Off switch | `security: { csp: false }` and `security: { headers: false }` turn each off, and each header can be set to `false` by name | None |

## The shape

```ts
// fast.config.ts: every field optional, each with a typed default
export default defineConfig({
  security: {
    csp: {
      scriptSrc: ["https://cdn.example.com"], // adds to the default; 'unsafe-inline' is a type error
      connectSrc: ["wss://realtime.example.com"],
      reportOnly: false,       // true: report violations, block nothing
      styleAttributes: true,   // false: style="..." attributes need the policy too
      reportTo: "/csp-report", // optional endpoint
    },                         // csp: false turns the CSP off
    headers: {
      hsts: { maxAge: 63072000, includeSubDomains: true, preload: false }, // production only
      referrerPolicy: "strict-origin-when-cross-origin",                   // literal union
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
      crossOriginOpenerPolicy: "same-origin",
      crossOriginResourcePolicy: "same-origin",
      contentTypeOptions: true, // each header also accepts false
    },                          // headers: false turns the non-CSP headers off
  },
});
```

The header set and defaults are the table in the roadmap's PRD-77 section: CSP (strict,
`'strict-dynamic'` on `script-src`, `frame-ancestors 'none'`), HSTS in production only,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` denying camera, microphone, geolocation and payment,
`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`.

## Functional requirements

**FR1 Deterministic inline content.** State serialization and every other inline block
Fast emits are byte-stable across renders of the same input, so hashes hold. A page
rendered twice in `static` mode is byte-identical.

**FR2 Nonces and hashes.** Every inline script and style Fast emits, including the Studio
launcher and HMR client in development, carries the per-request nonce or is covered by a
hash, by render mode as in Decisions.

**FR3 Header middleware.** The root middleware sets the header set on every HTML response,
and the non-CSP headers on every response. HSTS only in production.

**FR4 `security` config.** On `FastConfig`, fully typed (Decisions, "Typed config"): additive
source lists per directive, the named off switches, per-header `false`, `csp.reportOnly`,
`csp.styleAttributes`. Adding one origin changes that directive only, checked by diffing the
full policy. Every key is in `CONFIG_KEYS`; a wrong value fails type checking and is refused at
load; `fast config` prints the resolved headers.

**FR5 Visible violations in dev.** A CSP violation in development appears in the terminal
and the error overlay, naming the directive and the blocked source.

## Testing

- Unit: deterministic serialization; policy building; additive relaxation.
- CLI: headers present in dev and start; HSTS only in production; each off switch.
- e2e: a browser sweep across all five render modes with the policy enforced, pages working; static-mode hashes recomputed from the served bytes; Studio and HMR working under the policy.

## Migration

- Add "no security headers" to the `docs/README.md` gap list in the first commit, then remove it when this ships (roadmap, "A note on honesty").
- New docs page "Security headers and CSP"; `PRODUCT.md`.
- Apps that load third-party scripts (`apps/website`) add their origins.
- `create-fast` templates; `sync-create-fast`.

## Out of scope

- Subresource Integrity for third-party scripts (a follow-up, per the roadmap).
- Rate limiting (PRD-72), CSRF and cookies (PRD-78), the production preflight (PRD-60).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-23 | Server-rendered `style={{...}}` becomes a `style` attribute a strict `style-src` blocks (10 route files in `apps/website`) | Allow style attributes by default, `csp.styleAttributes: false` to tighten (user: 1a) | Decisions |
| 2026-10-23 | Overlapping server renders shared hydration ids and state (found in task 1) | Shipped to `main` early as a hotfix, `36c7a10` (user: a) | Task 1 |
| 2026-10-23 | Existing apps need a way to see what would break | `csp.reportOnly` (user: 2a) | Decisions, FR4, task 3 |
| 2026-10-23 | `'strict-dynamic'` makes `scriptSrc` origins inert, so the PRD's own CDN example would not work (found in task 3) | App JSX `<script src>` from an allowed origin gets the nonce or a hashed loader (user: a) | Decisions |
| 2026-10-23 | Server-side check by scanning HTML was bypassable (whitespace, entities, duplicate `src`) | Decide at render time from the JSX prop, resolved with `new URL`; raw HTML is never trusted (PM, on review) | Task 3 |
| 2026-10-23 | Browser-created scripts skip the origin check | Documented limit (user: a) | Decisions, task 5 docs |
| 2026-10-23 | "Make sure all should be manageable with fast.config.ts with typesafety" | Every setting typed on `FastConfig`, listed in `CONFIG_KEYS`, refused at load when wrong | Decisions "Typed config", FR4, The shape |
