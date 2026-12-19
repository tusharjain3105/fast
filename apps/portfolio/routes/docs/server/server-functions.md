---
title: "Server functions"
---

# Server functions

Call server code from a component, with the types intact, without writing an
endpoint and a `fetch` that have to be kept in agreement by hand.

## API

```ts
import { rpc } from "@fast/core/server";

function rpc(argsSchema, fn): RpcFunction; // arguments checked against argsSchema
function rpc(argsSchema, fn, { response }): RpcFunction; // and the return value against response
function rpc(fn, { response }): RpcFunction; // no arguments, return value checked
function rpc(fn): RpcFunction; // no arguments, nothing to check
```

`argsSchema` is any [Standard Schema](/docs/server/validation) for the argument tuple
(`z.tuple([...])` in Zod 4); `fn` receives its output, typed from it. A function
that takes arguments needs one: under the default `validation: "required"`,
`fast build` fails for an `rpc()` written with parameters and no schema.

The wrapper goes inside a `.server.ts` module. That file is replaced in the
client build, as it always has been; what changes is that a wrapped export
becomes a caller in the browser instead of a stand-in that throws.

```ts
// server/riffs.server.ts
import { rpc } from "@fast/core/server";
import { z } from "zod";

export const listRiffs = rpc(z.tuple([z.number().int().min(1).max(100)]), async (limit) => {
  return db.select().from(riffs).limit(limit);
});

// The response schema is the list of fields that may leave the server.
export const getMe = rpc(async () => currentUserRow(), {
  response: z.object({ id: z.string(), email: z.string() }),
});

// Not wrapped. Not callable. Exactly as unreachable as it was before.
export function hashPassword(pw: string) {
  return argon2.hash(pw);
}
```

```tsx
// routes/riffs.tsx
import { listRiffs } from "../../server/riffs.server";

export default function Page() {
  const riffs = query(() => listRiffs(20), { key: "riffs" });
  return <Feed items={riffs.data.value} />;
}
```

| Concern         | Behaviour                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| On the server   | Calls the function directly. No HTTP request, so SSR and server-to-server use cost nothing extra.                                                                                                                                                                                                        |
| In the browser  | Posts to `/__fast/rpc` with the derived id and the encoded arguments.                                                                                                                                                                                                                                    |
| Types           | Flow through the import, both directions. Rename a field and the caller stops compiling.                                                                                                                                                                                                                 |
| Values carried  | JSON shapes, plus `undefined`, `Date`, `Map`, `Set` and `BigInt`.                                                                                                                                                                                                                                        |
| Values refused  | Functions, symbols, class instances and cycles, at the point of encoding, naming the path to the offending value.                                                                                                                                                                                        |
| Arguments       | Checked against the schema before `fn` runs, on browser and server calls alike. A failure answers 422 `application/problem+json` and rejects in the browser with a `ValidationError` (`isValidationError(e)`, `e.issues` with paths from the argument index). See [validation](/docs/server/validation). |
| Return value    | With `{ response }`, sent as the schema's output with undeclared fields removed, so a `passwordHash` in the row stays on the server.                                                                                                                                                                     |
| Errors          | In `fast dev`, an `Error`'s message reaches the client and nothing else does. In `fast start` an unexpected throw sends a generic message and a request id, the log has the rest; `error(status, message)` still sends its message.                                                                      |
| Request context | `Fast.server` is populated exactly as it is during a render.                                                                                                                                                                                                                                             |

## Why

The starting question was a security one: what stops the browser calling
anything on the server?

Two layers answer it, and both have to pass.

**The file convention decides what ships.** A `.server.ts` module is replaced in
the client build, so its source, its imports and its secrets never reach a
browser. That layer predates this feature.

**The wrapper decides what is callable.** Only a wrapped function is registered,
so only a wrapped function has an id an incoming request can name. An unwrapped
export keeps its throwing stand-in on the client and has no entry in the
registry, so a hand-crafted request cannot reach it either.

