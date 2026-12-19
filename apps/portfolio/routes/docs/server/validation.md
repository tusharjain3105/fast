---
title: "Validation"
---

# Validation

Every input a route handler or server function accepts is checked at runtime against a schema, and every response can be: fields the schema does not declare never leave the server.

## API

```ts
import { isResponseValidationError, isValidationError, route, rpc } from "@fast/core/server";
// isValidationError is also exported from "@fast/core", for components.

function route<S extends RouteSchemas, R>(schemas: S, handler: (ctx: RouteInput<S>) => R): Handler;

interface RouteSchemas {
  params?: StandardSchemaV1; // ctx.params, raw strings
  query?: StandardSchemaV1; // ctx.query, raw strings; a repeated key is an array
  headers?: StandardSchemaV1; // ctx.headers, names lowercase; only present with a schema
  body?: StandardSchemaV1; // JSON; a form as an object; text/plain as a string; undefined when there is none
  response?: StandardSchemaV1; // what the handler returns, sent as the schema's output
}

function rpc(fn): RpcFunction; // no arguments, no schema
function rpc(argsSchema, fn): RpcFunction; // argsSchema checks the argument tuple
function rpc(argsSchema, fn, { response }): RpcFunction; // and the return value
function rpc(fn, { response }): RpcFunction; // a getter: return value only

function isValidationError(value: unknown): value is ValidationError;

interface ValidationError extends Error {
  name: "ValidationError";
  issues: readonly { path: (string | number)[]; message: string }[];
}

// Thrown on the server when a return value fails its response schema.
function isResponseValidationError(value: unknown): value is ResponseValidationError;

interface ResponseValidationError extends Error {
  name: "ResponseValidationError";
  issues: readonly { path: (string | number)[]; message: string }[]; // relative to the response
}
```

