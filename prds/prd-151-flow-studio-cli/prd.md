# PRD - PRD-151: Every flow and run is visible and fixable from Studio and the terminal

**Type:** feature (USP), part 3 of 3: seeing and operating flows
**Services:** Studio (`packages/cli/src/studio`), `@fast/cli` (`fast flows`), docs
**Depends on:** PRD-149. PRD-150 for the dev mail catcher's links back into pages.
**Approved:** 2026-10-25 (same approval as PRD-149: Studio in a second PRD, Q5a)

## Overview

A durable flow is only trustworthy if a developer can answer "where is this user stuck, and did the email go out" in seconds. PRD-149 records everything needed; this PRD shows it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Graph | Drawn from the definition: states, events, timers; each state shows how many live runs sit in it | Hand-drawn diagrams |
| Runs | Search by run id, user or key; a run's timeline: events with masked inputs, state changes, effects with attempts and last error, pending timers with due times | Logs only |
| Actions | Retry a failed effect, cancel a run, send a server event; in dev only, advance a run's clock | Read-only |
| CLI | `fast flows` (flows, runs per state, failing effects), `fast flows show <run-id>`, `fast flows retry <run-id> <effect>`, `fast flows cancel <run-id>`, `fast flows advance <run-id> <duration>` (dev only) | Studio only |
| Dev mail catcher | In `fast dev`, effects can send through a catcher that stores messages and shows them in Studio, so the blog login's codes and emails are readable without a real provider | A third-party catcher |
| Production | Studio stays dev-only as today; the CLI works against the production database with `--db` | Studio in production |
| Off switch | Studio panel and commands appear only when the app has flows | |

## Functional requirements

**FR1 Graph and counts.** **FR2 Run search and timeline.** **FR3 Actions**, each recorded in the run's history with the actor `studio` or `cli`. **FR4 CLI commands** with plain and `--json` output. **FR5 Dev mail catcher.**

## Testing

Studio unit and e2e tests on the fixture app's flows; CLI tests for each command, including against a stopped app's database file.

## Migration

`docs/tooling/studio.mdx` and a `fast flows` section in the CLI docs.

## Out of scope

Hosted dashboards, alerts, and metrics export.
