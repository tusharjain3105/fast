# PRD - PRD-62: Starters (tutorial and templates in create-fast)

**Type:** feature
**Services:** `create-fast`, repo tooling, `apps/starters/*`
**Approved:** 2026-10-10 (design, in chat)

## Overview

Fast has no users yet and nobody knows how it works. `bun create fast` only
produces a blank app with optional overlays (Tailwind, a todos page, a protected
`/admin`). There is no way to learn the framework hands-on and no way to start
from something close to a real app.

This PRD adds **starters**: complete apps that create-fast copies instead of
assembling overlays. A starter is either the guided **tutorial** or a
**template** (blog, SaaS dashboard, realtime chat, landing + docs). This PRD
builds the pipeline and the CLI flow and ships one template, **blog**, to prove
it end to end. The tutorial and the remaining templates are their own PRDs
(see Roadmap).

## Background

- create-fast builds every project from `templates/base` plus overlay dirs. The
  overlay matrix already needs a plain and a Tailwind variant per feature; it
  does not scale to whole apps.
- `scripts/release.ts` already packs every `packages/*` into
  `$FAST_HOME/releases/X.Y.Z/`, so tarballs for `@fast/session`, `@fast/auth`,
  `@fast/cache` and `@fast/db` exist. create-fast only pins core, cli and
  compiler, so a scaffold outside the repo cannot use the others.
- A packed `@fast/*` package that depends on another `@fast/*` package declares
  that dependency by version, which an install sends to the registry, where
  nothing is published.
- `apps/blog` and `apps/riffline` are dogfood apps, not teaching material, but
  `apps/blog` is close to the blog template.

## Decisions

| Question | Decision |
|---|---|
| Tutorial shape | Guided lessons: one route per feature, live demo + source + "try this" edits (PRD-64) |
| First templates | Blog, SaaS dashboard, realtime chat, landing + docs |
| CLI flow | Two steps: how to start, then which template |
| Where starters live | `apps/starters/<name>/`, workspace members, copied into create-fast at release |
| Packages | Starters use real `@fast/session`, `@fast/auth`, `@fast/cache`, `@fast/db` |
| Styling | Always Tailwind, one shared `_ui` kit copied into each starter |
| Blank app | Unchanged: today's overlay flow and prompts |

## Functional requirements

**FR1 Starter layout.** Each starter is a directory `apps/starters/<name>/` that
runs in the repo like any app (`bun run dev`, its own Playwright e2e). Root
`workspaces` gains `apps/starters/*`. Each starter has a `starter.json`:

```json
{
  "name": "blog",
  "title": "Blog",
  "description": "Posts, drafts, comments and likes, with sign-in.",
  "kind": "template",
  "nextSteps": ["bun run db:migrate", "bun run db:seed"]
}
```

`kind` is `"tutorial"` or `"template"`. At most one starter has kind
`tutorial`; until the tutorial PRD ships it, the "Learn Fast" choice is hidden and
`--tutorial` exits 1 saying the tutorial is not available yet. A starter is self-contained: its `_ui` kit is a copy, never an
import from another starter.

**FR2 Starter source resolution.** create-fast reads starters from
`<monorepo>/apps/starters/` when it runs from the checkout, and from its own
`starters/` directory when it runs from a packed release. Both paths list the
same starters with the same `starter.json` data.

**FR3 Bundling at release.** `bun run release` copies every starter into
`packages/create-fast/starters/<name>/` before packing create-fast, excluding
`node_modules`, `e2e`, `e2e-prod`, `test-results`, `playwright*.config.ts`,
`*.db`, `*.db-*` and `.env`. `packages/create-fast/starters/` is gitignored:
the checkout never holds a second copy.

**FR4 CLI flow.** After the project name:

```
? How do you want to start?
  > Learn Fast (guided tutorial)
    Start from a template
    Blank app (pick features)
```

- "Start from a template" asks which template, listing each `title` and
  `description`.
- "Blank app" runs today's prompts and overlays, byte-for-byte unchanged.
- Tutorial and templates skip the Tailwind, database and admin prompts; they
  still ask git and install.
- Flags: `--tutorial`, `--template <name>`. An unknown name exits 1 and prints
  the valid names. `--tutorial` with `--template`, or either with `--tailwind`,
  `--db` or `--auth`, exits 1 with a message naming the conflict.
- Any of `--tailwind`, `--db`, `--auth` or their `--no-` forms implies Blank and
  skips the how-to-start prompt, so existing scripts and tests behave as today.
- `--yes` with no starter flag keeps today's behaviour (blank app, defaults).
- The summary line and next steps come from `starter.json`, followed by
  `bun run dev`.

**FR5 Dependency pinning.** Scaffolding a starter rewrites every `@fast/*`
dependency it declares: `workspace:*` in the repo, the release tarball outside
it. Outside the repo, create-fast also writes an `overrides` entry pinning every
`@fast/*` package to its tarball, so a `@fast/*` package that depends on another
resolves locally instead of from the registry. The blank flow gains the same
`overrides` entry.

**FR6 Blog template.** `apps/starters/blog`, derived from `apps/blog`: articles,
drafts, comments, likes, sign-in through `@fast/session`, SQLite, Tailwind with
the shared `_ui` kit, a README that names what each part demonstrates, and seed
data. `apps/blog` stays as it is.

## Non-functional requirements

- **NFR1 Verified end to end.** `bun run verify:scaffold` covers every starter
  in both modes (repo and release): scaffold, install, type-check, lint, run
  `nextSteps`, then drive the home page in a browser under `fast dev` and under
  `fast build` + `fast start`. `--only <name>` selects one starter.
- **NFR2 Sync.** The `/sync-create-fast` skill updates and verifies starters
  alongside the overlay templates. The release's "templates carried forward"
  check is unchanged: it already watches the framework sources a starter teaches
  from.

## Testing

- `packages/create-fast/tests/scaffold.test.ts`: flag parsing and conflicts,
  the two-step prompt via stdin, starter listing from both sources, copy
  exclusions, `package.json` rewrite including `overrides`, blank flow
  unchanged.
- Release tests: starters are bundled into the packed create-fast with the
  exclusions applied.
- `apps/starters/blog/e2e`: the template's own flows (sign in, write a draft,
  publish, comment, like).
- `verify:scaffold` as in NFR1.

## Out of scope

- The tutorial content (PRD-64) and the SaaS, chat and landing + docs templates
  (PRD-65 to 67).
- Publishing to npm or fetching templates from a remote registry.
- Third-party or community templates.

## Risks (checked 2026-10-10)

- **`overrides` and tarball deps.** Proven with packed `@fast/session` and
  `@fast/db`: without `overrides` the install fails with
  `@fast/db@1.1.1 failed to resolve` (registry 404); with an `overrides` entry
  pointing at the `file:` tarball it installs.
- **Packing a gitignored dir.** `bun pm pack` includes a directory listed in
  `files` even when `.gitignore` excludes it, so FR3's gitignored bundle ships.

## Roadmap

| PRD | Scope |
|---|---|
| 62 | This: pipeline, CLI flow, release packaging, blog template |
| 63 | (taken: dev CSS flash fix) |
| 64 | Tutorial: guided lessons covering every documented feature |
| 65 | SaaS dashboard template |
| 66 | Realtime chat template |
| 67 | Landing + docs template |
