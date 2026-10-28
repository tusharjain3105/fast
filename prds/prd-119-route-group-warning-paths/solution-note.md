# PRD-119 solution note

## What shipped

- `_callerLocation` (`packages/core/src/reactivity/shared-state.ts`) now takes a frame's path from the
  first absolute path after a space, `(` or `@` up to the last `:line:col`, instead of a path that
  could not contain parentheses. `routes/(auth)/_layout.tsx` keeps its group folder in the PRD-116
  shared-state warning, the PRD-117 server-write warning and the PRD-118 mismatch "Likely cause" line.
- Named and anonymous frames, `file://` URLs, query strings and nested groups all parse.

## What running it found

- Before the fix the new e2e printed `the server ignored a write at /_layout.tsx:8:3` for
  `routes/server-auth-group/(auth)/_layout.tsx`; the compiler-supplied `<Show>` location already kept
  the group, so only the stack-parsed path was wrong.
- New fixture route `routes/server-auth-group/(auth)/` adds three keys to the SSR golden fixture.
- Plain `bun test packages/` (no `--parallel`) shows about 50 header/Request failures from cross-file
  global pollution; they pass in isolation and under `bun run test`, and are unrelated to this change.
- Tests: unit `bun run test` 3309 pass 0 fail (9 new `_callerLocation` cases; an eval frame, which nests one location in another, is skipped), check clean, e2e root
  183, prod 70, start 20.
