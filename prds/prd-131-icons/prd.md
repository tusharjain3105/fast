# PRD - PRD-131: Icons from any Iconify set, compiled to inline SVG, with IntelliSense

**Type:** feature
**Services:** `@fast/compiler`, `@fast/cli`, `@fast/core` (types), create-fast, docs
**Depends on:** PRD-126 (typed config, for the `icons` block)
**Approved:** 2026-10-18 (user: option a, with SVG-as-component; "will it support intellisense?" yes)

## Overview

Fast has no icon story. An `.svg` import is a URL (`<img src>`), which cannot take `currentColor` or CSS
sizing, and React icon packages (`lucide-react`, `react-icons`) do not work because their icons are React
components.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Source | Iconify icon data: per-set packages (`@iconify-json/<set>`) or the full `@iconify/json`, installed by the app as dev dependencies | A Fast-maintained `@fast/icons` (one set, upkeep) |
| Import forms | `import Home from "~icons/lucide/home"` and `import { Home } from "~icons/lucide"` (PascalCase of the icon name) | Path form only |
| Output | The compiler turns each imported icon into a component that renders inline `<svg>`; only imported icons ship; no runtime icon library | Runtime fetch; sprite sheet |
| Props | `class`/`className`, `style`, `width`/`height` (default `1em`), `aria-label`, `title`, and SVG attributes. `fill`/`stroke` follow `currentColor`. Without `aria-label` or `title`, `aria-hidden="true"`; with one, `role="img"` | |
| IntelliSense | `fast dev` and `fast build` write `.fast/icons.d.ts`: one `declare module "~icons/<set>/<name>"` per icon and one `"~icons/<set>"` module with named exports, for every installed `@iconify-json/*` set. A misspelt icon is a type error. With the full `@iconify/json`, only sets listed in `icons.sets` are typed, to keep the editor fast | Wildcard `~icons/*` only (no completion) |
| SVG files as components | `import Logo from "./logo.svg?component"` gives the same component shape from a local file (plain `.svg` stays a URL) | Change `.svg` default (breaking) |
| Config | `icons: { sets?: string[], scale?: number, defaultClass?: string }` in `fast.config.ts`, typed through PRD-126's `FastConfig` | |
| create-fast | The Tailwind/UI option adds `@iconify-json/lucide` and uses one icon in the template | Always |
| Missing set or icon | Compile error naming the import, the set and the install command (`bun add -d @iconify-json/lucide`) | Empty SVG |
| Off switch | Opt-in: nothing happens unless code imports from `~icons/` or uses `?component` | |

## Functional requirements

**FR1** Both import forms render the icon inline in SSR, hydration and client navigation, in dev, build and start.
**FR2** Only imported icons appear in the client bundle (measured).
**FR3** `.fast/icons.d.ts` gives path and named-import completion and a type error for an unknown icon.
**FR4** `?component` SVG imports render inline with the same props.
**FR5** Accessibility defaults as in the Decisions table.

## Testing

- Compiler unit tests for both forms, unknown icon/set errors, props and a11y attributes.
- Type test: an unknown icon name fails `tsc`.
- e2e: a fixture page with a set icon and a `?component` SVG, styled by `class` and `currentColor`.
- Bundle test: one imported icon adds only its own SVG.
