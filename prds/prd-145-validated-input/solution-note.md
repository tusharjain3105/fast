# PRD-145 solution note

## What shipped

- **Input schemas (task 1).**
  - `route({ params, query, headers, body }, handler)` and `rpc(argsSchema, fn)` check input against any Standard Schema library (Zod 4, Valibot, ArkType). The handler gets the schema's output, typed from it.
  - Bad input answers 422 `application/problem+json` with `issues: [{ path, message }]`; an unreadable body answers 400 "Unreadable input".
  - A failed `rpc()` call rejects on the client with `ValidationError` (`isValidationError(e)`).
  - Body schemas also take form and text bodies:
    - urlencoded and multipart become a null-prototype object; a repeated name becomes an array, a file stays a `File`, and an empty file input is absent;
    - `text/plain` passes as a string;
    - `_csrf` is removed first.
- **Response schemas (task 2).**
  - `route({ response })`, `rpc(argsSchema, fn, { response })` and `rpc(fn, { response })` send the validator's output, cut to the fields the schema's JSON Schema declares.
  - On failure:
    - in dev and tests, a 500 naming the field;
    - under `fast start` with hidden errors, a log line with the request id and the declared fields only;
    - fail closed when the schema cannot describe its fields.
  - Only the invocation whose own check failed sends declared fields; a nested call's failure is a generic 500.
- **Body guard (task 3).**
  - Before any schema or handler, every JSON input Fast parses is guarded: route bodies, `route()` schemas, rpc arguments, WebSocket messages, Elysia handlers and form objects.
  - `__proto__`, `constructor` and `prototype` keys are refused (no off switch).
  - Depth 64, 1,000 keys per object and 1 MiB strings, each under `security.json` and each switchable off.
- **Enforcement (task 4).**
  - `validation: "required"` is the default. `fast build` fails, and `fast dev` shows an overlay, for each endpoint that takes input without a schema; detection is static, using oxc.
  - The other settings are `"optional"`, `false` and `{ responses: false }`.
- **Migration and docs (task 5).**
  - The blog starter, the create-fast templates (Zod 4 in the base template) and the landing-v2 example use schemas.
  - The login, signup and `me` endpoints never send a password hash.
  - New page `docs/server/validation.mdx`; schema-first server-function, route and routing docs; a PRODUCT.md "Validation by default" section.
  - e2e: bad rpc arguments are shown in the page, `passwordHash` never reaches the browser in dev or start, and a JS-off form gets a 422.

## Decided

| Decision | By |
|---|---|
| Any Standard Schema library, 2a stripping on failure, `required` by default, 422/400 problem+json, OpenAPI later, body guard always on | user, 2026-10-25 |
| `rpc(argsSchema, fn, { response })` (1a), open-ended schemas pass extras (3a), a returned `Response` skips the response schema (4a), ship task 4 with two apps on `optional` (5a), no `validation.input` (6a), form and text bodies through body schemas (7a), merge when verified (8a) | user, 2026-10-26 and 27, on the tracker |
| About 45 build and review choices | `review-decisions.md` |

## What running it found

- **Review caught:**
  - a validator throw escaping PRD-78's hidden errors;
  - a startup race where server functions answered 400 before registration;
  - `?__proto__=` swapping a query object's prototype;
  - author regexes invalid under the `u` flag turning valid responses into 500s;
  - unresolvable `$ref` passing raw data;
  - binary Elysia frames refused as "too many keys";
  - `route({}, helper)` and imported `rpc(handler, opts)` passing `required` unchecked;
  - a nested call's response failure sent as the outer response.
- ArkType keeps undeclared keys on a passing check, so every passing response is also cut to its declared fields.
- Valibot 1.5 exposes no JSON Schema; `toStandardJsonSchema` from `@valibot/to-json-schema` 1.8.0 restores stripping on failure (tested).
- **Not fixed, for later:**
  - the client bundle audit's quote matching runs across comments (an apostrophe in a comment broke a template build);
  - blog login and signup return a `Response` to set the cookie, so they name their fields by hand;
  - the build check does not follow a request passed to another function, `request.clone().json()`, or `rpc(factory(), importedOpts)`;
  - Elysia bodies without a Content-Type are not guarded;
  - `isJsonType` is duplicated in the CLI;
  - Studio's form builder reads only the first `rpc()` argument.

## Counts

- `bun run test`: 5021 pass, 15 skip, 2 fail. The 2 are the pre-existing CSP nonce tests in `bench/harness/tests/fast-shell.test.ts`, also failing on main.
- `bun run check`: clean. `CI=1 bun run test:e2e`: 253, 24 (1 skipped), 19, 20, 75, 56 passed. `verify:scaffold`: 316/316.