The consequence worth stating plainly: **forgetting the wrapper fails closed.**
The function is simply not reachable. The failure mode worth designing against
is the opposite one, where a helper becomes a public endpoint because it happened
to sit in the same file as a server function, and the allowlist is what prevents
that.

Three smaller decisions follow from the same concern.

**The wire carries a hash, never a path.** The id is `sha256(path#exportName)`
truncated to 128 bits. Both sides derive it from the same two inputs, so nothing
ships alongside the bundle to keep them in agreement, and a payload travelling to
the browser is not a map of your filesystem.

**One endpoint, not one URL per function.** There is exactly one place to apply
authentication, logging and, later, middleware. Two entry points would mean two
security models and the second is the one nobody audits.

**Unknown and malformed answer identically.** A wrong id, an unwrapped export and
an unparseable body all return the same status and the same body. Any difference
between them is an oracle for probing which functions exist.

## How to use

Put the module outside `routes/`.

```
server/
  riffs.server.ts     # server functions live here
routes/
  riffs.tsx           # imports from ../../server/riffs.server
```

This is a constraint worth knowing about before you hit it: **a `.server.ts` file
cannot live under `routes/`.** Everything under `routes/` is a route, and the
`.server.` suffix marks a module the client build stubs, so the two conventions
collide and the dev server refuses to serve it with an error saying so.
Colocating a server function beside the page that uses it is the obvious thing to
reach for, and Next.js and TanStack Start both allow it. Fast does not, yet.

Give every function that takes arguments a schema, and every function that
returns a user or account row a response schema:

```ts
// server/riffs.server.ts
const Draft = z.object({ title: z.string().trim().min(1).max(80), bpm: z.number().int() });

export const createRiff = rpc(z.tuple([Draft]), async (draft) => {
  // draft.title is trimmed and non-empty: the schema ran first.
  return db.insert(riffs).values(draft).returning();
});
```

Errors cross the boundary as rejections. Bad arguments reject with a
`ValidationError` carrying one issue per problem:

```tsx
import { isValidationError } from "@fast/core";

try {
  await createRiff(draft);
} catch (error) {
  if (isValidationError(error)) message.value = error.issues.map((i) => i.message).join(" ");
  else message.value = error instanceof Error ? error.message : "Something went wrong";
}
```

The browser does not validate before sending: the server is the boundary, and the
schema stays in the `.server.ts` module, out of the client bundle.

What the caller receives is the message and nothing else. The stack stays on the
server and is written to the server log, because that is the only place the rest
of it exists.

### A server function as a form action

Hand a server function to `form({ action })` and render the form with `<Form of>`, and the
same function serves both paths (PRD-49): with JavaScript, `submit()` calls it over
`/__fast/rpc`; without, the form posts its page and the server calls it directly, after the
CSRF check, the body limit and the form's own validators. It receives the form's values as
one argument, so its schema is a one-element tuple of an object:

```ts
// server/signup.server.ts
export const createAccount = rpc(
  z.tuple([z.object({ handle: z.string().min(3), email: z.email() })]),
  async (values) => {
    if (await handleTaken(values.handle)) throw error(409, "That handle is taken.");
    return db.insert(users).values(values).returning();
  },
);
```

```tsx
const signup = form({
  fields: { handle: { value: "" }, email: { value: "" } },
  action: createAccount,
  redirect: "/welcome",
});

<Form of={signup}>...</Form>;
```

