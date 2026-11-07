# PRD-130 solution note

## What shipped

- Opt-in `server.health` (for example `"/healthz"`): `200 {"status":"ok"}` with `Cache-Control: no-store`, before middleware, the route table, compression, CSRF, sessions and Studio, in `fast dev`, `fast start`, the server bundle and the binary. HEAD has no body; other methods get 405. On SIGTERM or SIGINT, `fast start` answers `503 {"status":"stopping"}`, lets in-flight requests finish (5 s cap, shared with the flow runner's stop), then exits 143 or 130; a second signal exits at once. With the key unset there is no route and signal handling is as before.
- create-fast asks "Add deployment files (Dockerfile, CI)?" (default yes, `--deploy` / `--no-deploy`), for blank apps and starters. The Dockerfile builds on `oven/bun:1.4.4` with a frozen lockfile and `fast build`, then runs `fast start` on `oven/bun:1.4.4-slim` as uid 1000 with a `HEALTHCHECK` through `bun -e fetch(...)`. `.dockerignore` excludes `.env*`, keys, certificates, local databases, `node_modules`, `.git`, `.fast` and editor files at any depth. Env is supplied only at `docker run`; a SQLite app keeps its database on a volume at `/app/data`.
- `.github/workflows/ci.yml`: `contents: read`, actions pinned to commit SHAs, `persist-credentials: false`, Bun 1.4.4, lint, build, `tsc --noEmit`, `bun test` when test files exist. Docs: `docs/tooling/deploying.mdx`, `PRODUCT.md`.
- `verify:scaffold --docker` builds and runs every combination, waits for healthy, plants nested secrets and checks none reach the image, and checks `docker stop` exits 143. actionlint lints every generated workflow and fails loudly when installed but broken.

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- The health path is a literal path, not under `/__`; a route file or a public file at that path stops `fast dev` and `fast start`. The check runs at startup only; a pattern route is shadowed by the health route.
- In `fast dev` the route answers 200 and Ctrl-C stops at once; the 503 and the drain are `fast start` behaviour.
- The runtime image keeps the full `node_modules`, because `fast start` compiles route files from source.
- Release-installed apps get the local releases folder as a separate build context so `bun run upgrade` keeps working.
- The workflow runs the build before `tsc`, on every push.
- CI for release-installed apps (user decision pending, built as option A): the workflow cannot install `@fast/*` on a GitHub runner until Fast is published; the workflow header and the docs say so.

## What running it found

- Review: the first `.dockerignore` patterns matched only at the context root, so `db/app.db` (the blog starter's dev database) and nested `.env` and key files reached the image. Fixed with `**/` patterns and a docker-level leak check.
- Review: actionlint was a broken mise shim here and verify:scaffold treated it as absent, so the workflow had not been linted. It now fails loudly; with a pinned version every workflow lints clean.
- As PID 1 in a container an unhandled signal is ignored, so the second-signal force-quit needs its own handler.
- Router behaviour, by design (`docs/routing/export-based-routing.mdx`): with `routes/[slug].tsx` and a handler-only `routes/slow.ts`, an HTML-type `GET /slow` is answered by the `[slug]` page. Raise when PRD-88 revisits routing.
