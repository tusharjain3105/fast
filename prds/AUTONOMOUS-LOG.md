# Autonomous Run Log

Unattended session — started while the user is away (~12h). Operating contract,
agreed via interview:

- **Scope:** everything pending + follow-ups.
- **Gates:** self-approve. For each feature: SPEC + `prd.json` + TDD + atomic commit.
- **Risk:** **conservative** — ship the cleanly-testable, additive part; if an item
  needs a risky core refactor that breaks many tests and won't resolve cleanly,
  **revert and defer with a documented note** rather than commit red.
- **Blockers:** assume the most reasonable option, document it, continue. No questions.
- **Process:** `bun check` + full `bun test` must be green before every commit.
  Atomic commits per PRD/task on branch `feat/api-routes-prd-25`. **No pushing**
  (no remote configured).

## Planned order
1. **PRD-32 Hydration** — finish low-risk: tests for landed 32.1–3, implement 32.4
   mismatch detection. Then attempt 32.5 control-flow adoption *conservatively*
   (revert+defer if it churns core).
2. **PRD-34 Dev Server** — implement 34.5 error overlay/source-map; mark 34.1–4 done
   (already landed, e2e-covered).
3. **PRD-33 Client Bootstrap** — entry selection, router init/link interception,
   client navigation, nav-type fetch, global error handling (TDD where unit-testable).
4. **PRD-35 Build Pipeline** — `bun fast build`/`start`, static prerender, server
   bundle, manifest. Integration-heavy → test what's feasible, document gaps.
5. **PRD-36 Framework Integration** — `create-fast` scaffolding + public API export
   audit (unit-testable); full E2E is browser-based (document).
6. **Studio 28–30** — large new surface; conservative scoping, defer parts that need
   browser/interactive runtime.
7. **Follow-ups** — PPR concurrency scoping + lazy nested `<Dynamic>` (core refactor;
   conservative — attempt carefully or defer-document).

## Status log
_(updated as work proceeds; newest at bottom)_

- **PRD-32 (32.1–4) ✅** — added hydration unit tests locking the landed lifecycle
  (event attach, reactive-text reattach, zero DOM churn) + implemented 32.4 mismatch
  detection (structural: warn on missing expected element; text: self-heal + dev warn).
  6 tests. Suite 908 green. (commit 695b3d8)
- **PRD-32.5 control-flow adoption — DEFERRED** (conservative). Needs a new
  bidirectional SSR↔hydration marker scheme touching core control-flow (900+ tests);
  too churny to force unattended. Documented in prd-32 SPEC "Status". Follow-up PRD.
- **PRD-34 Dev Server ✅** — 34.1–4 were already landed (e2e-covered); implemented
  34.5: new `packages/cli/src/error-overlay.ts` (pure, testable) → styled SSR error
  page (message + source-mapped `vscode://` stack links) wired into the dev catch
  block, + client `ERROR_OVERLAY_SCRIPT` (window error/rejection → dismissable overlay)
  injected into the dev shell. 5 tests. Suite 913 green.
  _Note: full inline source maps in dev bundles (Bun.Transpiler) not added — the
  error page linkifies stack frames instead; low-risk future enhancement._
- **PRD-33 Client Bootstrap (33.1-3, 33.5) ✅** — added to `@fast/core/client`:
  `bootstrap()` (hydrate-vs-mount selection), `initRouter()` (same-origin `<a>`
  click interception; popstate + initial href already handled by the url store),
  `navFetch()` (X-Fast-Nav helper), `installErrorHandlers()` (window error/rejection).
  `navigate()` (guard + history) was already landed. 8 tests. Suite 921 green.
  _33.4 nav-fetch full integration (apply partial → swap Outlet → hydrate new
  content) deferred — depends on the Outlet-swap + build chunking; the navFetch
  helper is done + tested._
