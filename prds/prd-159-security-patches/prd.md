# PRD - PRD-159: Autopatch: security fixes reach running apps without a redeploy

**Type:** feature
**Services:** `@fast/cli` (`fast build`, `fast start`, `fast patch`, `fast dev` drift warning), `@fast/core` (request pipeline, config types, feed verification), Studio (Inspect shows patch state), docs (`docs/security/patches.mdx`), `tests/e2e-prod`, a new public repo `fast-advisories`
**Depends on:** PRD-77 (typed `security` config), PRD-78 (the request boundary, where shields run), PRD-130 (deploy kit). Going live (task 5) needs Fast public on npm.
**Approved:** 2026-11-16. User: "A" (write the PRD), then "I want autopatch": running apps patch their own Fast code, not only block attacks. Decisions 1a (default), 2a (feed on GitHub), 3B for now (one signing key, hardware keys after launch). Decisions marked "PM, not asked" are mine, for later review.

## Overview

With Next.js, a framework CVE means: bump the version, rebuild, redeploy, every week. The rebuild is forced because the framework is compiled into the build output. Most serious framework CVEs (the 2025 middleware auth bypass, the server-components RCE) sit in request handling the framework owns, so a framework that keeps that code out of the app's build can swap it under a running app.

Fast does this with autopatch: a running `fast start` server checks a signed advisory feed, downloads the fixed patch release of its own Fast packages, starts a second process on it, health-checks it, and hands over the port with no downtime. Shields (signed, data-only request rules) cover the window before a patch exists or when code patches are off.

| Piece | What it does | Automatic? |
|---|---|---|
| Fast not baked into the build | `@fast/*` loads from `node_modules` at start, so it can be swapped | Foundation |
| Signed feed | Advisories, shields and patch releases, Ed25519 signed, verified against keys pinned in `@fast/core` | Yes |
| Autopatch | Download the fixed `@fast/*` patch release, verify, swap with no downtime, roll back on failure, re-apply at boot | Yes, when `code: true` |
| Shields | Data-only rules that reject an exploit-shaped request or strip a header | Yes, critical by default |
| `fast patch` | Makes a patch permanent in the lockfile; shows status and drift | Manual, by design |

What each deployment gets:

| Deployment | With autopatch | Without it |
|---|---|---|
| A host updated in place | Patched within the feed interval, no restart by hand | `fast patch` and a restart, no build |
| A container image | Patched within the interval; on container restart, re-applied at boot from the volume cache or a fresh download | New image |
| A `--compile` binary | Shields only | Full rebuild |
| Serverless | Re-applied at cold start from cache or download, within a time budget; shields otherwise | Redeploy |

