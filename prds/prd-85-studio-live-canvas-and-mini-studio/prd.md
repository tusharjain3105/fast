# PRD - PRD-85: Studio sees the browser: Live canvas and the mini studio

**Type:** feature
**Services:** `@fast/compiler` (dev tags), `@fast/core` (devtools bridge), `@fast/cli` (Studio, dev server)
**Depends on:** PRD-81 (traces, Studio 2 shell), PRD-83 (request details)
**Approved:** 2026-10-11. Re-baselined on main after PRD-154 on 2026-11-19 (see Review log).

## Overview

Studio 2 (PRD-81 to 83) sees only the server. Everything the design puts in the
browser is still missing: the **Live canvas** (canvas: Fast Studio 2, artboard 1)
and the **mini studio** inside the app page (artboards 5 and 6). Both need the same
thing first: a browser-to-Studio bridge that says which component made a DOM node,
which signals it reads, and what one click caused, from the event through the
server and back to the DOM patches.

This PRD builds that bridge, the dev-only compiler tags it needs, the mini studio
(which replaces the floating launcher) and the Live view in Studio.

## Background

- **Launcher.** `cli/src/index.ts:867-942` injects `#__fast-studio-launcher`, a
  dark "Studio" pill that opens `/__studio` in a new tab. It is on whenever Studio
  is, with no option of its own.
- **A bridge half exists.** `core/src/studio-bridge.ts` opens a WebSocket to
  `/__studio/reactivity` when `window.__FAST_DEVTOOLS__` is set, and
  `core/src/devtools/bridge.ts` sends the signal graph (`snapshot`, then `diffs`
  once per frame): nodes `{id, type, name, value}` and edges. It is one-way and
  carries no component ids or source locations.
- **Components are known, but not their DOM.** The compiler's `hmr` option emits
  `Name.__fastId = "<file>#<Name>"`, and `core/src/hmr/registry.ts` keeps each
  mounted instance's signals and nodes. The signal graph and that registry are not
  linked, and no source line reaches the DOM.
- **The compiler already has dev flags.** `TransformOptions.devtools` and `.hmr`
  are set by the dev server only; `fast build` calls `transform()` with none.
- **Traces stop at the server.** Every dev response carries `X-Fast-Trace`, but no
  browser code reads it, so a click cannot be joined to the rpc trace it caused.
- **Server config.** `fast.config.ts` is read for `studio` only:
  `boolean | { path?: string }` (`cli/src/studio/index.ts:27`).

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Scope | One PRD: bridge, mini studio and Live canvas together (user, 2026-10-11) | Bridge first, then two PRDs |
| Agent / Ask | Left out. No Ask tab, no "Ask agent" or "Explain and fix" buttons (user, 2026-10-11) | Ask tab wired to the later MCP bridge |
| How a DOM node maps to source | The compiler adds `data-fast-src="<file>:<line>"` and `data-fast-c="<componentId>"` in dev only; builds never have them (user, 2026-10-11) | Runtime WeakMap from node to instance (no source line); source maps at runtime |
| Mini studio default | On, collapsed to the pill. Replaces the launcher. ⌥F hides it, ⌥X toggles X-ray (user, 2026-10-11) | Off by default; keep the launcher |
| Off switch | `studio: false` turns Studio, the bridge, the tags and the mini studio off. `studio: { mini: false }` keeps Studio and drops only the overlay. ⌥F hides it in one browser, remembered | One switch for everything |
| Rewind | Not in this PRD (user, 2026-10-11). The Rewind button and the draggable playhead are left out; the 10 second strip is read-only and a click on an event opens its trace | Build rewind now (snapshot and restore every signal) |
| Live canvas modes | X-ray, Boundaries and Off (user, 2026-10-11). Heat is left out | All four, with Heat counting patches per node |
| Error and mismatch states | Both built (user, 2026-10-11). "Explain and fix" is dropped with Ask. The rpc or route error card replaces the error overlay for server errors; compile errors keep the overlay | Defer both |
| Open in editor | The dev server runs `$FAST_EDITOR`, else `$EDITOR`, with `file:line`; with neither set the button copies `file:line` (user, 2026-10-11) | Always copy; `vscode://` links |
| Where the Live view lives | In `fast studio`'s App area (PRD-154), which already frames the app and picks elements; not a new first view at `/__studio`. Studio 2 at `/__studio` keeps its views unchanged (PM, not asked, 2026-11-19) | A Live view in both Studios; only at `/__studio` |
| Highlight and select | Over the existing postMessage channel (`core/src/devtools/studio-frame.ts`), because `fast studio` frames the app on another loopback host. `page`, `action`, `hmr` and `error` still go to the dev server's hub, and `fast studio` reads `/__studio/api/live` through its token proxy like Inspect (PM, not asked, 2026-11-19) | Everything over the reactivity socket |
| Alt-click source | An Alt-click pick in the App area carries `file:line` and the component id from the dev tags (closes the gap noted in `app-area.tsx`) (PM, not asked, 2026-11-19) | Leave it to PRD-155 |
| Mini studio under `fast studio` | Hidden when `fast studio` frames the app, like the launcher today. "Open full Studio" goes to `/__studio`, which `fast dev` always serves (PM, not asked, 2026-11-19) | Show it inside the frame too |
| Claude buttons | Still out. PRD-156 owns context buttons and can read the error card and action data from `/__studio/api/live` (PM, not asked, 2026-11-19) | "Explain and fix" now that Claude exists |
| Reading `X-Fast-Trace` | The dev bridge wraps `fetch` and reads the header off `/__fast/rpc`, `/__fast/nav` and `/__fast/data` responses, so the rpc client and router are unchanged and a build gains no bytes (PM, not asked, 2026-11-19, implementer proposal) | Dev-only reads inside the rpc client and router |

