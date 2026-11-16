# PRD-159 solution note

Written as each build step lands.

## Tasks 1 and 2: Fast not baked into the build, the signed feed (FR1, FR2, FR5 config)

### What shipped

- `fast build`'s server bundle (`.fast/dist/server/index.js`) leaves every `@fast/*` import external. Its boot module sets argv, imports the app's env.ts and route manifest, then `await import("@fast/cli")` from the app's `node_modules`; a dynamic import, because a static import of an external package is hoisted above the bundled argv and setup code. env.ts's deferred check goes through `@fast/core/env`, so the bundle holds no copy of core's env state. The bundle shrank from 1.3 MB to 330 kB on the e2e fixture. A bundle with no Fast installed beside it exits 1 with one line saying so. `fast build --compile` is unchanged: a binary holds everything.
- `packages/cli/tests/fast-external.test.ts` installs core, cli and compiler as copies under a temp app's `node_modules` (as an install does: the CLI reaches core through `../../core/src`, which only lands on the installed core when the two sit side by side), builds, swaps in a core whose security headers carry a marker, restarts, and sees the marker from both the server bundle and `fast start`, with no rebuild. It failed on the bundle before the change.
- `@fast/core` `src/advisories/` (server only; a test builds the browser entries and checks no advisory module is reached):
  - `feed.ts`: the envelope (payload as a JSON string plus Ed25519 signatures over its exact bytes, so no canonical JSON), the schema, `verifyFeed` (pinned key set with threshold, distinct keys counted once, revocations from the pinned set, the last accepted feed and the feed itself, expiry, sequence strictly past the last accepted), and a strict check of every advisory: id, severity, `@fast/*` package, a semver range of plain comparators (Bun.semver accepts any string), fixed version, optional summary, `rebuild`, shields as data (reject 400/403 or strip a header; method, glob path, header present/equals/prefix, query key, content type, body size; unknown fields refused), and an optional patch (name, version, `sha512-` integrity). 1 MiB cap.
  - `keys.ts`: `PLACEHOLDER_PRODUCTION_FEED_URL` on the reserved `.invalid` domain and an empty `PRODUCTION_KEY_SET`. With no key pinned, nothing is trusted and nothing is fetched until task 5.
  - `loader.ts`: `FAST_ADVISORY_FEED` as unset (production), `off`, an http(s) URL or a file path; reads `.fast/cache/advisories.json` at start (re-verified; past its expiry it stays in force, marked stale), checks after the server listens and every 6 hours on an unref'd timer, keeps the last good feed on any failure, logs a repeated failure once, falls back to memory on a read-only filesystem. The same feed fetched again is "unchanged", not a replay.
- `fast start` starts the loader after "Server active" when `security.autoPatch` leaves a severity on and the feed is not off. Nothing acts on advisories yet (tasks 3 and 4).
- `security.autoPatch: boolean | { critical, high, medium, low, code }` in `FastConfig`, CONFIG_KEYS, the docs table and the validator (unknown key and wrong type are config errors). `readAutoPatch` fills defaults.
- `scripts/sign-advisories.ts`: `keygen <file>` writes a JWK key file (0600, refuses to overwrite or to write inside a git work tree) and prints only the key id and public key; `sign <feed.json> --key <file> [--out]` checks the schema and signs, or adds a signature to an already signed feed for a threshold above 1. It never prints a private key.

### What stays baked into `.fast/dist`, and why

- The server bundle: the app's own code (routes compiled by the build's `@fast/compiler`, SSR templates included, the route manifest, env.ts, `.server` modules, flows) and the third-party packages the app imports (zod on the fixture). A compiler fix therefore needs a rebuild; a core fix reaches it because compiled templates call `@fast/core` and `@fast/core/jsx-runtime` exports at runtime. That makes those exports a contract: a patch release must keep serving output the previous patch of the minor compiled.
- `client/`: browser bundles, Fast's browser runtime included. Browser fixes need a rebuild (PRD: not covered).
- `static/` and the inline-sources file: pages pre-rendered at build time, and their CSP hashes. A fix in how those render needs a rebuild.
- `manifest.ts`, `manifest.json`, `client.json`, `ssr.json`, `public/`, `flows/`: data and app sources. `fast start` compiles routes from source at start with the installed `@fast/compiler`, so under `fast start` (the deploy kit's CMD) Fast was already loaded from `node_modules`; FR1 changes only the server bundle.
- Nothing of Fast's has to stay bundled in the server bundle.

### Decided

PM, not asked:
- An object `security.autoPatch` keeps `critical` on unless it says `critical: false`; `high`, `medium`, `low` and `code` default to false.
- The last good feed stays in force past its expiry (marked stale) rather than being dropped, so shields keep running when the feed host is down; a newly fetched expired feed is refused.
- A feed revoking a key cannot count that key's signature; revocations carry forward from the last accepted feed.
- Key ids are the first 16 hex digits of the public key's SHA-256.
- The deploy kit needs no change for tasks 1 and 2 (it keeps `node_modules` and runs `fast start`); the patches volume is task 3.

### What running it found

- The server bundle now needs `@fast/cli` at runtime, and create-fast puts `@fast/cli` in devDependencies, so `bun install --production` then `bun .fast/dist/server/index.js` fails (with a clear line). `fast start` always needed it. Open question for the user.
- `bench server --quick` excludes Fast on main: its SSR conformance compares exact bytes and the built client entry name carries a content hash (`client-entry-52408htk.js`, expected `-00000000.js`). Pre-existing; not fixed here.
- `security/headers.ts`'s `_setSecurityHeaders` is not on every page response's path (page GETs get their headers elsewhere); the test patches `commonSecurityHeaders`, which every path reads.
