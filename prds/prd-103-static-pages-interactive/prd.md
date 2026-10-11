# PRD - PRD-103: Static, ISR and PPR pages are interactive

**Type:** bug fix (with an opt-out)
**Services:** `@fast/cli`, `@fast/core`, docs
**Depends on:** nothing (builds on PRD-84's hydration by row and PRD-95's boundary markers)
**Approved:** 2026-10-11 (PM, on the user's delegation; found by the PRD-101 PPR e2e)

## Overview

A page with `renderMode` `"static"`, `"isr"` or `"ppr"` is sent with no client JavaScript
(`packages/cli/src/index.ts` ~2473-2479, `isStaticMode`). The comment gives the reason: booting the SPA
re-ran the component and overwrote the cached HTML (a `new Date()` demo), so "navigation is via full page
loads". As a result every interactive element on these pages is dead: event handlers, `query()`,
synthetic events, `bind:`. In PPR, a `<Dynamic>` hole is patched in as HTML
(`buildPatchScript`, `patchDynamicHoles`) and its `data-fast-ev` markers are never read. The new PPR
e2e (`tests/e2e/ppr.spec.ts`) records it as a `fixme`.

The original reason is gone: since PRD-84 hydration adopts the server DOM without re-rendering, with
event and control-flow ids aligned, so hydrating a cached page leaves its HTML in place.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Default | Static, ISR and PPR pages hydrate, like SSR pages | Stay zero-JS |
| Off switch | `export const hydrate = false` keeps a page JS-free (no client script at all) | App-wide only |
| PPR holes | After a hole is patched in, it is hydrated in place (a scoped hydration, like a nav partial) | Re-render holes on the client |
| Client navigation | These pages join SPA navigation like SSR pages | Full page loads only |
| Cached text that differs on the client (`new Date()`) | Hydration keeps the server text; documented | Re-render |

## Functional requirements

**FR1** On static, ISR and PPR pages, handlers, `query()`, synthetic events and `bind:` work after load,
in `fast dev` and `fast start`, and the server HTML is not replaced.
**FR2** In PPR, interactive content inside a `<Dynamic>` hole works once the hole is patched in.
**FR3** `export const hydrate = false` sends no client script for that page.
**FR4** Docs for render modes say pages are interactive by default and how to opt out.

## Testing

- Flip `tests/e2e/ppr.spec.ts` item 3 from `fixme` to a normal test; add the same for static and ISR
  pages, in the root and production configs.
- A test that `hydrate = false` sends no module script.
