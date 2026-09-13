# PRD - PRD-47: Server functions

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`
**Approved:** pending

## Overview

There is no way to call server code from a component. Every server interaction
is an HTTP endpoint you write by hand and a `fetch` you write by hand, with no
shared types across the two. Rename a field and nothing tells you the caller is
wrong until it is wrong at runtime.

This adds `rpc()`: a marker that makes one function in a `.server.ts` module
callable from the browser, with its argument and return types intact, while
every unmarked export in the same file stays exactly as unreachable as it is
today.

```ts
// riffs.server.ts
import { rpc } from "@fast/core/server";

export const listRiffs = rpc(async (limit: number) => {
  return db.select().from(riffs).limit(limit);
});

function hashPassword(pw: string) { /* not callable, never was */ }
```

```tsx
// pages/riffs/page.tsx
import { listRiffs } from "../riffs.server";

const riffs = query(() => listRiffs(20));   // typed, both directions
```

## The security model, stated first

This is the framework's trust boundary, so the design is written around what an
attacker can reach rather than around what a developer types.

**Two independent layers, and both must pass.**

1. **The file convention decides what ships.** A `.server.ts` module is replaced
   in the client build, as it is today. Its source, its imports and its secrets
   never reach the browser. This layer is already built and already tested.
2. **The `rpc()` wrapper decides what is callable.** Only a wrapped function is
   registered on the server, so only a wrapped function has an id an incoming
   request can name. An unwrapped export keeps its throwing stand-in on the
   client and has no entry in the registry, which means a hand-crafted request
   cannot reach it either.

The answer to "what if I forget to wrap it" is therefore: the function is not
reachable. Forgetting fails closed. The failure mode worth designing against is
the opposite one, where a helper becomes a public endpoint because it happened
to sit in the same file, and the allowlist is what prevents it.

**What a request can name.** The wire carries an id, never a path or an export
name. The id is a hash of the module's project-relative path and the export
name, computed identically on both sides, so a caller cannot enumerate the
filesystem from the payload and cannot construct an id for a function that was
never registered.

**What comes back on failure.** The message of a thrown error, and nothing else.
No stack, no file path, no cause chain. A stack trace from a server function
describes the shape of the server.

**What is explicitly not solved here.** Authorisation. `rpc()` makes a function
reachable; deciding whether *this caller* may run it is the function's own job
until PRD-48 lands middleware. The PRD-48 work must cover RPC calls as well as
route handlers, or the boundary ends up with two different security models.

## Scope

**In:**

- `rpc()` in `@fast/core/server`, and the calling convention it produces.
- A registry built by scanning `.server.ts` modules at server start.
- A single RPC endpoint, with request context available to the handler.
- Client stand-ins that call rather than throw, for wrapped exports only.
- A value codec covering the types the boundary claims to support.
- Wiring into `fast dev` and `fast build`.

**Out:**

- Middleware and authorisation. PRD-48.
- Progressive enhancement for forms. PRD-49, which depends on this.
- Streaming or generator returns. A later PRD if it is wanted at all.
- Automatic request batching and caching. `query()` already owns that layer.

## Design

### Identity

`id = hash(projectRelativePath + "#" + exportName)`.

Both sides compute it from the same two inputs, so no build artefact has to be
shipped to keep them in agreement, and the id is stable across builds on the
same source. A hash rather than the readable string, because the readable string
is a filesystem map and the browser gets no benefit from reading it.

In dev the server also keeps the readable form, so a log line can name the
function that failed.

### Registration

At server start, scan the project for `.server.ts` modules, import each one, and
register every export whose value carries the `rpc()` marker. Scanning at start
rather than emitting a compiler pass keeps the mechanism in one place and means
the registry cannot disagree with what the build produced.

### Transport

`POST /__fast/rpc`, body `{ id, args }`, response `{ ok: true, value }` or
`{ ok: false, error }`. One endpoint rather than a URL per function, so there is
exactly one place to apply authentication, logging and, later, middleware.

### Calling on the server

`rpc(fn)` returns a callable that invokes `fn` directly when it runs on the
server. SSR, route handlers and other server functions call it as an ordinary
function with no HTTP round trip. The client build is the only place the call
becomes a request.

### The codec

JSON plus a tagged encoding for the values JSON drops: `undefined`, `Date`,
`Map`, `Set`, `BigInt`. Anything else, a function or a class instance or a
symbol, fails with a message naming the argument position and the type, rather
than arriving as `{}` on the far side.

## Acceptance criteria

See `prd.json`.

## Gap list

Closing this removes one line from both gap lists, per the roadmap rule:

- `docs/README.md`: "Server functions are designed, not built. Form submission
  goes through REST today." The second sentence stays until PRD-49.
- The comparison page: "Server functions are designed, not built."
