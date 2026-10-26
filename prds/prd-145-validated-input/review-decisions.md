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
