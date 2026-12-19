---
title: "Security patches"
---

# Security patches

A running `fast start` server can take a security fix to Fast itself without a rebuild or a redeploy. It reads a signed advisory feed, downloads the fixed patch release of its own `@fast/*` package, starts a second process on it, checks it, and hands the port over with no request dropped. Before a patch exists, or where code swaps are off, shields from the same feed refuse exploit-shaped requests at the server's front door. This page covers the configuration, the feed, shields, the swap and `fast patch`.

## API

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  security: {
    // Default: { critical: true }, which runs critical shields and swaps no code.
    autoPatch: { critical: true, high: true, code: true },
  },
});
```

| `security.autoPatch`                         | What acts                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| unset                                        | Critical advisories, as shields only. No code is swapped.                                                    |
| `false`                                      | Nothing: no feed fetch, no shield, no swap.                                                                  |
| `true`                                       | Every severity, and code swaps.                                                                              |
| `{ critical?, high?, medium?, low?, code? }` | The severities set to `true` (critical stays on unless `critical: false`); `code: true` lets them swap code. |

| Environment variable        | Meaning                                                                                                                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FAST_ADVISORY_FEED`        | Unset: Fast's feed. `off`: no feed at all. A URL or a file path: a mirror, for an air-gapped host.                                                                                                                                                  |
| `FAST_ADVISORY_INTERVAL_MS` | With a mirror only: how often to check it (at least 1000). Fast's own feed is checked every 6 hours.                                                                                                                                                |
| `FAST_PATCH_DIR`            | Where patch releases are kept. Default `.fast/patches`. The folder must be a real folder (not a link) owned by the server's user; it is made 0700. When it cannot be used, a folder of that user's under the system temp dir, checked the same way. |
| `FAST_NPM_REGISTRY`         | The registry patch tarballs come from. Default `https://registry.npmjs.org`. https only, except a registry on the same machine.                                                                                                                     |

`GET /__fast/health`, only while the supervisor runs (plain `fast start` has no such route), with `Cache-Control: no-store`. Every caller gets `{ "ok": true }`, so a load balancer can poll it. A caller on the same machine (`127.0.0.1` or `::1`) whose request carries no `Forwarded`, `Via` or `X-Forwarded-*` header also gets the details:

```json
{
  "ok": true,
  "installed": { "@fast/core": "0.2.3", "@fast/cli": "0.2.3", "@fast/compiler": "0.2.3" },
  "running": { "@fast/core": "0.2.4", "@fast/cli": "0.2.3", "@fast/compiler": "0.2.3" },
  "patchedFrom": { "@fast/core": "0.2.3" },
  "feed": {
    "sequence": 42,
    "stale": false,
    "codeSwaps": true,
    "issuedAt": "...",
    "expiresAt": "...",
    "lastError": null
  }
}
```

`running` is what the worker really loaded: each patched package shows its patch version only when modules were served from the patch folder. `patchedFrom` is null when nothing is patched; `feed` is null when no feed is in use. `codeSwaps` is false when there is no feed or the feed in force is past its expiry.

Behind a reverse proxy on the same host, the proxy's requests come from loopback. A proxy that adds `X-Forwarded-For` (nginx, Caddy and most others do by default) gets only `{ "ok": true }`; one that strips every forwarding header would get the details, so do not forward `/__fast/*` to the app from the internet.

## Why

A framework compiled into the build output can only be fixed by a rebuild and a redeploy. Most serious framework vulnerabilities sit in request handling the framework owns, so Fast keeps that code out of the build (`fast build` leaves every `@fast/*` import external) and can replace it under a running app. A patch release must serve output the previous patch of the same minor compiled; compiler and browser fixes cannot, and their advisories say `rebuild`, which autopatch skips.

Code swaps are off by default: they put the feed's signing key in the path to every app's code. Turn them on where an unattended fix is worth more than a reviewed one.

## How to use

### Shields

A shield is a rule in a verified advisory, data only: what to match and what to do. It runs in `fast start` (one process or supervised) and in `fast dev`, ahead of routing, the health route, public files, CSRF, sessions and every app middleware.

