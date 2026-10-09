# PRD-59 solution note: reactive reads and two way input binding

## What shipped

**Compiler (`@fast/compiler`).**

- The factory lists are exported as `SIGNAL_FACTORIES` (`state`, `compute`) and
  `STORE_FACTORIES` (`store`, `form`, `query`, `channel`, `live`). Store-grouped
  roots are wrapped with nothing appended, so `{f.name.error}` and `{q.loading}`
  compile to `compute(() => f.name.error)` and `compute(() => q.loading)`.
- A recurrence test parses `@fast/core`'s `index.ts` and `client.ts`, takes every
  value export from `./reactivity/*`, and fails unless each is in a factory list
  or an explicit not-a-factory list. It failed on `form`, `query`, `channel` and
  `live` before the change.
- `bind:value=` and `bind:checked=` are the only two way positions
  (`rewriteBindDirectives`). A bare `state()` identifier and a member chain rooted
  in a `form()` identifier without a trailing `.value` pass through unwrapped. A
  member chain rooted in a `store()` identifier or a `<For>` item becomes
  `{ get value() { return s.x }, set value(v) { s.x = v } }`.
- Everything else under `bind:` fails the compile with
  `[Fast compiler] file:line:col` and a message listing the three accepted
  sources: a `compute()` identifier, a `.value` read, a literal or string
  attribute, a call, an operator, a conditional, an untracked name (`props.x`), a
  bare store or form, a `query()` member, an inline `compute()`, an unknown
  `bind:` name, `bind:` on a component, and `bind:` on an element without that
  attribute (`bind:value` on `input`, `textarea`, `select`; `bind:checked` on
  `input`).
- Plain `value=` and `checked=` compile exactly as before this PRD: one way. The
  implicit passthrough from 418713b is gone.

**Runtime (`@fast/core`).**

- `dom/binding.ts`: `boundProp()` recognises only the `bind:value` and
  `bind:checked` prop keys. It throws on the wrong element and on anything
  without a settable `.value` (a `Computed`, a plain value), which catches a hand
  written `h()` call or a value the compiler could not see. It no longer sniffs
  writability on plain `value=`, so a signal there binds one way through the
  ordinary reactive prop path.
- The same `boundProp()` drives all three `h()` paths: client render, server
  render, and the hydration pass. A box with a settable `touched` gets it set on
  input and on blur.
- Control matrix, all under `bind:`: text and textarea write strings; checkbox
  writes booleans; `type="number"` writes the type of the signal's current value
  and `null` when cleared; a single `<select>` writes a string, or a number when
  the field holds one; `<select multiple>` writes an array and throws naming
  `bind:value` when the signal is not an array; radios bind `bind:checked` against
  each radio's own `value`, so a value matching no option checks nothing.
- Server render emits what the client will bind: `value="..."` on inputs, a bare
  `checked` only when true (and on the matching radio), textarea content, and
  `selected` on the matching `<option>`s. No `bind:` attribute reaches the HTML.
  The element gets a `data-fast-ev` marker so hydration can find it.
- `flattenReactive()` in `dom/h.ts` collapses the signal inside a signal that
  wrapping a query member produces, for child rendering, `Show`, `For`, `Match`
  and `conditional`.
- `bind()` is deprecated and returns `{ "bind:value": field }`, so
  `{...bind(f)}` is literally `bind:value={f}`.
- JSX types: `"bind:value"` on input, select and textarea and `"bind:checked"` on
  input. `value=` and `checked=` are back to `MaybeReactive<...>` only, so
  `value={f.name}` is now a type error, which flagged every site that relied on
  the implicit form.

**Migration.** Every straight copy write back moved to `bind:`, and every site of
the implicit form that would otherwise have gone silently one way. Counted below.

**Docs.** `docs/tooling/cli-and-compiler.mdx` describes the `bind:` rule and its
compile errors. `docs/reactivity/form.mdx` has the model table, the accepted
sources, the control matrix under `bind:`, why the implicit model was dropped, the
forwarded-prop and destructuring holes with the `compute()` escape hatch, and the
`bind()` deprecation. `docs/reactivity/store.mdx` explains the accessor box with
`bind:value={draft.handle}` and `bind:checked={todo.done}`.
`docs/events/events.mdx` has the three row table, and
`docs/getting-started/minimal-app.mdx` uses `bind:value={name}`.

## What was decided

- **An explicit `bind:` marker replaced the implicit model** (decided
  2026-10-09, after the first version shipped). The implicit model could not
  cover store members: `checked={todo.done}` reaches `h()` as a boolean, so
  passing it through freezes a working one way binding. And it silently gave
  every existing `value={c}` a write back. With the marker the compiler knows a
  write was asked for, so it can build the accessor box, and plain `value=`
  keeps its pre-PRD meaning.
- **`bind:value`, not `@value`.** oxc parses the JSX namespaced attribute, and Bun
  and TypeScript both carry it as the prop key `"bind:value"`. `@value` does not
  parse.
- **The compiler, not the type, is the guard on sources.** TypeScript checks the
  source, where `draft.handle` is a plain `string`; the box only exists after
  compilation. So `Bindable<T>` is `{ value: T } | T`, and a literal under
  `bind:` typechecks but fails the compile. The `[key: string]: unknown` fallback
  on the attribute interfaces also means `bind:value` on a `<div>` is not a type
  error; the compiler rejects it.
