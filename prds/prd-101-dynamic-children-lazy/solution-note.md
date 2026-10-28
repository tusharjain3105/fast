# PRD-101 solution note

Done (commit `8cd46f3`).

## What shipped

- The compiler thunks `<Dynamic>` children and an element or fragment `fallback`, as for
  `<ErrorBoundary>`; identifier, call and function fallbacks and a single function child are left as
  written. `Dynamic` calls its children only outside PPR shell mode, and still accepts a Node.

## What running it found

- There is no browser e2e for PPR; holes are patched in as HTML (`buildPatchScript`,
  `patchDynamicHoles`), and whether handlers inside a patched hole work is untested. A follow-up adds
  that e2e.
- A first shell test passed by accident because `String(thunk)` printed the function source.
