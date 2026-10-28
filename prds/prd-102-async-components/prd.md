# PRD - PRD-102: Async components and streaming

**Type:** feature (design first)
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`, docs
**Depends on:** PRD-89 (loaders that return `query()`); designed together
**Status:** Draft, design pending the user's approval (task 1)

## Overview

The user asked for side-by-side parity with React and Next.js for async work. Fast has no async
components: data is awaited in a route `loader` or tracked with `query()`, code is split with
`lazy()` and `<Lazy>`, and a request renders once after loaders finish. Missing against React and
Next.js: `async` components (Next.js) or `use(promise)` (React), a general Suspense-style fallback
boundary, streaming HTML as data resolves, client-only components (`next/dynamic` with `ssr: false`),
and on-demand revalidation (PRD-80 plans `invalidate(key)`).

## Design questions for task 1

| Question | Options to weigh |
|---|---|
| How a component awaits | `async function` components; a `use()`-style read of a query; only loaders (status quo) |
| Fallback boundary | Reuse `<Dynamic>`; a new `<Suspense>`; `<Show when={q.loading}>` only |
| Streaming | Out-of-order streaming with placeholders patched by inline scripts; in-order; none |
| Hydration | How streamed holes hydrate with the row and boundary markers from PRD-84 and PRD-95 |
| Fine-grained fit | An async component runs once, so what re-runs when its inputs change |
| Client-only | `<ClientOnly>` or a `lazy(..., { ssr: false })` option |
| Off switch | Streaming opt-in per route or app-wide default |

## Functional requirements

Set by the approved design (task 1).