- **Which run:** the advisories whose severity `security.autoPatch` enables (critical by default, no config needed; shields need no `code: true`), and only while the version running is in the advisory's affected range. A shield retires once the installed or the running (patched) version reaches the advisory's fixed version. `security.autoPatch: false` or `FAST_ADVISORY_FEED=off` runs none.
- **Actions:** reject with 400 or 403 and Fast's generic error body, `{ "error": "Forbidden", "requestId": "..." }`, never anything from the app; or strip a header from the request before the app sees it.
- **Matchers**, all of a rule's must match: method; path glob (`*` within one segment, `**` any number of segments, no regular expressions); header present, absent, equal to or starting with a value (names and values without case, each value of a repeated header checked); query key present (decoded); content type (the media type, or a family such as `multipart/*`); body larger than a size. A declared `Content-Length` is checked at once; a body with none (chunked) is counted as it streams, whatever the method, and refused the moment it passes the smallest size any matching shield sets, and the connection is closed. The app then gets the counted body with the original request's abort signal, and `server.requestIP` still answers for it. A size goes with `reject` only.
- **Navigation URLs:** Fast answers `/__fast/nav/<page>` and `/__fast/data/<page>` as the page, so a shield on a page's path also matches them. Fast has no other alias that ends at an app route (no locale prefix, base path or `.json` suffix).
- **Paths:** a request matches when any reading of its path does: as received, and percent-decoded once, twice and three times, each with duplicate slashes collapsed, `.` and `..` resolved, `;params` dropped, the trailing slash removed, compared without case. `//admin`, `/%61dmin`, `/%2561dmin`, `/admin/.`, `/./admin`, `/x/../admin`, `/admin;x`, `/admin/` and `/ADMIN` all match `/admin`. This errs toward blocking: a shield may also match a path the router would not send to its target, never miss one it would. A reading longer than 2048 characters or with more than 128 segments, after normalizing, is matched by no shield path; normalizing first means dot segments and doubled slashes cannot pad a short path past the cap. A feed's path may hold at most four `**`. The path read is the one the router reads, also when a malformed `Host` header leaves Bun with a relative request URL.
- **Logs:** one line when each shield loads and one the first time it matches (its pattern, the first 64 characters of the path and the request id), then only a count.
- **Where to see them:** under the supervisor, the local details of `/__fast/health` list each shield with its count; in `fast dev`, `GET /__studio/api/shields` does (Studio's Inspect does not show them yet). That endpoint is open to whatever can reach the dev server, like Studio's other dev endpoints.
- **Static routes:** a pre-rendered page or public file that no active shield could match (by its path and method) stays Bun's own static route, byte for byte. One that a shield could match (any shield without a path, for one) is answered behind the shield as Bun would answer it: the same ETag (Bun's xxHash64 of the body) or file Last-Modified, 304 to If-None-Match and If-Modified-Since, HEAD with the full Content-Length, and a single byte range for a file.
- **In `fast dev`:** the feed is read and cached in `.fast/cache/advisories.json` as in `fast start`; `security.autoPatch: false` or `FAST_ADVISORY_FEED=off` turns that off too.
- **Cost:** compiled once per feed. With no shield in force the server's options are left as they are, so there is nothing to pay. With 20 shields the stage costs about 0.6 microseconds on a request none matches (0.9 with an escaped path and query), measured in process by `bun scripts/bench-shields.ts`.

### What has to be true for a swap

Every one of these, or nothing happens:

- `security.autoPatch` enables the advisory's severity, with `code: true`.
- The feed verified (signature, threshold, sequence, revocations) and is not past its expiry. A stale feed keeps its shields but never starts a swap.
- The advisory affects the installed version, carries a patch, and is not `rebuild: true`.
- The patch is for a package `fast start` runs (`@fast/core`, `@fast/cli`, `@fast/compiler`), in the installed major.minor, newer than what runs, at or past the advisory's fixed version, and not marked bad.
- The tarball's sha512 is the one the signed feed names, and npm's published integrity agrees. Its `package.json` names that package and version, with the same `dependencies`, `peerDependencies`, `optionalDependencies` and `exports` as the installed copy: a patch release may add no dependency.
- It unpacks with no `..`, absolute path, link or device; it is unpacked by Fast itself, so no installer and no install script runs.

