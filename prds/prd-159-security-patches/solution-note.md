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

### Security review hardening (task 2)

- Sticky revocation, independent of sequence: the loader keeps every key id any accepted feed revoked in its high-water mark, which never shrinks and is saved in the cache file; `PINNED_REVOKED_KEYS` in `keys.ts` (shipped in code, part of the production key set) applies whatever any feed or cache says. A feed cannot count the signature of a key it revokes.
- Sequence jumps capped: `MAX_SEQUENCE_JUMP` is 1000. A feed more than 1000 past the high-water mark is refused (`sequence-jump`), so a stolen key cannot push every app past the maintainer's recovery feed; a recovery feed needs only to sit within 1000 of what apps last accepted.
- Signed `issuedAt` and `expiresAt` are required, `expiresAt` must be after `issuedAt`, and a fetched feed past expiry is refused. `status()` exposes `issuedAt`, `expiresAt`, `stale` and `codeSwaps` (false with no feed or a stale one) for task 3's `/__fast/health`; the loader logs one line per feed when it goes stale.
- Every version in the feed (`fixed`, `patch.version`, and range comparators) is digits and dots only: no prerelease, build tag or leading zero, since task 3 builds paths from them.
- The cache file is `{ version, feed, highWater: { sequence, revoked } }`. A missing cache starts from `PINNED_SEQUENCE_FLOOR` in code (1 now, raised in releases to the latest published sequence), never 0; a cached mark below the floor is raised to it, and a floor raised past the cached feed retires that feed.
- Limit: "forever" is as long as the cache file survives. A fresh container with no cache relies on `PINNED_REVOKED_KEYS` and the floor, which is why both live in code.

### Independent review fixes

- MEDIUM: a signature entry with keyId `constructor`, `__proto__` or `toString` found Object.prototype's member and failed a valid feed as `bad-signature`. Keys are looked up with `Object.hasOwn`, and an invalid signature is skipped; only valid ones count, and `bad-signature` is reported only when the valid ones fall short.
- The cache is not trusted: revocations are the pinned ones, plus the re-verified cached feed's, plus the cache's own list only as an addition; a cached feed below the cache's stored high-water sequence is refused; an expired cached feed never allows a code swap. The cache read is size-capped (2 MiB) and written through a temp file with a random name, created exclusively, mode 0600.
- A feed body with no content-length is read as a stream and cut off past 1 MiB.
- The dev-sign-in stub moved to the `--compile` build, the one bundle that still holds the CLI; the binary carried the sign-in endpoint's code before this (now tested). The server bundle holds no CLI code. `fast start` and the bundle answer 404 or 405 at `/__fast/studio/sign-in` with Studio's variables set or not.
- The bundle's boot shim matches `ERR_MODULE_NOT_FOUND` for the `@fast/cli` specifier only.
- One core: in production, `fast start` exits 1 with one line when the app's `@fast/core` and the CLI's are different real paths (a binary is exempt). `@fast/cli` now depends on `@fast/core` as `workspace:*`, which packs as the exact version; a local-release install keeps it on the tarball through overrides, as create-fast already writes.
- The signing script resolves symlinks before its git check, refuses to sign with a key file inside a git work tree, and checks the key file's keyId against its public key.
- Timestamps are ISO 8601 UTC only (`YYYY-MM-DDTHH:MM:SS(.sss)Z`) and must be real dates.

### What stays baked into `.fast/dist`, and why

