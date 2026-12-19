# Sync audit

"Are the PRDs in sync" is answered across four layers. Run all four, even when
asked for a quick check: the slow layers go to parallel subagents, so a full
audit costs a few minutes of wall clock.

| Layer | Question | How |
|---|---|---|
| 1. Docs vs docs | Roadmaps, dependency block, `docs/README.md` Known gaps and `INDEX.md` agree | Script |
| 2. PRD vs code | Each ticked task is real; each open task is not already done; the code matches `prd.md` | One subagent per PRD |
| 3. PRD vs PRD | Open PRDs agree on shared concepts; every Review log comment is folded into every PRD it touches | One subagent |
| 4. Completeness | Spec file, `prd.json` shape, 5-task cap, solution notes | Script |

## Run it

1. `bun run .claude/skills/pm/scripts/audit.ts` covers layers 1 and 4 (it runs
   `bun run prds:check` itself) and lists the open PRDs.
2. In one message, dispatch in parallel:
   - **Layer 2:** one `Explore` subagent per series of open PRDs (PRDs sharing a
     roadmap or owner, e.g. the website 40 to 44), plus PRDs completed on this
     branch (`git log main..HEAD -- prds/`). Aim for at most five agents. Prompt:
     read-only; for every task in `prd.json`, find the tests and code that
     implement it and run those tests; report each task as *done and tested*,
     *done untested*, *not done*, *moved to PRD-NN but still listed*, or
     *contradicts prd.md*, with file paths.
   - **Layer 3:** one `Explore` subagent over all open PRDs and roadmaps. Prompt:
     read-only; list every concept two or more PRDs define (API names, file
     conventions, defaults, which PRD owns a feature); report each pair that
     disagrees, every Review log row whose decision is missing from a PRD that
     mentions the concept, and every PRD number a roadmap uses for something
     other than the folder with that number.
3. Read every report. Spot-check one claim per report against the code.

## Report

```
OUT OF SYNC: 3 issues (or IN SYNC: all four layers clean)

1. Docs vs docs: clean
2. PRD vs code: PRD-69 tasks 2-4 moved to PRD-74 task 4 but are still listed
3. PRD vs PRD: PRD-70 says the typed route map is pending, PRD-74 says approved
4. Completeness: clean (5 shipped PRDs predate the shape rules)

Fixes:
(a) Fix 2 and 3 in prds/ now (recommended)
(b) Fix 2 only, ask about 3
```

Count one issue per numbered line under a layer. Roadmap problems found by the
layer 3 agent are reported under layer 1. Product questions (rewrite the spec or
build to it) are their own lettered options, never folded into the recommended fix.

The verdict is IN SYNC only when every layer is clean. A layer you could not
finish is reported as *not checked* and the verdict is NOT VERIFIED, never IN SYNC.

Fixes in `prds/` you make after the user picks. Fixes in code go to a subagent
through `references/execution.md`.
