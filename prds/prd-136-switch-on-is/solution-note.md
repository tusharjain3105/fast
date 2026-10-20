# Solution note - PRD-136: `<Switch on>` and `<Match is>`

## What shipped

- `<Switch on={x}>` with `<Match is={v}>` or `is={[a, b]}`, compared with `Object.is`, and
  `<Match default>` evaluated last wherever it is written (`packages/core/src/dom/control-flow.ts`).
- Dev-time errors, naming file and line, for: mixing `on`/`is` with `when`, `is` with `when` on one
  Match, two defaults, and `default` combined with `is` or `when`.
- `MatchProps` is a union of three forms (`when`, `is`, `default: true`), so a bare `<Match>` and the
  mixed forms are type errors. `is` is checked against `on` only when the type is named:
  `<Match<Status> is="idle">`.
- Compiler: `on` is wrapped like `when`; `Match is` is left plain (`plainExprStarts`), and every
  `Match` carries `__loc` in dev so errors can point at it.
- Docs section in `docs/components/control-flow.mdx`, an e2e fixture and spec, a row in
  `prds/FEATURES.tsv`.

## Decided during the run

| Decision | Choice |
|---|---|
| `default` with `is`/`when` | Dev-time error (PM proposed, user approved 2026-10-21); production reads a plain default |
| Mixed forms in production | First form seen wins: the Switch's `on`, else the first non-default Match; the other form is skipped |
| Error location on the server | Falls back to `<Switch cfN>`: `__loc` is only emitted in the dev browser build |
| Array-valued `on` | Matches only by wrapping, `is={[arr]}` |

## What running it found

- The compiler wraps every JSX expression in `compute()`, so `is={[..., s.value]}` was being made
  reactive until `Match is` was excluded.
- Hydration adoption and branch ids needed no change: the branch index is the position among the
  cases as written, so a default written first still gets the right index.
- The e2e spec first clicked before hydration attached handlers (server HTML satisfies the first
  visibility check). It now waits for the client's "Hydrated" log. One run of the spec after the fix
  failed both tests, including the request-only one, which points to a cold server start; it did not
  recur in later runs.
- Serial `bun test` over several directories shows false failures (cross-file leak); `bun run test`
  is the reference.
- A fresh worktree-branch `dev` lacked the PRD-131 icons fixture routes (a global gitignore rule hides
  `icons/`), failing `ssr-golden.test.ts`; `588b438` was cherry-picked as `1e85039`.
