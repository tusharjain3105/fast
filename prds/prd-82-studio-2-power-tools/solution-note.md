# PRD-82 solution note: Studio 2 power tools

## What shipped

- **Call as** (`cli/src/studio/playground.ts`, `ui/playground.tsx`). Profiles are
  a name and a cookie string: **This tab**, **Anonymous** and any the developer
  adds, kept in the browser's storage. Every Playground request is now sent by
  Studio's server (`POST /__studio/api/playground/send` and `/rpc`), which sets
  exactly the profile's cookies (a `Cookie` typed into the headers is dropped) and
  refuses any path that is not on the dev server. History shows who each call ran as.
- **Dry run** (`cli/src/studio/dry-run.ts`). On by default when the app has a
  database. The call runs inside a transaction on the app's `createDb()` handle and
  is rolled back. A request gate holds every other app request while a dry run is in
  flight (one dry run at a time, 10 s bound); the dry run's own request carries a
  one-time token and passes. A held request that gives up marks the run as not
  isolated, and Side effects says so. **Side effects** lists the call's write
  statements and row counts from its trace.
- **Typed forms** (`compiler/src/signatures.ts`, `ui/form.ts`). `rpcSignatures()`
  reads each `rpc()` export's parameters and return type from source with oxc. The
  call bar shows the signature; each parameter gets a text, number, checkbox or JSON
  field, with edge cases (`""`, 10 000 chars, `<script>`; `0`, `-1`, `1e9`;
  `missing`). A raw JSON switch converts both ways.
- **Save as test** (`core/src/testing.ts`, `cli/src/studio/test-file.ts`). New
  `@fast/core/testing` entry: `createRpcTester({ root })` loads server modules and
  middleware and calls through `handleRpcRequest`, with optional cookies and
  `rollback: db`. The **As a test** tab previews the test and **Save** writes it to
  `tests/<module>.test.ts`, appending, adding the db import when a rolled-back test
  needs it, and refusing a duplicate name or a module outside the project.
- **Apply** (`cli/src/studio/apply.ts`, `ui/speed.tsx`). Preview shows the one-line
  diff and its line; **Write it** inserts `export const renderMode = "<mode>";`
  after the imports (or after a leading comment), only under `pages/`, and only the
  mode Speed currently suggests (the browser cannot name another). The page is then
  requested six times and the p75 before and after is shown.

## Decisions

- **Cookie profiles, not minted sessions.** Fast has no identity model; sessions
  are whatever middleware makes of cookies, so cookies are the one thing that works
  for every app.
- **The cookie for a saved test is resolved on the server**, because "This tab" may
  be HttpOnly and invisible to the page.
- **Studio regions build untracked** (`view()` in `ui/shared.ts`). A region built
  inside `compute()` subscribed to every signal its subtree read while being built,
  so ticking a checkbox rebuilt the form and reset it. `view(read, build)` depends on
  `read` only; the subtree's bindings still update it.
- Generated test titles read `addTodo as ada: answers 200`, not the repo's em-dash
  test style, because they are written into the developer's own files.

## What running it found

- The compiler refuses `bind:checked={f.checked}` on a field of a plain object; the
  typed form binds local signals instead. One compile error in one Studio module
  blanked all of Studio, which is how a Speed spec failed for a Playground bug.
- Nested `<label>`s around the boolean field made its checkbox unclickable by role;
  it now carries its own label.
- Apply's diff clipped long lines; it wraps under its own text now.

## Verification

- `bun run test`: all pass, including signatures, form values, the send proxy and
  cookie resolution, the request gate and rollback (including a concurrent write
  surviving), `createRpcTester` against a fixture app with middleware, the test
  generator and writer, and the Apply edit.
- `bunx playwright test`: 78 pass. `studio-power.spec.ts`: Anonymous 401 and a
  profile 200 on one screen; a dry-run insert shown in Side effects with the count
  unchanged; a typed form with an edge case and the raw JSON round trip; a saved
  test that then passes under `bun test` in the fixture; Apply writing one line and
  re-measuring (the fixture page is restored after).

## Left for later

- Postgres dry runs, typed forms for `route.ts` bodies, minting `@fast/session`
  sessions.
- Live canvas, mini studio, causality timeline, the Claude Code bridge, browser
  timings and production measurement in Speed.
