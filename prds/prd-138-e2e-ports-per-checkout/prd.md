# PRD - PRD-138: e2e suites from different checkouts do not collide on a port

**Type:** bug fix (dev tooling)
**Services:** root `playwright*.config.ts`, `apps/starters/blog/playwright.config.ts`, `tests/e2e/`
**Depends on:** none
**Status:** Built 2026-10-23, awaiting merge

## Overview

Every Playwright config binds a fixed port, and several checkouts of this repo (`fast`, `fast-main`,
worktrees) run e2e on the same machine at once.

| Config | Port | `reuseExistingServer` | What a collision does |
|---|---|---|---|
| `playwright.config.ts` (dev fixture) | 3100 | on outside CI | Silently reuses whichever server is there, from any checkout, so specs run against the wrong code |
| `apps/starters/blog/playwright.config.ts` | 3398 | on outside CI | Same |
| `playwright.start.config.ts` | 3101 | off | Fails to start while another checkout holds the port |
| `playwright.production.config.ts` | 3396 | off | Same |

Seen on 2026-10-20 while merging PRD-136: `switch-on.spec.ts` failed both of its tests on the first run
after a checkout switch and passed on rerun, while a peer ran the full suite from `fast-main`
(`pgrep` showed its `fast start ... --port 3396` server). The first run reused a server that did not
serve the new fixture route. The failure looks like a bug in the feature under test, which costs a
review cycle each time.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Port source | **Approved 2026-10-23:** one helper derives each config's port from its base port plus a stable offset taken from a hash of the checkout path, within a fixed range; `FAST_E2E_PORT_OFFSET` overrides it | A random free port per run (breaks configs that print or document the port); a fixed port per known worktree name |
| Server reuse | **Approved 2026-10-23:** off by default in every config; `FAST_E2E_REUSE=1` turns it on for the fast local loop | Keep reuse on for the dev configs (the current silent failure) |
| Busy port | **Approved 2026-10-23:** fail with one line naming the port, the config and the checkout path that was expected | Let Playwright's generic "port already used" message stand |
| Scope | **Approved 2026-10-23:** all four configs; `tests/sweep/playwright.sweep.ts` only if it binds a port | Dev fixture config only |
| Off switch | `FAST_E2E_PORT_OFFSET=0` restores today's ports; `FAST_E2E_REUSE=1` restores reuse | |

## The shape

```ts
// playwright.config.ts
import { e2ePort, e2eReuse } from "./tests/e2e/e2e-port";

const PORT = e2ePort(3100);
export default defineConfig({
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: { command: `... --port ${PORT}`, port: PORT, reuseExistingServer: e2eReuse() },
});
```

## Functional requirements

**FR1 Stable port per checkout.** `e2ePort(base)` returns the same port for the same checkout path
across runs, stays inside a documented range per base, and differs for two different paths. With
`FAST_E2E_PORT_OFFSET` set it returns `base + offset`.
**FR2 No wrong-server reuse.** With reuse off (the default) a server already on the port makes the run
fail, naming the port and checkout; it never runs specs against it.
**FR3 Opt-in reuse.** `FAST_E2E_REUSE=1` reuses a server on the checkout's own port, as `bunx
playwright test` does today.
**FR4 Concurrency.** Two checkouts run their dev-fixture suites at the same time, each passing.

## Testing

- Unit test for `e2ePort` and `e2eReuse` (FR1, FR3 defaults and overrides).
- A script-level check: run the `switch-on` spec from two worktrees at once (FR4); record the result in
  the solution note.

## Migration

- The four configs and the blog starter's config use the helper.
- `CLAUDE.md` Testing section and any doc that names ports 3100, 3101, 3396 or 3398.

## Out of scope

- CI, which already has a clean machine per run.
- Making the dev server's cold-start compile faster (the config's own comment about first-request
  timeouts).