A patch release must serve output built by the previous patch of the same minor. Compiler and browser-runtime fixes cannot meet that; their advisories say "rebuild" and autopatch skips them.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Config shape | `security.autoPatch: boolean \| { critical?: boolean; high?: boolean; medium?: boolean; low?: boolean; code?: boolean }`. `false` turns everything off. Severities choose which advisories act; `code: true` lets those advisories swap code, otherwise they act as shields only. `true` is every severity with `code: true` (user's shape; `code` key PM, not asked) | Separate `shields` and `patches` keys |
| Default when unset | `{ critical: true }`: critical shields only; code swaps need `code: true` (user, 1a) | Code patches on by default for critical (1b) or critical and high (1c) |
| Where the feed lives | A public GitHub repo `fast-advisories`, served through GitHub Pages: one signed `feed.json`, every change visible in git history. Patch tarballs come from the npm registry; the feed pins their sha512 (user, 2a) | A Fast domain later |
| Signing keys | Now: one Ed25519 key, held in the user's password manager, signing on the user's machine only (user, 3B, "for now"). After launch: 2 of 3 hardware keys. Verification is built for a key set with a threshold from day one (threshold 1 now), so the move is a key-set change, delivered to running apps by autopatch itself, followed by a signed revocation of the single key (PM, not asked) | 2 of 3 hardware keys now (3a) |
| Risk accepted with 3B | Until the move, anyone holding that one key can push code to every app with `code: true`. Mitigations: the default does not swap code; patch tarballs must also match npm's published integrity; the feed is append-only in public git, so a forged entry is visible; `FAST_ADVISORY_FEED=off` stops it at once | |
| What a shield may do | Reject (400 or 403, generic body) or strip a header. Matchers: method, glob path (no regular expressions, so a feed cannot ship a ReDoS), header present, equal or prefix, query key present, content type, body size (PM, not asked) | An expression language |
| Version scoping | Every advisory names the affected `@fast/*` range and the fixed version; nothing acts outside the range; shields retire when the app runs the fixed version (PM, not asked) | |
| How a swap runs | A new process loads `@fast/*` from `.fast/patches/<version>/` (or `FAST_PATCH_DIR`, or a temp dir on a read-only filesystem), shares the port, must pass `/__fast/health` and render three routes from the manifest; then the old process drains and exits. A failure keeps the old process, marks the version bad and logs once. Never in `fast dev` (PM, not asked) | Restarting in place (downtime) |
| Boot re-apply | At start, a cached verified patch is applied before serving; a missing one is downloaded within 5 s, else the app serves unpatched with shields on and keeps trying (PM, not asked) | Blocking boot until patched |
| Fetch and privacy | On start and every 6 hours; never blocks a request. A plain GET of a static file: nothing about the app is sent. `FAST_ADVISORY_FEED` names a mirror file or URL for air-gapped hosts, or `off` (PM, not asked) | Server-side version matching |
| Drift | Production running a patched version differs from the repo's lockfile. `/__fast/health` reports `patchedFrom`; `fast dev` and Studio warn; `fast patch` writes the lockfile so the next deploy carries it (PM, not asked) | |
| Hardening from the plan's security review (2026-11-16) | Revocation is sticky: a key seen revoked stays revoked locally, and revocations also ship in code, so a feed can never un-revoke. A feed's sequence may jump at most 1000 past the last accepted one, so a stolen key cannot ratchet apps past the recovery feed. Feeds carry a signed issue time and expiry; a stale last-good feed keeps its shields but never starts a new code swap. A missing cache starts from a sequence floor pinned in code, not 0. Every version string is strict semver. A cached patch is re-verified against the signed feed at every boot. A swap only moves to a newer patch of the same major.minor. Patch packages are unpacked directly: no installer, no install scripts, no new dependencies; unpacking refuses `..`, absolute paths and links. Shields match the same decoded path the router uses (PM, not asked) | |
| Third-party packages | Not patched: we cannot vouch for code we do not sign. Shields may cover request-shaped exploits in packages Fast ships (auth, session) | |

## Functional requirements

**FR1 Fast is not baked into the build.** `fast build` leaves `@fast/*` external in the server bundle (except `--compile`). A test proves a patch-level change to `@fast/core` request handling reaches a built app with no rebuild. Startup time change is measured and reported.

**FR2 The feed is trusted only when signed.** Verification takes a pinned key set and threshold. A tampered, unsigned, under-threshold, expired, revoked-key or replayed (older sequence number) feed is rejected and the last good feed stays in force. Fetch failure never blocks startup or a request. Read-only filesystems and `FAST_ADVISORY_FEED` work. A `fast-advisories` signing script signs on the user's machine only.

**FR3 Autopatch.** With `code: true` for the advisory's severity: download the fixed patch release, check the feed's sha512 and npm's integrity, swap as in Decisions, roll back on failure, re-apply at boot, report state in `/__fast/health`, the log, `fast patch --status` and Studio's Inspect. A test runs a built fixture through a swap under load with zero failed requests, a failed health check with rollback, and a container-style restart with re-apply.

**FR4 Shields.** Verified rules, filtered by installed version and config, run before routing and any app middleware, in `fast start` and `fast dev`. A blocked request gets the generic error with the request id; one log line per shield, then a count. No measurable change to `bench server` with zero rules; under 1 microsecond per request with 20.

**FR5 `fast patch`, off switch and going live.** `fast patch` lists advisories for the installed versions, updates `@fast/*` to the lowest fixed patch release (never minor or major), refuses on a dirty lockfile, has `--status` and `--dry-run`. `security.autoPatch: false` and `FAST_ADVISORY_FEED=off` each stop every fetch, swap and rule; unknown keys are a config error. Going live: the `fast-advisories` repo and Pages site, the production public key pinned, the release runbook updated so every security fix ships as a patch release with an advisory.

## Not covered

- App code, and npm packages Fast does not ship.
- Browser-side and compiler fixes: code already in users' browsers, or compiled into the build, needs a rebuild.
- Teams whose change control forbids unreviewed production changes: `autoPatch: false`, and `fast patch` in their pipeline.

## Testing

- CLI: fixture build with a swapped `@fast/core` (FR1); swap under load, rollback, boot re-apply against a local feed and a local registry (FR3); `fast patch` (FR5).
- Core: feed verification with test keys: valid, tampered, unsigned, under threshold, revoked, expired, replayed; shield matchers; version scoping; config validation.
- e2e-prod: a fixture feed with one critical shield blocks the exploit-shaped request and serves the normal one; a code advisory with `code: true` is applied with no failed requests.
- Bench: `bench server --quick` with 0 and 20 rules; startup time with Fast external.

## Migration

- Docs: `docs/security/patches.mdx` (how autopatch works, config, the deployment table, the feed mirror, the key-holding model and its risk, what is not covered) and the `security` config reference.
- Deploy kit (PRD-130): keeps `node_modules` (already does) and a writable `/app/.fast/patches` volume so boot re-apply hits the cache.
- After launch: generate three hardware keys, ship the key set with threshold 2 as a patch release, then sign the single key's revocation.