- **`<For>` items count as store roots for `bind:`**, because `bind:checked={todo.done}`
  inside a `<For>` over a store was the motivating case. Over a plain array, the
  box writes to a plain object, which is the same as a hand written handler would.
- **`bind:` is elements only.** A component cannot forward a box through props
  any more than it can forward a reactive read (the forwarded-prop hole), so
  `<Field bind:value={x} />` is a compile error rather than a silent no-op.
- **A form member that is not a field** (`bind:value={f.valid}`,
  `bind:value={f.name.error}`) passes the compiler, which cannot tell fields from
  metadata by name, and throws in `h()` because it is not writable.
- **`channel` and `live` joined the store group** (task 1). The recurrence test
  catches both, since their results have `State` members exactly like `query`.
- **The recurrence test is a classification check, not a runtime probe.**
  `form()`'s result carries no `.subscribe` anywhere public, so a literal "has
  `.subscribe`" probe cannot see `form`.
- **The multiple-select error throws**, on the server and in the browser, and its
  message avoids "select" followed by a word, because the production bundle audit
  reads that as SQL leaking into the client.

## Back compat and migration count

Plain `value=` now means what it meant before this PRD, so nothing gains a write.
What changes is the other direction: the implicit form shipped in 418713b is one
way again, so every site written against it had to move to `bind:`.

| Where | Sites | Notes |
|---|---|---|
| `apps/riffline` | 9 | signup (4), login (2), admin input and role select (2), composer (1). Each was `value={x}` plus an identical `onInput`/`onChange` copy |
| `apps/website` | 4 | ws input, blog search (a named handler that only copied), todo example live demo and its code sample (`bind:checked={todo.done}`) |
| `apps/blog` | 1 | the new-article textarea |
| `apps/playground` | 6 | form page (count, name, age, role) and bind page (handle, email): implicit form, would have gone one way |
| `packages/cli` Studio UI | 9 | log level and status selects, path filter, method select, path, headers, body, SQL textarea, dangerous-write checkbox |
| `packages/create-fast` templates | 4 | base and tailwind home pages, db and db-tailwind todo drafts: implicit form, would have gone one way |
| `docs/` | 9 | form.mdx (6 examples), store.mdx (2), minimal-app.mdx (1) |
| `tests/e2e` fixture | all | every control on the binding page, plus new store rows |

Left alone on purpose: six blog inputs and one playground input go through an
`<Input>` component that forwards `onInput`, which `bind:` cannot target. The
website layout search handler also resets `selectedIdx`. The todo templates'
`checked={todo.done} onChange={() => toggle(todo)}` calls the server. The
website examples' React and Svelte snippets are not Fast code. The e2e
`echo-input` exists to test `onInput`.

## What running it found

- `bun run test`: 2064 pass, 15 skip, 0 fail. `bun run check` exits 0.
- Playwright `tests/e2e/binding.spec.ts`: 21 pass against the dev server, each row
  on a server rendered page and again after client navigation, including the new
  store member and `<For>` item rows and a plain `value={signal}` row that must
  not write back. The whole root suite: 55 pass. Riffline dev: 56 pass, riffline
  production: 13 pass, blog: 14 pass. `fast build` on riffline passes the client
  bundle audit.
- Bugs reintroduced on purpose, each failing only its own tests: the implicit
  passthrough (3 compiler tests, 2 runtime tests); a store member passed through
  instead of boxed (3 compiler tests); a `compute()` accepted (2); a trailing
  `.value` on a form field accepted (1); `bind:` on a component accepted (1);
  `<For>` items not tracked (1); no writability check in `h()` (2); no element
  check (1); no `touched` (4); the store box setter made a no-op (the 4 store
  e2e specs); null-on-clear removed (the 2 number e2e specs and 1 unit test);
  the multiple-select array check removed (1); number coercion removed (1).
- Running two mutations at once made the whole binding page throw, because the
  runtime guard rejects an unboxed store member. That is the guard working, but it
  meant each mutation had to run alone to prove anything.
- The playground, driven by a script: name validates on blur and clears when
  fixed, age writes numbers and goes back to "required" when cleared, role
  validates through a bound select, `valid` flips, the count field drives the
  button, and `/bind` submits the bound values. No page errors.
- The first type change rejected `bind:checked={todo.done}` (`boolean` is not
  `{ value: unknown }`). That is what led to `Bindable<T>` accepting `T`.
- Found, not fixed (out of scope): `onDebouncedClick` never fires on a server
  rendered page. `attachEvent` in `ssr/hydrate.ts` has no `debouncedclick` case.
- Found, not fixed: a one way `checked={x.value}` or `disabled={...}` still
  renders `checked="false"` on the server, which HTML reads as checked until
  hydration corrects it. `bind:` boxes render the bare attribute correctly.
- The create-fast templates now use `bind:value`, and a scaffold installs the
  latest local release tarballs (1.0.1), which predate it. The templates are
  right for the next release; until then a scaffold built from this tree against
  1.0.1 gets a one way input. `.synced-version` stays at 1.0.1 for the
  sync-create-fast skill to bump after the release.
- The published gap lists (`docs/README.md` "Known gaps" and
  `ROADMAP-gap-closure.md`) carry no line for this PRD, so there was nothing to
  delete.
- Number clash, recorded and not renumbered: `ROADMAP-security-by-default.md`
  uses "PRD-59" for "The request boundary", which is not this folder.
