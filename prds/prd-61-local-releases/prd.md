# PRD - PRD-61: Local releases, update warnings and scaffold sync

**Type:** feature
**Services:** `@fast/cli`, `create-fast`, repo tooling
**Approved:** 2026-09-26

## Overview

Nothing tells you when an app is running an old Fast, because nothing can be old:
every package is `0.0.1`, nothing is tagged, nothing is published, and every app
lives in the monorepo on `workspace:*`. The scaffolder drifts behind the framework
the same way, and the only check is someone asking.

This PRD adds a local release channel with no registry: a release script bumps
every package together, tags it, and packs tarballs into `~/.fast/releases`. Apps
outside the monorepo install from those tarballs, so they can fall behind, and
the CLI says so the way Bun does. `fast upgrade` moves an app forward. A repo
skill keeps the `create-fast` templates in step with the framework, and
`create-fast` warns when they are not.

## Background

- `@fast/cli` found its sibling packages by walking up to a lockfile and assuming
  `packages/core` sat beside it. Installed from a tarball, that walk stops at the
  app's own `bun.lock` and the dev server crashes watching a directory that does
  not exist. Resolving siblings from the CLI's own location works in both layouts,
  because `packages/{core,cli,compiler}` and `node_modules/@fast/{core,cli,compiler}`
  have the same shape.
- `create-fast` hardcodes `workspace:*`, so a project created outside the repo
  cannot install.

## Functional requirements

**FR1 Portable install.** `@fast/core`, `@fast/cli` and `@fast/compiler` packed with
`bun pm pack` install into a directory outside the monorepo and run `fast dev`,
`fast build` and `fast start`. Packed tarballs do not carry `tests/`.

**FR2 Release script.** `bun run release <patch|minor|major> [--dry-run]`:
- refuses unless the tree is clean and the branch is `main`;
- bumps every `packages/*/package.json` to one new version;
- prepends a `CHANGELOG.md` section listing commit subjects since the last `v*` tag;
- commits `chore(release): vX.Y.Z` and tags `vX.Y.Z` (never pushes);
- packs every package into `$FAST_HOME/releases/X.Y.Z/` and writes
  `$FAST_HOME/releases/latest.json` with the version and tarball paths.
`FAST_HOME` defaults to `~/.fast`. `--dry-run` prints the plan and writes nothing.

**FR3 Update warning.** After `fast dev`, `fast build` or `fast start` begins, the CLI
compares its own version with `latest.json`. When a newer release exists it prints
`Fast vX.Y.Z is available (you have vA.B.C). Run "fast upgrade" to update.` The
check reads two local files, so it never touches the network and never blocks.
No `latest.json`, an unreadable one, or an equal or older version prints nothing.
Other commands never warn. `fast --version` prints the version.

**FR4 `fast upgrade`.** In an app installed from tarballs, rewrites each `@fast/*`
dependency to the newest release's tarball and runs `bun install`. In an app on
`workspace:*` it explains that the app already runs the checkout and changes
nothing. With no release available it says how to make one.

**FR5 create-fast release mode and warnings.**
- Inside the monorepo it keeps `workspace:*`. Outside it pins `@fast/*` to the
  tarballs of its own version's release, and refuses with a clear message if that
  release does not exist.
- It warns when a newer release exists than its own version (stale scaffolder).
- `templates/.synced-version` records the framework version the templates were
  last synced for. When the current version is newer, it warns that the templates
  may lag and points at the `/sync-create-fast` skill.

**FR6 Sync skill and verification script.** `.claude/skills/sync-create-fast/SKILL.md`
walks through auditing framework changes since the synced version, updating the
templates, verifying, and bumping `.synced-version`. `scripts/verify-scaffold.ts`
does the verification deterministically: scaffold each option combination, install,
migrate and seed, type-check, lint, build, and drive the app in a browser in dev and
production, both inside the monorepo and outside it from release tarballs.

## Non functional requirements

- The warning adds no measurable startup time: two small synchronous file reads.
- Nothing is published or pushed. Tags and commits stay local until the user pushes.

## Out of scope

- Publishing to npm, and choosing names for it (`create-fast` is taken there).
- A daily cache, a background network check and a CI opt out: the check is local.
- The legacy `fast create` command inside `@fast/cli`, which writes its own
  `workspace:*` template.

## Testing plan

- Unit: version comparison, `latest.json` reading, warning text, upgrade rewrite,
  release planning in dry run against a temporary `FAST_HOME` and a temporary repo.
- Integration: pack, install outside the repo, run `fast build`; scaffold outside
  the repo from a release.
- End to end: `scripts/verify-scaffold.ts`.

## Success criteria

A release made with the script can be installed by `create-fast` in any directory;
making another release makes that app's `fast dev` print the warning; `fast upgrade`
clears it; and `create-fast` warns until the sync skill has been run.
