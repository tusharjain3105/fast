# Solution note - PRD-138: e2e ports per checkout

## What shipped

- `tests/e2e/e2e-port.ts`: `e2ePort(base)` returns `base + (fnv1a(repo root) % 50) * 4`, so each
  checkout gets a stable port and the four base ports (3100, 3101, 3396, 3398) can never collide with
  each other. `FAST_E2E_PORT_OFFSET` overrides it (`0` restores the old ports); invalid values throw.
  `e2eReuse()` is true only for `FAST_E2E_REUSE=1`.
- `tests/e2e/e2e-port-guard.ts`: `requireFreePort` probes `127.0.0.1` and `::1` in a child process at
  config load and, if the port is busy, prints one line (port, config, checkout) and exits 1 before
  any spec runs. It steps aside for `FAST_E2E_REUSE=1`, Playwright workers and `--list`.
- The dev, start, production and blog configs use the helper and the guard, and reuse is off by
  default. Tests: `packages/cli/tests/e2e-port.test.ts` and `e2e-port-guard.test.ts` (24).
- `CLAUDE.md` Testing section names the new behavior.

## Decided during the run

| Decision | Choice |
|---|---|
| Hash input | The repo root itself, not its parent: sibling worktrees must get different ports |
| Config exit | `console.error` plus `process.exit(1)` at config load, one line instead of a stack |
| `apps/website/playwright.config.ts` | Also switched (fifth config, same bug); outside the approved four, one-file revert |
| Start and production reuse | Hard-coded `false` stays: reusing would skip the build and test a stale bundle. With `FAST_E2E_REUSE=1` and a busy port they fall back to Playwright's generic message |

## What running it found

- `import.meta.dir` throws when Playwright loads a config (CommonJS on node), so the helper uses
  `__dirname`.
- The implementer's first report said `bun run check` was clean; it had only read the tail of the
  output and missed a tsc error in the guard test. The reviewer caught it.
- Concurrent run: `fast-prd138` on 3176 and a second worktree on 3164 ran `switch-on` at the same time,
  2 of 2 each. With a forced shared port (offset 7) the second run failed at once with the one-line
  message and ran nothing.
- Port 3100 was held by a peer's server during the runs, which is the collision this PRD removes.
- `apps/website` and the blog starter share base 3398, so on one checkout they still share a port.
  That was already true and is not addressed here.
