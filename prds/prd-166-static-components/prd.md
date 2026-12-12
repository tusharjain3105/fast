# PRD - PRD-166: A component that never changes ships no JavaScript

**Type:** feature
**Services:** `@fast/compiler`, `@fast/core`, `@fast/cli`, docs, `apps/portfolio`
**Depends on:** PRD-160 (static-by-default), PRD-84 (single evaluation), PRD-118 (branch swap)
**Status:** Approved 2026-12-12 (all rows, user: "sounds good")

## Overview

Fast renders a page on the server, then runs every layout and page component again in the
browser, because hydration is positional: global counters give each event, text and
control-flow marker an id, so every component function must run to keep them aligned
(`packages/core/src/ssr/hydrate.ts:478`). `fast build` ships a route module and everything it
imports; nothing is shipped per component. The only opt-out is `export const hydrate = false`
for a whole page, which also removes client navigation.

`prds/ROADMAP-launch.md:101` already decides: "Static components ship no JS. The compiler detects
them, with no annotation (option A)." PRD-160 left it as its own PRD. This is that PRD. Next.js
ships less JavaScript for content-heavy pages because a Server Component never reaches the
browser; this closes that gap without an annotation.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Detection | Compile time, per component, confirmed at render by an id count (user, 2026-12-12: option A) | Runtime tracking (one render proves nothing about other branches or props); an annotation (roadmap: none) |
| What is static | A component is static when it is pure: no `state`, `store`, `compute`, `query`, `form`, flow `use()`, `channel`, `live`, event handler, `onMount` or other lifecycle prop, reactive expression, `<Show>`, `<For>`, `<Switch>`, `<ErrorBoundary>`, `<Dynamic>`, `<Lazy>` or reactive `innerHTML`, and every component it renders is static or is passed in as `children` (user, 2026-12-12) | |
| Dynamic children | A static component may wrap dynamic children: its code stays on the server and the children still hydrate (user, 2026-12-12: "dynamic components should be okay to inject") | Treat any wrapper of dynamic content as non-static |
| Props | A static component that reads a prop in its markup is static only when every call site in the app passes a constant for that prop; otherwise it ships. A prop that is only forwarded or placed in `children` never blocks it (user, 2026-12-12) | Per-instance decision at runtime |
| Import graph | Local imports only, using the existing import graph; a component from a package ships (user, 2026-12-12) | Analyse packages |
| Dev parity | The strip runs in `fast dev` and `fast build` (user, 2026-12-12) | Build only |
| Client form | The client build replaces a static component with a stub that returns its `children` (or nothing) and its imports leave the client graph (user, 2026-12-12) | Keep the code and skip only the run |
| Wrong guess | A wrong "ships" costs bytes; a wrong "static" breaks the page, so every unknown ships (user, 2026-12-12) | |
| Dev warning | In dev, a component that was stripped but allocated ids on the server is reported with file and line (user, 2026-12-12) | Silent |
| Layouts | Static layouts and the navigation change are PRD-167 (user, 2026-12-12: "A + B"), which depends on this PRD | One PRD |
| Off switch | `hydration: { auto: false }` in `fast.config.ts` keeps every component as today (user, 2026-12-12) | |

## The shape

```tsx
// no annotation anywhere
function Card({ children }) {            // pure wrapper: static, its code never reaches the browser
  return <section class="card">{children}</section>;
}
function Price({ plan }) { return <b>{plan.price}</b>; }   // static if every call site passes a constant

<Card>
  <LikeButton />                         // dynamic child: still hydrates
</Card>
```

## Functional requirements

**FR1 Classification.** The compiler classifies every component in the app's local import graph
as `static` or `ships`, with the first reason it ships. Anything it cannot prove ships: a dynamic
`import()`, a spread of unknown props, a component passed through a variable, a package component.

**FR2 Props.** The props rule in Decisions: a read prop blocks static unless every call site
passes a constant; a forwarded prop or `children` never blocks it.

**FR3 Client output.** In `fast build` and in `fast dev` (`toClientSource`), a static component
becomes a stub and its imports drop out of the client chunks. A route's bundle no longer contains
the static component's markup text or its imports.

**FR4 Alignment.** The server's id counters match what the client counts with stubs in place,
including with dynamic children inside a static wrapper, inside `<Show>`, `<For>`, a PPR
`<Dynamic>` hole and an `<ErrorBoundary>`. A page with no static components is byte-identical to
today.

**FR5 Safety net.** In dev, a stripped component that allocated an id on the server is reported
naming file and line, and the page hydrates as if it were not stripped. `fast-state` carries
nothing for a stripped subtree.

**FR6 Tooling.** HMR and Studio show a stripped component as server-rendered. Editing it in
`fast dev` updates the page.

**FR7 Off switch.** `hydration: { auto: false }` disables FR3 and FR5; classification can still be
listed.

## Testing

A scenario matrix, one test file per row group, written first:

- **Compiler:** each feature that forces `ships` (state, store, compute, query, form, flow, handler,
  `onMount`, `<Show>`, `<For>`, `<Switch>`, `<ErrorBoundary>`, `<Dynamic>`, `<Lazy>`, reactive
  `innerHTML`, `ActiveLink`, a `preference()` read) and the unknowns (dynamic import, spread,
  variable component, package component); props cases (constant at all call sites, one dynamic call
  site, forwarded, children).
- **Hydration:** SSR then hydrate with stubs, zero warnings and aligned counters, for each wrapper
  (`<Show>`, `<For>`, `<Dynamic>` hole, `<ErrorBoundary>`, `<Outlet>`) and for dynamic children
  inside a static wrapper (`ssrThenHydrate` harness).
- **Features still work:** forms with no JS (PRD-49), flows, markdown pages (PRD-164), trusted
  `innerHTML` (PRD-163), PPR holes, `<Lazy>`, preferences, active links, CSP nonce sealing.
- **Production e2e (`tests/e2e-prod`):** a static component's text and imports are absent from the
  client chunks, the page hydrates with no console error, and client navigation works.
- **Size:** `bench/suites/self/src/bundle.ts` before and after on a page with static components.

## Migration

`docs/rendering/modes-and-hydration.mdx` and `docs/rendering/static-by-default.mdx` gain the
section; `PRODUCT.md`; `apps/portfolio` docs are the first adopter (markdown pages are static
components); `ROADMAP-launch.md` item 6 is closed by this PRD. No existing app changes behaviour
unless a component is provably static.

## Out of scope

- Static layouts and the navigation change: PRD-167.
- Streaming and async components: PRD-102.
- Analysing package components.
- An annotation or directive to force a component static.
