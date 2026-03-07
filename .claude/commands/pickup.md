Pick up the highest-priority pending PRD item and begin implementation.

## Steps

1. **Read** `prds/INDEX.md` to find all pending items (⬜ status).

2. **Prioritise** by these rules (in order):
   - Items that already have a `SPEC.md` rank above those without one.
   - Within each group, pick the lowest PRD number.

3. **Read** the chosen PRD's `SPEC.md` (and `prd.json` if it exists) to understand the requirements and task breakdown.

4. **Update `prds/INDEX.md`**: change the chosen item's status from `⬜ Pending` to `🔄 In Progress` and move it under the `## In-Progress` section.

5. **Follow the standard development workflow** defined in `CLAUDE.md`:
   - Write tests first (TDD).
   - Implement in `packages/core/src/`.
   - Set `"passes": true` in `prd.json` for each completed task.
   - Run `bun test` and `bun check` after each task.
   - Add an example in `packages/example/src/demos/` and verify with `bun run packages/example/src/index.ts`.

6. When all tasks in `prd.json` pass, mark the item ✅ Complete in `prds/INDEX.md` and update the progress counter.
