# Solution Note - PRD-46: Hot Module Replacement

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`
**Date:** 2026-09-08

## Problem Statement

Reported from use: "the screen flickers, which is not the case in react, vite or
next" and "states resets to previous one".

Both are one line. `packages/cli/src/index.ts` sent `reload` for every change and
the client answered with `location.reload()`. Three fixes have landed since:
stylesheets now swap in place, editor sidecar files no longer force a reload, and
the Tailwind cache is invalidated. Component edits still reload, and that is what
remains.

The state does not "reset to previous". It is destroyed and rebuilt from the
server-rendered initial value, which happens to look like the previous one.

## Proposed Solution

Replace the changed module and its mounted instances, carrying live signal values
across. Five parts, in dependency order.

**1. Instance registry** (`@fast/core`, dev-only). Component id to mounted
instances; each instance records root-node boundaries, owner scope, and the
signals created during its run in creation order. Registration goes in `h()`
where a component is invoked; deregistration reuses the existing unmount
lifecycle rather than adding a parallel one.

**2. Boundary markers.** A component may return several sibling nodes, so
replacement needs to know where an instance begins and ends. The codebase already
solves this for control flow with `<!--show:cfN-->` comment markers. Reuse that
technique rather than inventing a second one, and rather than forcing a wrapper
element, which would change everyone's DOM.

**3. Compiler pass** emitting, under the dev flag only, a component id (module
path plus exported name) and a signature over the component's `state()` and
`store()` call sites in order. The signature is the safety mechanism, not a
nicety: it is what distinguishes a swap that is safe from one that would pair the
wrong values together.

**4. Import graph** in the dev server, populated from the transform's own module
resolution so it costs nothing extra, mapping module to importers.

**5. Wire protocol.** `update:<moduleId>` beside the existing `css:` and
`reload`. The client re-imports with a cache-busting query, resolves instances,
swaps them, and copies signal values across.

### Why this approach

The alternative is tier 2 from `docs/design/hmr.mdx`: serialise every signal to
`sessionStorage`, reload, restore. It is perhaps a tenth of the work and it is
the wrong trade. After an edit the restored value may no longer match the
component that reads it, so the page comes back looking correct and behaving
wrongly, and the developer debugs their own tooling. A visible reset is a better
failure than an invisible one. Rejected deliberately, recorded in Out of Scope.

## Scope

### In Scope
- Dev-only instance registry in core, with boundary markers
- Compiler ids and signatures behind the dev flag
- Dev-server import graph and `update:` protocol
- Every bail-out case, each logged with its reason
- Browser tests against `apps/temp`, plus a bundle assertion that production is clean

### Out of Scope
- State preservation across a full reload (rejected above)
- Hot replacement of server handlers in route modules
- Preserving focus and scroll across a swap
- Any production behaviour change

## Files & Components Affected

| File | Change |
|---|---|
| `packages/core/src/hmr/registry.ts` | Add |
| `packages/core/src/dom/h.ts` | Register instances, emit boundaries, dev-gated |
| `packages/core/src/reactivity/{state,store}.ts` | Record creation into the active instance, dev-gated |
| `packages/compiler/src/index.ts` | Component id and signature pass, dev-gated |
| `packages/cli/src/hmr.ts` | `update:` message, client swap, bail-out reasons |
| `packages/cli/src/index.ts` | Import graph, watcher classification |
| `packages/cli/src/bundle-audit.ts` | Assert no registry symbol in production |
| `packages/core/tests/hmr-registry.test.ts` | Add |
| `packages/compiler/tests/hmr-transform.test.ts` | Add |
| `packages/cli/tests/hmr.test.ts` | Extend |
| `apps/temp/e2e/hmr.spec.ts` | Add |

## Edge Cases & Risks

- **Hydration id drift is the real risk.** Registration must not add or reorder
  DOM. Ids are allocated in render order and the layout renders last, so any
  drift surfaces as a layout whose handlers bind to nothing, with no error. The
  non-functional criterion compares `data-fast-ev` counts with the flag on and
  off for exactly this reason.
- **Positional signal matching is only safe while the signature holds.** Every
  way the signature can change has its own bail-out test.
- **A component may return several roots.** Any design assuming one element will
  work on most components in the repo and fail on the rest, which is worse than
  failing on all of them.
- **The compiler must emit nothing in production.** Asserted byte-for-byte with
  the flag off, not by inspection.
- **Conditional `state()` calls.** A `state()` inside an `if` makes creation
  order input-dependent, so the signature must treat it as unstable and bail.
  Flagged as an open question below.

## Dependencies

None new. `solid-refresh` is the closest prior art for the same problem in a
run-once framework and is worth reading before part 1 rather than after.

## Testing Strategy

TDD throughout, per `prd.json`: 6 criteria, 6 steps each, all currently
`passes: false`. Unit tests for the registry, the compiler pass and the import
graph; browser tests for the swap and for every bail-out; a build assertion that
production is unchanged. The bail-out tests matter more than the happy path,
because the happy path fails loudly and a bad match fails silently.

## Decisions

Answered 2026-09-08, before implementation.

1. **Conditional `state()` calls: top-level only, bail on the rest.** The
   signature covers `state()` and `store()` calls at the top level of a
   component body. A component containing a call inside a branch, a loop or a
   nested function is marked unswappable and always reloads. This keeps the
   common component hot while never risking a positional mismatch, and it fails
   in the direction that is visible.

2. **Stateless components swap unconditionally.** A component that creates no
   signals has nothing to mismatch, so there is no reason to gate it.

3. **Browser tests run against `apps/temp`**, not a dedicated fixture. Chosen
   over the recommendation, so the risk it carries has to be handled rather than
   accepted: every test restores the file it edited in a `finally`, and the spec
   fails loudly if it finishes with the working tree dirty. An interrupted run
   must not leave a working project silently modified.

## What a browser actually does today

Verified against `apps/temp` with a real Chromium, not happy-dom. Editing a
component that was rendered through `h()` on the client swaps it in place: the
text changes, the count stays where the user left it, and the page does not
navigate. That is the feature working.

Two paths still fall back to a reload. Neither is an oversight in the swap: one
is a limit of where registration can happen, the other is a decision.

**The server-rendered first paint registers nothing.** Hydration re-runs the
component tree, but `h()` deliberately builds no DOM while hydrating and returns
a fragment the caller discards (`layout-outlet.ts`, "the produced node is a dummy
fragment"). An instance recorded on that path holds node boundaries that are not
in the document, so there is nothing to replace. Until a component has been
rendered client-side at least once, its edits reload. Closing this needs SSR to
emit component boundary markers, which the registry deliberately avoided because
the hydration binding is positional and extra comment nodes shift every later id.

**Layout components never reach `h()`, and stay unswappable.** `layout-outlet.ts`
calls `nextComponent(params)` directly rather than through `h()`. Page components
are registered anyway, by building them through `buildInstance` and adopting the
live nodes between the outlet's anchors (`layout-outlet.ts`, `registerHot`), so
editing a page body swaps in place. Layouts are deliberately left out of that:
rebuilding one means rebuilding the `children` prop carrying the whole page
beneath it, and getting that wrong empties the screen.

This bullet originally said route and page components were never registered and
that editing a page body reloads. That was true when it was written and stopped
being true in the same PRD, at commit b34ba98, which added the outlet
registration after the user reported the exact case the note had just described
as unfixable.

Three defects found only by running it, each individually fatal and each
invisible from the source: the registry was never enabled outside tests, the
compiler tagged only exported components, and a tagged module-local component
was still unreachable because the browser can only see a module's exports.

## Open Questions

None. All three resolved above.
