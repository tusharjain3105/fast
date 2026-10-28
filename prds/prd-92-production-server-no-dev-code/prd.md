# PRD - PRD-92: A production server ships no dev code

**Type:** feature (build output)
**Services:** `@fast/cli`
**Depends on:** PRD-68 (Fast's own server) if it lands first; otherwise none
**Approved:** 2026-10-11

## Overview

`fast build` writes a server entry that imports the whole CLI
(`packages/cli/src/index.ts:3226-3233`: `server-boot.ts` sets `argv` to
`fast start` and imports `cli/src/index.ts`). So the production server bundle
carries the compiler, oxc-parser, the dev server, HMR and Studio, kept off at
runtime only by `isDev` checks. That costs bundle size and cold start, widens the
attack surface of a production process, and contradicts the "dev only"
requirements of Studio work (PRD-85). Raised by the PRD-85 handover.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Shape | A dedicated production server entry (`packages/cli/src/start.ts` or similar) that imports only what `fast start` needs; `fast build` bundles that entry | Tree-shaking hints inside `index.ts` (fragile; one stray import brings it all back) |
| Guard | A build-time check fails the build if the server bundle contains dev-only modules (compiler, oxc-parser, Studio, HMR) | A size budget only |
| Off switch | None: build output only, behaviour of `fast start` unchanged | |

## Functional requirements

**FR1 Production entry.** The server bundle `fast build` writes imports a
production entry, not the CLI. `fast start` behaves exactly as before.

**FR2 No dev modules.** The built server bundle contains no compiler,
oxc-parser, dev server, HMR or Studio code; the build fails naming the module if
one sneaks in.

**FR3 Measured.** Bundle size and cold start before and after are recorded in
the solution note (PRD-79's `self` suite cold start, and the bundle size).

## Testing

- CLI test: build a fixture app and assert the server bundle has none of the
  dev-only modules; a deliberately added dev import fails the build.
- `playwright.production.config.ts` and `playwright.start.config.ts` pass.
- `verify:scaffold` full matrix.

## Out of scope

- Changing what `fast start` does at runtime.
