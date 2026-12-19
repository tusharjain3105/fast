---
title: "Open Fast Studio"
---

# Open Fast Studio

Fast Studio is the built-in development dashboard. It starts automatically with the dev
server, **same-origin** with no extra process, and is excluded entirely from production
builds.

```bash
bun run dev
```

Then open **[http://localhost:3000/\_\_studio](http://localhost:3000/__studio)**.

> The `/__studio` path is reserved by the dev server and is served before your app's
> routes, so it can never be shadowed by a page you create. In production it returns 404.

## The mini studio in your pages

You do not have to open Studio to see what a page did. Every page `fast dev` serves carries
the **mini studio**: a pill in a corner with the route, render mode and server time. After a
click it shows what ran ("N patches · T ms"); a failing server call opens a card with the
error, and its `file:line` when it has a source location. Open the pill for Last action, Inspect (X-ray) and Speed.

- **⌥F** (Alt F) hides or shows it in this browser, and is remembered.
- **⌥X** (Alt X) turns X-ray on: hover a node for its component and `file:line`.
- **Open in editor** uses `$FAST_EDITOR`, else `$EDITOR`, such as `FAST_EDITOR=zed`.
  Without either it copies `file:line`.

`fast studio` shows the same page live in its App area, with a component tree, an inspector
and the last 10 seconds of events. See [Mini studio](/docs/studio/overview#mini-studio) and
[Live view](/docs/studio/overview#live-view).

None of it reaches a build: no overlay, no source tags, no `/__studio`.

## Views

| View           | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Requests**   | Every page, route handler call (a `GET`/`POST` export) and server function call your app answered, live. Open one for its server waterfall: middleware, page load, compile, SSR render and each SQL statement, timed on one axis. Beside it: the route file and render mode, the cookie names sent (never values), and the HTML and hydration-state sizes.                                                                                                                                                                                                                                                                                                                    |
| **Speed**      | One row per page: its render mode and why, dev server time (p50 and p75, compile excluded) and HTML size. A page that declares no render mode shows the mode Fast resolved for it, "static (auto)" or "ssr (auto)", and what kept it SSR with its `file:line` (see [static by default](/docs/rendering/static-by-default)). Under `render: { default: "ssr" }`, Speed instead shows the line to add when a page provably needs no per-request render, such as `export const renderMode = "static";`, and **Apply** previews that one-line change, writes it into the page on confirm, and re-measures. **Measure** requests every page without params to fill in the numbers. |
| **Playground** | Postman for your app, with nothing to import. Endpoints are read from your routes and `rpc()` exports, and a server function gets a form typed from its parameters, with edge cases. Requests go through the real endpoints, so middleware applies exactly as for the app. **Call as** sends a profile's cookies (This tab, Anonymous, or your own, kept in the browser). **Dry run** rolls back the call's database writes and lists them under Side effects. **As a test** turns a server function call into a `bun test` in `tests/`. Every response links to its trace.                                                                                                   |
| **Signals**    | A live dependency graph of your `state` / `store` / `compute` / `query` signals in the open app tab: names, values, edges, and cycles highlighted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Database**   | Schema, migrations with apply and roll back, a seed runner, and a SQL runner that refuses writes unless you allow them. Appears when the project has a `db/index.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Flows**      | Each flow drawn from its definition with the live runs per state, run search, a run's timeline, and retry, cancel, send and advance. Appears when the project has flow files. See [Studio](/docs/studio/overview#flows).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Mail**       | Mail `devMail.send()` caught under `fast dev`, linked to the run that sent it. Appears with flows or caught mail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Studio is light by default, follows a dark OS, and remembers the theme you pick. The view
is in the URL (`/__studio#/speed`), so a reload or a link keeps it.

## Testing server functions

A test Studio saves uses `@fast/core/testing`, which you can use by hand too. It calls a
server function through the same endpoint code the browser reaches, so your middleware
and request context apply:

```ts
import { expect, it } from "bun:test";
import { join } from "node:path";

import { createRpcTester } from "@fast/core/testing";

import db from "../db/index";

const app = createRpcTester({ root: join(import.meta.dir, "..") });

it("addTodo as ada: answers 200", async () => {
  const res = await app.call("server/todos.server.ts", "addTodo", ["Buy milk"], {
    cookie: "user=ada",
    rollback: db, // undo the call's writes
  });
  expect(res.status).toBe(200);
  expect(res.value).toMatchObject({ title: "Buy milk" });
});
```

## Traces

Every app request the dev server answers becomes a trace, and every response carries an
`X-Fast-Trace` header naming it. Traces are plain JSON at `/__studio/api/traces` and
`/__studio/api/traces/<id>`, and stream live from `/__studio/trace-events`. They hold names,
timings and SQL text only: no cookie or header values, SQL parameters or bodies. A built
app (`bun run build`, `bun run start`) records nothing and has no trace API.

## Configuration

Studio is on by default in development. To customize it, add a `fast.config.ts` at your
project root:

```ts
// Disable Studio entirely
export default { studio: false };

// …or mount it at a custom path
export default { studio: { path: "/__panel" } };

// …or keep Studio and drop the mini studio from your pages
export default { studio: { mini: false } };
```

`studio: false` turns off Studio, the mini studio, the source tags and the browser bridge
together.

`bun fast studio` runs Studio as its own process instead, supervising the dev server and serving Fast's MCP server for Claude Code; see [fast studio](/docs/tooling/studio).
