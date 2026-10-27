# PRD-145 follow-up: form and text bodies through body schemas

User decision 7a, 2026-10-27 (Review log in `prd.md`).

## Behaviour

- `route()` body schemas also take form and text bodies:
  - `application/x-www-form-urlencoded` and `multipart/form-data` parse to a null-prototype object.
    - A repeated key becomes an array of its values; a single key stays a single value.
    - A file stays a `File`.
  - `text/plain` passes the string.
- The task 3 body guard applies to the parsed form object: prototype-key field names are refused, and the key-count and string-length limits hold.
- On failure: the same 422 problem+json. A body that cannot be parsed: the same 400 "Unreadable input".
- Coercion is the schema's job, since form values are strings. Document `z.coerce` for numbers and booleans, and that an unchecked checkbox is absent.
- PRD-78's CSRF check and the body cap still run first. The body is read once or cloned safely, so the token check and the schema both see it. The CSRF token field is stripped before the schema runs, so no schema declares it (documented).
- `rpc()` stays JSON only.

## Build check (task 4)

Decide whether a handler inside a `route()` with a body schema may read `request.formData()` or `.text()` directly, or must use `body`. Pick whichever keeps a no-JavaScript form handler simple, and report the choice.

## Docs

- Migrate the form webhook at `docs/server/security-headers.mdx:273`.
- Fix `docs/server/context-and-api-routes.mdx:33`.
- Add a forms section to `docs/server/validation.mdx`.

## Tests

- Unit and CLI tests written first:
  - urlencoded, multipart (with a file and repeated keys) and text/plain, each with Zod 4, Valibot and ArkType;
  - a refused prototype-key field;
  - the guard limits;
  - the CSRF field stripped and still checked;
  - the body cap;
  - `fast dev` and `fast start`;
  - the build-check rule.
- e2e with JavaScript off:
  - a valid form post succeeds and an invalid one gets a 422;
  - convert one `tests/e2e/fixture-app/routes/csrf/*` route if that is cheap, otherwise add a small fixture route.

## Done

- `bun run check` passes (`git add` new files first).
- `bun run test` shows only the 2 known `bench/harness/tests/fast-shell.test.ts` failures.
- The full `CI=1 bun run test:e2e` chain passes.
- One commit, `feat: route() body schemas take form and text bodies (PRD-145)`, with the Co-Authored-By line; `--no-verify` only if the 2 bench tests are the sole hook failures.
- Not pushed; `prds/` not edited.
