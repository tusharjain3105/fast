---
title: "Design note: real hot module replacement"
---

# Design note: real hot module replacement

Status: built, in PRD-46. This records the problem, why a full reload was the answer for so long, and what it took to stop reloading. The as-built record is in [`prds/prd-46-hot-module-replacement/solution-note.md`](https://github.com/tusharjain3105/fast/blob/main/prds/prd-46-hot-module-replacement/solution-note.md).

## What existed before

`fast dev` watches the project and sends one of two messages over `/__fast_hmr`:

| Change        | Message      | Browser does                                                        |
| ------------- | ------------ | ------------------------------------------------------------------- |
| `*.css`       | `css:<path>` | Refetches that stylesheet and replaces the `<style>` element's text |
| Anything else | `reload`     | `location.reload()`                                                 |

The stylesheet path is a genuine hot update: the DOM is untouched, no navigation happens, and every `state()` and `store()` keeps its value. Verified in a browser: zero navigations, in-page state survives.

Two things had to be right for that to hold, and neither was obvious:

- **Editor sidecar files are ignored.** Saving is often not one write. Editors write a temp file and rename it over the target, or leave a `~` backup. The watcher reports those names too, and a name that is not a stylesheet asks for a reload, which then wins the debounce over the real `.css` change arriving a millisecond behind it. Every style edit reloaded the page for anyone whose editor saves that way.
- **The Tailwind cache is cleared on any source edit.** `processCSS` memoises its output per stylesheet, and nothing invalidated it. The server kept serving the CSS it built at boot, so a stylesheet edit never arrived and a newly written utility class never got a rule. This predates hot updates: it was equally broken behind the old full reload, and the only cure was restarting the dev server.

Everything else is a full page reload, and that is what produces the two complaints:

- **Flicker.** The document is torn down, the HTML refetched, reparsed and repainted. Vite and Next swap a module and leave the DOM alone, so there is nothing to repaint.
- **State resets.** Every signal is destroyed with the document and rebuilt from its initial value. What you see afterwards is the server-rendered starting state, which reads as "reset to the previous one".

At that point the endpoint name `__fast_hmr` and the log prefix `[hmr]` oversold what was happening. The startup banner was the accurate one: it said "Live reload".

## Why this is harder in Fast than in React

React's Fast Refresh works because React already re-runs component functions. A module swap replaces the function, React re-renders, and the reconciler keeps hook state keyed by position. The framework's normal operation is the update mechanism.

Fast has no such mechanism. A component executes **once**, at mount. It builds DOM nodes and binds them to signals, and then the function is finished forever. There is no re-render to piggyback on, so replacing the module changes nothing that is already on screen.

Real HMR here means doing by hand what re-rendering does for free:

1. **Know what is mounted.** The framework kept no registry mapping a component function to the DOM subtrees it produced, and without one there is nothing to find and replace.
2. **Rebuild the affected subtrees.** Tear down each instance's nodes, run the new component, insert the result in the same position, and dispose the old bindings so they stop writing to detached nodes.
3. **Carry state across.** The new instance calls `state(0)` again, which produces a fresh signal at the initial value. Preserving the live value means matching old signals to new ones and copying across, and the matching has to be positional (creation order within the component), because signals have no stable identity.
4. **Decide when not to try.** If the edit changed how many `state()` calls a component makes, or reordered them, positional matching silently pairs the wrong values. That is worse than a reload, because the page looks fine and is wrong. React solves this with a heuristic and bails to a full reload when the signature changes. Fast does the same, from a signature the compiler derives from the `state()` and `store()` call sites.
5. **Propagate correctly.** Editing a module that others import has to invalidate the importers too, which means the dev server tracking an import graph.

Point 4 is the reason the cheap version of this feature is a bad idea. Serialising every signal to `sessionStorage` and restoring after a reload sounds like it fixes state loss, and it does, right up until the restored value no longer matches the edited component and you spend an hour debugging your own tooling.

## What it took

All five, in this order:

- An instance registry in `@fast/core`: component function to mounted instances, each recording its root nodes, its owner scope, and the signals created during its run in creation order. Dev-only, behind a flag, so production ships none of it.
- A compiler pass emitting a stable id per component and a signature derived from its `state()` and `store()` call sites, so a changed signature forces a reload.
- A dev-server import graph, so a change to `lib/format.ts` invalidates the components that import it.
- A client runtime that accepts `update:<version>:<modules>`, re-imports each module, finds the instances, and swaps them with state carried across when the signature matches.
- A test suite asserting the hard cases rather than the happy one: a changed signature falls back to reload, a reordered `state()` call falls back, an edit to a shared module updates every importer, and an errored module leaves the previous version running rather than blanking the page.

`solid-refresh` is the closest prior art and solves the same shape of problem for the same reason.

### What only a browser found

Three defects, none of them visible in the source. The registry was never switched on in a browser,
because `_setHmrEnabled` had exactly two callers in the repository: its own definition and the
production stub that disables it. The compiler tagged only exported components, so a module-local
one was invisible. And pages bypass `h()` entirely, since the router calls the page component
directly, so nothing registered the component people actually edit. Each was found by driving
Chromium, and none by reading the code.

## What still reloads

Three cases. Two are the design working. The third is a limit, and saying otherwise would be a
claim the code does not support.

**Editing a layout reloads, by choice.** Swapping a layout means rebuilding the `children` prop
that carries the entire page beneath it, and getting that wrong empties the screen. A reload is the
correct answer, not a missing feature.

**Changing the number or order of `state()` calls reloads, by choice.** That is the signature guard
refusing, and refusing is the point: positional matching would otherwise pair the old values with
the wrong signals, and the page would look fine and be wrong. See point 4 above, which is why the
cheap version of this feature was never worth building.

**A component that has only ever hydrated reloads, and that one is a limit.** `h()` skips
registration while hydrating (`packages/core/src/dom/h.ts`), because that path builds no DOM and
returns a fragment the caller discards, so an instance recorded there would hold node boundaries
that are not in the document and a swap would report success while the screen never changed. The
registry therefore finds nothing mounted, and `hmr/apply.ts` asks for a reload rather than claim a
swap it did not make. In practice: load a page fresh, edit a nested component without navigating
first, and it reloads. Navigate to the page client-side and the same edit swaps.

Pages themselves are exempt from that last one. They never pass through `h()` at all, so they are
registered at the outlet anchors instead (`packages/core/src/dom/layout-outlet.ts`), which is what
makes the file people edit most often hot in both directions.

Closing the hydration case needs SSR to emit component boundary markers, and the registry avoided
those deliberately: hydration binding is positional today, and extra comment nodes shift every later
id. It is the same constraint PRD-51 exists to remove.