Any [Standard Schema](https://standardschema.dev) library works: Zod 4, `zod/mini`, Valibot, ArkType. Fast has no runtime dependency on any of them. The handler and the function receive the schema's **output**, typed from it, so defaults, trims and coercions have already happened.

Bad input answers `application/problem+json`:

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{ "type": "https://fast.dev/errors/validation", "title": "Invalid input", "status": 422,
  "issues": [{ "path": ["body", "title"], "message": "Too small: expected string to have >=1 characters" }] }
```

| Case                                                                                                                                                    | Status | `title`                                                 | Issue paths                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Input parses but fails its schema                                                                                                                       | 422    | `Invalid input`                                         | From the part: `["body", "title"]`, `["query", "limit"]`, `["params", "id"]` |
| A route body that cannot be read: malformed JSON or multipart, or a `Content-Type` other than JSON, a form or `text/plain` where a body schema is given | 400    | `Unreadable input`                                      | `["body", ...]`                                                              |
| `rpc()` arguments fail their schema                                                                                                                     | 422    | `Invalid input`                                         | From the argument: `[0, "title"]`                                            |
| A malformed `rpc()` payload, or one the body guard refuses                                                                                              | 400    | none: the uniform `{ ok: false, error: "Bad request" }` | none                                                                         |

In the browser, a failed `rpc()` call rejects with a `ValidationError`: `isValidationError(e)` is true and `e.issues` holds the paths relative to the arguments. Its message reads `Invalid input: 0.title: <message>; ...` for logs. There is no public constructor.

The `validation` key in `fast.config.ts`:

| Value                  | Build and dev                                                                                          | At run time                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `"required"` (default) | `fast build` fails and `fast dev` shows an overlay for each endpoint that takes input without a schema | Schemas run                                                                                                                          |
| `"optional"`           | Nothing required                                                                                       | Schemas run, the same as `"required"`                                                                                                |
| `false`                | Nothing required                                                                                       | Input and response schemas are ignored: no checks and no stripping, so an undeclared `passwordHash` is sent. The body guard stays on |
| `{ responses: false }` | As `"required"`                                                                                        | Input schemas run; response schemas do not, and the handler's value is sent as returned                                              |

The body guard, under `security.json` (see [fast.config.ts](/docs/tooling/config)):

| Limit                                                               | Default | Off                  |
| ------------------------------------------------------------------- | ------- | -------------------- |
| Prototype keys `__proto__`, `constructor`, `prototype` at any depth | refused | Cannot be turned off |
| `maxDepth`, nesting of objects and arrays                           | 64      | `false`              |
| `maxKeys`, keys in one object                                       | 1000    | `false`              |
| `maxStringLength`, characters in one string or key                  | 1048576 | `false`              |

## Why

**Types stop at the network.** `rpc()` and handlers were typed only at compile time. A hand-written POST to `/__fast/rpc` could send `listRiffs("DROP")`, `limit: 1e9` or a missing field, and every function had to check its own arguments with nothing telling you when one did not. A schema is the check, written once, run by the framework before your code.

**Required by default, only where input exists.** A check you have to remember is a check someone forgets. So `fast build` fails for an endpoint that takes input without a schema, and says which file and export. An endpoint that takes nothing (a `GET` that reads no params or query, an `rpc()` with no parameters) needs none, because there is nothing to check. `"optional"` and `false` are the off switches.

**Responses are the other half.** A handler that returns a database row returns every column, `passwordHash` included, unless someone remembered to pick fields. A response schema is that pick, enforced: the validator's output is sent, and fields the schema does not declare are removed, read from the schema's Standard JSON Schema. ArkType keeps undeclared keys on a pass, so the cut to declared fields runs for every library that can describe its fields, not only on failure.

**Fail closed in production, loudly in development.** A response that fails its schema in `fast dev` or a test is a 500 naming the field, so you fix the schema or the data. In `fast start` the user should not see an error page because a column changed: the issues are logged with the request id, and the data is sent reduced to the declared fields. Where Fast cannot tell which fields those are, it sends the generic 500 rather than guess.

**Any validator, no dependency.** The interface is declared locally, as the socket layer already did, so the app picks the library and the bundle size. The server is the boundary: the browser does not validate before sending, and a schema in a `.server.ts` module or a route file never reaches the client bundle.

**A guard before any schema.** Some JSON is dangerous before it reaches a validator: a `__proto__` key that a careless merge turns into prototype pollution, or a body nested a hundred thousand deep. The guard runs on every JSON input Fast parses for app code (route bodies, `route()` schemas, `rpc()` payloads, WebSocket messages, plain Elysia handlers), always on, with each size limit switchable.

## How to use

A route handler:

```ts
// routes/api/riffs.ts
import { route } from "@fast/core/server";
import { z } from "zod";

const Riff = z.object({ id: z.string(), title: z.string(), bpm: z.number() });

export const GET = route(
  {
    query: z.object({ limit: z.coerce.number().int().max(100).default(20) }),
    response: z.array(Riff),
  },
  ({ query }) => listRiffs(db, query.limit), // query.limit: number
);

export const POST = route(
  {
    body: z.object({
      title: z.string().trim().min(1).max(80),
      bpm: z.number().int().min(40).max(240),
    }),
  },
  ({ body }) => createRiff(db, body), // body typed
);
```

A server function:

```ts
// server/riffs.server.ts
export const deleteRiff = rpc(z.tuple([z.uuid()]), async (id) => {
  /* ... */
});

export const getMe = rpc(async () => currentUserRow(), {
  response: z.object({ id: z.string(), email: z.string() }), // passwordHash stays here
});
```

Showing the issues in a component:

```tsx
import { isValidationError } from "@fast/core";

try {
  await renameRiff(title.value);
} catch (error) {
  message.value = isValidationError(error)
    ? error.issues.map((issue) => issue.message).join(" ")
    : "Something went wrong";
}
```

A `fetch` to a route handler reads the same issues from the 422's JSON body (`data.issues`).

### Input

- **Normalise in the schema.** `z.string().trim()`, `.toLowerCase()` for emails, `.normalize()` for Unicode: the handler gets the clean value, and two spellings of one address compare equal. There is no global sanitizer; rendering user HTML safely is a separate concern.
- **Coercion is the schema's job.** `params` and `query` arrive as raw strings, so a number needs `z.coerce.number()`. A repeated query key (`?tag=a&tag=b`) arrives as an array. The query object has no prototype, so `?__proto__=x` is an ordinary key.
- **A missing body is `undefined`.** A required body schema answers 422; `.optional()` lets it through. A form with no fields is `{}`, not a missing body.
- **`ctx.headers` exists only with a headers schema**, with lowercase names. Without one, read `request.headers` as before.
- **`rpc()` checks server-side calls too.** SSR and other server code calling an `rpc(schema, fn)` get the schema's output in `fn`, or a thrown `ValidationError`.
- **Valibot issue messages can quote the received value** (`Invalid type: Expected string but received ...`). The 422 goes back to the caller who sent it, but give a password or token field its own message so the value is not echoed into a response or a log.

### Forms

A body schema also takes the two form encodings and plain text, so a form that posts with JavaScript off goes through the same check as JSON:

| `Content-Type`                                             | The schema receives                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `application/json`, `+json`                                | The parsed JSON                                                                                                    |
| `application/x-www-form-urlencoded`, `multipart/form-data` | An object with no prototype: one key per field name, a repeated name as an array of its values, a file as a `File` |
| `text/plain`                                               | The text, as a string, never parsed                                                                                |

```ts
// routes/riffs/new.ts
import { route } from "@fast/core/server";
import { z } from "zod";

export const POST = route(
  {
    body: z.object({
      title: z.string().trim().min(1, "A riff needs a title."),
      bpm: z.coerce.number().int().min(40).max(240), // "120" -> 120
      tag: z.array(z.string()).optional(), // <select multiple name="tag">
      public: z.coerce.boolean(), // checkbox: "on", or absent -> false
      audio: z.instanceof(File).optional(), // <input type="file" name="audio">
    }),
  },
  async ({ body }) => {
    const riff = await createRiff(db, body);
    return Response.redirect(`/riffs/${riff.id}`, 303);
  },
);
```

- **Every value is a string**, so coercion is the schema's job: `z.coerce.number()` for numbers, `z.coerce.boolean()` for a checkbox. A checkbox that is not ticked is **absent** from the form, not `"false"`: `z.coerce.boolean()` reads absent as `false`, and `.optional()` leaves it out. `z.coerce.boolean()` reads any non-empty string as `true`, `"false"` included; for a field that sends `"true"` or `"false"`, use `z.stringbool()`.
- **A blank text field is `""`, not absent**, and `z.coerce.number()` turns `""` into `0`. To refuse a blank, check the string first: `z.string().min(1).pipe(z.coerce.number())`. To treat a blank as not given: `z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().optional())`.
- **A file input with no file chosen is absent.** The browser still sends an empty part (no filename, no bytes); Fast leaves it out, as it does an unchecked checkbox, so `z.instanceof(File).optional()` reads it as not given. A chosen file that is empty keeps its name and arrives.
- **A repeated name is an array only when it repeats.** One ticked box of a group arrives as a string, two as an array, so accept both where a group can send one: `z.union([z.string(), z.array(z.string())])`.
- **The CSRF field is stripped** before the schema runs: Fast has already checked the `_csrf` token (`CSRF_FIELD`), so no schema declares it, and a strict object (`z.strictObject`) still passes. `request.formData()` still holds it.
- **The order is fixed**: `security.bodyLimit` (413), then the CSRF check (403), then middleware, then the body guard (400), then the schema (422). A form that fails answers the same 422 problem+json as JSON; a multipart body that cannot be parsed, the same 400 "Unreadable input".
- **The body guard applies to the form object**: a field named `__proto__`, `constructor` or `prototype` is refused with 400, `maxKeys` counts the field names, and `maxStringLength` covers each name and each string value. A file is not a string; its size is `security.bodyLimit`'s.
- **Memory on upload routes.** With a body schema, a request can be held up to about three times while it is answered: the CSRF check's copy, the schema's copy and the handler's own read. That is negligible at the default `bodyLimit`, and worth sizing for when you raise it for uploads.
- **The handler may still read the request.** The body is read from a copy, so `request.formData()` and `request.text()` work inside `route()`, and a body schema covers them for the build check. Prefer `body`: it is the checked, coerced value.
- `rpc()` stays JSON only.

### Responses

- **A returned `Response` skips the response schema.** That is the escape hatch for streams, files, redirects and anything that sets cookies on the response object. Name the fields yourself in such a body.
- **Open-ended schemas pass their extras.** `z.looseObject()`, `.passthrough()`, `z.any()`, `z.record()` and Valibot's `looseObject` send fields you did not name, because you said any field may go. Never use one for data that holds secrets.
- **A union keeps the fields any branch declares**, and the same for `allOf`. Never name a secret field in any branch of a union.
- **On failure, per environment.** `fast dev` and tests: a 500 whose body and the terminal name the field (the browser's `rpc()` call rejects with a plain `Error` naming the field, which reaches the overlay when nothing catches it; a route's failure does not reach the overlay). `fast start`: the issues go to the log with the request id, and the response is sent as 200 with only the declared fields (`{ ok: true, value }` for `rpc()`). With `security.hideErrors: false`, `fast start` answers the 500 naming the field instead.
- **When Fast cannot tell the declared fields, it fails closed** with the generic 500 and a request id: a library without a Standard JSON Schema, a `$ref` it cannot follow, or cyclic data. A field the schema cannot describe (a Zod transform, a `Date`, `z.unknown()`) keeps the validator's value on a pass, and fails closed on a failure only when the data holds it.
- **Valibot needs `@valibot/to-json-schema` for stripping on failure.** Valibot 1.5 exposes no JSON Schema: a passing response is its own output (its `object` already drops unknown keys), but a failing one in `fast start` is a generic 500. Wrap the schema with `toStandardJsonSchema` from `@valibot/to-json-schema` (checked with 1.8.0) to restore stripping:

  ```ts
  import { toStandardJsonSchema } from "@valibot/to-json-schema";

  export const GET = route(
    { response: toStandardJsonSchema(v.object({ email: v.string() })) },
    handler,
  );
  ```

- **Only the endpoint that failed sends declared fields.** A response failure from a nested `route()` handler or `rpc()` call awaited inside another one is a generic 500 for the outer request, so a caller never answers with another function's fields. A server-side call of an `rpc()` whose response fails throws a `ResponseValidationError`.
- The cut is shape-safe: a container where the schema declares a primitive is dropped (an array slot becomes `null`), and tuple items past the declared length are dropped.

### Bundle size

Schemas in `.server.ts` modules and route files stay on the server. Size matters only when a component imports a schema, for example to reuse it in a form. Measured on 2026-10-25 for one schema, gzipped: Zod 4 24.6 KB, `zod/mini` 6.1 KB, Valibot 1.6 KB, ArkType 47.9 KB. The examples here use Zod 4; reach for `zod/mini` or Valibot where browser size matters.

### What the build check counts as input

Read statically from the source, with oxc:

- A route file's HTTP method export (`GET`, `POST`, ...) takes input when it reads `body`, `query`, `params` or `headers` from its context: destructured, as `ctx.body`, through an alias or a rest element. Reading the body off the request counts as `body`: `request.json()`, `.text()`, `.formData()`, `.arrayBuffer()`, `.blob()`, `.bytes()` and `request.body`.
- **Not counted:** `request.headers` and the URL (`url.searchParams`, `new URL(request.url)`). Auth headers and tracking parameters would flag nearly every handler. If you read input there, give it a schema anyway.
- A handler the check cannot read (passed to a helper as `helper(ctx)`, spread, `ctx[key]`, imported, or wrapped in another function) fails the build with the reason. Inside `route()` it is trusted only when the route declares an input schema, so `route({}, handler)` is no way out.
- An `rpc()` takes arguments when its function is written with parameters or reads `arguments`. An imported function is flagged as "may take arguments". `rpc(a, b)` where Fast cannot tell `rpc(schema, fn)` from `rpc(fn, options)` (both imported, or property reads) is flagged too.
- `export default` in a route file is the page component and is not checked.
- Inside `route()` with a `body` schema, reading the request's body directly (`request.formData()`, `.text()`) is covered by that schema. A route with only other schemas still needs a `body` one.
- **Accepted gaps:** a request passed to another function (`getSession(request)`) is not followed, nor is `request.clone().json()`. A handler reading input that way passes the check without a schema.

In `fast dev` each issue is printed in the terminal and an overlay shows on every page; the endpoints are still served, so you can keep working. The list refreshes when a file changes.

```text
✗ server/riffs.server.ts: createRiff takes arguments but has no schema (validation: "required").
  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), or set validation: "optional".
