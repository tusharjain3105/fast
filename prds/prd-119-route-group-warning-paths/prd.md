# PRD - PRD-119: Dev warnings keep route-group folders in file paths

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** PRD-116 (shared-state warning), PRD-117 (ignored server writes), PRD-118 (mismatch warning)
**Approved:** 2026-10-18 (user: "Let's fix the bug")

## Overview

In `apps/sample`, the hydration mismatch warning says "the server ignored a write at
`/_layout.tsx:5:23`" for `routes/(auth)/_layout.tsx`. `_callerLocation` in
`packages/core/src/reactivity/shared-state.ts` parses stack frames with a regex that excludes `(` and
`)` from the file path, so any folder with parentheses (route groups, PRD-115) is cut off. The same
parser feeds the PRD-116 shared-state warning and the PRD-117 server-write warning, so all three print
the wrong file.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | Parse a frame's path so parentheses inside it are kept, both for `at fn (path:l:c)` and bare `at path:l:c` frames | Strip groups from display |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** Every dev warning that names a source location prints the full path, including route-group
folders, e.g. `routes/(auth)/_layout.tsx:5:23`.
**FR2** Frames with and without a function name, `file://` URLs and query strings still parse as before.

## Testing

- Core unit tests for `_callerLocation` with `(group)` folders, named and anonymous frames.
- e2e: the PRD-118 mismatch fixture moved (or copied) under a route group; the warning names the full path.
