# PRD-124 solution note

## What shipped

- `packages/compiler/src/aliases.ts`: before the reactive passes, every read of a reactive alias is
  replaced by the member chain it names, then the file is parsed again. The existing passes then see
  `authStore.preset.link` where the source wrote `link`, so detection is the one PRD-112 to 114 built:
  `_readImported()` for an imported root, `compute()` for a local store or `.value` chain, plain text
  in a handler (which then reads the current value).
- An alias is a `const` directly in a component body (a capitalised top-level function, or the default
  export, that returns markup) initialised by a member chain on a local store-like root
  (`store`, `form`, `query`, `channel`, `live`), a `state()`/`compute()` root through `.value`, or a
  value import. Chains: `.x`, `?.x`, literal `[0]`, `[k]` with `k` a `const` or import. An alias of an
  alias expands to the full chain.
- A small scope walker resolves each read: parameters, inner declarations, block scopes, catch and
  for heads shadow; property keys, member properties, labels, assignment and update targets and the
  declaration itself are never rewritten; a shorthand `{ link }` becomes `{ link: <chain> }`. A read
  where the chain's root or key resolves to a different binding is left alone.
- Files with no alias read compile byte for byte as before: the expander returns null and the first
  parse is used.
- Docs: "Aliases" section in `docs/reactivity/store.mdx`.

## Decided

- Destructuring is in: an object pattern on a chain or on a store/import root (`const { label } =
  authStore.preset`, nested `{ a: { b } }`) aliases each leaf. A pattern with a default, a rest element,
  a computed key, or an array pattern stays a snapshot as a whole.
- Off switch: `snapshot(fn)`, added to `@fast/core` (and `@fast/core/client`) in
  `reactivity/context.ts` on the user's request (first named `peek`, renamed `snapshot`). It is
  `withTracking(null, fn)`: no active effect, so reads subscribe nothing; nested tracking and a throw
  restore the previous effect; it runs on the server unchanged. A `snapshot(...)` initializer is a call,
  so the compiler never aliases it. `let` and `.peek()` also stay snapshots; the docs call
  `snapshot(fn)` the general form of `.peek()`.
- The chain is substituted without parentheses: `run()` becomes `s.preset.run()` (called on its owner),
  and `p.link` with `const p = s?.preset` becomes `s?.preset.link` (more lenient than the original).
  `(0, a.b)()` or `(a?.b).c` would hide the root from the wrapping passes.
- A component must return markup (a return or concise body that is JSX, a fragment, or a `?:`, `&&`
  or `as` of one; returns in nested functions do not count), and route handler exports (`GET`,
  `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, `loader`, `middleware`, `socket`) never are.
  The capitalised-name rule alone matched an API route's `POST` handler; "contains JSX" (the first
  fix) still matched a `POST` that renders an email body (review).
- If the chain's root or a computed key is shadowed at any read, the alias is dropped for the whole
  declaration, so one name is never live in one place and a snapshot in another (review).
- Not aliased, documented: wrapped components (`memo(function P() {})`, `defineComponent(...)`),
  components that use only `h()`, and chains with a call (`ui.make().link`). TDZ is not preserved: a
  read before the declaration reads the chain instead of throwing.
- Assigning to an alias stays TypeScript's const error; nothing extra is emitted.

## What running it found

- Compile diff against main over every `.ts`/`.tsx` in apps, tests, bench, packages and docs (except
  `apps/sample`), four modes each: 2872 combinations, 4 differ, all `apps/website/routes/ws/index.tsx`,
  where `const isConnected = ws.connected` now reads `ws.connected.value` (same behaviour).
- The fixture `routes/server-state/[name].tsx` took snapshots before writing (`const previous =
  shared.mode`, `const routePrevious = routeState.value`); with aliases the second would read the
  written value. It now uses `snapshot()` and `peek()`, the documented escapes. This is the behaviour change
  to expect in user code: a `const` read after a write in the same component body now sees the write.
- Tests first: 22 of the first 43 new compiler tests failed before the change; the e2e spec failed on the
  `href` update with the expander disabled.
- `snapshot` tripped the PRD-59 recurrence guard (every reactivity export must be a known factory or
  listed as not one); it is on the not-a-factory list now.
- Counts after the review fixes, `snapshot()` and the rebase onto main (with PRD-123): check clean;
  unit 3395 pass, 15 skip, 0 fail (50 compiler alias tests, 7 core `snapshot` tests); e2e root 187,
  blog 21, prod 70, start 20, all passing.
