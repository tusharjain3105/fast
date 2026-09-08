# PRD - PRD-46: Hot Module Replacement

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`
**Approved:** pending

## Overview

`fast dev` hot-swaps stylesheets. Every other edit sends `reload`, and the
browser answers with `location.reload()`: the document is torn down and rebuilt,
which flickers, and every `state()` and `store()` is destroyed with it, so the
page returns at its server-rendered initial values.

This replaces the changed module in place and carries live signal values across,
so editing a component keeps the counter you were testing, the form you had
half-filled, and the panel you had open.

The hard part is not the swap. It is knowing when the swap would be wrong and
falling back to a reload, because a silently mismatched state is worse than a
visible reset.

## Why this is harder here than in React

React re-runs component functions as its normal mode of operation. Fast Refresh
replaces the function, React re-renders, and the reconciler keeps hook state
keyed by position. The framework's ordinary behaviour is the update mechanism.

Fast components execute **once**, at mount. A component builds DOM nodes, binds
them to signals, and is then finished forever. Replacing the module changes
nothing already on screen. Every step React gets free has to be built:

| React gets free | Fast must build |
|---|---|
| Fiber tree records every mounted component | An instance registry |
| Re-render rebuilds the subtree | Explicit teardown and rebuild of one instance's nodes |
| Hook state survives, keyed by position | Signal values copied across by creation order |
| Signature heuristic bails on hook changes | A compiler-emitted signature and the same bail-out |
| Bundler owns the module graph | A dev-server import graph |

## Functional Requirements

1. Editing a component module updates its mounted instances without a page
   navigation.
2. Signal values created by a replaced component are carried into its
   replacement, matched by creation order within that component.
3. A component whose state signature changed falls back to a full reload rather
   than matching signals positionally.
4. Editing a non-component module invalidates every module that imports it,
   transitively, and updates the components among them.
5. A replaced module that throws on import leaves the previous version mounted
   and shows the error overlay, rather than blanking the page.
6. A component added or removed from a module falls back to a reload.
7. Stylesheet swapping, already shipped, is unchanged.

## Non-Functional Requirements

1. Production bundles contain no registry, no ids and no signatures. The
   registry is constructed only under the dev flag.
2. A dev page with the registry enabled hydrates identically to one without it:
   no extra DOM, no shifted hydration ids.
3. The compiler pass adds no observable output change when the dev flag is off,
   asserted by comparing emitted source byte-for-byte.
4. An update completes fast enough to feel immediate on the repo's own apps.

## Implementation Plan

1. **Instance registry** in `@fast/core`, dev-only. Maps component id to mounted
   instances. Each instance records its root nodes, its owner scope, and the
   signals created during its run in creation order. Registration happens in
   `h()` where a component is invoked; deregistration on unmount, reusing the
   existing lifecycle path.
2. **Boundary markers.** A component's output is not always a single element,
   so replacement needs to know where an instance's nodes begin and end. Reuse
   the comment-marker technique already used for control flow rather than
   inventing a second one.
3. **Compiler pass** emitting, under the dev flag, a stable component id
   (module path plus exported name) and a signature derived from the component's
   `state()` and `store()` call sites in order.
4. **Import graph** in the dev server, built from the transform's own resolution
   so it costs nothing extra, mapping module to importers.
5. **Wire protocol.** `update:<moduleId>` alongside the existing `css:` and
   `reload`. The client re-imports the module with a cache-busting query, looks
   up instances, and swaps them.
6. **Bail-outs**, each explicit and logged so a developer can see why a reload
   happened: signature changed, component set changed, module threw, instance
   not found, registry disabled.

## Testing Plan

Unit, in `packages/core/tests/hmr-registry.test.ts`:
instances register and deregister; signals are recorded in creation order;
the registry is absent when the dev flag is off.

Unit, in `packages/compiler/tests/hmr-transform.test.ts`:
ids are stable across unrelated edits; a signature changes when a `state()` call
is added, removed or reordered, and does not change when only a string literal
changes; output is byte-identical with the flag off.

Unit, in `packages/cli/tests/hmr.test.ts`:
the import graph resolves transitive importers; each bail-out produces `reload`.

Browser, in `apps/temp/e2e/hmr.spec.ts`:
editing a component body preserves a counter's value with zero navigations;
adding a `state()` call reloads and resets, which is the correct fallback; a
module that throws leaves the previous version running.

Build, extending the existing bundle audit:
a production client bundle contains no registry symbol.

## Success Criteria

1. Editing a component in `apps/temp` keeps in-page state, with zero navigations.
2. Every bail-out reloads rather than mismatching, each with a console line
   naming the reason.
3. `bun run check` green, with no reduction in the existing 1614 passing tests.
4. A production build of `apps/riffline` shows no registry symbol and no
   meaningful client bundle growth.

## Out of Scope

- Preserving state across a full reload by serialising to storage. Considered
  and rejected: after an edit the restored value may no longer match the
  component, which turns a visible reset into an invisible wrong state.
- Hot replacement of route modules' server handlers.
- Preserving DOM focus and scroll position across a swap.
- Any production behaviour change.
