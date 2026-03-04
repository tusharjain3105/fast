# PRD-11: SSR Pipeline

## Overview
Server-side rendering renders the full component tree to HTML on the server. Selective hydration marks only reactive boundaries with data attributes. On the client, the hydration runtime locates markers and wires up signal subscriptions — only components with tracked dependencies are hydrated.

## API Design

```ts
// Server entry
import { renderToString } from 'fast/server'

const html = await renderToString(<App />, { request, session })

// Output example (reactive boundary marked)
// <div>Hello <span data-fast-id="c1"><!-- fast -->World<!-- /fast --></span></div>

// Client hydration
import { hydrate } from 'fast/client'
hydrate(document.body, appSignals)
```

## Behaviour
- `renderToString()` executes the full component tree synchronously on the server, producing a complete HTML string
- `compute()` expressions within the tree are evaluated once and their output is inlined; the DOM node wrapping them is marked with `data-fast-id`
- `query()` calls during SSR are awaited; results are serialized into the HTML as a `<script>` tag for client reuse
- Client hydration reads `data-fast-id` markers, locates corresponding signal subscriptions, and wires them without re-rendering
- Non-reactive subtrees (no signal reads) produce plain HTML — no markers, no hydration cost
- `Fast.server` is a request-scoped context object containing `cookies`, `headers`, `session`, and `request`

## Constraints
- `renderToString()` is always async — it awaits all `query()` calls in the tree before resolving
- Hydration must not produce flash of unstyled/rehydrated content — initial server HTML is pixel-identical to post-hydration state
- `Fast.server` is `null` on the client — guard all server-only code with `if (Fast.server)`
- SSR does not execute `onMount` lifecycle handlers — they fire client-side after hydration

## Relationships
- JSX compiler (PRD-04) `h()` function operates in string mode during SSR instead of DOM mode
- query() (PRD-13) uses SSR short-circuit to call local route handlers directly without HTTP
- Elysia adapter (PRD-09) calls `renderToString()` within its route handlers
- Rendering modes (PRD-12) determine whether `renderToString()` runs per-request (SSR), at build (SSG), or on CDN (ISR)
