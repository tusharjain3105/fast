# PRD-129 solution note

## What shipped

- `@fast/core/env`: `defineEnv({ server, client })` returns a typed, frozen object. Built-in `string()`, `number()`, `boolean()`, `url()`, `oneOf()`, each with `.optional()` and `.default()`; the built-ins are Standard Schema validators themselves, so zod and valibot go through the same path. A client key without `PUBLIC_` is a type error and fails at load.
- `fast dev`, `fast start` and compiled binaries check `env.ts` before any route loads, list every problem at once and exit 1. In dev, editing `.env*` or `env.ts` re-reads the files (shell values win) and shows the listing in the error overlay until fixed.
- Client boundary: `env.PUBLIC_*` reads are inlined at build. A server key read in browser-bound code fails the build naming `file:line:col` and the key, including reads through a namespace import, destructuring through an alias, and re-exports of `env`. In client builds and in dev, `env.ts` is served as a module holding only client values, so a shape the compiler cannot see (computed key, whole object, dynamic import) still ships no server value; real-bundle grep tests cover each shape.
- `fast env example [path] [--check]` writes `.env.example` (key, type, required or "optional (env.ts has a default)", never a value). create-fast writes `env.ts` and `.env.example` for every option set; `verify:scaffold` checks it. Docs: `docs/tooling/env.mdx`, CLI page, index, `PRODUCT.md`.
- Off switch: with no `env.ts` nothing is checked, inlined or read, and `process.env` works as before.

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-06):
- An empty value (`KEY=`) counts as missing.
- `fast build` checks only client keys; server keys are checked by `fast start`, so secrets need not exist on the build machine. A page prerendered at build that reads an unset server key fails the build naming the page and key; a key set in the build environment is read normally.
- Scaffolded `DATABASE_URL` and `SESSION_SECRET` are `string().optional()`, so a fresh app runs with no `.env`.
- A Standard Schema rejection is listed as `invalid (<vendor> schema)` with no schema message; a validator that throws is listed as `invalid (validator threw)`. Built-in validators keep their messages, which never contain the value.
- Async Standard Schema validators are refused (env is read synchronously). `NODE_ENV` stays a `process.env` read.
- The compile check matches names, not scopes, so a shadowed `env` parameter can fail the build (documented).
- Rendering the whole `env` object on the server writes server values into HTML; documented, not blocked.

## What running it found

- Review found that `fast dev` served `/.env` as transpiled JavaScript (pre-existing): any `KEY=value` line came back readable by any page. Dev now answers 404 for any path with a segment starting with a dot (`.env*`, `.git`, `.fast`, `%2Eenv`, traversal), except `/.well-known/` from `public/`. `fast start` already refused them; both are pinned with raw requests.
- Review also found secrets leaking through third-party validator messages (JSON-escaped or truncated echoes) and thrown errors, and `.default(x).optional()` dropping the default; all fixed.
- Pre-existing on main, not fixed here: `bun .fast/dist/server/index.js` prints the CLI usage instead of starting, because its boot module sets `process.argv` after the CLI has run. The bundled-server env check is tested through the compiled binary.
