# PRD - PRD-44: Website React comparison page

**Type:** feature
**Services:** `apps/website`
**Depends on:** PRD-74 task 5 (page/route rename)
**Approved:** 2026-10-10 (rewrite against apps/website)

## Overview

`/compare` is built (`pages/compare/page.tsx`, `pages/compare/index.tsx`
after PRD-74 task 5), titled "Fast vs React". Sections as shipped:

1. **The Rendering Model.** Two cards: "React: Re-render + Diff" (a five-step
   ordered list) and "Fast: Push-based Signals" (a three-step list), plus a
   note that React 19's compiler keeps the re-render and diff cycle.
2. **What React Compiler Does and Doesn't Do.** Two bullet lists.
3. **The Expensive Sibling Problem.** One React vs Fast `ComparisonRow`
   (rendered with `title=""`, an empty `<h3>`).
4. **Side-by-Side Comparisons.** Reactive Value, Derived State, Global State,
   Data Fetching.
5. **Feature Matrix.** 15 rows across React 18, React 19 + Compiler and Fast.
6. **Full-Stack: Assembly vs Built-in.** A Next.js stack list against a Fast
   stack list.
7. **Where React Wins.** Ecosystem, Community, Maturity, Hiring.

Gaps and defects:

- The old spec's Forms comparison (React Hook Form vs `form()`) is missing.
- The rendering-model "diagram" is two ordered lists, not a picture of the
  update flow.
- At 375px the page is 1005px wide: every grid is `1fr 1fr` and the matrix
  table does not scroll in its own box.
- The Fast stack card lists `fast/auth` and `fast/db` and ends "1 package.
  Zero config."; the workspace ships `@fast/core`, `@fast/cli` and `@fast/auth`
  as separate packages (`@fast/db` was removed in PRD-108).
- The expensive-sibling section and the compiler list say React Compiler
  cannot help when a counter and an expensive child share a parent. The
  compiler memoizes JSX elements whose inputs did not change, so a prop-less
  `<ExpensiveList />` in that example would be skipped. For a page that
  promises "an honest, technical comparison", the claim needs a narrower
  example or a correction (open question).
- No e2e coverage.

The repo also keeps reference comparisons in `docs/compare/` (Next.js, Astro,
TanStack Start), and PRD-79 plans measured benchmarks against existing
frameworks.

## Decisions

| Question | Decision |
|---|---|
| Section order | As shipped, with Forms added to Side-by-Side Comparisons |
| Forms comparison | React Hook Form (with a schema resolver) vs `form({ fields, onSubmit })` |
| Rendering-model diagram | An inline SVG per side showing the update path (state, component re-run, vDOM, diff, patch vs state, subscribed nodes); the text lists stay as captions |
| Package names | As the workspace ships them (`@fast/core`, `@fast/auth`) |
| Empty `ComparisonRow` title | The row gets a title or the heading is not rendered when the title is empty |
| Tone | Technical and fair; keep Where React Wins |
| Mobile | Grids stack below `md`; the matrix scrolls inside its own container |

## Functional requirements

**FR1 Shipped sections are proven.** Every section in the Overview renders
with its heading; the matrix has its 15 rows and three framework columns;
Where React Wins has four entries.

**FR2 Forms comparison.** A fifth Side-by-Side row: React Hook Form plus a
resolver against Fast `form()` with the same email and password rules. The
Fast snippet compiles against `@fast/core`.

**FR3 Rendering-model diagram.** Each card shows an SVG of its update path,
legible in the page's dark theme, with the ordered list kept as text for
screen readers.

**FR4 Mobile.** No horizontal scroll at 375px. Two-column grids stack, code
blocks scroll inside their own box, the matrix scrolls horizontally inside
its container.

**FR5 Accuracy.** Package names match the workspace; no empty headings; the
expensive-sibling and compiler claims are revised per the open question.

## Testing

- e2e `apps/website/e2e/compare.spec.ts`: section headings, 15 matrix rows,
  five Side-by-Side rows including Forms, an `<svg>` in each rendering-model
  card, no empty `h3`, `scrollWidth` equals the viewport at 375px.
- Unit test `apps/website/tests/compare-content.test.ts`: the page source has
  no `fast/auth`, `fast/db` or `from "fast"`; the Fast snippets type-check
  (extracted into a fixture or a `_`-prefixed module compiled by `tsc`).

## Open questions

- Expensive sibling: correct the claim (React Compiler does skip a memoized
  child with unchanged props), switch to an example the compiler cannot
  skip (a child that reads context or receives a changing prop), or drop the
  section?
- Full-stack card: keep a "1 package" message (if `@fast/core` is meant to
  re-export auth and db), or rewrite it to the real package list?
- Should the page cite PRD-79's measured numbers once they exist, or stay
  qualitative?
- Scope: React only (as shipped), or also link the `docs/compare/` pages for
  Next.js, Astro and TanStack Start?

## Out of scope

- Running or publishing benchmarks (PRD-79).
- The landing page's short React vs Fast snippet (PRD-41).
- A shared highlighted `CodeBlock` (PRD-43); this page may adopt it.
