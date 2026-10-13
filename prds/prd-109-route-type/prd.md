# PRD - PRD-109: A `Route` type that lists every route export

**Type:** feature (types and developer guidance; no runtime behaviour change)
**Services:** `@fast/core` (types), `@fast/cli` (`.fast/routes.d.ts` generator, dev and build
warnings), `@fast/compiler` (export reading), docs
**Depends on:** nothing. It builds on PRD-88's generated `RouteMap` in `.fast/routes.d.ts`.
**Approved:** 2026-10-14 by the user: "provide a Route type which can have all named exports for
ease of user's guidance". The design below is the PM's (on the user's delegation).

## Overview

In Fast, a route file's exports decide what it is (PRD-74): `default` is the page, `GET`...`OPTIONS`
are handlers, and `loader`, `path`, `renderMode`, `revalidate`, `params`, `pprPatchDelay`,
`navigation`, `socket` and others configure it. Nothing lists them in one place. Editors cannot
autocomplete them, and a typo (`export const renderMod = "static"`) is silently ignored, so the
page quietly stays SSR.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Shape | `import type { Route } from "@fast/core"`: an interface with one optional member per route export, each with JSDoc (what it does, its default, an example). Generic over the URL: `Route<"/users/:id">` types `params`, `loader` and the handlers | One `export const route = {...}` object, which would change the "exports decide" model |
| Use | Per export, opt-in: `export const renderMode: Route["renderMode"] = "isr";` or `export const GET: Route<"/u/:id">["GET"] = (ctx) => ...` | Required annotations |
| Whole-file check, with no annotations | The generated `.fast/routes.d.ts` checks each route module against `Route<path>` (a `satisfies`-style assertion per file), so `tsc` and the editor flag a wrong type on any export, e.g. `revalidate = "60"` | Runtime validation only |
| Unknown exports | Only near misses warn: a name a small edit away from a known export, or differing only in case (`renderMod`, `RenderMode`), once per file in `fast dev` and `fast build`, with "did you mean". Helper exports and any export whose value is a `query(...)` call never warn: Fast awaits module-level queries of any name during SSR (found by the implementer, 2026-10-14) | Warn on every unknown export (would flag `articlesQuery` and helpers); an error; silence |
| Deprecated `guard` | Listed in `Route` with `@deprecated` | Left out |
| Source of truth | One list in `@fast/core` (names, kinds, defaults). The type, the warning and the docs table are generated from or checked against it, so they cannot drift | Hand-kept copies |
| Off switch | Annotations are opt-in. The warning can be turned off with `routes: { warnUnknownExports: false }` in `fast.config.ts` | None |

## Functional requirements

**FR1** `Route` (and `Route<P>`) is exported from `@fast/core` as a type, with a JSDoc member for
every export Fast reads today. A test fails if the CLI or core reads a route export that `Route`
does not list.
**FR2** `Route<P>` types `params`, `loader` arguments and the handler context from the route's
URL, consistent with `Ctx<P>`, `LoaderArgs<P>` and `PageProps`.
**FR3** `.fast/routes.d.ts` makes `tsc` report a wrongly typed route export in any route file,
with no annotation in that file.
**FR4** A near-miss export name warns once in `fast dev` and `fast build` with a "did you mean"
suggestion; helper exports and `query()` exports never warn; the config key turns it off.
**FR5** The docs have a "Route exports" reference table generated from or checked against the
same list, and `docs/routing/export-based-routing.mdx` shows the `Route` type.

## Testing

- A type test (`tsc` on fixture files) for FR2 and FR3: a correct file passes, and a wrongly
  typed `revalidate` or `renderMode` fails.
- A drift test for FR1 and FR5.
- CLI tests for the warning, its suggestion, the exemptions and the off switch.
