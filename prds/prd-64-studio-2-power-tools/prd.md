# PRD - PRD-64: Studio 2 power tools: call as, dry run, typed forms, save as test, apply

**Type:** feature
**Services:** `@fast/cli` (Studio), `@fast/core` (testing helper)
**Approved:** 2026-10-10

## Overview

PRD-63 shipped the Playground and Speed views. The design (canvas: Fast Studio 2,
artboards 7 and 8) shows five more things those views do, and this PRD builds them:

- **Call as** another user, from named cookie profiles;
- **Dry run**: a call whose database writes are rolled back;
- **Typed forms**: the input form, edge cases and signature come from a server
  function's TypeScript parameters;
- **Save as test**: a call becomes a `bun test` that goes through the endpoint;
- **Apply** in Speed: write the suggested `renderMode` into the page, then re-measure.

## Background

- Fast has no identity model of its own. A session is whatever an app's middleware
  derives from the request, almost always from cookies (the auth template reads a
  `user` cookie). So "call as" is "call with these cookies".
- A browser cannot set a `Cookie` header on `fetch`, so every Playground request
  that carries a profile is sent by the Studio server, which forwards it to the
  app's real endpoints.
- Apps open their database through `createDb()`, one `bun:sqlite` handle per
  process, which Studio already imports for its Database view. A transaction on
  that handle covers every write the call makes; it also covers any other request
  that writes while it is open, which is why a dry run holds other requests back.
- Server functions are `export const name = rpc(async (a: T, b?: U) => ...)` in
  `.server.ts` modules. Their parameters are in the source; the compiler package
  already parses TypeScript with oxc.

## Functional requirements

**FR1 Call as.** The Playground's "Call as" control lists profiles: **This tab**
(the Studio tab's own cookies), **Anonymous** (no cookies) and any the developer
adds, each a name and a cookie string (`user=ada; theme=dark`). Profiles live in the
browser's storage only and are never sent anywhere but the dev server. Every
Playground request is sent through `POST /__studio/api/playground/send`, which sets
the chosen cookies and forwards to the app. The history records which profile ran.

**FR2 Dry run.** A "Dry run" switch (on by default when a database exists) wraps
the call in a transaction on the app's `createDb()` handle and rolls it back.
While a dry run is in flight, other app requests to the dev server wait for it
(bounded at 10 s, after which they proceed and the dry run reports it could not
isolate). A **Side effects** tab lists the write statements the call ran with
their row counts, from its trace, and says they were rolled back. With no database,
or when the call fails to open a transaction (the app manages its own), the switch
says why and the call runs normally only if the developer turns the switch off.

**FR3 Typed forms.** For a server function, Studio reads its parameter names,
types and optionality from the module source and shows:
- the signature in the call bar, `(title: string, done?: boolean) => Promise<Todo>`
  (return type when annotated);
- one field per parameter: text for `string`, number for `number`, a checkbox for
  `boolean`, JSON for anything else; optional parameters marked;
- edge-case buttons per field (`""`, 10 000 characters and `<script>` for strings;
  `0`, `-1` and `1e9` for numbers; "missing" for the last optional or required one);
- a "raw JSON" switch back to the arguments array.
A function whose source cannot be read falls back to the JSON array editor.

**FR4 Save as test.** An **As a test** tab shows a `bun test` for the call that
went through the endpoint, and **Save** writes it to
`tests/<module-name>.test.ts` (created, or appended to with a new `it`). The test
uses a new `@fast/core/testing` helper, `createRpcTester({ root })`, which loads the
app's server modules and middleware and calls a function through the same
endpoint code the browser reaches, with optional cookies. Studio shows the target
path and refuses to overwrite a test of the same name.

**FR5 Apply in Speed.** For a page with a suggestion, **Apply** shows the exact
change (the export line and where it goes), and on confirm writes it into the page
file after its imports. The dev server's file watcher reloads the page; Speed then
requests the page five times and shows the p75 before and after.

## Non functional requirements

- Dev only, like everything in Studio. `@fast/core/testing` is a test-time helper
  and is never imported by an app build.
- Cookie profiles never leave the browser except as the cookies of a request to the
  dev server, and are never written to traces (traces keep cookie names only).
- A dry run never leaves a write behind: proved by a test that writes, dry-runs,
  and reads the row count back unchanged, and by a test that a concurrent request's
  write is not rolled back.
- Studio writes files only on an explicit confirm (Save, Apply), and only inside
  the project.

## Out of scope

- Minting real sessions through `@fast/session`.
- Dry run for Postgres or for databases opened outside `createDb()`.
- Typed forms for `route.ts` bodies.
- Undo for Apply (the change is one line and in the developer's git).

## Success metrics

- Calling the fixture's guarded function as Anonymous answers 401, as a profile
  with the cookie answers 200, from the same screen.
- A dry-run insert leaves the table's row count unchanged, and Side effects lists it.
- A saved test passes under `bun test` in the fixture app.
- Apply on a "could be static" page changes the file by one line and Speed shows
  the page's new mode.
