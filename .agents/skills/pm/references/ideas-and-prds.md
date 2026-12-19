# Ideas and PRDs

## Ground it first

Before proposing anything, know what exists. Read, or send an `Explore` subagent
for a broad sweep:

- the code the idea touches (what already half-exists, what workarounds apps carry)
- `prds/INDEX.md`, every open PRD's Decisions table, and the roadmaps, for
  conflicts and dependencies
- `PRODUCT.md` and the matching `docs/` page for what has been promised

## `idea`: the brainstorm reply

Reply in this shape, then stop and wait:

1. **Problem**, in two or three lines, with the evidence (file paths, the
   workaround an app carries today).
2. **Two or three approaches**, each: the shape (a short code sketch), what it
   costs, what it rules out.
3. **Recommendation** and the one-line reason.
4. **Questions**, one batch, each with lettered options and your pick marked.

Write no PRD files during `idea`. A request for "brainstorm and write the PRD"
is `idea` first: send the reply, stop, and write the PRD from the answers.
Waiting one reply is cheaper than a PRD shaped around the wrong approach.

If the user has said not to ask (away, boarding, "use your judgment"), write the
PRD from your recommended approach as a draft: `**Status:** Draft`, every
Decision row *Proposed*, not wired into any roadmap. Lead the report with the
brainstorm reply, so the questions are waiting when they are back.

Say what the idea depends on and whether that is built yet, so "today" is
answered honestly.

## `prd`: the files

**Number:** `bun run .claude/skills/pm/scripts/audit.ts next-number`. Never pick by
eye: roadmap prose and other branches reserve numbers that have no folder here.

**Folder:** `prds/prd-NN-<kebab-slug>/` with `prd.md` and `prd.json`.

`prd.md` sections, in order (copy the voice of `prds/prd-74-export-routes/prd.md`):

| Section | Content |
|---|---|
| Title line | `# PRD - PRD-NN: <the outcome as a sentence>` |
| Header | `**Type:**`, `**Services:**`, `**Depends on:**`, then `**Approved:** <date>` or `**Status:** Draft, decisions pending approval` |
| Overview | The problem with evidence from the code |
| Decisions | Table: Question, Decision (or Proposed), Alternatives considered. Includes the off switch row |
| The shape | The API as the user would write it |
| Functional requirements | `**FR1 Name.**` paragraphs, testable |
| Non-functional requirements | Only when there are real ones (perf, limits, no cost when off) |
| Testing | Unit, CLI, e2e, `verify:scaffold` as relevant |
| Migration | Every app, template, doc and PRODUCT.md section that changes |
| Out of scope | Bullets |
| Review log | Added the first time the user comments: Comment, Decision, Where |

`prd.json`: at most 5 tasks, `category` is `functional` or `non-functional`, each
task's step 1 writes the tests, `passes: false`. Tasks are ordered so each can be
built and verified on its own. No demo steps in `packages/example`: that package
does not exist; demos belong in an app (riffline, website) or a starter.

## Wire it in, same commit

Wire in once the decisions are approved; a draft stays in its own folder.

- Add the PRD where its siblings are tracked. Either a `ROADMAP-*.md` (a
  `### PRD-NN` section plus a line in its `## Dependency order` block), or the
  Roadmap table inside the PRD that owns the series (PRD-70 owns 70 to 76).
  Name its prerequisites.
- If it closes a `## Known gaps` line in `docs/README.md`, say so in the roadmap.
- Review comments: fold each one into the Review log **and into every open PRD
  that mentions the concept** (`grep -rn <concept> prds/*/prd.md`), not just the
  one under discussion.
- `bun run prds:index`, then `bun run prds:check`. Both must pass.

Commit as `docs(prds): ...`, then report: the number, the open decisions as
options, and what it depends on.
