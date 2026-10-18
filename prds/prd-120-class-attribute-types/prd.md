# PRD - PRD-120: `class` is a typed JSX attribute, same as `className`

**Type:** bug fix
**Services:** `@fast/core`, `@fast/compiler`
**Depends on:** none
**Approved:** 2026-10-18 (user: "I don't get autocomplete for class ... while we support both")

## Overview

Fast accepts both `class` and `className` on elements, but only `className` is declared in the JSX
types (`packages/core/src/jsx-runtime.ts`, `HTMLAttributes` and `SVGAttributes`). `class` compiles only
through the `[key: string]: unknown` fallback, so editors give no autocomplete, no type check and no
hover docs. The runtime treats `className` specially (SVG, reactive values, SSR, hydration); `class`
goes through the generic attribute path, so the two may not behave the same.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Types | `class?: MaybeReactive<string>` on `HTMLAttributes` and `SVGAttributes`, with the same JSDoc as `className` | Deprecate one |
| Runtime | `class` behaves exactly like `className`: static, reactive, SSR, hydration, SVG elements, components passing it through | Types only |
| Both given | Joined with a space, `class` first; dev builds do not warn | `className` wins; error |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** `class` autocompletes and type-checks on HTML and SVG elements (a type test: `class={1}` errors,
`class={compute(...)}` passes).
**FR2** `class` renders and updates the same as `className` in dev, SSR, hydration and SVG.
**FR3** `class` and `className` on one element produce both class lists.

## Testing

- Type test (tsc on a fixture) for FR1.
- Core unit tests: static and reactive `class` on HTML and SVG, client and SSR, both props together.
- e2e: a fixture page with a reactive `class` that hydrates and updates.
