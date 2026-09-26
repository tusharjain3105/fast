# PRD-61 solution note: local releases, update warnings and scaffold sync

## What shipped

- **`bun run release <patch|minor|major> [--dry-run]`** (`scripts/release.ts`, logic in
  `packages/cli/src/releases.ts`). Refuses a dirty tree or a branch other than
  `main`, bumps every `packages/*` to one version, prepends `CHANGELOG.md` with the
  commit subjects since the last `v*` tag, refreshes `bun.lock`, commits
  `chore(release): vX.Y.Z` through the normal pre-commit gate, tags, then packs every
  package into `$FAST_HOME/releases/X.Y.Z/` with `release.json`, and updates
  `releases/latest.json`. A rejected commit resets the tree to where it started. It
  never pushes, and reminds you when the create-fast templates need a sync.
- **Update notice.** `fast dev`, `fast build` and `fast start` compare the CLI's own
  version with `latest.json` and print
  `Fast vX is available (you have vY). Run "fast upgrade" to update.` Two local file
  reads, no network. Every other command stays quiet. `fast --version` added.
- **`fast upgrade`** (`packages/cli/src/upgrade.ts`). Rewrites `@fast/*` tarball
  dependencies to the newest release and runs `bun install`. Leaves `workspace:*`
  apps alone, and says how to make a release when there is none.
- **create-fast.** Inside the monorepo it keeps `workspace:*`; anywhere else it pins
  the release matching its own version, and refuses before creating anything when
  that release is missing. It warns when a newer release exists (with the exact
  command to replace itself) and when `templates/.synced-version` is older than its
  version.
- **`/sync-create-fast` skill** (`.claude/skills/sync-create-fast/SKILL.md`) and
  **`bun run verify:scaffold`** (`scripts/verify-scaffold.ts`): four option
  combinations, each scaffolded, installed, type-checked, linted, migrated, seeded,
  and driven in Chromium under `fast dev` and `fast build` + `fast start`, both in
  the repo and outside it from freshly packed tarballs. 184 checks.
- Docs: installation (the release flow replaces `bun create fast`, which fetches an
  unrelated npm package, and `bun add @fast/core`, which 404s) and the CLI reference.

## What was decided

- **Local only.** Source of truth is `$FAST_HOME/releases` (default `~/.fast`), per
  the user. No registry, no daily cache, no CI opt out: nothing to wait on.
- **Lockstep versions.** One version for every package, taken from the highest
  current one, so "outdated" has a single meaning.
- **create-fast pins its own version**, not the newest, so its templates and the
  framework they target always match; the stale notice tells you to update it.
- **Template lag is expected after every release** until the skill runs. The test
  only forbids `.synced-version` being ahead of the package version, because the
  release commit itself runs the suite.

## What running it found

Running the packed packages outside the repo found problems the monorepo hid:

1. The CLI found `@fast/core` by walking up to a lockfile and assuming
   `packages/core` beside it. Outside the repo the walk stopped at the app's own
   `bun.lock` and `fast dev` crashed watching a missing directory. Siblings now
   resolve from the CLI's own location; `packages/*` and `node_modules/@fast/*`
   share a shape.
2. `deriveUser`/`deriveLocale` typed their argument with `elysia`, a devDependency,
   and `@fast/core/server` re-exports them, so any app importing that barrel failed
   type-check. They now take a structural type.
3. The template tsconfig relied on `@types/*` loading automatically, which stopped in
   TypeScript 6. The template now names `"types": ["bun"]` and depends on
   `@types/bun`. Inside the repo, TS 5.9 and the root's types masked it.
4. Tarballs shipped their `tests/`; every package now has a `files` list.

Running the whole flow in a clone found three more:

5. A release commit rejected by the gate left every `package.json` bumped; it now
   rolls back.
6. `git commit -a` runs the hook with `GIT_INDEX_FILE` pointing at a temporary
   index, and the release tests drive git in throwaway repos, so their `git add`
   wrote into the outer commit. All release git calls now drop the variables that
   locate a repository. Plain `git commit` was never affected.
7. `bun add -g` over an existing `file:` global install keeps the old copy, so the
   stale notice prints `bun remove -g create-fast && bun add -g file:...`.

Two clone failures were artifacts of the simulation, not bugs: `/tmp` being a
symlink to `/private/tmp` broke TypeScript's type lookup, and a clone directory
named `.fastsim-tmp` tripped a riffline test that skips paths containing `.fast`.

Not covered: the legacy `fast create` command inside `@fast/cli` still writes its
own `workspace:*` template.
