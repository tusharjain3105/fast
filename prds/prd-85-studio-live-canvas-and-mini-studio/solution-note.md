# PRD-85 solution note

Task 1 (dev source tags) is done: commits `16fd746`, `967201f`, `1a6629e` on
`feat/prd-85-live-canvas`. Tasks 2 to 5 are open.

## What shipped (task 1)

- With the devtools option the compiler adds `data-fast-src` (file:line) to host
  elements and `data-fast-c` (the component's `__fastId`) to each instance root,
  found from what a component returns: through `Show`, `For` rows, every `Match`,
  `fallback` props, local wrappers, fragments, ternaries and `&&`. A body-local
  JSX constant gets only `data-fast-src`.
- `stripServerExports` keeps line counts (SSR and browser lines agree) and
  leaves `;` where it removes a statement, so code on either side never joins.
- `fast build` output carries no tags or ids.

## What running it found

- Dev HTML grows about 2.6x before gzip on a typical page (137 `data-fast-src`,
  32 `data-fast-c`); dev only, no budget set.
- Gaps carried to later tasks: array returns get no `data-fast-c`;
  `export default function () {}`, default arrows and `memo(() => ...)` get no id
  (the same limit HMR has); namespaced `<svg:rect>` is untagged; a user-written
  `data-fast-c` duplicates the attribute; For rows give one instance N roots, which
  task 4's live tree must collapse; the bundle-safety test needs a positive control.
- The production server bundle contains the compiler source (and so these
  strings as code): PRD-92.
