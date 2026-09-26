# PRD-59 solution note: reactive reads and two way input binding

## What shipped

**Compiler (`@fast/compiler`).**

- The factory lists are exported as `SIGNAL_FACTORIES` (`state`, `compute`) and
  `STORE_FACTORIES` (`store`, `form`, `query`, `channel`, `live`). Store-grouped
  roots are wrapped with nothing appended, so `{f.name.error}` and `{q.loading}`
  now compile to `compute(() => f.name.error)` and `compute(() => q.loading)`.
- A recurrence test parses `@fast/core`'s `index.ts` and `client.ts`, takes every
  value export from `./reactivity/*`, and fails unless each is in a factory list
  or an explicit not-a-factory list. It failed on `form`, `query`, `channel` and
  `live` before the change.
- On intrinsic elements only, `value=` and `checked=` pass a bare signal
  identifier, or a member chain rooted in a `form()` identifier with no trailing
  `.value`, through unwrapped. Everything else (a trailing `.value`, a call, an
  operator, component props, other attributes) keeps its old output.

**Runtime (`@fast/core`).**

- `dom/binding.ts`: `h()` binds two way when `value=`/`checked=` receives an
  object with a settable `.value`. A `Computed` has no setter, so it falls through
  to the existing one way reactive prop path and never throws. A box with a
  settable `touched` gets it set on input and on blur.
- Control matrix: text and textarea write strings; checkbox writes booleans;
  `type="number"` writes the type of the signal's current value and `null` when
  cleared; a single `<select>` writes a string, or a number when the field holds
  one; `<select multiple>` writes an array and throws naming `value=` when the
  signal is not an array; radios bind `checked={signal}` against each radio's own
  `value`, so a value matching no option checks nothing.
- Server render emits what the client will bind: `value="..."` on inputs, a bare
  `checked` only when true (and on the matching radio), textarea content, and
  `selected` on the matching `<option>`s. The element gets a `data-fast-ev`
  marker so hydration can find it, and hydration attaches the binding through a
  new `binders` list on the event handler map.
- `flattenReactive()` in `dom/h.ts`: wrapping a query member yields a signal
  inside a signal (`compute(() => q.loading)` whose value is `q.loading`). Child
  rendering (client, server, hydration) and `Show`, `For`, `Match`,
  `conditional` now collapse that into one `compute` that reads through every
  layer. A reactive whose value is already plain is returned untouched.
- `bind()` is deprecated and returns `{ value: field }`, so `{...bind(f)}` is
  literally `value={f}`. `BindProps<T>` is now `{ value: FormField<T> }`.
- JSX types accept a writable box on `value=` (input, select, textarea) and
  `checked=`.

**Docs.** `docs/tooling/cli-and-compiler.mdx` no longer claims the compiler wraps
every expression; it describes the rule, the two holes, and the `value=`
exception. `docs/reactivity/form.mdx` documents the model, the control matrix,
the null-on-clear reasoning, the forwarded-prop and destructuring holes with the
`compute()` escape hatch, and deprecates `bind()`. `docs/events/events.mdx` has
the three-row model table. `docs/concepts/reactivity-model.mdx` points at the
rule instead of repeating the old claim.

**Playground.** `apps/playground/pages/form/page.tsx` drops every `compute()`
workaround, reads errors bare, binds with `value={field}`, makes age a number
field and role a bound select. `apps/playground/pages/bind/page.tsx` uses
`value={field}`.

## What was decided

- **`channel` and `live` joined the store group.** The PRD names only `form` and
  `query`, but the recurrence test it asks for ("every export whose result carries
  `.subscribe`") catches both, since their results have `State` members exactly
  like `query`. Leaving them out would have meant weakening the test.
- **The recurrence test is a classification check, not a runtime probe.**
  `form()`'s result carries no `.subscribe` anywhere public (fields are getters
  over private signals), so a literal "has `.subscribe`" probe cannot see `form`.
  The test instead forces every reactivity export to be classified.
