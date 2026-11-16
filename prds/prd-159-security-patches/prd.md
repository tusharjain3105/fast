# PRD - PRD-159: Security fixes reach running apps without a redeploy

**Type:** feature
**Services:** `@fast/cli` (`fast build`, `fast start`, `fast patch`), `@fast/core` (the request pipeline, config types), docs (`docs/security/patches.mdx`), `tests/e2e-prod`
**Depends on:** PRD-77 (typed `security` config), PRD-78 (the request boundary, where shields run), a public release of Fast (task 5 only)
**Approved:** 2026-11-16 (user: "A": write the PRD for all three layers, build layers 0 and 1 first, layer 2 waits for signing and a feed; shields on for critical by default, with an off switch). Decisions marked "PM, not asked" are mine, for later review.

## Overview

With Next.js, a framework CVE means: bump the version, rebuild, redeploy, every week. The rebuild is forced because the framework is compiled into the build output. Most serious framework CVEs (the 2025 middleware auth bypass, the server-components RCE) sit in request handling the framework owns, so a framework that keeps that code out of the app's build can patch it without the app's developer rebuilding anything.

Fast does this in three layers, cheapest and safest first:

| Layer | What changes in a running app | Applies | Risk |
|---|---|---|---|
| 0. Patch, not rebuild | `@fast/*` is loaded from `node_modules` at start, never bundled into `.fast/dist`. `fast patch` updates `@fast/*` within its patch range | On restart | Low: the normal package update path |
| 1. Shields | Signed, data-only request rules from a Fast advisory feed: "reject requests to X carrying Y". No code is downloaded | Live, within the feed interval | Low: a rule can only reject or strip, never run code |
| 2. Code patches | Signed patch builds of the installed `@fast/*` version, applied by a no-downtime reload, rolled back on a failed health check | On reload | High: the channel is a code push to every app, so it needs offline threshold signing and a transparency log |

Target: most Fast-owned CVEs need no redeploy. Honest limits are in "Not covered".

What layer 0 saves depends on how the app is deployed (added 2026-11-16 after the user asked for the impact):

| Deployment | A Fast patch needs | Who removes the redeploy |
|---|---|---|
| A VM or host updated in place (`bun install`, restart) | `fast patch` and a restart, no build | Layer 0 |
| A container image (Docker, Fly, ECS) | A new image, since `node_modules` lives in it; the app's `fast build` output is unchanged | Layer 1 now, layer 2 later |
| A `--compile` binary | A full rebuild | Layer 1 now |

