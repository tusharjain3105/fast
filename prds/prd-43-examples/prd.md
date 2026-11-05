# PRD - PRD-43: Website interactive examples

**Type:** feature
**Services:** `apps/website`
**Depends on:** PRD-74 task 5 (page/route rename)
**Approved:** 2026-10-10 (rewrite against apps/website)

## Overview

`/examples` and eight example pages exist. Each page wraps its content in
`ExampleShell` (`routes/examples/_shell.tsx`, a left sidebar listing all
examples with the current one marked), shows a live demo, a "Fast" source
panel, and a three-way code comparison with React and Solid. After PRD-74
task 5 the files are `routes/examples/index.tsx` and
`routes/examples/<name>/index.tsx`.

| Route | Shown as | Running code |
|---|---|---|
| `/examples/counter` | `state()` + `compute()` | Matches: increment, decrement, reset, Doubled, isEven, mount count |
| `/examples/todo` | `store()` + For + Show | `store`, `compute` filters, `<For>`; no `<Show>` |
| `/examples/form` | `form()` | Hand-rolled `state()` and `compute()` per field ("form() may have SSR issues"); the source panel shows `form()` |
| `/examples/search` | `query()` + debounce | `compute()` over `MOCK_DATA` with a manual `setTimeout`; the source panel shows `query()`, `<Show>` and `<For>` |
| `/examples/control-flow` | Show + For + Switch | `state()`, `store()` and inline conditionals or `.map()`; the source panel shows `<Show>`, `<For>`, `<Switch>` |
| `/examples/fine-grained` | `state()` + `compute()` | Not in the old spec |
| `/examples/independent-signals` | `state()` + `compute()` | Not in the old spec |
| `/examples/peek` | `state.peek()` + `compute.peek()` | Not in the old spec |

Gaps against the old spec:

- No prev/next navigation (the sidebar is the only way between examples).
- No `CodeBlock` component and no syntax highlighting: every page inlines its
  own `<pre>` with one text colour. The landing and compare pages each define
  their own copy as well.
- Form, Search and Control Flow display code that is not what runs. The page
  claims to demonstrate a primitive it does not use.
- At 375px every example page is 424px wide (the `14rem` sidebar never
  collapses and the demo grids are `1fr 1fr` / `1fr 1fr 1fr`).
- No e2e coverage for any example.

## Decisions

| Question | Decision |
|---|---|
| Example set | The eight shipped examples; the three extra ones are kept |
| Navigation | Keep the shell sidebar, add prev/next links at the foot of each example in sidebar order |
| Shown code is running code | The Fast source panel shows the code of the running demo. Form uses `form()`, Search uses `query()` with a debounced key, Control Flow uses `<Show>`, `<For>`, `<Switch>`/`<Match>` |
| A primitive that fails under SSR | File a framework bug and fix it there; do not hand-roll the primitive in the demo |
| Code display | One shared `CodeBlock` in `routes/_ui/CodeBlock.tsx` with build-time or SSR syntax highlighting, used by every example (landing and compare may adopt it) |
| React and Solid panels | Kept as shipped |
| Mobile | Below `md` the shell sidebar becomes a top bar or select; demo and code grids stack |

## Functional requirements

**FR1 Index and shell.** `/examples` shows one card per example linking to
it. The shell marks the current example; prev/next links follow the sidebar
order (no prev on the first, no next on the last). No horizontal scroll at
375px.

**FR2 CodeBlock.** `CodeBlock({ code, lang })` renders highlighted tokens
(keywords, strings, comments in distinct classes) on the server, so SSR HTML
is already coloured, and every example uses it.

**FR3 Built demos are proven.** Counter, Todo, Fine-Grained, Independent
Signals and Peek behave as their copy says: counter increments, resets,
doubles and keeps mount count 1; todo adds, toggles, removes and filters
(all, active, completed) with a live remaining count; the other three show
the update isolation they describe.

**FR4 Form and Search run their primitive.** Form uses `form({ fields,
onSubmit })` with email and password validation, and shows dirty, touched,
error and submitting state live. Search uses `query()` keyed on a debounced
term, and shows loading, error and success states. The displayed source is the
running code.

**FR5 Control Flow runs its primitives.** Show toggles content with a
fallback; For adds, removes and reorders keyed items; Switch/Match picks a
branch from a status selector. The displayed source is the running code, and
each demo has a one-paragraph note.

## Testing

- e2e `apps/website/e2e/examples.spec.ts`: index shows eight cards with
  working links; sidebar marks the current example; prev/next order; 375px
  `scrollWidth` equals the viewport on the index and every example.
- e2e per demo for FR3 to FR5 behaviour (counts, filters, validation
  messages, loading then results, branch switching).
- Unit test `apps/website/tests/examples-source.test.ts`: for Form, Search and
  Control Flow, every Fast primitive named in the displayed source (`form(`,
  `query(`, `<Show`, `<For`, `<Switch`, `<Match`) is imported and called by
  the running module.
- Unit test for `CodeBlock`: SSR output wraps keywords, strings and comments
  in token elements.

## Open questions

- Keep the three examples the old spec did not list (fine-grained,
  independent-signals, peek), or fold them into Counter?
- Prev/next: still wanted now that the shell sidebar links every example?
- Keep the React and Solid comparison panels on every example, or leave
  comparisons to the compare page (PRD-44)?
- Highlighting: a dependency (for example Shiki at build time) or a small
  in-repo tokenizer?

## Out of scope

- The compare page's code blocks (PRD-44) and landing (PRD-41), beyond
  allowing them to import the shared `CodeBlock`.
- Framework fixes a demo surfaces; those get their own PRD or bug.
