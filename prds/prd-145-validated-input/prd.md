# PRD - PRD-145: Every input a route or server function accepts is checked at runtime against a schema, and every response can be

**Type:** feature
**Services:** `@fast/core` (`route()`, `rpc(schema, fn)`, body guard), `@fast/cli` (build check, request path, dev overlay), `@fast/compiler` (none expected), `create-fast` templates, apps, docs
**Depends on:** PRD-78 (hidden errors with a request id, CSRF before handlers, JSON-only `ctx.body`). Feeds PRD-49 (forms reuse the schema and its issues).
**Approved:** 2026-10-25 (user: "a" accept any validator; 2a with stripping on failure "great"; 3 default `required`; 3a only where input exists; 4a 422 and 400 with problem+json; 5a OpenAPI later; middleware 1a "go as recommended")

## Overview

`rpc()` and route handlers are typed only at compile time. A hand-written POST to `/__fast/rpc` or to a route handler can send any shape: `listRiffs("DROP")`, `limit: 1e9`, a missing field. Today every function has to check its own arguments, and nothing tells you when one does not. `ctx.query` is `Record<string, string>` and `ctx.body` is `unknown`.

Responses have the opposite problem: a handler that returns a database row returns every column, `passwordHash` included, unless the author remembers to pick fields.

The socket layer already declares the Standard Schema interface locally (`packages/core/src/socket/standard-schema.ts`); this PRD makes it the one validation path for routes and server functions.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Validator | Any Standard Schema library (Zod 4, `zod/mini`, Valibot, ArkType). Fast has no runtime dependency; the interface is declared locally, as the socket layer does. Docs examples use Zod 4 and point to `zod/mini` or Valibot where browser size matters (measured 2026-10-25: Zod 24.6 KB gzip, `zod/mini` 6.1, Valibot 1.6, ArkType 47.9 for one schema) (user: "accept any") | A Fast schema builder; Zod only |
| What is checked | Route handlers: `params`, `query`, `headers`, `body`, `response`. `rpc()`: the argument tuple and the return value | Body only |
| Shape | `export const POST = route({ body, response }, handler)`; `rpc(argsSchema, fn)`. Plain `export function GET` keeps working where validation is not required | Decorators; a separate `.schema.ts` |
| Default enforcement | `validation: "required"`: a build error for any route handler or `rpc()` that takes input and has no schema. "Takes input" = an `rpc()` with parameters, or a handler that reads `body`, `query`, `params` or `headers`. Endpoints with no input and response schemas stay optional (user: 3 default required, 3a) | `optional` by default; every endpoint |
| Off switch | `validation: "optional"` (schemas run where given, nothing required) or `validation: false` (schemas ignored, no checks). Responses alone: `validation: { responses: false }` | None |
| Bad input | 422 `application/problem+json` with `issues: [{ path, message }]` when the input parses but fails its schema; 400 with the same format when it cannot be read (malformed JSON, wrong Content-Type for a body schema) (user: 4a) | 400 for both; message only |
| Responses | Run the response schema on every response, every environment, and send the validator's output (unknown fields removed). On failure: dev and tests answer 500 and the overlay names the field; production logs the issues with the request id and sends the data reduced to the fields the schema declares, read from the schema's Standard JSON Schema (`~standard.jsonSchema`), recursively through objects, arrays, tuples, records, unions and `$ref`. A library that cannot describe its fields, or a field it cannot represent (a transform), fails closed with PRD-78's generic 500 (user: 2a, nested handling confirmed 2026-10-25) | Dev only; always 500 in production; send raw |
| Union stripping | A union keeps the fields every branch declares; the docs say never to name a secret field in any branch | Pick one branch |
| Query and params coercion | Raw strings go to the schema; coercion is the schema's job (`z.coerce.number()`). Repeated query keys arrive as arrays | Fast coerces |
| rpc on the client | The client caller does not validate before sending (the server is the boundary); the schema is never bundled for the client unless the app imports it | Validate in the browser too |
| Errors on the client | A failed `rpc()` call rejects with a `ValidationError` (`isValidationError(e)`, `e.issues` with paths relative to the arguments) | Plain `Error` |
| Body guard | Always on, before any schema: JSON with a `__proto__`, `constructor` or `prototype` key at any depth is refused (400); limits on nesting depth (64), keys per object (1,000) and string length (1 MiB), each configurable under `security.json` and switchable off (middleware decision 1a) | Inside each schema |
| Normalising input | Done in the schema (`z.string().trim().normalize()`, lowercase emails); documented, not a global sanitizer (middleware decision 1a) | Global input sanitizer |

## The shape

