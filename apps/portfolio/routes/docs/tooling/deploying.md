---
title: "Deploying"
---

# Deploying

A Fast app deploys as a container: `fast build` in one stage, `fast start` in a slim one, with a health route a load balancer or orchestrator can poll. `bun create fast` writes the `Dockerfile`, a `.dockerignore` and a GitHub Actions workflow when you answer yes to "Add deployment files (Dockerfile, CI)?", and turns on `server.health`. Every file is the app's own to edit or delete.

## API

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({ server: { health: "/healthz" } });
```

| Request          | While serving             | Once shutting down          |
| ---------------- | ------------------------- | --------------------------- |
| `GET /healthz`   | `200 {"status":"ok"}`     | `503 {"status":"stopping"}` |
| `HEAD /healthz`  | `200`, no body            | `503`, no body              |
| any other method | `405`, `Allow: GET, HEAD` | `405`                       |

Every answer carries `Cache-Control: no-store` and `Content-Type: application/json`.

| create-fast flag | What it does                                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--deploy`       | Writes `Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml`, a Deploy section in the README, and `server.health: "/healthz"`. The default, and what `--yes` picks. |
| `--no-deploy`    | Writes none of them.                                                                                                                                                    |

The flags work for a blank app and for a template.

## Why

Every app that runs behind a load balancer needs a health endpoint, and each one written by hand is wrong in the same two ways: it runs the app's middleware (an auth check answers 401 and the instance is marked dead), and it keeps answering 200 while the process is going away, so traffic is sent to a server that is about to close. `server.health` answers ahead of middleware, the route table, the page cache, compression, CSRF, sessions and Studio, and turns to 503 the moment a shutdown begins.

It is opt-in. With no `server.health` there is no route, and `fast start` handles signals exactly as before.

The Dockerfile is multi-stage because the build needs the dev dependencies (the compiler, Tailwind, TypeScript) and the server does not. Environment variables are never part of the image: `.dockerignore` keeps every `.env*` file out, and `env.ts` checks what `docker run` passes when the server starts, so a missing secret stops the container with the key named rather than failing a request later.

## How to use

### The health route

Set `server.health` to a literal path: a slash, then the path, with no `[param]`, `:param`, query or fragment, and not under `/__`, where Fast keeps its own endpoints. Where it answers:

- `fast start`, the server bundle (`bun .fast/dist/server/index.js`) and a `fast build --compile` binary answer 200 while serving and 503 once the process gets SIGTERM or SIGINT.
- `fast dev` answers 200, and stops at once on Ctrl-C as it always has.

When a shutdown signal arrives, `fast start` turns the route to 503, lets the requests in flight finish, stops the flow runner if there is one, and exits with 143 (SIGTERM) or 130 (SIGINT). All of that is capped at 5 seconds, inside Docker's 10 second grace period. A request that arrives during the drain is still served; the 503 tells the balancer to stop sending more. A second SIGTERM or SIGINT quits at once, with the same exit code, without waiting for the drain. The handlers are in place before the server starts listening, so a signal during startup is handled the same way.

A route file or a public file at the same path is a conflict: `fast dev` and `fast start` refuse to start and name both. A pattern route that would match the path, such as `routes/[slug].tsx` for `/healthz`, is not a conflict: the health route answers first. The check runs once, at startup: a route or public file added under a running `fast dev` is shadowed by the health route until the next start, which refuses it.

The route reports that the process is up and serving. It does not check the database or any other dependency.

With `security.autoPatch` swapping code, keep `/app/.fast/patches` on a volume (`-v <name>-patches:/app/.fast/patches`) so a restart re-applies a patch before serving; the generated Dockerfile creates the folder owned by the app's user. See [security patches](/docs/security/patches).

### The Dockerfile

```bash
bun install                      # the image installs from bun.lock
docker build -t my-app .
docker run -p 3000:3000 --env-file .env my-app
```

The stages:

1. `build`: `bun install --frozen-lockfile`, then the app's files, then `fast build`.
2. `runtime`: `oven/bun:<version>-slim` with the build stage's `/app`: the app's files, `node_modules` and the build output in `.fast`. It runs `fast start` as the image's `bun` user (uid 1000), on port 3000 (`PORT`), with `NODE_ENV=production`.

