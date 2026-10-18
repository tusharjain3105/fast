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
| Delivery | A framework middleware at the root of the PRD-48 chain (roadmap decision 4) | A special case in the dispatcher |
| Nonce or hash | `'nonce-<per-request>'` for `ssr` and `client` pages; `'sha256-<digest>'` for `static`, `isr` and `ppr`, whose HTML is generated once (roadmap, "The hard part") | Nonces everywhere (a constant nonce in static HTML protects nothing) |
| COEP | Not defaulted on; it breaks third-party embeds and nothing in Fast needs it (roadmap) | On |
| Scaffold | create-fast writes a commented `security` example in `fast.config.ts` showing how to add one script origin (PM, 2026-10-18; answers the roadmap's open question 2) | Nothing in the scaffold |
| Off switch | `security: { csp: false }` and `security: { headers: false }` turn each off, and each header can be set to `false` by name | None |

## The shape

```ts
// fast.config.ts
export default defineConfig({
  security: {
    // Allow one more script origin. Everything else in the default policy stays.
    // scriptSrc: ["https://cdn.example.com"],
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

**FR4 `security` config.** On `FastConfig`: additive source lists per directive, the
named off switches, and per-header `false`. Adding one origin changes that directive
only, checked by diffing the full policy.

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