```ts
// routes/api/riffs.ts
import { route } from "@fast/core/server";
import { z } from "zod";

const Riff = z.object({ id: z.string(), title: z.string(), bpm: z.number() });

export const GET = route(
  { query: z.object({ limit: z.coerce.number().int().max(100).default(20) }), response: z.array(Riff) },
  ({ query }) => listRiffs(db, query.limit),                    // query.limit: number
);

export const POST = route(
  { body: z.object({ title: z.string().trim().min(1).max(80), bpm: z.number().int().min(40).max(240) }) },
  ({ body }) => createRiff(db, body),                          // body typed
);

// server/riffs.server.ts
export const deleteRiff = rpc(z.tuple([z.uuid()]), async (id) => { ... });
```

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{ "type": "https://fast.dev/errors/validation", "title": "Invalid input", "status": 422,
  "issues": [{ "path": ["body", "title"], "message": "Too small: expected string to have >=1 characters" }] }
```

```text
✗ server/riffs.server.ts: createRiff takes arguments but has no schema (validation: "required").
  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), or set validation: "optional".
```

## Functional requirements

**FR1 Input checks.** `route()` checks `params`, `query`, `headers` and `body` before the handler runs, after CSRF and middleware; `rpc(schema, fn)` checks the argument tuple. The handler receives the schema's output, typed from it. Failures answer 422 or 400 as decided, in problem+json.

**FR2 Response checks.** A `response` schema runs on every response; passing sends its output; failing behaves per environment as decided, never sending an undeclared field.

**FR3 Enforcement.** `validation: "required"` (default) fails `fast build` and shows an overlay error in `fast dev` for each endpoint that takes input without a schema, naming the file and export; `optional` and `false` behave as decided. Typed in `fast.config.ts` and listed in `CONFIG_KEYS`.

**FR4 Body guard.** Prototype keys and the JSON limits are refused with 400 before any schema or handler, with an off switch per limit.

**FR5 Client errors.** A failed `rpc()` call rejects with a typed `ValidationError`; `form()` (and PRD-49) can map its issues to fields.

## Non-functional requirements

- No runtime dependency added to `@fast/core`.
- An endpoint without schemas costs nothing extra per request.
- Response stripping on failure is linear in the response size.

## Testing

- Unit: the Standard Schema adapter with Zod 4, Valibot and ArkType; issue paths; the JSON-Schema field picker on nested objects, arrays, tuples, records, unions, recursive `$ref` and unrepresentable fields; body guard cases.
- CLI: the build check (each "takes input" case, `optional`, `false`); dev and `fast start` responses for 422, 400 and the response-failure paths, with the request id in the log.
- e2e: an `rpc()` call with bad arguments shows the issue in the page; a `passwordHash` never reaches the browser in dev or start.
- `verify:scaffold`: the templates build under `required`.

## Migration

- Every `rpc()` and input-taking handler in `apps/`, `apps/starters/blog`, `apps/website` examples and the create-fast templates gets a schema; Zod 4 becomes a template dependency.
- Docs: `docs/server/server-functions.mdx` and `context-and-api-routes.mdx` lead with schemas; a "Validation" page; `docs/tooling/config.mdx` rows; the PRD-49 page reuses the issues.
- PRODUCT.md: the server functions section.

## Out of scope

- OpenAPI generation and a typed fetch client (a later PRD, which reuses the same schemas and JSON Schema).
- Validating in the browser before sending.
- A global input sanitizer (decided against; PRD-148 covers rendering user HTML).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-26 | The PRD checks `rpc()` return values but gives no syntax for the response schema | `rpc(argsSchema, fn, { response })`: an optional third argument; `rpc(schema, fn)` unchanged (user: 1a, tracker) | Decisions "Shape" |
| 2026-10-26 | Open-ended schemas (`looseObject`, `.passthrough()`, `z.any()`, `z.record()`, Valibot `looseObject`) send fields the author did not name | Kept: the author chose an open schema; the docs say never use one for data holding secrets (user: 3a, tracker) | Decisions "Responses", task 5 docs |
| 2026-10-26 | A handler returning a `Response` skips the response schema | Kept as the documented escape hatch for streams, files and redirects (user: 4a, tracker) | Decisions "Responses", task 5 docs |
| 2026-10-27 | Under `"required"`, a handler reading `request.formData()` or `.text()` needs a body schema, but body schemas accepted only JSON, so form posts, form webhooks and uploads had no way through | Body schemas also take form and text bodies: urlencoded and multipart parse to an object (repeated keys become arrays, files stay `File`), `text/plain` to a string, then the schema runs; CSRF and the body cap run first (user: 7a) | Decisions "Bad input", FR1 |
| 2026-10-27 | Merge when done | Merge to main and push once verified (user: 8a, tracker) | |