```

### The body guard

- A JSON body, a form field name, an `rpc()` argument or a socket message with a `__proto__`, `constructor` or `prototype` key at any depth is refused with 400. There is no off switch, so a payload with a real `constructor` field needs the field renamed.
- Depth counts containers: `{"a":[1]}` is 2, a primitive 0. `maxKeys` counts object keys only; an array's length is left to `security.bodyLimit`. `maxStringLength` counts UTF-16 units and covers keys.
- The limits are process-wide, one setting for every route, `rpc()` and socket. For `rpc()` they apply to each argument, not the call's envelope.
- A route answers 400 problem+json "Unreadable input" with a path from `body`; `rpc()` answers the uniform 400; a socket replies `{ error: "invalid message", issues: [message] }`.
- Under the Elysia adapter, JSON `Content-Type`s and frames parsed to objects are guarded, and so are form bodies that reach a `route()` body schema, as on Fast's own server. A body with no `Content-Type` is not guarded.

## Compared with

From each framework's official docs as of 2026-10-27. "Not described" means the docs we read do not mention it, not that it cannot be built.

|                                            | Fast                                                                                                             | Next.js                                                                                 | Astro                                                           | TanStack Start                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------- |
| Input schema on server functions           | `rpc(schema, fn)`, any Standard Schema                                                                           | Not built in: the forms guide calls Zod or Valibot `safeParse` inside the Server Action | Actions take an `input` schema, Zod from `astro/zod`            | `.validator()` on `createServerFn`: a function or a Zod schema |
| Input schema on route handlers             | `route({ params, query, headers, body }, fn)`                                                                    | Not built in: handlers read `request.json()` or `request.formData()`                    | Not built in: endpoints read `request.json()`                   | Not built in: server routes read `request.json()`              |
| Required by default                        | Yes, a build error per endpoint without one                                                                      | Not described                                                                           | Not described                                                   | Not described                                                  |
| Response schema, undeclared fields removed | Yes, `route({ response })`, `rpc(..., { response })`                                                             | Not described                                                                           | Not described                                                   | Not described; return types are checked by TypeScript only     |
| Input error on the client                  | 422 / 400 `application/problem+json` with `issues`; `ValidationError` from `rpc()`                               | What the action returns (the guide returns Zod's flattened field errors)                | `error` on the result; `isInputError()` gives a `fields` object | Not described                                                  |
| Body limits                                | `security.bodyLimit` (1 MB), plus JSON depth, key and string limits and refused prototype keys before any schema | Server Actions: `serverActions.bodySizeLimit`, 1 MB by default                          | Not described                                                   | Not described                                                  |

Astro Actions are the closest design: a schema per action, and per-field input errors on the client. Fast adds the same to plain route handlers, makes a schema required where input exists, and checks what goes out as well as what comes in.

Sources: [Next.js forms guide](https://nextjs.org/docs/app/guides/forms), [Next.js `route.js`](https://nextjs.org/docs/app/api-reference/file-conventions/route), [Next.js `serverActions`](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions), [Astro Actions](https://docs.astro.build/en/guides/actions/), [Astro endpoints](https://docs.astro.build/en/guides/endpoints/), [TanStack Start server functions](https://tanstack.com/start/latest/docs/framework/react/guide/server-functions), [TanStack Start server routes](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes).

## Examples

**A signup that normalises the email, and a `me` endpoint that cannot leak the hash.**

```ts
// lib/schemas.ts
import { z } from "zod";