## The shape

Nothing to write: the mini studio appears on every dev page. To change it:

```ts
// fast.config.ts
export default {
  studio: { mini: false },   // Studio stays at /__studio, no overlay in the app
};
```

What a dev page's element looks like (stripped by `fast build`):

```html
<li data-fast-src="pages/todos/page.tsx:30" data-fast-c="pages/todos/page.tsx#TodoItem">Buy milk</li>
```

## Functional requirements

**FR1 Dev source tags.** With the `devtools` option set, the compiler adds
`data-fast-src="<project-relative file>:<line>"` to every host element a component
creates, and `data-fast-c="<componentId>"` to the first host element of each
component instance (the same id as `__fastId`). SSR in dev emits the same
attributes, so hydration adopts them unchanged. Every signal the compiler names
for devtools also carries its component id, so a graph node says which component
owns it. `fast build` and `fast start` output contain neither attribute nor the
component id strings; `bundle-safety.test.ts` asserts it.

**FR2 The bridge.** The existing `/__studio/reactivity` socket becomes a two-way
bridge, one connection per app tab, each with a tab id. The browser sends:
- `page`: route, render mode, the document's trace id (the dev server writes it
  into a `<meta name="fast-trace">`), and browser timings: first paint, hydrate
  time, hydration mismatches, client JS bytes for the page;
- `action`: one per user event that changes state. It holds the event (type and
  target tag, with its `data-fast-src`), the rpc and nav calls it made with each
  response's `X-Fast-Trace` (read by the dev bridge's `fetch` wrapper), the signals written with old and new values, and the
  DOM patches applied (count, and the tagged nodes touched), each with a time
  offset;
- `hmr`: which modules swapped and how many signals kept their value;
- `error`: a failed rpc or route call with status and the trace id.
Studio sends `highlight` (a component id or source tag) and `select`. Studio
keeps the last 200 actions per tab and serves them at `GET /__studio/api/live`
and over SSE, so a later MCP bridge reads the same JSON.

**FR3 Mini studio.** Replaces the launcher. Injected into dev pages inside a
shadow root, so app CSS cannot reach it and its CSS cannot leak. States
(artboard 6):
- **Idle pill**: route, render mode with server time, HMR dot. Drag to any
  corner, remembered;
- **After an interaction**: for 4 seconds, the action name, a client/server/client
  bar and "N patches · T ms". A click opens the panel on Last action;
- **HMR applied**: "page.tsx swapped", "N signals kept";
- **Server error**: opens by itself with status, message and `file:line`, with
  "See request" (opens the trace in Studio) and "Open in editor";
- **Hydration mismatch**: server and browser values side by side, pinned to the
  node, with its `file:line`.
The open panel (artboard 5) has the header (route, mode and time button, HMR,
X-ray toggle, open full Studio, collapse) and three tabs:
- **Last action**: the causal chain (event, rpc, sql, signal, dom) with offsets
  and the bar, and "Full timeline" opening Studio on that action;
- **Inspect**: with X-ray on, hovering outlines a node and labels it with
  component, data path and last change; clicking pins it and shows component,
  `file:line`, and the signals it reads with their values and kinds;