- **Store members are not passed through** (open question below). They keep the
  old one way wrap.
- **Radio groups bind on `checked=`.** `value=` on a radio is the option's value,
  so the signal can only go on `checked=`. A radio compares the signal to its own
  `value`; a checkbox treats `checked=` as a boolean.
- **The multiple-select error throws**, on the server and in the browser. It is a
  programming error, and the dev server shows it as a server render error.
- **Its message avoids the words "select" followed by a word.** The production
  bundle audit reads `select m...` as SQL leaking into the client and failed the
  riffline build.

## Back compat count

Measured before the change landed, `value={identifier}` or `checked={identifier}`
on an element where the identifier is a `state()`:

| Where | Count | Files |
|---|---|---|
| `apps/` | 9 | riffline signup (4), login (2), admin (1), composer (1); website ws (1) |
| `docs/` | 0 | |
| outside scope, `packages/cli/src/studio/ui/app.tsx` | 1 | `value={path}` |

Not zero. All ten already pair the bare form with an `onInput` that writes the
same value into the same signal, so the new write is redundant rather than
different: `state` skips a write whose value is `Object.is` equal. No behaviour
changed in the riffline unit suite. Other bare forms found were not signals:
`checked={todo.done}` (a `<For>` item, store-grouped, still one way),
`value={term}` in a React snippet, `value={authState}` on a component.

## What running it found

- `bun run check` exits 0; `bun run test`: 1935 tests, 0 fail, 15 skipped.
- Playwright, `tests/e2e/binding.spec.ts`, 17 specs against a dev server on
  port 3601: every matrix row, blur validation through both `value={f.name}` and
  `{...bind(f.name)}`, and `{q.loading}` / `{q.status}` updating, each on a server
  rendered page and again after client navigation. Reintroducing the cleared
  number bug and removing the blur listener failed exactly the matching specs.
- Playground, driven by a script: `{userForm.name.error}` appears after typing and
  blur, clears on change, age writes numbers and goes back to "required" when
  cleared, role validates through a bound select, `valid` flips, `/bind` submits
  the bound values, and the form still works after client navigation.
- With `validateOn: "blur"`, `touched` is set on input as FR4 requires, so the
  first keystroke already validates; and a field validates only on the `touched`
  transition, so it does not re-validate afterwards. Both were true of `bind()`
  too. `"blur+change"` is the mode that re-validates.
- Found, not fixed (out of scope): `onDebouncedClick` never fires on a server
  rendered page. `attachEvent` in `ssr/hydrate.ts` has no `debouncedclick` case,
  so the playground's count button does nothing until a client render.
- Found, not fixed: a one way `checked={x.value}` or `disabled={...}` still
  renders `checked="false"` on the server, which HTML reads as checked until
  hydration corrects it. Two way boxes render the bare attribute correctly.
- The published gap lists (`docs/README.md` "Known gaps" and
  `ROADMAP-gap-closure.md`) carry no line for this PRD, so there was nothing to
  delete. Separately, `ROADMAP-security-by-default.md` uses "PRD-59" for "The
  request boundary", which collides with this folder's number.

## Open question

**Store members in `value=`/`checked=`.** FR2 and task 2 step 2 say a member
rooted in a `store()` identifier passes through unwrapped. A store member is
usually a primitive (`checked={todo.done}` in the website todo example,
`value={draft.handle}` in `docs/reactivity/store.mdx`), so passing it through
hands `h()` a plain boolean or string and turns today's one way binding into a
static value, which NFR2 forbids. Options:

1. Literal: pass store members through. Primitive members become static.
2. Keep store members wrapped one way (what ships now), and drop store from FR2.
3. Compile a store member in these positions to a writable accessor box
   (`{ get value() { return s.x }, set value(v) { s.x = v } }`), making
   `checked={todo.done}` two way while staying reactive. It is another back
   compat item, like `value={c}`.

Task 2 stays `"passes": false` until this is answered.
