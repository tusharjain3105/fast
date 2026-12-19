---
name: sync-create-fast
description: Use when create-fast warns that its templates were last synced for an older Fast version, after a release, or when asked whether create-fast (the scaffolder) is up to date. Audits framework changes since the last sync, updates the templates, verifies every option combination end to end, and bumps templates/.synced-version.
---

# Sync create-fast with the framework

The templates in `packages/create-fast/templates/` show new users how to write
Fast. They drift whenever the framework gains an idiom, deprecates one, or ships
a feature a starter should demonstrate. This skill closes that gap and proves the
result works.

## 1. Find the gap

```bash
cat packages/create-fast/templates/.synced-version          # S: last synced
bun -e 'console.log(require("./packages/create-fast/package.json").version)'  # V: now
base=$(git log -1 --format=%H -- packages/create-fast/templates/.synced-version)
git log --oneline "$base"..HEAD -- packages/core packages/compiler packages/cli docs
git diff --name-only "$base"..HEAD -- 'prds/*/solution-note.md' 'docs/**'
```

Read every solution note and docs page in that list. For each change, decide:

| Kind of change | Template action |
|---|---|
| New idiom replacing an old one (e.g. `bind:value={name}` over `onInput`) | Rewrite the templates to the new idiom |
| API deprecated | Remove every use from the templates (`grep -rn <symbol> packages/create-fast/templates`) |
| New feature a starter should show | Propose it. A new prompt, flag, page or dependency is a product decision: ask the user first, with options |
| Internal change, no user-facing shape | Nothing |

## 2. Change the templates (TDD)

1. Add assertions to `packages/create-fast/tests/scaffold.test.ts` for the new
   shape, and watch them fail: `bun test packages/create-fast`.
2. Edit the templates. Every overlay that renders UI has a plain variant and a
   tailwind one (`db` + `db-tailwind`, `auth` + `auth-tailwind`): change both.
   Nav links come from `navLinks()` in `packages/create-fast/index.ts`, which
   replaces the `{/* fast:nav */}` marker.
3. Starters in `apps/starters/<name>/` teach too. Apply the same idiom changes to
   each, run its own e2e (`bunx playwright test --config apps/starters/<name>/playwright.config.ts`),
   and remember a starter is copied whole: no overlays, one Tailwind version.
4. Re-run until green.

## 3. Verify

```bash
bun test packages/create-fast
bun run verify:scaffold          # every combination, dev + start, in the repo and from release tarballs
bun run check
```

`verify:scaffold` must end with every check passing. It scaffolds, installs,
type-checks, lints, migrates, seeds, and drives each app in a real browser. Use
`--mode repo|release`, `--only <combo>` and `--keep` to narrow a failure.
`verify:scaffold` covers starters too (`--only <starter-name>`).
Release mode runs outside the repo, which is the only place missing dependencies
and type roots show up; do not skip it.

## 4. Finish

```bash
echo "$V" > packages/create-fast/templates/.synced-version
```

Commit on a branch: `feat(create-fast): sync templates with v$V`, body listing
what changed and what was deliberately left out. Report to the user: changes,
skipped items with the reason, and the verify summary line.

## Known limits to design around

These are framework gaps at the time of writing. Check whether each still holds
before working around it again.

- A writable signal passed through a component prop arrives read-only, so
  two-way binding goes on the native element: `<input bind:value={name} className={inputClass} />`.
  The compiler rejects `bind:` on a component.
- The SSR pipeline only awaits module-level `query()` exports, so a component's
  query renders its loading state on the server and fills in after hydration.
- A page hydrates in the browser, so it must not render from `Fast.server`
  (session, cookies): the value flips to the client fallback. Keep server state
  in route handlers, middleware and `rpc()` functions.
- A `.server.ts` file cannot live under `routes/`; server functions go in `server/`.
- TypeScript 6+ defaults `types` to `[]`, so the template tsconfig names `bun`
  explicitly.