- The server bundle: the app's own code (routes compiled by the build's `@fast/compiler`, SSR templates included, the route manifest, env.ts, `.server` modules, flows) and the third-party packages the app imports (zod on the fixture). A compiler fix therefore needs a rebuild; a core fix reaches it because compiled templates call `@fast/core` and `@fast/core/jsx-runtime` exports at runtime. That makes those exports a contract: a patch release must keep serving output the previous patch of the minor compiled.
- `client/`: browser bundles, Fast's browser runtime included. Browser fixes need a rebuild (PRD: not covered).
- `static/` and the inline-sources file: pages pre-rendered at build time, and their CSP hashes. A fix in how those render needs a rebuild.
- `manifest.ts`, `manifest.json`, `client.json`, `ssr.json`, `public/`, `flows/`: data and app sources. `fast start` compiles routes from source at start with the installed `@fast/compiler`, so under `fast start` (the deploy kit's CMD) Fast was already loaded from `node_modules`; FR1 changes only the server bundle.
- Nothing of Fast's has to stay bundled in the server bundle.

### Decided

PM, not asked:
- `@fast/cli` moves to `dependencies` in create-fast's base template (scaffolded apps already got it there from `pinFastDeps`), so a production install keeps it for the server bundle and the deploy kit's `fast start`. Tested: a production install of the packed tarballs starts the built server bundle; a `--deploy` scaffold lists core, cli and compiler as dependencies and no `@fast/*` devDependency. `templates/.synced-version` not bumped.
- An object `security.autoPatch` keeps `critical` on unless it says `critical: false`; `high`, `medium`, `low` and `code` default to false. Documented in the config reference.
- The last good feed stays in force past its expiry (marked stale) for shields rather than being dropped, so they keep running when the feed host is down; a stale feed never starts a new code swap (`status().codeSwaps`); a newly fetched expired feed is refused.
- A feed revoking a key cannot count that key's signature; revocations carry forward from the last accepted feed.
- Key ids are the first 16 hex digits of the public key's SHA-256.
- The deploy kit needs no change for tasks 1 and 2 (it keeps `node_modules` and runs `fast start`); the patches volume is task 3.

### What running it found

- The server bundle now needs `@fast/cli` at runtime; a bundle with no Fast beside it exits 1 with one line saying so. Resolved by the dependencies move above.
- Follow-up: `bench server --quick` excludes Fast on main. Its SSR conformance compares exact bytes and the built client entry name carries a content hash (`client-entry-52408htk.js`, expected `-00000000.js`). A pre-existing bench bug, not fixed in this branch, so the bench gave no Fast numbers before or after.
- `security/headers.ts`'s `_setSecurityHeaders` is not on every page response's path (page GETs get their headers elsewhere); the test patches `commonSecurityHeaders`, which every path reads.

## Task 3: autopatch, the swap (FR3)

### What shipped

- `fast start` becomes a supervisor (`packages/cli/src/autopatch/supervisor.ts`) when an advisory could swap code: `security.autoPatch` enables a severity with `code: true`, the feed is not off, and keys are pinned. Otherwise it is one process, as before. Never in `fast dev`, never in a `--compile` binary, never inside a worker. The supervisor serves no request; it holds the feed and runs the app as a worker (`fast start` itself, `FAST_WORKER=1`), and works the same for `bun .fast/dist/server/index.js`.
- Selection (`core/src/advisories/select.ts`): the advisory affects the installed version, its severity swaps code, it has a patch and is not `rebuild`, the patch is for `@fast/core`, `@fast/cli` or `@fast/compiler`, in the installed major.minor, newer than installed and running, at or past `fixed`, not marked bad.
- Download (`autopatch/patch-store.ts`): registry metadata, then the exact tarball, same origin as the registry, https unless the registry is on this machine, size-capped, no redirects. The feed's sha512 must match and npm's integrity must agree. `autopatch/tar.ts` reads the whole archive before writing anything: only regular files and folders under `package/`; `..`, absolute paths, backslashes, NULs, symlinks, hardlinks, devices and duplicate paths fail it. Unpacked into a 0700 staging folder, `package.json` name and version checked, `dependencies`, `peerDependencies`, `optionalDependencies` and `exports` compared with the installed copy, then renamed into `.fast/patches/<version>/<package>/` beside its tarball and a file-hash manifest. `FAST_PATCH_DIR` moves it; a temp folder is used when neither can be written.
- The worker loads the patch through a runtime plugin preloaded with `bun --preload` (`autopatch/overlay.ts`). Bun's runtime onResolve does not see static imports (checked on 1.4.4), so the overlay works at load time: every module keeps its installed path and onLoad serves the patch's source, so the app's `@fast/core` and the CLI's `../../core/src` imports share one module. A file only the patch has is imported by its absolute patch path, and its imports of files the installed package also has point back at the installed paths.
- The swap: a new worker listens only on a private loopback port and reports up to three parameterless page paths; the supervisor checks `/__fast/health` (the patched version must be running) and renders those pages on that port; then the worker joins the shared port with `reusePort`, and the old worker stops accepting, waits for its in-flight requests and WebSockets (up to 30 s), runs its shutdown tasks and exits. Every worker, the first included, is checked this way before it takes traffic. A failure kills the new worker, keeps the old, adds `name@version` to `.fast/cache/autopatch.json` (memory on a read-only filesystem) and logs one line. Refused content is final; an unreachable registry is retried at 30 s, 2 min, 10 min, then hourly.
- Boot: the cached feed, then one check, then the patch: a stored one is checked again (its tarball against the signed feed's sha512, the unpacked tree against the tarball's files; a mismatch is deleted, never run); a missing one is downloaded if that finishes within 5 s overall, else the app serves unpatched and the download continues.
- `/__fast/health` (every `fast start` worker or single process): installed and running versions, `patchedFrom`, and the feed's sequence, `stale`, `codeSwaps`, issue and expiry times and last error. Answered only to loopback clients, `Cache-Control: no-store`; anyone else gets whatever the app answers at that path.
- Deploy kit: the Dockerfile creates `.fast/patches` owned by the app's user and documents `-v <name>-patches:/app/.fast/patches`. Docs: `docs/security/patches.mdx`, and a note in `docs/tooling/deploying.mdx`.

### How the zero-failed-requests swap was measured

`packages/cli/tests/autopatch/swap.test.ts`: a built app under the supervisor, a test-key-signed feed in a file checked every second, and a local registry. Eight clients loop `fetch("/")` (Bun's fetch, keep-alive) for the whole run; a new feed naming the patch is written after 0.5 s; the load runs until the supervisor logs the swap, plus one more second. Every non-2xx status and every thrown fetch counts as a failure. Two runs: 89,303 and 89,643 requests, 0 failures, about half of them answered by the patched worker (checked by a response header only the patched core sets).

### Decided

PM, not asked:
- A supervisor process, only when code swaps are possible. A worker replacing itself would end the container when the old one exits as PID 1.
- `/__fast/health` answers loopback clients only, because it names versions; operators read it from the host or the container. A reverse proxy on the same host would see it as loopback: do not forward `/__fast/*`.
- A stale feed may re-apply at boot a patch that is already stored and checks out (otherwise a restart would go back to vulnerable code); it never downloads or swaps to a new one.
- Only `@fast/core`, `@fast/cli` and `@fast/compiler` swap; an advisory for `@fast/auth` and the like gets shields only.
- `FAST_ADVISORY_INTERVAL_MS` (at least 1 s) is honoured only with `FAST_ADVISORY_FEED` set, so Fast's own feed is always checked every 6 hours.
- Tests put a test key set on `globalThis` from a `--preload` module (`advisoryKeySet()`); production reads no environment variable for keys.
- No e2e-prod spec: the supervisor needs pinned keys, which only exist as test keys loaded by a preload, and the CLI test runs the real processes against the built fixture under load. Revisit with task 5's real key.

### What running it found

- Bun's runtime `onResolve` is not consulted for static imports, so the existing `monorepo-runtime-ssr` onResolve hooks in `ensureSsrPlugin` do nothing for them. Not changed here.
- A patch cannot change files Fast reads as text rather than imports (browser runtime sources); those are browser-side and need a rebuild anyway.

### Review fixes (task 3)

- PM change: `/__fast/health` is a route only under the supervisor; plain `fast start` has no new route and an unchanged route table. Every caller gets `{ ok: true }`; a loopback caller with no `Forwarded`, `Via` or `X-Forwarded-*` header also gets versions, `patchedFrom` and the feed's state. The reverse-proxy case is documented.
- Patch folders: `.fast/patches`, `FAST_PATCH_DIR` and the temp fallback must be a real folder (lstat, not a link), owned by the process's uid, with no group or other access (tightened to 0700 when ours). The fallback is a per-uid folder under the temp dir, and a fresh mkdtemp one when that path is a link or someone else's.
- `running` is what loaded: the overlay records the modules it served from each patch, the worker reports that in its ready message, and the supervisor requires each patch served from its own folder by real path before checking health. The overlay realpaths both folders, so a pnpm-style link to the package and a linked patch folder work (tested).
- TOCTOU: the worker reads the patch into memory at preload, checks every file against the hashes from the verified tarball, and serves only that copy (a mismatch exits 70 before Fast loads; a file changed later is never read; a file in the folder but not in the verified list is refused). The stored tree is read-only (files 0444, folders 0555).
- A worker that fails to take the shared port is killed unless it is the serving one, and its version marked bad (tested with a `@fast/cli` patch whose listen exits).
- Typed failures (`errors.ts`): only a network failure or a registry answer is transient and retried; refused content, a tarball without `package.json`, rename collisions and other errors mark the version bad.
- gunzip is capped at 65 MiB of output while inflating; pax records are read by byte length; `imports`, `main`, `bin` and `type` are pinned too; leftover `.staging-*` folders are removed when the store opens; two downloads of one version both succeed; the private loopback server stops once the worker is live; `FAST_WORKER` and `FAST_WORKER_PORT` are removed from the worker's environment after reading, and `FAST_PATCH_OVERLAY` by the preload.
- Documented: in-memory state starts fresh in the new worker, and WebSockets stay on the old one until it drains, then close.

## Task 4: shields (FR4)

### What shipped

- `core/src/advisories/shields.ts`: which shields apply (the advisory's severity enabled by `security.autoPatch`, `code: true` not needed; the running version in the affected range; retired once the installed or running version reaches `fixed`), compiled matchers, path readings and a glob matcher written by hand (`*` within a segment, `**` across segments with a memo; no regular expression is ever built from feed data). The schema now refuses `**` that is not a whole segment.
- `cli/src/shield-stage.ts`: the boundary stage. With no shield active it returns the server's options untouched; when a feed brings or retires shields, every server is reloaded (`server.reload`) with the fetch and every route wrapped (a static Response route is answered with a clone), or with its plain options again. Reject answers `{ error, requestId }` with 400 or 403 and `Cache-Control: no-store`; strip deletes the header from the request itself, so Bun's route params survive. A body with no usable length is read up to the limit and refused once over, with `Connection: close`.
- Wired outermost in `fast start` and `fast dev`. Unsupervised and in dev, the loader's cached feed is read before the server listens, so cached shields apply from the first request; the network check runs in the background and its updates reload the servers. Under the supervisor, the worker receives the verified feed with its status and confirms ("applied") before the supervisor checks it, so the shields are in force before it takes traffic.
- Reporting: one line per shield when it loads and on its first match (with the request id), then a count; the supervised `/__fast/health` local details list each shield and its hits; `fast dev` serves `GET /__studio/api/shields`. Studio's Inspect UI does not show them yet (a note for the Studio work).
- `fast start <dir>` from another folder re-runs itself in the app's folder; it now forwards Bun's own flags (`--preload` paths made absolute), and so does the supervisor to its workers, so an app's instrumentation preload runs in the real server. Found when the e2e-prod spec's key preload did not reach the re-run process.
- e2e-prod: `tests/e2e-prod/shields.spec.ts` with a fixture feed signed by a test key (`tests/e2e-prod/fixtures/`; only the public key and the signed feed are in the repo), pinned through the test-only preload in `playwright.production.config.ts`.

### Path matching decision

PM, not asked: match a shield's path against every reading of the request path (as received; decoded once, twice and three times; each normalized: duplicate slashes, dot segments, `;params`, trailing slash, case) rather than refusing ambiguous encodings. It is the simpler of the two, it errs toward blocking, and it never refuses a request no shield is about. Tested: `//admin`, `/%61dmin`, `/%2561dmin`, `/admin/.`, `/./admin`, `/x/../admin`, `/%2e/admin`, `/x/%2e%2e/admin`, `/x%2f..%2fadmin`, `/admin;x`, `/admin/`, `/ADMIN`, sent raw over a socket so nothing normalizes them first.

### Numbers

`bench server --quick` still excludes Fast (the pre-existing conformance bug on hashed client file names), so `bun scripts/bench-shields.ts` measures the stage in process: 0 shields leave the options unchanged (nothing to measure; the app's own fetch call is 0.7 ns); 20 shields cost a median 617 ns on a request none matches and 875 ns with an escaped path and query.

### Decided

PM, not asked:
- The cached feed's shields apply before the server listens (a few milliseconds of file read); the network check never delays startup.
- Strip rules count a hit only when the header was present.
- A stale feed's shields stay in force (task 2's decision); only code swaps stop.

### Review fixes (task 4)

- HIGH: `/__fast/nav/<page>` and `/__fast/data/<page>` reached a shielded page, because the server turns them into the page's URL after the shield ran. Every reading that is a navigation URL now adds the page path's readings, through the same decode loop. Audit of other aliases that end at an app route: none (no locale prefix, base path, `index` alias or `.json`/`.data` suffix in Fast; `/__fast/rpc` and `/_fast/flow|link` name functions and flows, not paths).
- A Host header Bun cannot place in a URL (`x/y`, with `?` or `#`) leaves `req.url` relative; the shield read `/`. It now reads the path the router reads (a relative URL is the path; otherwise a plain host is sliced, anything odd parsed).
- Several body-size shields: the smallest limit is counted and the hit goes to its shield. Bodies are counted on GET and HEAD too when they carry a length or Transfer-Encoding. The schema allows a size only with `reject`.
- Static routes: one that no active shield could match (by the route's literal path and method) stays Bun's static route, byte for byte; one that could is answered as Bun answers it (ETag as Bun's xxHash64 of the body, a file's Last-Modified and type, 304 to If-None-Match and If-Modified-Since, HEAD with the full length, a single byte range for a file). Tested against a plain server for each case.
- A counted body is replayed with the original abort signal, and the app's server object maps the replay back to the original request, so `requestIP` answers.
- Caps: readings over 2048 characters or 128 segments after normalizing match no shield path; at most four `**` per feed path.
- The first-hit log line names the shield's pattern and at most 64 characters of the path.
- Docs and CHANGELOG: `fast dev` reads the feed and writes `.fast/cache`, with the off switches; Studio's `/__studio/api/shields` noted as open like its sibling dev endpoints.
- Bench after the fixes: 20 shields, a median 621 to 637 ns on a request none matches, 882 to 888 ns with an escaped path and query.

## Task 5, steps 1 and 2: fast patch, drift, docs (FR5)

Task 5 is not done: `prd.json` keeps `passes: false` until step 3 (going live, with the user) is finished.

### What shipped

- `fast patch` (`packages/cli/src/patch-command.ts`, `patch-advisories.ts`): reads the feed with the same loader and verification (`FAST_ADVISORY_FEED` mirror, file or `off`); lists each advisory affecting the `@fast/*` installed in `node_modules` with severity, installed and fixed versions, shield and rebuild; moves every listed `@fast/*` to the lowest fixed patch release in the installed minor (never another minor or major), rewriting `package.json` ranges and running `bun install`; refuses on uncommitted `package.json` or `bun.lock` unless `--force`; restores `package.json` when the install fails; prints what changed and "Restart the server to apply". `--dry-run` changes nothing. `--status` reads a running server's local `/__fast/health` details (running versions, `patchedFrom`, feed, shield hits), else the feed's view. Exit codes: 0 nothing to do or updated, 1 refused or failed, 2 usage, 3 no verified feed, 10 advisories pending.
- Drift: `fast dev` prints one line per advisory affecting the installed version ("@fast/core 0.2.3 has a critical advisory (FAST-...); run fast patch") and one when `.fast/patches` holds a patch newer than the lockfile installs. Studio's status carries the same lines (`security.warnings`, from the cached feed, verified) and the workbench shows them beside the CLI note.
- Docs: `fast patch` in `docs/tooling/cli-and-compiler.mdx`, and the drift section of `docs/security/patches.mdx`.
- Tests: unit tests for the plan and drift lines; command tests with a test-key-signed feed and an injected install (listing, dry run, other minor, off and no key, unknown option, update, dirty lockfile and `--force`, workspace ranges, failed install, `--status` with and without a server); an end-to-end run of the CLI with a real `bun install` from a local registry (9.1.0 to 9.1.1, not 9.2.0); `fast dev` printing both drift lines once.

### Decided

PM, not asked:
- Every listed `@fast/*` moves to the same version: they are released together and `@fast/cli` pins its `@fast/core`, so moving one alone would install two cores.
- A tag range (`latest`, `*`) becomes `^<fix>`, so the lockfile cannot hold the old version back.
- `fast dev` reads the feed only where shields would run (`security.autoPatch` not false, feed not off), so the advisory lines follow the same switches; the patch-drift line needs no feed.

### Going live: the user's steps for task 5 step 3

1. Create the public GitHub repository `fast-advisories` with GitHub Pages serving its `main` branch, so `feed.json` is reachable at a stable https URL.
2. On your own machine, outside any git repository: `bun scripts/sign-advisories.ts keygen ~/fast-advisory-key.json`. Store the key file in your password manager; never commit it.
3. Send the printed `keyId` and `publicKey` (only those two lines), and the Pages URL of `feed.json`.
4. Fast then pins them: `PRODUCTION_KEY_SET` and `PLACEHOLDER_PRODUCTION_FEED_URL` in `packages/core/src/advisories/keys.ts` (renamed to the real URL), and raises `PINNED_SEQUENCE_FLOOR` to the first published sequence.
5. Publish the first feed (sequence 2, no advisories): write `feed.json` as the payload, `bun scripts/sign-advisories.ts sign payload.json --key ~/fast-advisory-key.json --out feed.json`, commit and push to `fast-advisories`.
6. Update the release runbook: every security fix ships as a patch release of all `@fast/*` together, with an advisory (affected range, fixed version, the patch's `sha512` from the published tarball, shields if any, `rebuild: true` for compiler or browser fixes), signed and pushed after npm publishes the release; raise `PINNED_SEQUENCE_FLOOR` in each release to the latest published sequence.
7. Run every suite against the real key with a test advisory, then set task 5 to passing.
