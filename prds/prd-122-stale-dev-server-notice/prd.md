# PRD - PRD-122: `fast dev` says when Fast itself changed

**Type:** developer experience
**Services:** `@fast/cli`
**Depends on:** none
**Approved:** 2026-10-18 (user: option a, "together")

## Overview

`fast dev` hot-reloads the app's files but not Fast's own compiler, server or runtime code, which it
loaded at start. When Fast is updated (a `git pull`, a new version, a local framework edit), the running
server keeps the old code and a shipped fix looks broken until a restart. This confused the user three
times in one week.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Behavior | Watch the files Fast's server-side code was loaded from (`@fast/*` package sources or dist, resolved through symlinks/workspaces) and print one notice: "Fast was updated (packages/core/src/...); restart `fast dev` to use it." Once per change burst, debounced | Auto-restart; leave it |
| Browser | The same notice in the browser console and the dev overlay, if one exists | Terminal only |
| Off switch | `dev: { fastUpdateNotice: false }` in `fast.config.ts` | |
| Scope | Server-side Fast code only; the browser runtime bundle already rebuilds per request in dev (verify and say so in the solution note) | |

## Functional requirements

**FR1** Changing a file inside a `@fast/*` package the dev server loaded prints the notice once in the
terminal, naming the file, within about a second.
**FR2** App file changes never print it; HMR behavior is unchanged.
**FR3** The off switch silences it.

## Testing

- CLI tests: touch a fake `@fast/core` source file under a temp project, assert one notice; app edits do not.
- Off switch test.
