# PRD - PRD-41: Website landing page

**Type:** feature
**Services:** `apps/website`
**Depends on:** PRD-74 task 5 (page/route rename)
**Approved:** 2026-10-10 (rewrite against apps/website)

## Overview

The landing page is built (`pages/page.tsx`, `pages/index.tsx` after PRD-74
task 5). It sells the core claim: components run once and only the DOM nodes
that read a changed signal update. Sections as shipped, top to bottom:

1. **Hero.** Badge "Fine-grained reactivity for the modern web", headline
   "Build faster with ...", a subtitle, three CTAs (Get Started to `/docs`,
   View Examples to `/examples`, SSE Showcase to `/sse`), and a static code
   block of a `Counter` with `state()` and `compute()`.
2. **Why Fast.** Four cards: Fine-Grained Reactivity, Components Run Once,
   Batteries Included, Bun-First.
3. **Try It Live.** A counter on real `state()` and `compute()` with Doubled
   and a render count. A probe on 2026-10-10 read "ran 1 time" on first load
   and after a reload.
4. **React vs Fast.** Two code blocks, "React 19 + Compiler" and "Fast".
5. **Five Primitives. Entire Stack.** Cards for `state`, `store`, `compute`,
   `query`, `form` with a one-liner and a snippet. The snippets match the
   current signatures (`form({ fields })`, `query(getter)`).
6. **Get Started in Seconds.** Terminal block: `bun create fast my-app`,
   `cd my-app`, `bun fast dev`, then the dev URLs, and two CTAs (Read the Docs,
   Compare with React).

Differences from the old spec and defects found:

- The old spec asked for CTAs "Get Started" and "View Docs"; the page has Get
  Started, View Examples and SSE Showcase.
- The old spec's fourth card was "No virtual DOM"; the page has "Bun-First"
  (no virtual DOM is folded into the Fine-Grained Reactivity card).
- The old spec asked for an animated code snippet; the hero block is static.
- Card icons render as literal text. `FEATURES[].icon` holds strings like
  `"&#9889;"`, and string children go through `escapeHtml`
  (`packages/core/src/dom/h.ts`), so the page shows `&#9889;` (confirmed in
  the probe).
- The terminal block prints `Studio: http://localhost:3001`. Studio is
  same-origin at `/__studio` (`packages/cli/src/studio/index.ts`).
- At 375px the page is 1021px wide: the React vs Fast grid is `1fr 1fr` at
  every width, and the code blocks do not shrink.

## Decisions

| Question | Decision |
|---|---|
| Spec vs shipped page | The spec follows the shipped page; the old spec's differences are recorded here, not reverted |
| Hero CTAs | As shipped (Get Started, View Examples, SSE Showcase), pending the open question on the SSE CTA |
| Fourth card | "Bun-First", as shipped |
| Hero code block | Static. Animation is dropped from the spec unless the open question says otherwise |
| Render count proof | Module-level counter as shipped; e2e must prove it reads 1 after clicks and after a reload |
| Icons | Real characters (or inline SVG), not HTML entity strings |
| Dev URLs in the terminal block | Match what `fast dev` prints: the app URL and Studio at `/__studio` |

## Functional requirements

**FR1 Hero.** Badge, headline, subtitle, the CTAs in Decisions with working
targets, and the static `Counter` code block.

**FR2 Why Fast.** Four cards with a visible icon glyph, a title and a
description. No literal `&#` text on the page.

**FR3 Live demo.** `+` and `-` change the count; Doubled follows; the render
count reads 1 throughout and after a reload. Only the count and Doubled text
nodes change on a click.

**FR4 Comparison and primitives.** The React 19 + Compiler and Fast blocks
stack on narrow screens. Five primitive cards whose snippets type-check
against `@fast/core`.

**FR5 Get started.** The commands work against the current `create-fast`
(`bun create fast my-app`, then `bun fast dev` from the template's `fast dev`
script), and the printed URLs match the CLI. The two CTAs link to `/docs` and
`/compare`.

**FR6 Mobile.** No horizontal scroll at 375px.

## Testing

- e2e `apps/website/e2e/landing.spec.ts`: every section heading present; CTA
  hrefs; no `&#` text in the body; clicking `+` three times shows 3 and
  Doubled 6 while the render count stays 1, and a reload still shows 1; a
  MutationObserver confirms a click only touches the count and Doubled text
  nodes; `scrollWidth` equals the viewport at 375px.
- Typecheck the primitive snippets by extracting them into a test fixture, or
  keep them in a `_`-prefixed module that is both imported for display and
  compiled by `tsc`.

## Open questions

- Hero CTAs: keep the SSE Showcase CTA (it points at a demo page no PRD owns),
  or return to the old spec's Get Started plus View Docs?
- Hero code block: keep it static (as shipped), or build the animation the
  old spec asked for?
- Fourth card: keep "Bun-First", or restore "No virtual DOM"?

## Out of scope

- Layout, nav and footer (PRD-40).
- The full comparison page (PRD-44); this page keeps one short React vs Fast
  snippet.
