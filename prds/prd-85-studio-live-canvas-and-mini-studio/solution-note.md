# PRD-85 solution note

Task 1 (dev source tags) is done: commits `16fd746`, `967201f`, `1a6629e` on
`feat/prd-85-live-canvas`. Main merged in on 2026-11-19 (`78f50e87`) and the PRD
re-baselined onto `fast studio` (`b416eaff`). Task 2 (the bridge) is done:
`496b0ad4`, `82666323`, `147d63a0`, after three reviews. Task 3 (the mini studio) is done: `3ab21208`,
`cdcba0fe`, after two reviews. Tasks 4 and 5 are open.

## What shipped (task 1)

- With the devtools option the compiler adds `data-fast-src` (file:line) to host
  elements and `data-fast-c` (the component's `__fastId`) to each instance root,
  found from what a component returns: through `Show`, `For` rows, every `Match`,
  `fallback` props, local wrappers, fragments, ternaries and `&&`. A body-local
  JSX constant gets only `data-fast-src`.
- `stripServerExports` keeps line counts (SSR and browser lines agree) and
  leaves `;` where it removes a statement, so code on either side never joins.
- `fast build` output carries no tags or ids.

## What running it found

- Dev HTML grows about 2.6x before gzip on a typical page (137 `data-fast-src`,
  32 `data-fast-c`); dev only, no budget set.
- Gaps carried to later tasks: array returns get no `data-fast-c`;
  `export default function () {}`, default arrows and `memo(() => ...)` get no id
  (the same limit HMR has); namespaced `<svg:rect>` is untagged; a user-written
  `data-fast-c` duplicates the attribute; For rows give one instance N roots, which
  task 4's live tree must collapse; the bundle-safety test needs a positive control.
- The production server bundle contains the compiler source (and so these
  strings as code): PRD-92.

## What shipped (task 2)

- One bridge socket per app tab (`/__studio/reactivity`), tab id kept in
  sessionStorage. The browser sends `page` (on document load and on every client
  navigation), `action`, `hmr` and `error`, batched with graph diffs once per frame.
- An action holds the event (type, tag, `data-fast-src`, component), the rpc, nav
  and data calls with each response's `X-Fast-Trace`, signal writes with old and
  new values, and DOM patches (count, tagged nodes, offsets).
- The hub (`packages/cli/src/studio/live.ts`) keeps 200 actions, 50 hmr and 50
  errors per tab, the last document-load timings as `tab.document` beside the
  current `page`, at most 16 connected tabs (the oldest is closed, its data kept)
  and 32 remembered. Served at `GET /__studio/api/live` and SSE
  `/__studio/live-events`; `fast studio` reads both through its token proxy.
- `highlight` and `select`: POST from Studio 2, postMessage from `fast studio`'s
  frame (origin and shape checked), outline drawn in the page and never counted as
  a patch.
- Dev pages carry `<meta name="fast-trace">`, and page, nav and data responses
  `X-Fast-Route` and `X-Fast-Render-Mode`, only in dev with Studio on.
- One shared `history-watch.ts` wrapper for `pushState`/`replaceState`, restored
  when its last user stops, whatever the order.

## Decided (task 2)

PM, not asked (2026-11-19):
- Trace ids come from a dev `fetch` wrapper, not from the rpc client and router
  (zero bytes in builds; recorded in Decisions).
- A navigation page does not wipe the document's paint, hydrate, bytes and
  mismatches: they live on `tab.document`.
- Over 16 connected tabs, the oldest is closed (code 4001), not the newest
  refused: the newest is the one being looked at.
- A reactivity socket with no `Origin` is accepted only from loopback (by the
  socket's real address); with an `Origin`, it must match the host.

## What running it found (task 2)

- Rpc names in actions are hashed ids; task 4 must read readable names
  (`file#name`) from the trace span.
- Hydration mismatches are counted from the `[fast] hydration mismatch` console
  warning; rewording it would hide them from Studio.
- The graph collector held value readers by weak references to throwaway
  objects, so graph nodes can vanish early (pre-existing, left as is).
- A test-file `afterAll` runs after the DOM globals are gone, so the frame helper
  leaked into the next file's window; tests now start and stop it per test.
- Known, non-blocking: a stale socket's late close can still clear the
  reactivity graph of a tab that reconnected under the same id (self-heals on its
  next snapshot); a scripted client behind a local reverse proxy passes the
  loopback check; DNS rebinding passes the host comparison (as before).
- The e2e test "Speed > Measure requests pages" times out on a cold server about
  1 run in 3 on a tree without PRD-85 too (checked in `fast-perf` at `13c675b5`).

## What shipped (task 3)

- The launcher is gone. Dev pages with Studio on get `#__fast-mini-studio`: one
  host, a shadow root, a constructed stylesheet, an inline module script with the
  page's nonce. It reads the task 2 bridge in the same page (`local-tap.ts`), no
  extra socket.
- States: idle pill (route, mode and server time, HMR dot, draggable, corner
  remembered), after an interaction, HMR applied, server error card, hydration
  mismatch card. Panel: Last action, Inspect (X-ray hover and pin), Speed.
- Off: `studio: false`, `studio: { mini: false }`, ⌥F per browser; ⌥X toggles
  X-ray. Never mounted in any frame, never injected under `fast studio`.
- FR5: `GET /__studio/api/open` says whether an editor is set; `POST` runs
  `$FAST_EDITOR`, else `$EDITOR`, with one `file:line` argv entry, no shell, only
  regular files inside the app (realpath checked), same-origin guarded. Without an
  editor the button copies `file:line`.
- Server error traces record `errorAt`, the first app frame (project-relative).
- The error overlay defers an unhandled rejection to the mini studio only when it
  is that failed call's own error; anything else, or ⌥F hidden, still shows in the
  overlay.

## Decided (task 3)

Implementer proposals, PM, not asked (2026-11-19):
- The error card opens by itself for 5xx or no answer, not for a 4xx.
- "T ms" runs from the event to its last effect, not the bridge's closing wait.
- "Full timeline" opens the action's first rpc trace until the Live view lands.
- X-ray click pins the node and does not reach the app.
- Shown on `hydrate = false` pages too (route and mode only).
- Geist is named first in the font stack but not loaded in the app page (no font
  requests, no CSP change). Built from FR3's states and PRD-81's tokens: the
  "Fast Studio 2" canvas is not in the repo.
- Dark follows the page background, else its `color-scheme`.

## What running it found (task 3)

- The graph collector's WeakRef nodes vanish after GC, which emptied Inspect; the
  bridge now merges in the recorder's strongly held signals (capped at 5,000).
- The merge with main had not run the e2e suites: four main-config specs
  (`cache-headers`, `page-returns`, `ppr`, `shared-store`) compared exact HTML and
  broke on task 1's tags. They now strip dev markup first (`tests/e2e/dev-markup.ts`).
- `bun run check` skips untracked files; stage new files before checking.
- Known, minor: a server error over 300 characters is clamped in the bridge, so
  the claim does not match and it shows on the card and the overlay (fixed in
  task 4's brief); two failures whose rejections arrive in swapped order before
  their bodies are read both show twice.
- Suites at `cdcba0fe`: unit 7249 pass; main Playwright 359 pass; production 93;
  start 95.