The rules of the endpoint hold on both paths. The id must name a registered function before
anything runs, the argument schema checks the values (its issues land on the form's fields),
and an unexpected throw shows a generic message under `fast start`: throw
`error(status, message)` for a message the visitor should read. Middleware follows the
request: with JavaScript the call is an ordinary `/__fast/rpc` request with the function's
chain, without it the post is a request to the page with the page's chain. See [form](/docs/reactivity/form).

### Authorisation is still yours

`rpc()` makes a function reachable. It does not decide whether _this_ caller may
run it. Until middleware lands, each function checks for itself:

```ts
export const deleteRiff = rpc(z.tuple([z.uuid()]), async (id) => {
  const user = await currentUser();
  if (!user?.isAdmin) throw new Error("Not allowed");
  return db.delete(riffs).where(eq(riffs.id, id));
});
```

`currentUser()` works because the call runs inside the same request context an
SSR render gets, so cookies and headers are where you expect them.

## Compared with

| Concern                             | Fast                                                | Next.js 16                                                | TanStack Start 1.x                                         |
| ----------------------------------- | --------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| Marking server code                 | `rpc()` inside a `.server.ts` module                | `"use server"` directive                                  | `createServerFn()`                                         |
| What decides reachability           | An explicit allowlist                               | The directive, per file or per function                   | The wrapper                                                |
| Colocation with the page            | Not allowed, must sit outside `routes/`             | Allowed                                                   | Allowed                                                    |
| Typed arguments and return          | Yes, through the import                             | Yes                                                       | Yes, with validators                                       |
| Arguments checked at runtime        | Yes, a schema is required where there are arguments | Not built in: the docs call `safeParse` inside the action | With `.validator()` (a function or a Zod schema)           |
| Return value cut to declared fields | Yes, `{ response }`                                 | Not described                                             | Not described; return types are checked by TypeScript only |
| Progressive enhancement             | Yes, as a `form()`'s action through `<Form of>`     | Yes, Server Actions submit without it                     | No                                                         |
| Transport                           | One POST endpoint                                   | Framework-managed action ids                              | One endpoint per function                                  |
| Values beyond JSON                  | `undefined`, `Date`, `Map`, `Set`, `BigInt`         | A similar set, via the RSC serialiser                     | A similar set, via its own serialiser                      |

Where Fast is behind: no colocation. It is tracked as open work.

Where it differs by choice: the allowlist. A `"use server"` file exposes every
export in it, which is the failure mode the two-layer design exists to prevent.

## Examples

**A list with the server result reused on hydration.**

```ts
// server/riffs.server.ts
export const listRiffs = rpc(z.tuple([z.number().int().max(100)]), async (limit) =>
  db.select().from(riffs).orderBy(desc(riffs.createdAt)).limit(limit),
);
```

```tsx
// routes/index.tsx
const riffs = query(() => listRiffs(20), { key: "riffs" });

<Show when={() => !riffs.loading.value} fallback={<Spinner />}>
  <For each={riffs.data}>{(riff) => <Riff {...riff} />}</For>
</Show>;
```

**A mutation, with the schema's issues rendered.**

```tsx
const saving = state(false);
const error = state<string | null>(null);

async function save() {
  saving.value = true;
  error.value = null;
  try {
    await createRiff({ title: title.value, bpm: bpm.value });
  } catch (e) {
    if (isValidationError(e)) error.value = e.issues.map((issue) => issue.message).join(" ");
    else error.value = e instanceof Error ? e.message : "Save failed";
  } finally {
    saving.value = false;
  }
}
```

**Values JSON would have flattened.**

```ts
export const schedule = rpc(z.tuple([z.date(), z.set(z.string())]), async (at, tags) => ({
  at, // arrives as a Date, not a string
  tags, // arrives as a Set, not {}
  cancelledAt: undefined, // arrives as a present key holding undefined
}));
```

**One server function calling another.** No HTTP hop; both run in the same
process.

```ts
const findUser = rpc(z.tuple([z.string()]), async (id) =>
  db.query.users.findFirst({ where: eq(users.id, id) }),
);

export const riffsFor = rpc(z.tuple([z.string()]), async (id) => {
  const user = await findUser(id);
  if (!user) throw new Error("No such user");
  return db.select().from(riffs).where(eq(riffs.userId, user.id));
});
```