- **Speed**: render mode in words and why (from PRD-81's Speed report for this
  route), server, paint, hydrate and JS, the four-mode strip with the current and
  suggested mode, and "See in Speed".
It follows the page's color scheme (light unless the page is dark). It never
appears inside `fast studio`'s app frame.

**FR4 Live view.** Built into `fast studio`'s App area (PRD-154), around its existing app frame:
- **Live tree** (left): the layout, page and component instances on the current
  route, each with the signals it reads and how many times it ran; selecting one
  highlights it in the app;
- **Your app, live** (centre): the existing framed app, with the modes X-ray
  (hover outline and label), Boundaries (dashed: server only, never ships JS;
  hydrated) and Off, driven over the `studio-frame` postMessage channel. Clicking
  or Alt-clicking an element selects it, with its `file:line` and component id;
- **Inspecting** (right): name, `file:line`, a one-line summary, Depends on
  (each signal with kind and value), Data path (server to browser steps, blue and
  orange), last patch and bound DOM node count, and Open in editor;
- **Last 10 seconds** (bottom): events on lanes (input, signals, dom, server, db),
  causally linked; clicking one selects its action and links to its trace;
- the top bar shows how many app tabs are connected. Studio 2's Signals view at
  `/__studio` stays as the full graph.

**FR5 Open in editor.** `POST /__studio/api/open { file, line }` opens the file
in the developer's editor (see Decisions). Only paths inside the app are accepted.

## Non-functional requirements

- **Dev only.** A built app has no tags, no bridge code, no mini studio and no
  `/__studio` routes. Verified by `bundle-safety.test.ts` and the production e2e.
- **Cheap.** With Studio open and X-ray off, a click in the fixture app takes no
  more than 1 ms longer than with `studio: false` (measured in the e2e over 50
  clicks). Bridge messages are batched to one per frame.
- **No layout effect.** The mini studio adds no element to the app's DOM tree
  outside its own host, and the tags change no styles.
- **Accessible.** Real buttons, focus rings, `aria-pressed` on toggles, 44 px
  targets on the pill; usable at 390 px wide.

## Testing

- Compiler: dev tags present with `devtools`, absent without; line numbers right
  across multi-line JSX; component ids match `__fastId`.
- Core: the bridge client builds `page`, `action`, `hmr` and `error` messages
  (signal writes, patches and the trace ids of rpc calls); nothing installed when
  `__FAST_DEVTOOLS__` is unset.
- CLI: `studio: { mini: false }` serves pages without the overlay;
  `/__studio/api/live`; `/api/open` rejects paths outside the app.
- Bundle safety: no `data-fast-src`, `data-fast-c`, mini studio or bridge code in
  build output.
- E2E (fixture app): pill on a page; a click shows the after-interaction state and
  the chain with its rpc and sql; X-ray labels a node with the right `file:line`;
  a server error opens its card; HMR state after an edit; the Live view lists the
  tree, selects from the iframe and shows the 10 second strip; 390 px and dark.
- Production e2e: no overlay, no tags.

## Migration

- `cli/src/index.ts`: the launcher script is deleted.
- `docs/studio/overview.mdx` and `docs/getting-started/studio.mdx`: the mini
  studio, the Live view, `studio.mini`, ⌥F and ⌥X, `$FAST_EDITOR`.
- `PRODUCT.md` Studio section: the mini studio replaces the launcher.
- Starters: nothing to change (the overlay is on by default).
- `ROADMAP-security-by-default.md` (PRD-58): the injected dev script is now the
  mini studio, not the launcher.

## Out of scope

- Ask and the agent, and the MCP bridge to Claude Code.
- Rewind and replay, and the full Causality timeline view.
- Heat mode.
- Production measurement and browser timings from built apps.

## Review log

| Date | Comment | Change | Where |
|---|---|---|---|
| 2026-11-19 | Resume after PRD-154 moved Studio into its own `fast studio` process with a cross-origin app frame and Alt-click picks | Live view moves to the App area; highlight and select over postMessage; picks carry `file:line`; mini studio hidden in the frame; Claude buttons stay with PRD-156 (PM, not asked) | Decisions, FR3, FR4, prd.json tasks 2 to 4 |
| 2026-11-19 | Task 2 review: trace ids come from a dev `fetch` wrapper, not from the rpc client and router | Decision row added; FR2 wording updated (PM, not asked) | Decisions, FR2 |
