# PRD - PRD-130: A new app deploys from a Dockerfile, reports its health, and checks itself in CI

**Type:** feature
**Services:** `@fast/cli`, `create-fast`, docs
**Depends on:** PRD-126 (`FastConfig`), PRD-129 (env checked at startup, which the container relies on)
**Approved:** 2026-10-18 (the user picked "Dockerfile and a health route" and "CI workflow"; details decided by the PM under the 2026-10-11 delegation)

## Overview

A new app has no path from `bun create fast` to a running deployment. The templates ship
no `Dockerfile`, no `.dockerignore` and no CI workflow (none exist outside `node_modules`
in this repo). There is no health endpoint for a load balancer or orchestrator to poll, so
each app writes a `GET /healthz` route, and gets it wrong during shutdown. Graceful
shutdown itself is PRD-72's (PRD-70 roadmap); this PRD only reports it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Wanted | Yes: Dockerfile, health route and CI in new-app defaults (user, 2026-10-18) | Leave to the developer |
| Asked at creation | create-fast asks "Add deployment files (Dockerfile, CI)?", default yes, flags `--deploy` / `--no-deploy` (PM, 2026-10-18; user approved 2026-10-18) | Always written |
| Image | Multi-stage on the official `oven/bun` image: install with a frozen lockfile, `fast build`, then a slim runtime stage running `fast start` as a non-root user, with a `HEALTHCHECK` against the health route (PM, 2026-10-18; user approved 2026-10-18) | Single stage; distroless (no shell for the health check) |
| Health route | Built in but opt-in: `server.health: "/healthz"` serves `200 {"status":"ok"}`, and `503 {"status":"stopping"}` once shutdown begins. It runs before middleware and never touches the cache, auth or Studio. The scaffold sets it (PM, 2026-10-18; user approved 2026-10-18) | Always on at a reserved path; a scaffolded route file |
| CI provider | GitHub Actions: `bun install --frozen-lockfile`, `bun run lint`, `bunx tsc --noEmit`, `bun test` when tests exist, `fast build` (PM, 2026-10-18; user approved 2026-10-18) | Several providers; none |
| Off switch | Opt-in: no `server.health` means no route. Answering no at creation writes none of the files. Every file is the app's own to delete or edit | None |

## The shape

```ts
// fast.config.ts
export default defineConfig({ server: { health: "/healthz" } });
```

```
$ curl -s localhost:3000/healthz
{"status":"ok"}
```

## Functional requirements

**FR1 Health route.** `server.health` (a path starting with `/`) on `FastConfig`. The route
answers `GET` and `HEAD` before middleware and the route table, with
`Cache-Control: no-store`. A route file at the same path is a conflict error at startup,
naming both. Once the server begins shutting down it answers 503.

**FR2 Dockerfile.** create-fast writes `Dockerfile` and `.dockerignore` (excluding
`node_modules`, `.fast`, `.env`, `.git`). The image builds and runs the app with no edits,
listening on `PORT`, and its `HEALTHCHECK` polls the configured path.

**FR3 CI.** create-fast writes `.github/workflows/ci.yml` running the steps in Decisions on
push and pull request, with Bun pinned to the version the app was created with.

**FR4 Scaffold.** The prompt and flags in Decisions; answering yes writes FR2 and FR3 and
sets `server.health`.

## Testing

- CLI: the health route's 200, the 503 during shutdown, HEAD, no-store, the conflict error, absent when unset.
- Scaffold: `verify:scaffold` with `--deploy` builds the Docker image and polls the health check where Docker is available (skipped with a notice otherwise), and lints the workflow with `actionlint`.

## Migration

- New docs page "Deploying"; `PRODUCT.md`.
- Starters get the files; `create-fast` templates, then `sync-create-fast`.

## Out of scope

- Platform-specific files (Fly, Railway, Vercel, Kubernetes manifests).
- Readiness that checks the database or other dependencies; a follow-up can add `server.health` checks.
- Graceful shutdown itself (PRD-72).