### How a swap runs

When code swaps are possible, `fast start` is a small supervisor that serves no request: it holds the feed and runs the app in a worker process, `fast start` itself. A process that replaced itself would, as PID 1 in a container, take the container down when the old one exits; the supervisor outlives every swap.

1. The patch is downloaded, checked and unpacked into a fresh 0700 folder, then renamed into `.fast/patches/<version>/<package>/`, beside its tarball, and made read-only.
2. A second worker starts on it, listening only on a private loopback port. Bun loads the patch in place of the installed package through a runtime plugin preloaded into the worker: each module keeps its installed (real) path, and its source comes from the patch, so the app's `@fast/core` imports and the CLI's own see one copy. The worker reads the patch into memory once, checks every file against the hashes the supervisor verified, and serves only that copy: a file changed on disk afterwards is never loaded.
3. The supervisor checks that worker directly on its private port: the worker must report modules served from the patch folder (by real path), `/__fast/health` must report the patched version, and up to three pages from the route table must render without a server error.
4. The new worker joins the shared port (`SO_REUSEPORT`) and closes its private one; the old one stops accepting, finishes the requests in flight, and exits.

Any failure keeps the old worker serving, marks that version bad in `.fast/cache/autopatch.json` so it is not tried again, and logs one line. Only a network failure or a registry answer (a timeout, a 404 while a release propagates, a 5xx) is tried again later; anything about the patch itself is final.

What does not carry over a swap: state held in the worker's memory (module-level state, in-memory caches, the page cache) starts fresh in the new worker, and WebSocket connections stay on the old worker until it drains, then close; clients reconnect to the new one. Keep state that must survive a restart in a database or an external cache, as you would for any deploy.

### At boot

A stored patch is checked again before it is used: its tarball against the sha512 in the signed feed, and the unpacked tree against the tarball's own files. A tree changed on disk is removed, never run. A patch that is not stored yet is downloaded if that takes under 5 seconds; otherwise the app serves unpatched and keeps trying.

### In a container

Keep `.fast/patches` on a volume so a restarted container re-applies the patch before serving instead of downloading it again. `bun create fast --deploy` writes the Dockerfile with the folder in place:

```sh
docker run -p 3000:3000 --env-file .env -v my-app-patches:/app/.fast/patches my-app
```

### Never

- In `fast dev`.
- In a `fast build --compile` binary: it holds its own copy of everything. Rebuild it.
- For third-party packages: Fast cannot vouch for code it does not sign.

### Drift and `fast patch`

A patched server runs versions the lockfile does not name. `/__fast/health` reports `patchedFrom`, `fast dev` and Studio say so when `.fast/patches` holds a newer patch than the lockfile installs, and `fast dev` names each advisory that affects the installed version. Run `fast patch` in the repository: it lists the advisories, moves every `@fast/*` to the lowest fixed patch release in the same minor and runs `bun install`, so the next deploy carries the fix. `fast patch --status` shows a running server's patch level and shield counts. See [fast patch](/docs/tooling/cli-and-compiler) for the options and exit codes.

## Compared with

|                                     | Fast                                           | Next.js                 | Astro                   | TanStack Start          |
| ----------------------------------- | ---------------------------------------------- | ----------------------- | ----------------------- | ----------------------- |
| Framework fix reaches a running app | Signed feed, patch swapped in with no downtime | Bump, rebuild, redeploy | Bump, rebuild, redeploy | Bump, rebuild, redeploy |
| Framework code in the build output  | No: loaded from `node_modules`                 | Yes                     | Yes                     | Yes                     |
| Default                             | Shields only, no code swap                     | No autopatch            | No autopatch            | No autopatch            |

## Examples

Swap critical and high fixes automatically, and keep patches across container restarts:

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  security: { autoPatch: { critical: true, high: true, code: true } },
});
```

```sh
docker run -p 3000:3000 -v shop-patches:/app/.fast/patches shop
curl -s http://127.0.0.1:3000/__fast/health   # from inside the container or the host network
```

Turn everything off for a deployment whose change control forbids unreviewed changes:

```sh
FAST_ADVISORY_FEED=off bun node_modules/.bin/fast start
```
