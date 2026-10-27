# PRD-145 decisions made during the build, for your review

Choices the PRD did not cover, taken by the PM on the implementer's recommendation. Each is cheap to change before the PRD is merged.

| Task | Decision | Why |
|---|---|---|
| T1 | A body that cannot be read answers 400 with title "Unreadable input", the same `type` URL as the 422, and `issues: [{ path: ["body"], message }]` | The PRD names only the 422's title; one format for both keeps clients simple |
| T1 | `rpc(schema, fn)` also checks calls made on the server (SSR, other server code) and throws `ValidationError` there | `fn` always receives the schema's output (defaults, trims), whoever calls it |
| T1 | A malformed rpc payload keeps the existing uniform `{ ok: false, error: "Bad request" }` 400; rpc answers problem+json only for a 422 | The uniform 400 stops callers learning which function ids exist |
| T1 | A missing or empty body passes `undefined` to the body schema: `.optional()` passes, a required schema answers 422 (not 400) | Nothing was unreadable; the input simply fails its schema |
| T1 | `ctx.headers` exists, typed, only when a headers schema is given; header names arrive lowercase | No cost and no new field for routes without one |
| T1 | `ValidationError` message reads "Invalid input: 0.title: message; ..."; there is no public constructor | Readable in logs; apps test with `isValidationError(e)` and `e.issues` |
| T1 | `rpc()` tells `rpc(schema, fn)` from `rpc(fn)` by argument count | ArkType schemas are functions, so a type check cannot |
| T1 review | Server functions wait for the app's `.server` modules to finish registering before answering, and "Server active" is logged only then, in `fast dev` and `fast start` | Calls made right at startup got 400 because the server listened before registration finished; a real race, not only a test flake |
| T1 review | Query objects are built with no prototype, so `?__proto__=` arrives as an ordinary key | A repeated `__proto__` key swapped the object's prototype |
| T2 | Every passing response is also cut to the fields its JSON Schema declares, for every library that exposes one | ArkType keeps undeclared keys on a pass; without this, `passwordHash` would leave |
| T2 | Valibot 1.5 exposes no JSON Schema: its passing output is trusted, and a failing Valibot response in `fast start` fails closed (generic 500); `@valibot/to-json-schema` restores stripping | No field list to strip to |
| T2 | Zod schemas are read with `unrepresentable: "any"` | One transform or Date field would otherwise make the whole schema undescribable |
| T2 | Fields a schema cannot describe (transform, Date, `z.unknown()`) keep the validator's value on a pass; on a failing response in `fast start` they fail closed only when the data holds them | Fail closed where the PRD requires it, without breaking passing responses |
| T2 | "Production" for a failing response means `fast start` with hidden errors; with `security.hideErrors: false` it is a 500 naming the field | Follows PRD-78's switch |
| T2 | A union keeps the fields any branch declares (same for `allOf`) | Matches the docs rule "never name a secret field in any branch" |
| T2 | Picker: a container where a primitive is declared is dropped (array slot becomes `null`); tuple items past the declared length are dropped; object keys kept only if declared, even without `additionalProperties` | Nothing undeclared, shapes stay valid JSON |
| T2 | A stripped failing response is sent as 200; issue paths are relative to the response (`user.name`) | The PRD sends the reduced data, not an error |
| T2 | The dev overlay does not show a route's response failure; the 500 body and the terminal name the field. An `rpc()` response failure does reach the overlay as an unhandled rejection (checked in a browser) | The overlay catches only client errors |
| T2 review | An author regex invalid under the `u` flag is retried without it; a pattern that never compiles allows the key on a pass and fails closed on a failure; patterns are compiled once | A valid response became a 500 |
| T2 review | A `$ref` Fast cannot follow fails closed in both modes when data reaches it (dev: 500 naming field and ref) | Dropping data silently would surprise; passing it raw could leak |
| T2 review | Cyclic response data gives the generic 500 | Fails closed instead of a stack overflow |
| T2 | Open-ended schemas (`looseObject`, `.passthrough()`, `z.any()`, `z.record`) pass their extras; a returned `Response` skips the response schema; both documented in task 5 | User: 3a, 4a (tracker) |
| T2 | `rpc(argsSchema, fn, { response })`; `rpc(fn, { response })` also allowed for argument-free functions | User: 1a (tracker); getters such as `getMe()` are where a password hash leaks most |
| T2 | A server-side call of an rpc runs its response schema too and throws `ResponseValidationError` on failure | Same as task 1's argument check |
| T2 | rpc with hidden errors: a stripped failing value goes out as `200 { ok: true, value }`, fail-closed as `500 { ok: false, error, requestId }`; with errors shown the client rejects with a plain `Error` naming the field | FR5's `ValidationError` is for arguments |
| T2 review | The build check flags `rpc(a, b)` when it cannot tell `rpc(schema, fn)` from `rpc(fn, options)` (both imported, or property reads) | An imported pair passed `"required"` unchecked |
| T2 review | A response failure is sent as declared fields only by the handler or rpc invocation whose own check failed; a failure from a nested `route()` or rpc call is a generic 500 | A nested call's fields were sent as the outer response |
| T3 | Guard refusals on `rpc()` keep the uniform `{ ok: false, error: "Bad request" }` 400; routes and plain `ctx.body` get 400 problem+json "Unreadable input" with a path from `body` | Task 1's no-oracle rule for rpc |
| T3 | Depth: `{"a":[1]}` is 2, a primitive 0. `maxKeys` counts object keys only (array length is left to `bodyLimit`); `maxStringLength` counts UTF-16 units and covers keys | One rule per limit, simple to document |
| T3 | No `security.json: false` shortcut: the prototype-key check (`__proto__`, `constructor`, `prototype`) has no off switch, so a real `constructor` field must be renamed (documented) | The PRD says the guard is always on; only the limits switch off |
| T3 | Limits are process-wide, set once by the CLI at startup; defaults apply where nothing configures them (tests, `createTestClient`) | Core and the CLI share one setting |
| T3 review | The guard covers every JSON input Fast parses for app code: route bodies, `route()` schemas, rpc payloads, WebSocket messages (CLI runtime and Elysia), plain Elysia handlers | "Before any schema or handler" should have no side door |
| T3 review | For `rpc()` the limits apply to each argument, not the `{ id, args }` wrapper; prototype keys are refused anywhere | A low `maxStringLength` broke every call (the function id is 32 characters) |
| T3 review | Socket refusals reply `{ error: "invalid message", issues: [message] }` with no path | The socket layer's existing bad-message reply |
| T3 review | Only JSON values are walked (arrays, plain objects); Elysia guards only JSON Content-Types and frames parsed to objects | Binary frames and bodies over about 1 KB were refused |
| Follow-up | Elysia bodies with no Content-Type are not guarded (unverified whether Elysia parses them); `isJsonType` is duplicated in `packages/cli/src/index.ts` with a slightly different `+json` test | Minor, from the final T3 review |
| T4 | Blog starter, create-fast `templates/db` and the two bench apps run on `validation: "optional"` until task 5; test-only fixtures that test plain handlers use `"optional"` | User: 5a (tracker); bench apps are benchmark fixtures, schemas would change what is measured |
| T4 | No `validation.input` key | User: 6a (tracker) |
| T4 | "Takes input" is read statically (oxc): HTTP method exports in route files reading `body`, `query`, `params` or `headers` (destructuring, `ctx.x`, aliases, rest); `request.json()`/`.text()`/`.formData()`/`.arrayBuffer()`/`.blob()`/`.bytes()`/`request.body` count as `body`; `request.headers` and `url.searchParams` do not (documented) | The PRD's four parts, plus the obvious body side door; auth headers and tracking params would be noise |
| T4 | A handler the check cannot read (`helper(ctx)`, spread, `ctx[key]`, imported, wrapped) fails the build with a reason; inside `route()` it is trusted only when the route declares an input schema | Conservative: unproven is treated as taking input; `route({}, h)` is no way out |
| T4 | `rpc()` takes arguments when written with parameters or when its body reads `arguments`; an imported function is flagged "may take arguments" | Arity as written |
| T4 | `export default` in a route file is the page component and is not checked | The router never dispatches it as an HTTP handler |
| T4 | `"optional"` equals `"required"` at run time; `false` ignores input and response schemas (no stripping, documented) but the JSON body guard stays on; `{ responses: false }` keeps input `"required"` | The guard has its own switches under `security.json` |
| T4 | `fast dev` prints each issue in the terminal and shows an overlay on every page; endpoints are still served. The server-module list is refreshed by the watcher and at most every 30 s of page traffic | No restart needed; bounded cost |
| Follow-up | A request passed to another function (`getSession(request)`) and `request.clone().json()` are not followed by the check | Accepted gaps from the T4 review |
| T5 | Every app, starter and template input endpoint has a schema; Zod 4 is a base-template dependency; bench apps and test fixtures stay on `"optional"` | PRD Migration; benchmark fixtures stay comparable |
| T5 | Blog login and signup return a hand-built `Response` (to set the session cookie) naming only `{ user: { email } }`; `/api/auth/me` has a response schema | A returned `Response` skips the response schema (4a) |
| T5 | Behaviour changes callers see: `?status=foo` on `/api/articles` is a 422 (was a fallback to published); an empty comment is a 422 problem+json (was 400 `{ error }`) | Schemas decide input |
| T5 review | "Compared with" tables keep only claims confirmed in each framework's official docs as of 2026-10-27, with sources; unconfirmed cells say "Not described" | No claims from memory |
| T5 review | `isResponseValidationError` and the `ResponseValidationError` type are exported from `@fast/core/server` | The docs named them |
| Forms (7a) | urlencoded and multipart become a null-prototype object (repeated name to array, file stays `File`), `text/plain` a string; the body guard applies; `_csrf` is removed first, whenever present | User 7a |
| Forms | Inside `route({ body })` a handler may still read `request.formData()` or `.text()` directly; the build check counts it as covered | Existing no-JS handlers only need wrapping; webhooks need the raw text |
| Forms | An empty form is `{}`, an empty text body `undefined`; a `text/plain` body keeps any `_csrf=` line; an unparseable multipart body is 400 "Malformed form body" | Edge cases the decision did not name |
| Forms review | A file input with no file chosen (no filename, 0 bytes) is absent, like an unchecked checkbox; a chosen empty file is kept | Otherwise `.optional()` never applies to uploads |
