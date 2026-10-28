# PRD-120 solution note

## What shipped

- `class?: MaybeReactive<string>` on `HTMLAttributes` and `SVGAttributes`
  (`packages/core/src/jsx-runtime.ts`), with one JSDoc shared with `className`.
- `h()` (`packages/core/src/dom/h.ts`) merges `class` and `className` on one intrinsic element into a
  single `className`, `class` first, before any render path runs, so client, string mode and hydration
  all see one class list. Either side reactive makes the merged value a `compute()`; an empty, null,
  undefined or false side adds no stray space.
- The SSR compile target (`packages/compiler/src/ssr-templates.ts`) leaves an element with both on the
  `jsx()` path, so the runtime merge applies there too.
- Hydration (`packages/core/src/ssr/hydrate.ts`) writes a reactive `className` on an SVG element with
  `setAttribute`, as the client path already did.

## What was decided

- `class` alone already took the generic attribute path everywhere (`setAttribute("class")`, ` class=""`
  in SSR, `setAttribute` on hydration) and matched `className`, SVG included. Only the merge needed
  runtime work, so `class` is not renamed to `className` when it is alone.

## What running it found

- Before the fix, `class` with `className` rendered two `class` attributes on the server (the browser
  kept the first) and on the client the later prop overwrote the earlier one.
- A reactive `className` on an SVG element stopped hydration of the whole page in Chromium: hydration
  assigned to the read-only `SVGElement.className` and threw. happy-dom accepts the assignment, so
  only the e2e caught it.
- Tests: unit `bun run test` 3326 pass 0 fail (15 new core cases, 1 compiler parity case, a tsc type
  fixture); e2e root 185, blog 21, prod 70, start 20. New fixture route `routes/class-attr` adds two
  keys to the SSR golden fixture.