Layer 0 is also what `fast patch` and layer 2 stand on. A patch release must serve output built by the previous patch of the same minor; compiler and browser-runtime fixes cannot meet that and say "rebuild" in their advisory.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Config shape | `security.autoPatch: boolean \| { critical?: boolean; high?: boolean; medium?: boolean; low?: boolean; code?: boolean }`. `false` turns everything off. `true` means shields for every severity. The object picks severities; `code` opts into layer 2 (user's shape; `code` key PM, not asked) | Separate `shields` and `patches` keys (two places to look for one question) |
| Default when unset | `{ critical: true }`: critical shields only, no code patches (user, option A) | Everything off (option B) |
| What layer 1 may do | Reject a request (status 400 or 403, generic body) or strip a header. Matchers: method, path pattern (glob only, no regular expressions, so a feed cannot ship a ReDoS), header present or equal or prefix, query key present, content type, body size. Nothing else (PM, not asked) | A small expression language (more reach, more attack surface) |
| Which versions a rule applies to | Each advisory names the affected `@fast/*` range and the fixed version. A rule runs only when the installed version is in range, and retires itself once the app is on the fixed version (PM, not asked) | Rules that always run |
| Feed and signing | A static JSON feed with an Ed25519 signature, verified with Web Crypto against public keys pinned in `@fast/core`. Two keys pinned so one can rotate. A feed whose signature fails is ignored and logged; the last good feed stays in force (PM, not asked) | Sigstore for layer 1 (heavier; kept for layer 2) |
| Fetch policy | On start and every 6 hours, never blocking startup or a request. Cached in `.fast/cache/advisories.json`, or in memory on a read-only filesystem. `FAST_ADVISORY_FEED` points at a mirror file or URL for air-gapped hosts; `off` disables fetching (PM, not asked) | Fetch per request; fetch only at build |
| Privacy | The fetch is a plain GET of a static file: no app name, no version, no identifiers sent. Version matching happens locally (PM, not asked) | Server-side matching by reported version |
| Visibility | One log line when a shield is loaded and the first time it blocks (then counted, not logged per request). Dev overlay and Studio's Inspect show active shields. `fast patch --status` prints them (PM, not asked) | Silent |
| Layer 2 | Specified here (FR6), built only after Fast is public and the signing setup exists: offline keys, 2 of 3 signatures, a public transparency log, patch releases of the installed version only, health-checked reload with automatic rollback | Never building it |
| Third-party npm packages | No code patches for them; we cannot vouch for code we do not sign. Shields may cover their request-shaped exploits when the package is a Fast dependency (auth, session) | Patching arbitrary dependencies |

## Functional requirements

**FR1 Fast is not baked into the build.** `fast build` leaves `@fast/*` external in the server bundle (except with `--compile`, which stays self-contained). A test proves a patch-level change to `@fast/core` request handling takes effect in a built app after `bun update` and a restart, with no rebuild. Any code that must stay bundled is listed in the docs with the reason.

**FR2 `fast patch`.** Reads the advisory feed, lists advisories affecting the installed versions, and updates `@fast/*` to the lowest fixed patch release (never a minor or major). It refuses on a dirty lockfile, prints what changed, and says to restart. `--status` lists active shields and pending fixes. `--dry-run` changes nothing.

**FR3 Shields run at the request boundary.** Verified feed rules, filtered by installed version and `security.autoPatch`, run before routing and before any app middleware, in both `fast start` and `fast dev`. A blocked request gets the generic error response with the request id. Cost: no measurable change to the `bench server` baseline with zero rules; under 1 microsecond per request with 20 rules.

**FR4 The feed is trusted only when signed.** A tampered, unsigned, expired or replayed (older sequence number) feed is rejected and the previous feed stays in force. Fetch failure never blocks startup or a request. Read-only filesystems and `FAST_ADVISORY_FEED` work.

**FR5 Off switch and config.** `security.autoPatch: false` and `FAST_ADVISORY_FEED=off` each turn off every fetch and rule. The config is typed and validated with the rest of `security`; an unknown severity key is a config error.

**FR6 Code patches (layer 2, after release).** When `security.autoPatch.code` is true, a signed patch build for the exact installed version is downloaded, verified (2 of 3 signatures, entry present in the transparency log), applied by starting a new server process on the same port, health-checked, then switched over; a failed check keeps the old process and reports it. Never applied in `fast dev`.

## Not covered

- Vulnerabilities in app code, or in npm packages Fast does not ship.
- Client-side fixes (an XSS in browser code). The code is already in users' browsers and cached as immutable, so it needs a rebuild.
- Teams whose change control forbids unreviewed production changes: they set `autoPatch: false` and use `fast patch` in their normal pipeline.

## Testing

- CLI: build a fixture app, swap a linked `@fast/core` for a patched copy, restart, see the fix without rebuilding (FR1). `fast patch` against a local fixture feed and a local registry (FR2).
- Core: shield matcher unit tests per matcher; signed fixture feed with a test key; tampered, expired and replayed feeds rejected; version-range scoping; severity filtering; rules retire on the fixed version.
- e2e-prod: a fixture feed with one critical rule blocks the exploit-shaped request and serves the normal one.
- Bench: `bench server --quick` with 0 and 20 rules.

## Migration

- Docs: `docs/security/patches.mdx` (the three layers, config, feed mirror, what is not covered) and the `security` config reference.
- Deploy kit (PRD-130): the generated Dockerfile keeps `node_modules` for `@fast/*` so `fast patch` plus a restart works in a container.
- Release process: every Fast security fix ships as a patch release, with an advisory and, where the exploit is request-shaped, a shield. Written into the release runbook.
