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

This PRD fixes both. It also makes `bind()` redundant rather than extending it: once
`value={f.name}` carries `touched`, the helper has nothing left that the attribute
does not do, so it is deprecated rather than deleted.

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

What you pass decides the contract. Nothing else to remember.

| Written | Passed to `h()` | Behaviour |
|---|---|---|
| `value={name}` | a writable box | two way |
| `value={name.value}` | a `Computed` | one way, reactive |
| `value={name.peek()}` | a plain value | static |

Direction falls out of writability rather than a separate keyword, which is why
`bind=` is not part of this design. The one way case is already free: the compiler
wraps `{name.value}` into a `Computed`, and a `Computed` cannot be written to.

`checked=` follows the identical rule. No exception on day one.

## Functional requirements

1. The compiler treats identifiers assigned from `form()` and `query()` as reactive
   roots, grouped with `store()` so no `.value` is appended to member reads.
2. In `value=` and `checked=` attribute position only, an expression that is a bare
   reactive identifier, or a member expression rooted in a `form()` or `store()`
   identifier with no trailing `.value`, is passed through unwrapped.
3. `h()` binds two way when it receives an object with a settable `.value`, one way
   when it receives a `Computed`, and statically otherwise.
4. When the box also has a settable `touched`, two way binding sets it to `true` on
   input and on blur. This is what makes `bind()` redundant rather than merely
   overlapping: `validateOn: "blur"` and `"blur+change"` are driven by `touched`, and
   a `value={f.name}` that did not set it would silently stop blur validation from
   ever running. The box declares what it supports; the runtime looks.
5. Two way binding covers text inputs, textarea, `checked`, `type="number"`,
   `<select multiple>` and radio groups, per the matrix below.
6. A `Computed` in a two way position binds one way and does not throw.

### The control matrix

| Control | Rule |
|---|---|
| text, textarea | two way, string |
| `checked` | two way, boolean |
| `type="number"` | coerced to the type of the signal's current value |
| `type="number"`, field cleared | the raw value is `""`, and **`null` is written** |
| `<select multiple>` | binds only to an array signal; anything else is a dev time error |
| radio group | two way over the option set; a value matching no option selects nothing |

The empty number case deserves its reasoning recorded, because every alternative is
worse. `Number("")` is `0`, so naive coercion types a zero into a field the user
just emptied. `NaN` poisons every comparison downstream. Keeping the previous value
makes the field impossible to clear. Writing `null` is the only option that is
honest about what happened, and it means a number bound signal is typed
`number | null`.

## Non functional requirements

1. No runtime cost added to expressions that already wrap. Requirement 1 adds two
   strings to a compile time `Set`.
2. No change to the output of any expression that works today, other than the
   documented back compat item below.
3. Hydration output stays symmetric. Both sides run the same compiler, but the SSR
   value rendered for a passed through box must match what the client binds.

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

`value={c}` is one way today and two way after this change, so existing code written
that way silently gains writes. The docs teach `.value` everywhere, so the expected
count is zero, but expected is not measured: task 5 greps `apps/` and `docs/` for the
bare form and records the real number in the solution note before the change lands.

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
3. `<input value={name} />` writes back to `name`; `<input value={name.value} />`
   does not.
4. Every row of the control matrix passes in a browser.
5. `{...bind(f.name)}` and `value={f.name}` are behaviourally identical, including
   `touched` on blur, proven by a browser test running `validateOn: "blur"` through
   both. `bind()` is then deprecated in the docs with `value=` documented in its
   place, and kept as a thin wrapper for one release rather than deleted.
