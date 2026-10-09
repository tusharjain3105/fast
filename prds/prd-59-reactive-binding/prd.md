# PRD - PRD-59: Reactive reads and two-way input binding

**Type:** feature
**Services:** `@fast/compiler`, `@fast/core`
**Approved:** 2026-09-18

## Overview

Two defects with one cause: the compiler decides what is reactive from a hardcoded
list of three factory names, and that decision throws away information the runtime
needs.

The first consequence is that `{userForm.name.error}` never updates. The second is
that `<input value={name} />` and `<input value={name.value} />` compile to byte
identical output, so a writable signal can never reach `h()` and two way binding is
not expressible at all.

This PRD fixes both. Two way binding is spelled with an explicit marker,
`bind:value={...}` and `bind:checked={...}`, and plain `value=` stays one way. It
also makes `bind()` redundant rather than extending it: once `bind:value={f.name}`
carries `touched`, the helper has nothing left that the attribute does not do, so it
is deprecated rather than deleted.

**Revised 2026-10-09.** The first version of this PRD made direction implicit: a
writable box on plain `value=` bound two way. It shipped for signals and form fields
and was then replaced by the `bind:` marker, for two reasons recorded under "Why the
implicit model was dropped" below.

## Background: what is actually happening

The compiler wraps a JSX expression in `compute()` only when one of four checks
passes:

```js
const hasDotValue    = containsValueAccess(expr);
const hasCondLogic   = containsConditionalOrLogical(expr);
const hasBareReactive= containsReactiveIdentifier(expr, reactiveIds);
const hasStoreAccess = containsStoreAccess(expr, storeIds);
if (!hasDotValue && !hasCondLogic && !hasBareReactive && !hasStoreAccess) return;
```

`reactiveIds` and `storeIds` are collected from exactly three callee names:
`state`, `compute`, `store`. So:

| Expression | Wrapped? | Why |
|---|---|---|
| `{f.name.value}` | yes | contains a literal `.value` |
| `{f.name.error ?? ""}` | yes | `??` trips the conditional branch |
| `{f.name.error}` | **no** | `form` is not a known factory |
| `{q.loading}` | **no** | `query` is not a known factory either |

The second defect is in the same pass. A bare reactive identifier is rewritten to
append `.value` and then wrapped, so both attribute forms collapse:

```
<input value={c} />        ->  value={compute(() => c.value)}
<input value={c.value} />  ->  value={compute(() => c.value)}
```

`Computed` is read only. The runtime cannot bind two way to something it can only
read, and it never sees anything else.

## The model

Two way is something you write, not something the runtime infers.

| Written | Passed to `h()` | Behaviour |
|---|---|---|
| `bind:value={name}` | the signal, under the `bind:value` key | two way |
| `bind:value={f.name}` | the form field, under the `bind:value` key | two way, sets `touched` |
| `bind:value={draft.handle}` | a compiler emitted accessor box over the store member | two way |
| `value={name}` or `value={name.value}` | a `Computed` | one way, reactive |
| `value={name.peek()}` | a plain value | static |

`bind:checked=` follows the identical rule. The marker is a JSX namespaced
attribute; it parses in oxc and reaches `h()` as the prop key `"bind:value"`. `@value`
was considered and rejected because it does not parse.

A store member is usually a primitive, so it cannot be passed as itself. For
`bind:value={draft.handle}` the compiler emits
`{ get value() { return draft.handle }, set value(v) { draft.handle = v } }`, which
reads through the store proxy (so it stays reactive) and writes back to the member.

Anything else in `bind:` position is a compile time error naming the file and line:
a `compute()`, a `.value` read, a literal, a call, an operator, or an identifier the
compiler does not track such as `props.x`.

### Why the implicit model was dropped

1. **Store members cannot be passed as boxes.** `checked={todo.done}` hands `h()` a
   boolean. Passing it through would freeze a working one way binding, and keeping
   it wrapped left stores as the one source with no two way form. With an explicit
   marker the compiler knows the author asked for a write, so it can build the
   accessor box without changing what plain `value=` means.
2. **The implicit form silently changed existing code.** Every `value={c}` written
   before the change gained a write back. The measured count was ten, all redundant
   with a hand written `onInput`, but redundant by luck rather than by design. With
   the marker, plain `value=` keeps exactly the meaning it had before this PRD.

## Functional requirements

1. The compiler treats identifiers assigned from `form()` and `query()` as reactive
   roots, grouped with `store()` so no `.value` is appended to member reads.
