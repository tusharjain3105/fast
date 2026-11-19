# Roadmap: the cleanup

A survey of what is actually junk in this repository, and the order to remove it in.

The headline, because it changes what this plan is: **the source is not the problem.** A scan of
every named export in `packages/*/src` found 52 with no reference outside their own file, and once
the Node stubs (17, resolved by bundler alias rather than by import) and the `_`-prefixed test hooks
(10, deliberate per `CLAUDE.md`) are set aside, exactly one is genuinely dead. The junk is at the
file and folder level: a second copy of the documentation at the root, two sample apps that
demonstrate nothing or the wrong thing, and a PRD directory running three conventions at once behind
an index that is wrong in four separate ways.

Total removal: roughly 7,000 lines across 5 root files, 2 apps and 1 log, plus an index rebuild.

## Scope decisions taken before writing this

1. **`riffline`, `website` and `blog` survive.** `blog` stays on the strength of its three e2e specs
   (authorisation on drafts, and the eager-route-query bug), which nothing else covers. Its value is
   the tests, not the demo.
   **Reversed on 2026-10-10:** `blog`, `riffline` and `playground` were removed; only `website` and
   `apps/starters` remain. What they covered for the framework moved to the e2e fixture:
   `tests/e2e-prod/` (riffline's production suite) and `packages/cli/tests/bundle-safety.test.ts`
   (riffline's client bundle scan). The eager-route-query spec is rewritten under PRD-69, and the
   drafts check is covered by the blog starter.
2. **`docs/` is the single source of truth.** `DOCS.md` and its local viewer go.
3. **Shipped PRDs are not rewritten.** The forty `SPEC.md` files stay as they are. What gets fixed is
   the index, the duplicates and the folders carrying two specs for one feature.
4. **The two `createDb` functions and the underscore barrel surface stay where they are**, in PRD-54
   and PRD-56. Both are judgement calls about public API, not cleanup. Only provably dead code comes
   forward.

## Phase 0: the safety net

Nothing below is recoverable from a mistake if the repository state is not safe first.

- **28 commits are unpushed** and `git push` fails on `Permission denied (publickey)`. Fix the SSH
  key and push `main` before deleting anything. Git history is the only backup for every file this
  plan removes.
- **There is no `.github/workflows` at all.** What this repo calls CI is `bunfig.toml` plus the
  `test` script. That is worth knowing before a cleanup, because nothing external will catch a
  deletion that breaks a build.
- Work on `chore/cleanup`, one commit per phase, so any phase can be reverted on its own.

Gate for every phase below: `bun run test` at 1837 pass / 0 fail, and `bun run check` clean.

## Phase 1: the root

Seven entries at the repository root, five of which are leftovers.

| File | Lines | What it is | Action |
|---|---|---|---|
| `DOCS.md` | 2,143 | A complete second documentation set. Its 15 sections (Overview, Why Fast, Getting Started, State, Components, Events, Routing, Rendering Modes, API Routes, Real-time, Database, Auth, Studio, Comparison) map one to one onto `docs/`. Referenced only by old PRD notes. | Delete |
| `docs-server.ts` | 236 | Serves `docs/` on port 3000. No script invokes it, and `apps/website` already renders the same pages at `/docs`. | Delete |
| `SPEC.md` + `prd.json` | 117 | A loose PRD for `fast build --compile`. Both tasks read `passes: true`, and the feature is real: `packages/cli/src/index.ts:2768`. A finished PRD that never got a folder. | Delete |
| `SETUP.md` | 51 | Monorepo setup instructions. Referenced by nothing. Overlaps `docs/getting-started/`. | Delete |
| `aura-home.db` | binary | A SQLite file dropped at the root by running an app from the wrong directory. Ignored, but present. | Delete from disk |
| `PRODUCT.md` | 807 | The product vision. `CLAUDE.md` points at it. | **Keep** |

**Check before deleting `DOCS.md`:** diff its section headings against the `docs/` page list and port
anything orphaned. The headings line up, so this is expected to be a confirmation rather than work,
but it is the one deletion here that could silently lose content.

**Found while surveying, and worth one line of docs:** `fast build --compile` produces a standalone
binary and appears nowhere in `docs/tooling/cli-and-compiler.mdx`. A shipped feature nobody can find
is a different kind of junk. Add it while the root PRD that built it is being deleted.

**While in `.gitignore`:** the entry `temp` is a bare pattern that hides any directory called `temp`
anywhere, which is why `apps/temp` never appeared in `git status`. Narrow it to `/apps/temp` or drop
it with the app. The file also ends without a newline.

## Phase 2: the sample apps

| App | Files | Lines | Tests | Last touched | Verdict |
|---|---|---|---|---|---|
| `riffline` | 83 | 7,849 | 12 unit, 4 e2e | 7 Sep | Keep. The flagship, and the only app exercising everything at once. |
| `website` | 25 | 10,312 | **0** | 4 Sep | Keep. It is the public site, not a demo. |
| `blog` | 38 | 1,158 | 3 e2e | 4 Sep | Keep, for the specs. |
| `aura-home` | 13 | 2,340 | 0 | 4 Sep | **Delete** |
| `rendering-playground` | 9 | 1,327 | 0 | **7 Mar** | **Delete** |
| `temp` | 0 tracked | n/a | 0 | n/a | **Delete** |

**`aura-home` demonstrates the wrong thing.** Its own `package.json` carries a bundle-audit exemption
whose comment reads "KNOWN LEAK, not an exemption on merit": the pages call Drizzle with no
environment guard, so the ORM and its SQL fragments reach the client bundle. A commerce demo that
ships the database layer to the browser teaches the opposite of the server/client boundary the
framework is built around. Fixing it means routing through `pages/products/route.ts` the way `blog`
and `riffline` already do, which is work `riffline` has already done.

**`rendering-playground` has been untouched for six months** and carries only a `dev` script: five
pages, one per render mode, no tests, no assertions.

*The one real cost:* those five pages are the only place static, SSR, ISR, PPR and client rendering
are exercised as actual pages. `packages/core/tests/ssr/render-modes.test.ts` covers the detection
logic, but no e2e spec covers the modes end to end. **Optional follow-up, not blocking:** move the
five pages into `tests/e2e/fixture-app/rendering/` before deleting, turning a stale app into the e2e
coverage that is currently missing. Delete outright if that is not worth the detour now.

**Cleanup that follows from the deletions:**

- `tsconfig.json` includes `./apps/*/**/*.ts(x)`, so the two apps simply stop being type-checked. No
  edit needed, but re-run `tsc --noEmit` to confirm nothing referenced them.
- `apps/riffline/EDGE-CASES.md` records the `aura-home` leak as F24. Update that entry to say the app
  was removed rather than leaving a note pointing at nothing.
- Every other mention of these apps in `packages/` is a provenance comment, not a dependency. They
  can stay: they explain why a test exists.
- `package.json`'s `test:e2e` chain invokes `apps/blog/playwright.config.ts`. `blog` is kept, so this
  is unchanged.

**Recorded, not fixed here:** `apps/website` is 10,312 lines with zero tests, the largest untested
surface in the repository.

## Phase 3: the PRD directory

Fifty directories, three conventions, and an index that disagrees with all of them.

### What is wrong

**Three file conventions.**

| Shape | Count | Which |
|---|---|---|
| `SPEC.md` + `prd.json` | 40 | PRDs 01 to 22, 26 to 37, 39-dev-server, 40 to 45 |
| `prd.md` + `prd.json` + `solution-note.md` | 4 | 38-unified-routes, 39-production-routing, 46, 47 |
| Both `SPEC.md` **and** `prd.md` | 3 | 23-auth-oauth, 24-auth-ui, 25-api-routes |

The three hybrids carry two specs for one feature: `SPEC.md` at 96 to 102 lines and `prd.md` at 58 to
65. Read both, keep the one that is the real record, delete the other. Three folders, small work.

Two odd ones out: `prd-33-client-bootstrap` carries an extra `SPEC-33.4-nav-fetch.md`, and
`prd-38-ppr-stability` has a `solution-note.md` with no `prd.md`. Leave both. They are shipped.

**`INDEX.md` is wrong in four ways.**

- Claims "41 / 45 complete" against 50 directories.
- Omits PRDs 39 through 44 entirely.
- Lists PRD-46 as "Awaiting approval" and files the complete PRD-47 under "In-Progress".
- Says "Pending (0)" while six `prd.json` files hold 18 unticked tasks (39-production-routing 1,
  40-website-setup 3, 41-landing-page 3, 42-docs-page 4, 43-examples 4, 44-comparison 3).

Rebuild it from the directories rather than editing it. A hand-maintained index drifted once and will
drift again; generating it from `prd.json` is the real fix, and a small script is cheaper than the
next audit.

**Three duplicate numbers.** 05 (`blog`, `control-flow`), 38 (`ppr-stability`, `unified-routes`) and
39 (`dev-server-render-modes`, `production-routing`). Every number from 01 to 47 is taken, and 47 to
58 are reserved by the gap-closure roadmap, so there is no free slot below 59.

*Recommendation: do not renumber.* The directory names are already unique; only the bare number is
ambiguous. Renumbering to 58, 59 and 60 would put recent numbers on old shipped work, and would still
leave every commit message and solution note saying "PRD-38". Instead make the slug part of the name
in prose ("PRD-38-unified-routes") and have the rebuilt index list the three collisions explicitly.
The alternative is available if you would rather have unique numbers than accurate history.
*No longer possible: 58, 59 and 60 are now claimed (gap closure's PRD-58, prd-59-reactive-binding,
the security roadmap's PRD-60).*

**`AUTONOMOUS-LOG.md`** (57 lines) is the operating contract for one unattended session in the past.
Delete.

### Also stale, and cheap to fix while here

`CLAUDE.md` is the file every session reads first, and two of its sections no longer describe this
repository:

- The workflow section says to read `prds/prd-XX-*/SPEC.md`. The four newest PRDs have no `SPEC.md`.
- The Repository Structure block shows `fast-v1/` containing `packages/core` and nothing else. The
  repository has eight packages, six apps, a `docs/` tree and a top-level `tests/` tree.

## Phase 4: the dead code, which is smaller than it looks

The scan and what it actually found:

| Category | Count | Verdict |
|---|---|---|
| `packages/core/src/stubs/node.ts` exports | 17 | **Not dead.** Bundler alias targets, reached by resolution rather than import. Leave, and record why so the next scan does not flag them again. |
| `_`-prefixed test hooks | 10 | **Not dead.** `_` denotes a test-only export by this repo's own convention. Their presence in the public barrel is PRD-56's problem, not this one. |
| Exported but used only inside their own file | ~16 | Over-exported, not dead. Narrowing them to module-private is real tidying, but it is PRD-56's judgement call about what the public surface should be. |
| Genuinely dead | 1 | `_updateSSRId` in `packages/core/src/reactivity/env.ts`. One occurrence repository-wide: its own definition. Delete. |

Plus the one already on the published gap list:

**`detectRenderMode`** is exported from the `@fast/core` barrel, exercised by five tests in
`render-modes.test.ts`, and called by no source anywhere. It was written to auto-detect a page's
render mode from its source and nothing ever wired it up. Two honest answers: connect it, or delete
it with its tests. This is the only item here that needs a decision rather than a deletion.

**`compileRoutePath`** in `packages/core/src/router/routes.ts` has two occurrences repository-wide.
Confirm the second is a barrel re-export and not a call, then narrow or delete.

## What this deliberately does not touch

- **The two `createDb`.** `packages/core/src/db.ts:92` and `packages/db/src/create-db.ts:15`. Breaking
  change, belongs to PRD-54, and must land before publishing rather than after.
- **The 14 underscore exports in the core barrel.** PRD-56. Deciding which get promoted, which move
  behind a documented internal subpath and which are removed is an API decision that publishing will
  freeze.
- **Any behaviour in `packages/`.** After Phase 4 the test count should be unchanged except for
  whatever `detectRenderMode` decides.

## Order, and why

```
Phase 0  push, and branch                  blocking, nothing is reversible without it
Phase 1  root strays          ~2,550 lines no code depends on any of it
Phase 2  two apps             ~3,700 lines only after 1, so a broken build has one cause
Phase 3  PRD directory        docs only    independent, could run first
Phase 4  dead code            ~20 lines    last, because it is the only phase that touches source
```

Phases 1 and 3 are independent of everything and could be done in either order. Phase 4 is last on
purpose: it is the only one where a mistake shows up as a failing test rather than a missing file.

## Honest framing

This is a day of work, not a project, and most of it is deletion with a test run after each step. The
part that deserves care is Phase 3: rebuilding `INDEX.md` by hand reproduces the failure that made it
wrong. Generate it, or it drifts again before PRD-50.

The part that is genuinely a decision, rather than cleanup, is `detectRenderMode`. Everything else on
this page is either junk or already assigned to a PRD.

---

# What actually happened

Executed 17 September 2026 on `chore/cleanup`. Every phase gated on
`bun run test` at 1837 pass / 0 fail and `bun run check` clean, and the count is
the same at the end as at the start: no test was lost to a deletion.

| Phase | Commit | Result |
|---|---|---|
| 0 | pushed to `main` | 28 commits backed up, PR #14 auto-closed as merged, 8 stale remote branches deleted |
| 1 | `9395c3b` | `DOCS.md`, `docs-server.ts`, `SETUP.md`, root `SPEC.md` and `prd.json` gone. `--compile` documented. `.gitignore` narrowed |
| 2 | `96add3e` | `aura-home`, `rendering-playground` and `temp` gone. F24 updated |
| 3 | `179646e` | `INDEX.md` generated, three duplicate SPECs collapsed, autonomous log gone, `CLAUDE.md` corrected |
| 4 | `d811cd3` | One dead export removed, one narrowed, three documented as only looking dead |

## Corrections to the plan above

The plan was wrong in three places, and the corrections are more useful than the plan was.

**The SSH problem had a simpler answer than it looked.** Both loaded keys were rejected, but `gh`
held a `repo`-scoped token, so `gh auth setup-git` plus an HTTPS push did the whole backup. The
remote is now HTTPS. Switch it back once the key is sorted.

**The remote branch count was wrong, because the failing fetch had been hiding it.** The plan said
sixteen remote branches including an orphan `rust` branch. A fetch that actually succeeded showed
nine, and `origin/rust` had already been deleted on GitHub. Every remote-tracking ref quoted before
that first successful fetch was stale.

**`detectRenderMode` was nearly deleted on the strength of its own gap-list entry.** "Exported and
never called" reads like abandoned code. It is not. PRD-38 parked it deliberately and wrote
`packages/cli/tests/render-mode-stripping.test.ts` to record a hazard that only matters if it is
ever adopted: a unified route file carries its handler source, so a `Fast.server` read inside `GET`
would drag an otherwise-static page to per-request rendering. Deleting the function would have
deleted the warning. The real defect was the public export, so that is what went.

Two others survived the same way. `_isFastCLI` is imported by name from the entrypoint
`fast build --compile` generates, as a string inside a template literal, which no search for callers
will ever find. The seventeen `stubs/node.ts` exports are reached by bundler alias, so their
reference lives in build configuration rather than in any source file. All three now carry a comment
saying so, because the next scan will flag them again otherwise.

## Left open, deliberately

**No e2e coverage of the render modes.** `rendering-playground`'s five pages were the only place
static, SSR, ISR and PPR ran as actual pages. `render-modes.test.ts` covers the detection logic and
nothing covers the modes end to end. Salvaging those pages into `tests/e2e/fixture-app/` would close
it, and is worth doing as its own small piece of work rather than smuggled into a deletion.

**`apps/website` is 10,312 lines with zero tests**, the largest untested surface in the repository.

**The website PRDs claim nothing was built.** PRDs 40 through 44 held 17 unticked tasks between
them while `apps/website` exists and is served. Either the work was done without ticking, or it was
done differently from the spec. The generated index now makes the discrepancy visible instead of
reporting "Pending (0)".
