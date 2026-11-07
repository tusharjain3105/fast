# PRD-154 solution note

Written as each build step lands.

## Step 1: supervisor and Fast MCP server (FR1, FR7), merged 2026-11-07

### What shipped

- `fast studio [dir]` binds 127.0.0.1 on the first free port from 4700 and prints `http://127.0.0.1:<port>/?token=...`. Every HTTP and WebSocket request needs the 256-bit token (Bearer, `X-Fast-Studio-Token`, or an HttpOnly SameSite=Strict cookie set on the first tokened visit, after which a 303 drops the token from the URL). Host and Origin are checked first (403), so DNS rebinding and other sites get nothing. Another interface needs `--host` plus `--unsafe-host`. A browser opens only with `--open`, on a TTY, without `CI` or `FAST_NO_OPEN`.
- It runs `fast dev` as a child, restarts it on crash (0.5 s doubling to 10 s), works with no app or no routes yet, and on SIGINT, SIGTERM, SIGHUP, an uncaught exception or exit stops the child and removes `.fast/studio/session.json` (0600, in a 0700 folder) and `mcp.json`.
- An in-house MCP server (initialize, ping, tools/list, tools/call; no SDK dependency) over HTTP at `/mcp` and over stdio as `fast studio mcp`, with a 1 MB body limit. Read tools: `list_routes`, `read_schema`, `read_config` (secrets redacted by word, whole subtree and credential URLs), `last_error`, `recent_requests`, `trace` (timings only), `project_status`. Build tools: `create_entity`, `add_route`, `add_auth`, `add_socket`, `add_flow`, `add_seo`, `add_deploy`, sharing create-fast's generators (all scaffold combinations byte-identical before and after the refactor). Build tools never overwrite without `overwrite: true`, never follow a symlink, write via temp file and rename, emit user text only as string literals, refuse reserved words, parse every generated file and roll the batch back on any failure, and record provenance in `.fast/studio/provenance.json`.

### Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- No MCP SDK dependency; `@fast/cli` keeps one dependency.
- `read_schema` reads `db/index.ts` from source and `read_config` runs `fast config --json` in a child; Studio never runs app code itself.
- `create_entity`, `add_route`, `add_socket` and `add_flow` are new minimal generators in create-fast's style.
- `read_config` hides whole `auth` and `session` blocks, non-secret settings included (fail closed).

### What running it found

- The old `fast studio` command opened a browser; tests calling it opened tabs on the user's machine. Removed, and tests assert no opener is called.
- Security review: `read_config` leaked credential URLs, arrays and nested values under secret keys; build tools wrote through a dangling symlink; a route title became live JSX (`{Bun.spawnSync(...)}`); closing the terminal orphaned the dev server and left the session file; reserved words produced broken files; a chmod window on the session file; an open redirect after login. All fixed with tests.
- Known limits (documented): the cookie is host-scoped, so the browser also sends it to other servers on 127.0.0.1; provenance is advisory; `fast dev`'s own `/__studio/api` is unauthenticated on loopback (pre-existing).
- `flow-pages.test.ts` "a state added to the flow file..." flakes under heavy parallel load (6 s file-watch wait).
