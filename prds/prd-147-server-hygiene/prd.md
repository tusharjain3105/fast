# PRD - PRD-147: A slow handler cannot hold a connection forever, every request leaves one log line, and only your hostnames are served

**Type:** feature
**Services:** `@fast/cli` (`fast dev`, `fast start`), `@fast/core` (config types), Studio (log view, later), docs
**Depends on:** PRD-78 (request id), PRD-146 (`ctx.ip`)
**Approved:** 2026-10-25 (user: "I'll go as recommended": timeout, access log and host allowlist as the second middleware PRD)

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Request timeout | `server.timeout` (ms, default 30,000 in `fast start`, off in `fast dev`); past it the request's `AbortSignal` (`ctx.signal`) aborts and the client gets 503 problem+json with the request id. Streaming responses (SSE, sockets) are exempt once headers are sent. Per route: `export const timeout = 120_000` | No default; per route only |
| Access log | `server.accessLog`: `true` in `fast start` (one line per request: time, method, path, status, duration, bytes, ip, request id), `"json"` for one JSON object per line, `false` off. Query strings are not logged by default (they can carry tokens) | Off by default |
| Host allowlist | `server.allowedHosts`: when set, a `Host` not listed gets 421; in `fast dev` the default is `localhost`, `127.0.0.1`, `[::1]` and the machine's LAN names (blocks DNS rebinding against the dev server); in `fast start` unset means any host | Always any host |
| Off switch | `timeout: false`, `accessLog: false`, `allowedHosts: false` | |

## The shape

```ts
export default defineConfig({
  server: {
    timeout: 30_000,
    accessLog: "json",
    allowedHosts: ["fast.dev", "www.fast.dev"],
  },
});
```

```text
2026-10-25T10:12:03Z GET /api/riffs 200 4.2ms 1.8KB 203.0.113.9 r_8f2c
```

## Functional requirements

**FR1 Timeout.** As decided, with `ctx.signal` passed to handlers, loaders and `rpc()` so database calls can be cancelled.

**FR2 Access log.** As decided, written after the response finishes, never blocking it.

**FR3 Host allowlist.** As decided, checked before routing.

All three typed in `fast.config.ts` and listed in `CONFIG_KEYS`.

## Testing

- CLI: each setting in dev and `fast start`, on and off; a handler that sleeps past the timeout gets 503 and its signal aborted; a streaming response is not cut; a `Host: evil.test` request in dev gets 421.

## Migration

- Docs: `docs/tooling/config.mdx` rows, a "Running in production" section; PRD-130 deploy kit references the log format.

## Out of scope

- Log shipping, tracing exporters.
- The Studio log view (a follow-up).
