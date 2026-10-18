# PRD - PRD-121: `LayoutProps` types a layout's children

**Type:** developer experience
**Services:** `@fast/core`
**Depends on:** PRD-110 (nested layouts)
**Approved:** 2026-10-18 (user: "add/extend it to LayoutProps and PageProps", then option a)

## Overview

A layout is called with `{ children }`, but Fast exports no type for it, so every layout hand-writes
`{ children }: { children: Node }`. `PageProps` (`packages/core/src/router/loader.ts`) types a page's
`data` and `params` only.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| New type | `export interface LayoutProps { children: Node }` from `@fast/core`, next to `PageProps` | A generic route props type |
| `children` on `PageProps` | Not added: a page never receives children, so it would always be undefined (user, option a) | `children?: Node` on `PageProps`; a shared `RouteProps` base |
| Off switch | None: a type only, opt-in by use | |

## Functional requirements

**FR1** `import { type LayoutProps } from "@fast/core"`; `export default function ({ children }: LayoutProps)`
type-checks and `children` is `Node`.
**FR2** Docs, the `create-fast` starter and in-repo apps use `LayoutProps` for their layouts (not
`apps/sample`, which is the user's).
**FR3** The scanner's "export the layout component as default" hint shows `LayoutProps`.

## Testing

- Type test covered by `bun run check`.
- Existing layout e2e stay green after the starter and docs switch.
