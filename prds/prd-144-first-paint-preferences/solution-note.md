# PRD-144 solution note

## What shipped

- **Config (task 1).** `preferences` in `fast.config.ts` declares typed preferences (listed values, numbers, string patterns, `system` from a media query) and how each applies to `<html>` (attribute, class, CSS variable, `color-scheme`, or an `apply` escape hatch checked for self-containment at build).
- **Head script.** Fast emits a small fixed-per-build head script that applies stored choices before first paint: hashed on static, isr and ppr pages, nonced on ssr and dev, with no CSP relaxation. SSR pages also get the attributes from the cookie directly. With no preferences configured, nothing is emitted.
- **`preference(name)` (task 2).** Typed writable state: a write updates `<html>`, the `fast-pref-<name>` cookie and other tabs; hydration keeps the script's values; `.applied` is the resolved value (e.g. `system` resolved to `dark`).
- **Proof and docs (task 3).** First-frame e2e in every render mode, dev and start, JavaScript off, tampered cookies. `docs/rendering/preferences.mdx`. landing-v2 uses `preference("theme")` and is static again.

## Decided

| Decision | By |
|---|---|
| Default `system`, a general mechanism with custom preferences and an `apply` escape hatch, its own PRD before PRD-140 | User, 2026-10-25 |
| First of a duplicated cookie name wins, for every cookie (head script and server agree) | PM, not asked, 2026-10-28 |
| String CSS values refuse quotes and parentheses (so quoted font stacks are refused) | PM, not asked |
| A blocked head script falls back to configured defaults carried in `data-fast-prefs`; a page with no script tag (bare error pages) still has no preferences | PM, not asked |
| landing-v2 drops the old theme cookie and localStorage migration | PM, not asked (pre-launch site) |

## What running it found

- **Caught in close-out:** a cached page that read a preference fell back to BYPASS and could put one visitor's choice into shared HTML; fixed (`c61cbde8`) with tests for isr, ppr and built static pages in dev and start.
- **Review caught:** missing-script hard failure, duplicate-cookie disagreement between server and script, unbalanced quotes in CSS values, a narrow slow-pattern warning.
- **Not fixed, for later:** other tabs follow only once their page calls `preference(name)`; the slow-pattern warning also fires on harmless alternations; Fast's bare error pages carry no script.

## Counts

- `bun run test`: 5477 pass, 16 skip, 2 fail (the known bench CSP nonce tests).
- `bun run check` clean; `verify:scaffold` 318/318; e2e 303, 35, 15 (+1 flaky network test), 17, 80, 71 suite by suite, after network drops broke two full runs.
