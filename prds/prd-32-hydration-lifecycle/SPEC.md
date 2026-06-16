# PRD-32: Hydration Lifecycle

## Overview

Hydration makes server-rendered HTML interactive **without re-creating DOM nodes**.
On the client, Fast restores serialized server state, re-runs the component tree in
*hydration mode* (where `h()` adopts existing DOM instead of creating it), attaches
event handlers and reactive bindings to the live nodes, and — in development — warns
on server/client mismatches. The result is zero DOM churn: post-hydration DOM nodes
are the exact same references the server produced.

## Current Status (already landed)

The client-runtime pipeline commit added the spine of this: `ssr/hydrate.ts` parses
`<script id="fast-state">` into the hydration registry (`_setHydrationData`) and
re-runs the tree in hydration mode (`_resetSSRRegistry`/`_resetEventRegistry`/
`_setSSRStringMode(false)`). This SPEC defines the **complete** lifecycle; remaining
gaps (mismatch detection, control-flow hydration, binding reattachment coverage) are
reconciled against the current `hydrate.ts` during implementation.

## Goals
- Zero DOM churn — adopt server nodes, never replace them
- State restored **before** any `compute()` first evaluates
- Event handlers and reactive bindings reattached to existing nodes
- Dev-mode mismatch detection with self-healing for text, bailout for structure
- Control-flow components (`Show`/`For`/`Switch`) reattach to existing conditional/list DOM

## Behaviour

### 1. State restoration
On entry, parse `<script id="fast-state" type="application/json">` into a
`Record<string, unknown>`. `restoreState(serverState)` seeds each `state()`/`store()`
instance by id **before** first render so `compute()` derives from server-consistent
inputs. Restoration must not fire subscribers.

### 2. Event attachment
Re-execute components in hydration mode: `h()` locates the existing element by
tag + depth-first position (not creating one) and registers delegated handlers
(`onClick`, `onInput`, …) against it. Element identity is preserved (`===`).

### 3. Reactive binding reattachment
`<!--fast:{id}-->…<!--/fast-->` comment pairs mark reactive text boundaries; reattach
a `subscribe()` that replaces the content between markers on change. Reactive
attributes use `data-fast-attr-{name}={id}` markers.

### 4. Mismatch detection (development only)
During the walk, compare expected vs actual node (tag, key attributes, text).
Text mismatch → patch the existing text node and continue (self-heal). Structural
mismatch → bail out to a full client render of that subtree and `console.warn` a
"hydration bailout" with component name + DOM path.

### 5. Control-flow hydration
`<Show>` (`data-fast-show={id}`), `<For>` (`data-fast-for={id}` + `data-fast-key`),
`<Switch>`/`<Match>` (`data-fast-match={caseId}`) identify their server subtree and
attach subscriptions without re-mounting when the current branch is unchanged. `<For>`
builds its key→node map from existing DOM so later mutations are surgical.

## Constraints
- No DOM node creation/replacement during a clean hydration (verify same `Node` refs)
- State restore precedes first `compute()`
- Mismatch warnings are stripped from production builds
- Hydration registry persists across the whole pass (not reset mid-walk)

## Status
- **32.1–32.4 — done** (event attach, reactive-text reattach, zero DOM churn, mismatch
  detection with text self-heal + structural warn).
- **32.5 control-flow adoption — DEFERRED** (conservative guardrail, unattended run).
  Rationale: `hydrateApp` Phase 1 re-runs the component tree only to collect event
  handlers/props by id, then binds them to existing DOM — the returned tree is
  discarded and never mounted. So `Show`/`For`/`Switch` currently do **not** re-subscribe
  to their live server-rendered region after hydration (their server DOM is static
  post-hydration). Implementing adoption requires a **new bidirectional marker scheme**:
  SSR must emit per-instance anchors (`<!--show:id-->…<!--/show-->`, `<!--for:id-->` +
  `data-fast-key` per item, `data-fast-match`) that do not exist today, **and** the
  components must locate + re-subscribe to those live regions during the hydration walk.
  That spans SSR output, the hydration walk, and core control-flow — high regression
  risk against 900+ control-flow tests. Tracked as a dedicated follow-up PRD; left
  `passes: false` in `prd.json`.

## Out of Scope
- Streaming/progressive hydration; islands selection heuristics
- Server-side changes (covered by the SSR pipeline / PRD-11)

## Relationships
- `packages/core/src/ssr/hydrate.ts`, `ssr/render.ts` (`fast-state` emission)
- `packages/core/src/reactivity/env.ts` (hydration registry)
- `packages/core/src/dom/h.ts` (hydration-mode adoption), `dom/control-flow.ts`
- Consumed by PRD-33 (client bootstrap) via `hydrateApp()`