export const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
export const SignUp = z.object({
  email: Email,
  password: z.string().min(6, "A password needs 6 or more characters.").max(200),
});
```

```ts
// routes/api/auth/me/index.ts
export const GET = route(
  { response: z.object({ user: z.object({ email: z.string() }).nullable() }) },
  async ({ request }) => ({ user: (await session.get(request)) ?? null }),
);
```

**Path params and a body together.**

```ts
// routes/api/articles/[slug]/comments/index.ts
export const POST = route(
  {
    params: z.object({ slug: z.string().min(1).max(120) }),
    body: z.object({
      author: z.string().trim().max(80).optional(),
      body: z.string().trim().min(1),
    }),
  },
  async ({ params, body }) => addComment(params.slug, body),
);
```

**Validated headers.**

```ts
export const GET = route({ headers: z.object({ "x-tenant-id": z.uuid() }) }, ({ headers }) =>
  listProjects(db, headers["x-tenant-id"]),
);
```

**A todo function whose message reaches the page.**

```ts
// server/todos.server.ts
export const addTodo = rpc(
  z.tuple([z.string().trim().min(1, "A todo needs a title.").max(200)]),
  async (title) => {
    db.todos.insert({ title });
  },
);
```

**Turning validation down for a prototype.**

```ts
// fast.config.ts
export default defineConfig({ validation: "optional" }); // schemas run where given, none required
```
