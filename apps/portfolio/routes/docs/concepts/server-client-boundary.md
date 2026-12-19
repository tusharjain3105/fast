---
title: "The server/client boundary"
---

# The server/client boundary

A module either reaches the browser or it does not, and the filename decides which.

## API

```ts
// lib/db.server.ts  — never reaches the browser
export const db = new Database("app.db");
```

```ts
import { generateServerModuleStub, SERVER_STUB, serverOnly } from "@fast/core/stubs/server-module";
```

| Export                                                                | Purpose                                                                                                              |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `serverOnly(moduleName, exportName)`                                  | The stand-in value the client build substitutes. Throws on call, construct, and property read. Silent on inspection. |
| `generateServerModuleStub(moduleName, exportNames, helperSpecifier?)` | Generates the client-side source for one server module                                                               |
| `SERVER_STUB`                                                         | `Symbol.for("fast.serverOnlyStub")`, so a build check can assert a value is a stand-in                               |

## Why

Every leak in this repo has had one shape: a module that must run on both sides statically importing something that must not. Three separate apps invented their own isomorphic loader, and all three shipped SQL to the browser.

Two ways to prevent it. Analyse the import graph and hope the analysis is right, or draw a line you can see in the file listing. Fast draws the line: `.server.` in the filename means the client build replaces the module wholesale.

The replacement throws rather than exporting `undefined`, and that choice matters more than it sounds. An `undefined` export fails later, somewhere else, as "cannot read property of undefined", with nothing pointing at the cause. A throwing stand-in fails at the first touch and names the file and the export:

```
"currentUser" comes from lib/auth.server.ts, which is server-only and was
replaced with a stub in the client build. Move this call to a route handler
or a server function, or move the value out of a .server module if the
browser genuinely needs it.
```

The stand-in is a Proxy rather than a function so that inspection stays safe. `typeof`, string coercion and `Symbol.toStringTag` answer normally, which means a devtools console can display the value on hover without the act of looking at it raising. Turning one bug into an unusable debugging session is not a good trade.

`then` is explicitly `undefined` on the proxy, so `await stub` rejects properly instead of hanging on a fake thenable.

## How to use

Put the dangerous thing in a `.server.ts` and import it from route handlers, which only ever run on the server:

```ts
// lib/db.server.ts
import { Database } from "bun:sqlite";
export const db = new Database(process.env.DB_PATH ?? "app.db");
```

```ts
// routes/api/riffs.ts
import { db } from "../../../lib/db.server";
export async function GET() { ... }
```

The trap is the isomorphic module: something that legitimately runs on both sides and therefore cannot carry the marker. If it statically imports a server module, the import survives into the client bundle and the marker on the other file does not save you, because the importing file was never replaced. Break the edge with a dynamic import:

```ts
// lib/ssr-load.ts  — runs on both sides, so no marker
export async function loadFeed() {
  if (typeof window !== "undefined") return fetch("/api/feed").then((r) => r.json());
  const { readFeed } = await import("./feed-loader.server"); // dynamic, so bundler splits it
  return readFeed();
}
```

`fast build` runs a bundle audit over the emitted client chunks and fails the build when server-only content appears. Apps can carry an exemption in `package.json`, which must state why. Treat an exemption as a bug with a note attached, not as a decision.

## Compared with

|                               | Fast                                         | Next.js                                     | Astro                                               | TanStack Start                            |
| ----------------------------- | -------------------------------------------- | ------------------------------------------- | --------------------------------------------------- | ----------------------------------------- |
| Boundary marker               | Filename (`.server.ts`)                      | Directive (`"use client"` / `"use server"`) | File type (`.astro` is server-only by construction) | Filename plus `createServerFn`            |
| Direction of the default      | Server unless imported by a page             | Server unless marked client                 | Server, always, until you add an island             | Server for loaders, client for components |
| Failure when you get it wrong | Build fails, or a named throw at first touch | Build error, usually clear                  | Rare, the model prevents most of it                 | Build error                               |
| Checked at build              | Yes, bundle audit over emitted chunks        | Yes, by the RSC compiler                    | Yes, by construction                                | Yes                                       |

Next's directive approach is more granular than a filename, because one file can hold both server and client code. It is also invisible in a file listing, so nothing tells you which of two hundred files are client components without opening them. Fast trades that granularity for the property that `ls` answers the question.

Astro has the cleanest version of this problem because it barely has the problem. A `.astro` component's frontmatter runs on the server, full stop, and interactive code lives in a separate island file written in another framework. The boundary is the file type, and you cannot accidentally cross it. The cost is that server and client code cannot share a module at all.

TanStack Start is closest to where Fast is heading with server functions: `createServerFn()` marks a function as server-executed and the client gets a typed RPC proxy. Fast's forthcoming equivalent uses the same shape, with the marker meaning "publicly callable" rather than "runs on the server", because in Fast everything in a `.server.ts` already runs on the server.

## Examples

A server module and its stand-in, side by side:

```ts
// lib/auth.server.ts  (real, server build)
export async function currentUser(request: Request): Promise<User | null> { ... }
export function toActor(user: User | null): Actor { ... }
```

```ts
// what the client build actually receives
import { serverOnly } from "@fast/core/stubs/server-module";
export const currentUser = serverOnly("lib/auth.server.ts", "currentUser");
export const toActor = serverOnly("lib/auth.server.ts", "toActor");
```

Asserting a value is a stand-in, which is how the build tests check the transform:

```ts
import { SERVER_STUB } from "@fast/core/stubs/server-module";
expect(SERVER_STUB in currentUser).toBe(true);
```

An exemption that is honest about what it is:

```json
"fast": {
  "bundleAudit": {
    "allow": ["@acme/db-client"],
    "_why": "KNOWN LEAK, not an exemption on merit. This app's pages call its database client directly with no environment guard, so the client and its SQL fragments reach the client bundle. Tracked as F24. Remove this block once fixed."
  }
}
```
