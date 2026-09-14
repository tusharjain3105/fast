# Solution note: PRD-47 server functions

## What shipped

`rpc()` in `@fast/core/server`. Wrap a function inside a `.server.ts` module and
it becomes callable from the browser with its types intact. Leave it unwrapped
and it stays exactly as unreachable as it was.

```ts
// server/riffs.server.ts
import { rpc } from "@fast/core/server";

export const listRiffs = rpc(async (limit: number) => db.select().from(riffs).limit(limit));

export function hashPassword(pw: string) { /* not callable, never was */ }
```

Seven modules, all tested in isolation and then end to end in a browser:

| Module | Does |
|---|---|
| `rpc/codec.ts` | Encodes and decodes the values the boundary carries |
| `rpc/marker.ts` | `rpc()`, id derivation, and the source scan the client build reads |
| `rpc/registry.ts` | The allowlist, keyed by derived id |
| `rpc/endpoint.ts` | The one URL, and everything it refuses to say |
| `rpc/client.ts` | The caller a client build emits in place of a wrapped export |
| `rpc/context.ts` | The request context, the same scope an SSR render gets |
| `cli/rpc-modules.ts` | Finds `.server` files, imports them, registers what they exported |

## Decisions

**Two layers, both required.** The `.server.ts` convention decides what ships;
`rpc()` decides what is callable. Forgetting the wrapper fails closed. The
failure worth designing against is the opposite one, where a helper becomes a
public endpoint because it happened to share a file with a server function.

**The wire carries a hash, never a path.** `sha256(path#exportName)`, truncated
to 128 bits. Both sides derive it from the same two inputs, so no build artefact
has to ship alongside the bundle to keep them in agreement, and a payload
travelling to the browser is not a map of the filesystem.

**One endpoint, not one per function.** There is exactly one place to apply
authentication and, when PRD-48 lands, middleware. Two entry points would mean
two security models, and the second is always the one nobody checks.

**Registration by import, not by compiler pass.** The server learns what is
callable by importing the built module and looking at what it exported. The
registry therefore cannot disagree with what the build produced.

**Unknown and malformed answer identically.** A wrong id, an unwrapped export
and an unparseable body all return the same status and the same body, byte for
byte. A difference between them is an oracle for probing which functions exist.

**`application/json` is required.** A cross-origin form can post form-encoded or
text/plain with no CORS check; it cannot send JSON without a preflight. Cheap
half of CSRF defence, free for a legitimate caller.

**Only an Error's message comes back.** No stack, no path, no cause chain. A
thrown string or object was not written for anyone to read and may be carrying
whatever it held, so it becomes a generic message. The server log gets the full
stack, since it is the only place the rest of it exists.

## Found by running it

Three things, none visible from the source.

**A `.server.ts` file cannot live under `pages/`.** The first browser run
returned a framework error: everything under `pages/` is a route, and the
`.server.` suffix marks a module the client build stubs, so the two conventions
collide. The fixture had to move to `server/riffs.server.ts` outside the routes
tree.

This matters more than a fixture path. Colocating a server function beside the
page that uses it is the obvious thing to reach for, and it is exactly what Next
and TanStack Start allow. Today Fast forbids it. The rule is defensible, since
the router owns `pages/`, but it is a real ergonomic cost and it is undocumented.
**Open question for review: should `.server` modules be allowed under `pages/`,
with the route scanner skipping them?** It looks tractable and it would remove a
surprise every user will hit on their first server function.

**Nothing connected a file to the registry.** Five criteria passed with the
registry, endpoint, codec and stub all correct and no wire between them, so a
call in a real app would have reached an endpoint holding nothing. The PRD is at
fault: seven criteria and none of them said "the dev server registers modules and
serves the endpoint". Criteria 6 and 7 assumed it.

**A stale registration would have survived a save.** Re-registering a module now
replaces its entries rather than adding to them, so deleting a wrapper removes
the endpoint instead of leaving the previous registration answering requests.

## Tests that had to be rewritten because they could not fail

Two, both security-shaped, both caught by deliberately reintroducing the bug.

**Prototype pollution.** The test asserted `Object.prototype` stayed clean. It
does either way: assigning `__proto__` swaps the prototype of the object being
built rather than polluting the global one. Removing the guard failed nothing
until the test asserted the real vector, which is that the decoded object
silently answers `true` for a property nobody sent.

**CSRF.** The tests sent malformed bodies with a form content type. The JSON
parse rejects those whether or not the content type is ever checked, so removing
the check failed nothing. They now send a well-formed call naming a real
function and assert it did not run.

The pattern in both: the assertion described the symptom imagined rather than the
mechanism. Worth remembering for PRD-48, which is the same kind of work.

## Verification

- `bun run check` green.
- **1837 tests, 0 fail**, up from 1724 at the start of this PRD.
- 9 Playwright specs against a real dev server, all passing.
- Production client bundle unchanged at 156K, with no `rpcClient` and no
  `__fast/rpc`, because Riffline uses no server functions yet. The stronger
  check is the fixture app's served module: the unwrapped export's marker string
  is absent, and what ships is `rpcClient("<32 hex>")`.

## What this does not do

Authorisation. `rpc()` makes a function reachable; deciding whether *this*
caller may run it is the function's own job until PRD-48. That PRD must cover
RPC calls as well as route handlers, or the boundary ends up with two different
security models, which is the thing this one was written to avoid.