The runtime keeps the dev dependencies because `fast start` compiles route modules from source with the compiler, which reads build-time packages such as icon sets.

Both images are pinned to the Bun version the app was created with (`ARG BUN_VERSION`). The `HEALTHCHECK` polls the health route with `bun -e "fetch(...)"`, since the slim image has no curl. Bun runs as PID 1, so `docker stop`'s SIGTERM reaches the server directly.

If you change `server.health`, change the path in the `HEALTHCHECK` too. If you remove `server.health`, remove the `HEALTHCHECK`, and note that without a signal handler Bun as PID 1 ignores SIGTERM: run the container with `--init` so `docker stop` does not wait for its kill.

### Secrets and environment variables

`.dockerignore` leaves out, at any depth, every `.env` and `.env.*` file (`.env.example` too, the build does not need it), `*.pem` and `*.key` files, SQLite files (`*.db`, `*.db-*`, `*.sqlite*`), `node_modules` and `.git`, plus `.fast`, `dist`, editor folders and test output. Docker matches a pattern from the context root only, so each one starts with `**/`: a plain `*.db` would let `db/app.db` and the users in it into the image. Pass variables when the container runs: `-e KEY=value`, `--env-file .env`, or your platform's secret store. `fast start` checks them against `env.ts` before any route loads.

### SQLite

With the database option, the image sets `DATABASE_URL=/app/data/app.db` and gives `/app/data` to the `bun` user. Mount a volume there so the database outlives the container, and migrate once before the first start:

```bash
docker run --rm -v my-app-data:/app/data my-app bun node_modules/.bin/fast db:migrate
docker run -p 3000:3000 --env-file .env -v my-app-data:/app/data my-app
```

One container per volume: SQLite is a file, so two replicas need a shared database instead.

### An app installed from a local Fast release

Until Fast is published to a registry, an app created outside the Fast repo installs `@fast/*` from tarballs in `~/.fast/releases` (the `file:` paths in `package.json`). The image cannot see that folder, so the Dockerfile copies it in from a named build context, to the same path, and its header comment shows the command:

```bash
docker build --build-context fast-releases=$HOME/.fast/releases -t my-app .
```

The whole releases folder is passed, so `bun run upgrade` keeps the Dockerfile working. A CI runner has no such folder: the workflow's `bun install` fails until `@fast/*` resolve from a registry, or the tarballs are committed and `package.json` points at them. The workflow says so in its header.

### CI

`.github/workflows/ci.yml` runs on every push and pull request, with `permissions: contents: read` and actions pinned to commit SHAs:

1. `bun install --frozen-lockfile`
2. `bun run lint`
3. `bun run build`, before the type check because it writes the route and icon types `tsc` reads
4. `bunx tsc --noEmit`
5. `bun test`, once the repository has a `*.test.*` or `*.spec.*` file

## Compared with

|                                 | Fast                                                          | Next.js                                      | Astro                         | TanStack Start             |
| ------------------------------- | ------------------------------------------------------------- | -------------------------------------------- | ----------------------------- | -------------------------- |
| Health route                    | `server.health`, opt-in, ahead of middleware, 503 on shutdown | write a route handler                        | write an endpoint             | write a server route       |
| Dockerfile from the scaffolder  | yes, multi-stage, non-root, with a health check               | example in the docs (`output: "standalone"`) | example in the docs           | none                       |
| CI workflow from the scaffolder | yes, GitHub Actions                                           | no                                           | no                            | no                         |
| Runtime                         | Bun only                                                      | Node, edge runtimes                          | Node via adapters, many hosts | Node, many hosts via Nitro |

## Examples

A different path, in a config that also sets the public origin:

```ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  server: {
    origin: "https://example.com",
    health: "/_health",
  },
});
```

The matching `HEALTHCHECK` line:

```dockerfile
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT ?? '3000') + '/_health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
```

A Kubernetes readiness probe on the same route:

```yaml
readinessProbe:
  httpGet:
    path: /healthz
    port: 3000
  periodSeconds: 5
```