2. `bind:value=` (on `input`, `textarea`, `select`) and `bind:checked=` (on `input`)
   accept three sources: a bare `state()` identifier, a member chain rooted in a
   `form()` identifier with no trailing `.value`, and a member chain rooted in a
   `store()` identifier or a `<For>` item. The first two pass through unwrapped; a
   store member becomes an accessor box. Any other expression, any other `bind:`
   name, or `bind:` on a component or another element is a compile time error that
   names the file and line. Plain `value=` and `checked=` are always one way and
   compile exactly as they did before this PRD.
3. `h()` binds two way only under the `bind:value` and `bind:checked` keys the
   compiler emits; it does not sniff writability on plain `value=`. Under a `bind:`
   key it requires an object with a settable `.value` and throws otherwise, which
   catches a hand written `h()` call or a value the compiler could not see.
4. When the box also has a settable `touched`, two way binding sets it to `true` on
   input and on blur. This is what makes `bind()` redundant rather than merely
   overlapping: `validateOn: "blur"` and `"blur+change"` are driven by `touched`, and
   a `bind:value={f.name}` that did not set it would silently stop blur validation
   from ever running. The box declares what it supports; the runtime looks.
5. Two way binding covers text inputs, textarea, `checked`, `type="number"`,
   `<select multiple>` and radio groups, per the matrix below.
6. A `Computed` on plain `value=` binds one way. A `Computed` under `bind:` is an
   error, at compile time when the compiler can see it and at runtime otherwise.

### The control matrix

Every row applies to `bind:value` and `bind:checked`.

| Control | Rule |
|---|---|
| text, textarea | two way, string |
| `checked` | two way, boolean |
| `type="number"` | coerced to the type of the signal's current value |
| `type="number"`, field cleared | the raw value is `""`, and **`null` is written** |
| `<select multiple>` | binds only to an array signal; anything else is a dev time error |
| radio group | `bind:checked` on each radio, two way over the option set; a value matching no option selects nothing |

The empty number case deserves its reasoning recorded, because every alternative is
worse. `Number("")` is `0`, so naive coercion types a zero into a field the user
just emptied. `NaN` poisons every comparison downstream. Keeping the previous value
makes the field impossible to clear. Writing `null` is the only option that is
honest about what happened, and it means a number bound signal is typed
`number | null`.

## Non functional requirements

1. No runtime cost added to expressions that already wrap. Requirement 1 adds two
   strings to a compile time `Set`.
2. No change to the output of any expression that works today. Plain `value=` and
   `checked=` compile as they did before this PRD.
3. Hydration output stays symmetric. Both sides run the same compiler, and the SSR
   value rendered for a `bind:` box must match what the client binds.

## Out of scope

- **Forwarded props.** `<FieldError field={userForm.name} />` reading
  `{props.field.error}` stays dead, because `props` is not a tracked identifier.
  The documented escape hatch is `{compute(() => props.field.error)}`. Covering this
  properly means wrapping every JSX expression that is not provably static, which
  was considered and rejected: it turns every `{item.name}` inside a `<For>` into a
  `Computed` allocation, in the hot path the framework exists to be fast in.
- **Destructured fields.** `const { name } = userForm` is not collected either, for
  the same reason.
- **The hydration lifecycle findings.** `onMount`, `onRender` and `onBeforeRender`
  do not fire on a server rendered page. That is PRD-58's cause, not this one, and
  folding it in here would give this PRD criteria that depend on unrelated work.

## Back compat

Plain `value={c}` means what it meant before this PRD: one way. Nothing gains a
write. Two way is opt in through `bind:`, so the migration is the other direction:
every input that hand writes the same value back in an `onInput` (or used the
implicit form while it shipped, or `{...bind(f)}`) is moved to `bind:` where the
handler is a straight copy. Handlers that transform the value stay. Task 5 records
the real count in the solution note.

## Testing plan

Test first throughout. Every task ends by reintroducing the bug its tests exist to
catch and confirming each one fails for its own reason, because four of PRD-47's
security tests asserted nothing until they were broken on purpose.

Compiler behaviour is a unit test. Every row of the control matrix is a Playwright
spec against a real dev server, not happy-dom: an assertion that `<select multiple>`
round trips an array is worth nothing unless a browser produced the event.

## Success criteria

1. `{userForm.name.error}` updates in a browser, on a server rendered page and after
   client navigation.
2. `{q.loading}` updates.
3. `<input bind:value={name} />` writes back to `name`; `<input value={name} />` and
   `<input value={name.value} />` do not. `bind:checked={todo.done}` writes back to a
   store member.
4. Every row of the control matrix passes in a browser.
5. `{...bind(f.name)}` and `bind:value={f.name}` are behaviourally identical,
   including `touched` on blur, proven by a browser test running `validateOn: "blur"`
   through both. `bind()` is then deprecated in the docs with `bind:value` documented
   in its place, and kept as a thin wrapper for one release rather than deleted.
