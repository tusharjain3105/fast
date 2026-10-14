# Getting PRDs built

## 1. Readiness gate, per PRD

Read `prd.md` and `prd.json`. Before dispatching anything, check:

- every Decision the tasks depend on is approved (not *Proposed*)
- prerequisites are shipped, wherever the order is tracked (a roadmap's dependency
  block, or the owning PRD's Roadmap table)
- `prd.json` still matches `prd.md` (tasks that moved to another PRD are gone)

Fix bookkeeping drift yourself in `prds/` (a task that moved to another PRD, a
doubled table header). These are questions for the user, not drift you fix:

- an FR with no task, when adding one would break the 5-task cap (scope)
- a header that says *Approved* while a Decisions or Review log row says
  *Pending*: the row is the more specific claim, so treat it as pending and ask
- a missing off switch. Opt-in by export or by config counts as one; a bug fix
  needs none

Collect every open decision into **one batch of questions** and send it, with an
honest read on any deadline the user gave. Include: may worktree streams be
merged into the feature branch during the run? Dispatch nothing until the
answers that touch a task are in; a task no question touches may start now.

## 2. Plan: order, and worktree or in place

Build a task order from the dependency block and from shared files
(`git grep` the files each task will touch).

| Situation | Where it runs |
|---|---|
| Tasks that must run in order, or edit the same files | In place on the current feature branch, one subagent at a time |
| A PRD or task independent of everything else in flight | `Agent` with `isolation: "worktree"`, in parallel |
| Main branch is checked out | Create a feature branch first; never build on `main` |
| Two in-flight streams touch the same file | Serialize them; do not parallelize into a merge conflict |

State the plan to the user in a few bullets, including the order and which
streams run in worktrees, then start.

## 3. The implementer prompt

Each subagent prompt has exactly these parts, in order:

1. **Where:** repo path, branch, worktree or in place. For a worktree, the base:
   `feature branch at <sha>`, plus "first, if HEAD does not contain <sha>, run
   `git reset --hard <sha>` on the clean tree". `isolation: "worktree"` can
   branch from `main`, which silently drops the feature branch's work.
   If the worktree needs `bun install`, use `HUSKY=0 bun install`: husky's
   `prepare` rewrites the shared repo's `core.hooksPath` from every worktree.
2. **What:** `Implement PRD-NN task K` with the paths to `prd.md` and `prd.json`.
   Point at the spec; do not paraphrase it.
3. **Boundaries:** what not to touch (later tasks, other PRDs' files).
4. **Approved answers** that are not yet in `prd.md`, verbatim.
5. **Done means:** tests written first and failing, then passing; the exact
   commands to run (`bun test <pkg>`, `bun run check`, the e2e config); one
   conventional commit; never `--no-verify` (if the hook fails on something outside the task,
   stop and report it); do not push; do not edit `prds/`.
6. **Report:** files changed, commands run with pass counts, decisions the PRD did
   not cover (stop and report rather than guess on anything user-visible), and
   what running it found, for the solution note.

`CLAUDE.md` asks for demos in `packages/example/src/demos/`. That package does not
exist: tell the implementer to skip it and say so, not create it.

After every agent finishes, sweep for orphaned servers before the next measurement:
`pgrep -fl ".claude/worktrees/agent-.*index.ts (start|dev)"`. Finished agents have left
`fast start` servers running for hours (2026-10-14: about 20 of them), which skews every
benchmark that follows.

Benchmarks and e2e suites share the machine: while a benchmark stream is
measuring, run no e2e suite (yours or a reviewer's), or its numbers are noise.
That includes `git commit`: the pre-commit hook runs the full unit suite. Hold
commits, or give implementers a gate (wait for the benchmark's results file;
single test files only while `pgrep -x k6` is empty).

## 4. Review, then verify

**4a. Reviewer.** When an implementer reports done, dispatch a **new** subagent
to review (never the implementer, never you instead). Its prompt has these parts:

1. **Where:** repo path, branch or worktree, and the commit range
   (`git diff <base>..<head>`).
2. **Against:** the paths to `prd.md` and `prd.json`, the task number, approved
   answers not yet in `prd.md`, and `CLAUDE.md` for conventions. Not the
   implementer's report: the reviewer judges the diff, not the account of it.
3. **Read-only:** it edits nothing and commits nothing; it may run tests.
   It starts no background process and stops anything it started before reporting
   (a stray timing loop once poisoned a benchmark for half an hour).
   `prds/` bookkeeping (`passes`, solution note, index) is yours, not the
   implementer's, so the reviewer leaves it out of the verdict.
4. **Report:** for each FR and step the task covers, *met*, *partly met* or
   *not met* with file:line; tests that are missing or do not test the FR;
   changes outside the task's scope; convention breaks. Then a verdict:
   *PASS* or *CHANGES NEEDED*.

**4b. You.** Rerun the task's commands and spot-check one reviewer claim.

**4c. Loop.** On *CHANGES NEEDED*, send the findings to the implementer (resume
it with `SendMessage`, or dispatch a new one with the findings), then run a fresh
review on the new range. Set `"passes": true` only when the latest review says
*PASS* and your rerun passes.

Before dispatching from a base, make sure the base itself passes `bun run check`, including a
fresh `bun run prds:index`: a stale index in the base blocks every implementer's commit.
`git commit -- <paths>` commits only files git already tracks: `git add` every new file (a new
solution note, a new PRD folder) first, or the committed index claims files the commit lacks.

## 5. Close out

- Write `solution-note.md` from the reports: what shipped, what was decided, what
  running it found.
- Run the `sync` audit scoped to these PRDs (layer 2 at least).
- `bun run prds:index`, `bun run prds:check`, commit `docs(prds): ...`.
- Integration is the user's call. If they already said what to do, do it (rule
  4 in `SKILL.md` covers the exceptions). Otherwise present: (a) open a PR to `main` (use the
  `raise-pr` skill), (b) merge locally into `<branch>`, (c) leave it for review.
  For worktrees add (d) keep or remove the worktree.
