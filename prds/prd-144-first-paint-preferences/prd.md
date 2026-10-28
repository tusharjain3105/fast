# PRD - PRD-144: User preferences are right on the first paint, in every render mode, with no CSP relaxation

**Type:** feature
**Services:** `@fast/core` (config, `preference()`), `@fast/cli` (head script, SSR attribute), docs, `apps/landing-v2`
**Depends on:** PRD-77 (hashes and nonces for Fast's own inline scripts). Shares PRD-140's cookie format.
**Approved:** 2026-10-25 (user: "go as you recommend and develop it. Add to landing-v2 but don't rebuild itself unnecessarily"; recommendations taken: default `system`, a general mechanism with custom preferences and an `apply` escape hatch, its own PRD before PRD-140)

## Overview

A static page is one HTML file for everyone, so it cannot know a visitor's theme, density or sidebar choice. Applying the choice after hydration flashes the default first; `apps/landing-v2` showed dark for a moment for a light user (2026-10-25). The usual fix, an inline `<head>` script, is blocked by Fast's strict CSP when the app writes it. Fast can emit it itself: its own inline scripts are hashed on static pages and nonced on SSR pages (PRD-77), so a script whose content is fixed per build passes the policy.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Mechanism | Three layers: (1) CSS: `system` defaults follow media queries, plus `<meta name="color-scheme">`; (2) a Fast-emitted head script, fixed per build, hashed or nonced, reads the preference cookie and applies each preference to `<html>` before the body paints; (3) on `ssr` pages `fast start` writes the attributes into the HTML from the request cookie | A per-request render for every page; CSS only, no choice |
| Declaration | `preferences` in `fast.config.ts`, typed: any name; `values` (list), `type: "number"` (`min`, `max`, `step`) or `type: "string"` (`pattern`); `default` a value or `"system"` with `system: { query, match, else }`; `target`: an `<html>` attribute (default `data-<name>`), `{ class: prefix }` or `{ cssVar }`; optional `apply(value, html)` | Theme only |
| Custom `apply` | Its source is copied into the head script at build (stable hash); it receives only a validated value and the `<html>` element; it must be self-contained (no imports, no outer variables), checked at build with a clear error | No escape hatch |
| Default | `"system"` where a media query fits; otherwise the declared value | `light` |
| Storage | One cookie per preference (`fast-pref-<name>`), not `HttpOnly` (the script reads it), `SameSite=Lax`, `Path=/`, one year; exempt from PRD-78's `HttpOnly` default by design; never for secrets | `localStorage` (the server cannot read it) |
| Validation | The script and the server apply only values that pass the declared list, range or pattern; anything else is ignored. Only `setAttribute`, `classList` and `style.setProperty` are used: no `innerHTML`, no `eval` | |
| Runtime | `preference(name)` is a typed writable state (`"light" \| "dark" \| "system"`, `number`, ...); a write updates `<html>`, the cookie and other open tabs; during hydration it reads what the head script applied; a read-only `.applied` gives the resolved value (`"system"` resolved through its media query), so a toggle works on the first click (user, 2026-10-25: a) | |
| Visible text depending on a preference | Hydration keeps the server text and updates it after; the docs recommend CSS attribute selectors, which never flash | |
| Cost when unused | An app without `preferences` emits nothing | |
| Off switch | Opt-in: no `preferences`, no script | |

## The shape

```ts
// fast.config.ts
preferences: {
  theme: { values: ["light", "dark"], default: "system",
           system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" } },
  fontScale: { type: "number", min: 0.8, max: 1.6, step: 0.05, default: 1, target: { cssVar: "--font-scale" } },
  density: { values: ["comfortable", "compact"], default: "comfortable",
             apply: (value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px") },
}

// a component
const theme = preference("theme");
<button onClick={() => (theme.value = theme.applied === "dark" ? "light" : "dark")}>Theme</button>
```

## Functional requirements

**FR1 First paint.** With a stored choice, the first animation frame of a `static`, `isr`, `ppr` and `ssr` page already has every preference applied to `<html>`; with none, `system` defaults follow their media query through CSS, with JavaScript off too.

**FR2 Security.** The head script passes the default strict CSP (hash on cached pages, nonce on `ssr`) with no new source; a tampered cookie (unknown value, out of range, failing pattern, markup) changes nothing; `apply` that is not self-contained fails the build.

**FR3 Runtime.** `preference(name)` is typed from the config; a write updates `<html>`, the cookie and another open tab; hydration does not undo what the head script applied.

**FR4 Cost.** The script is under 1 KB for a theme-only config, plus about 250 bytes per further preference (user, 2026-10-25: b) and runs in under 1 ms; no new request; static HTML stays cacheable (no `Vary: Cookie`); nothing is emitted without `preferences`.

## Testing

- Unit: config validation and types; value validation; script generation is deterministic (same config, same bytes, same hash); `apply` self-containment check.
- CLI: the script in every render mode with its hash or nonce in the CSP; `ssr` pages carry the attributes from the cookie; nothing emitted without `preferences`.
- e2e (dev and start): first-frame check (record `<html>` attributes in the first `requestAnimationFrame` from an init script) for each render mode with no cookie, each value, and tampered values; JavaScript off follows the OS; cross-tab update; no CSP violation.

## Migration

- `apps/landing-v2`: declare `theme` (default `light`, as the user asked for this page) in `fast.config.ts`, replace the page's own cookie and loader with `preference("theme")`, and move it back to `static`. Change only the theme wiring; do not rebuild the page.
- Docs: a "Preferences" page; `docs/tooling/config.mdx` rows from `CONFIG_KEYS`; PRD-140 cross-reference.

## Out of scope

- Content that differs by preference beyond attributes, classes and CSS variables (PRD-140 persisted state).
- Locale and language (routing).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-25 | Toggle from `"system"` needs two clicks; the PRD example (1,272 bytes) is over 1 KB | `.applied` read-only (a); budget 1 KB theme-only plus about 250 bytes per preference (b) (user: "go as suggested") | Decisions "Runtime", FR4, The shape |
