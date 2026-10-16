# PRD-112 solution note

Merged `6b5f763` into `feat/prd-110` on 2026-10-16 (commits `e668fef`, `6b5f763`).

## What shipped

- `bind:value` / `bind:checked` on an imported root compile to `_bindSource("file:line:col", ...)`.
  At runtime a writable box (`state()`, `form()` field) passes through; a member is wrapped only when
  its owner is a `store()` proxy (core marks every store proxy, nested ones too, in a WeakSet). A plain
  object's member or `computed.value` throws the named error with the location. Local sources compile
  as before.
- JSX reads whose root is imported are wrapped like local store reads, so `{globalStore.search}` from a
  `stores/` module updates with no hand-written `compute()`. A bare imported `state()`/`compute()`
  passes through; event handler props are never wrapped.
- No file is served untransformed or unstripped: the dev page answers 500 with the dev error page, a
  browser module request gets a module that throws the message (shown by the overlay), `fast build`
  exits non-zero. Parse errors carry file:line:col.

## Decided by the PM

- Plain imported members are rejected by `bind:`, not silently written.
- A throwing module for browser imports is enough; the page request shows the error page.
- Task 3 added on the delegation: imported reads are reactive, not a documented `compute()`.

## What running it found

- Found by the user in `apps/sample`: a shared store in `stores/` could not be bound, and the dev
  server served the file untransformed, so the browser showed a misleading "Got string" error.
- The first commit waited about 10 hours: unit and e2e timeouts at load 26 to 30 from other work on the
  machine. Implementers now wait for the 1-minute load to drop below 12 before heavy suites.
- Golden diffs: only files that read an imported member (website blog pages, Studio `VIEWS.map`).
- Imported reads passed to a component prop now arrive as a Computed, as local store reads already do.
  A component that calls `props.items.map` on an imported constant would break; no current code does.
  Logged as a follow-up.
- Merged tree: unit 3101 pass, 1 fail that did not reproduce on rerun (flaky); e2e root 153, blog 21,
  prod 54, start 20, website 25. Reviews (Sonnet): CHANGES NEEDED, then PASS.
