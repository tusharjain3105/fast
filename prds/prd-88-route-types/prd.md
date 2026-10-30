# PRD - PRD-88: Route types without writing the path, typed topics, lazy context

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/compiler`, docs, `apps/starters/blog`, `create-fast`
**Depends on:** PRD-74 (route table, route map, `defineSocket`, `publish`, `Ctx`)
**Approved:** 2026-10-11, from the PRD-74 review (`prds/prd-74-export-routes/review.md`)

## Overview

PRD-74 types a route through a path string: `Ctx<"/users/[id]">`. The review
asked why the file has to repeat its own path, whether `publish("chat")` is
typed, and whether handlers could avoid parsing what they never read. This PRD
answers all three, plus `export const path` in the same `[id]` syntax as file
names.

## Functional requirements

**FR1 `path` uses the route pattern.** `export const path = "/u/[id]"` and
`"/docs/[...rest]"` are accepted, with the same rules as file and folder names.
`:id` and `*rest` stop being accepted, so there is one syntax everywhere; the
startup error shows the bracket form to use.

**FR2 Generated `./$types`.** `fast dev` and `fast build` write a types file per
route under `.fast/types/`, mirrored to `routes/` through tsconfig `rootDirs`, so
a route imports its own types with no path:

```tsx
// routes/users/[id].tsx
import type { Ctx, LoaderArgs, PageProps } from "./$types";

export async function GET({ params }: Ctx) {}            // params.id: string
export async function loader({ params }: LoaderArgs) {}  // same
```

- Params come from the file path, or from `export const path` when present.
- Works in `tsc`, `bun run check` and the editor, not only in an editor plugin.
- `Ctx<"/path">` from `@fast/core` stays for code outside a route file (shared
  helpers). Docs, templates and `create-fast` switch to `./$types`.
- Scaffolded and template `tsconfig.json` files get the `rootDirs` entry.

**FR3 Topics typed from sockets.** The route scan already parses each route
file. It also records topic names used as string literals in `ws.join(...)`,
`ws.broadcast(...)` and `ws.broadcastAll(...)`, and each socket's `send`
schema type. `.fast/routes.d.ts` gains a `TopicMap`, so:

```ts
publish("chat", { from: "system", text: "Deploy finished" }); // checked against the chat socket's send type
publish("chta", ...);                                          // type error: no such topic
```

- A topic joined from two sockets with different `send` types takes their union.
- A topic name built at run time (`room:${id}`) is not in the map; `publish`
  still accepts any string through an explicit overload with `unknown` message,
  so dynamic rooms work and only literal names are checked.

**FR4 Parse only what a handler reads.** The route scan notes, per exported
handler, whether it reads `body` (destructured, or `ctx.body`). If it does, the
body is parsed by `Content-Type`: JSON, `application/x-www-form-urlencoded` and
`multipart/form-data` as an object, `text/*` as a string. If it does not, the
request stream is left alone, so `request.formData()`, `request.text()` and
streaming work. `query` becomes a lazy getter. When the scan cannot tell (the
whole `ctx` is passed to another function), the body is parsed before the
handler runs, as today.

## Testing

- Scanner unit tests: `[id]`, `[...rest]` in `path`; `:id` refused with the
  bracket hint; topic literals and send types collected; body use detected for
  destructuring, member access and pass-through.
- Type tests (`tsc` over a fixture): `./$types` params per file and per `path`
  override; `publish` literal checked, dynamic string allowed.
- CLI tests: an unread body leaves `request.formData()` working; JSON, form and
  text bodies parsed by type.
- e2e: fixture routes using `./$types`, a form POST, `publish` from a handler.
- `verify:scaffold` full matrix.

## Out of scope

- Typed `navigate()` and `<a href>` checking (PRD-73).
- Validating `body` against a schema (PRD-70 FR2).
