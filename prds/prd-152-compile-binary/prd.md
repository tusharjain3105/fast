# PRD - PRD-152: `fast build --compile` makes a binary that starts, and runs from anywhere

**Type:** fix
**Services:** `@fast/cli` (`fast build --compile`, the start path), docs (`docs/tooling/cli-and-compiler.mdx`), `tests/e2e-prod`
**Depends on:** PRD-104 (`fast start` renders with the Fast compiler)
**Approved:** 2026-10-31 (user: "2a", fix `--compile` so rail-connect's e2e runs against the binary; decisions below are PM, not asked)
**Found by:** `apps/rail-connect` (M7), `docs/gaps.md` row of 2026-10-31

## Overview

`fast build --compile` reports success, but the binary dies before it serves a request:

```
error: Cannot find native binding. npm has a bug related to optional dependencies ...
      at /$bunfs/root/server-entry:9851:20
```

Two causes, both in `packages/cli/src/index.ts` (the `--compile` branch of `fast build`):

1. **The binary bundles the whole CLI.** Its entry imports `packages/cli/src/index.ts`, which pulls in the compiler (`oxc-parser`), and through it a napi-rs native binding that cannot load from a Bun executable's virtual filesystem. A built app's pages are already compiled; serving needs none of it.
2. **It is tied to the build machine.** The entry rewrites `process.argv` to `fast start <absolute project path>`, so the binary reads `.fast/dist` from the directory it was built in. Copied to a server or a container, it looks for a path that does not exist.

Nothing tests the binary, so neither was seen: the docs promise a standalone executable "without `bun`, without `node_modules` and without the CLI".

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| What the binary contains | A dedicated serve entry: the production request handler, the route manifest and the bundled server, with no CLI commands, compiler, dev server, Studio or HMR. Modules only dev needs are imported lazily from the CLI so the serve entry never reaches them (PM, not asked) | Keep bundling the CLI and mark native packages external (the binary would still need `node_modules` beside it) |
| Where it finds the app's files | Code travels in the binary: the manifest, `fast.config.ts`, the flow files, `db/index.ts` and the `.server` modules, since a binary cannot import an app file from disk (its `@fast/*` imports resolve to nothing). Built output and `public/` are read from the app folder the binary sits in, or `FAST_APP_DIR`, found at runtime (PM, not asked; revised while building, 2026-11-01: embedding every static file as well grows the binary by the whole `dist/` and was not needed to run anywhere) | Embedding every built file too; a fixed build path (the bug) |
| `import.meta.dir` in app code | Rewritten at compile time, in the app's own modules only, to the app folder found at runtime, so a database beside `db/index.ts` keeps working (PM, not asked) | Requiring apps to use environment variables for every path |
| Configuration | The same environment as `fast start`: `PORT`, `HOST`, `NODE_ENV` defaulting to `production`, the app's own variables. No flags | Flags parsed by the binary |
| The app's database and other files it opens itself | Unchanged: paths come from the app's environment (`RAIL_DB=...`); the docs say so | Embedding a database |
| Off switch | None needed: `--compile` stays opt-in | |

## Functional requirements

**FR1 The binary starts and serves.** No native module is loaded on startup; a fixture app built with `--compile` answers a page, a static page, an `rpc()`, a route handler, a client bundle and a `public/` file with the same bytes as `fast start`.

**FR2 It runs from anywhere.** After the app folder moves, the binary serves from where it now sits, and a copy elsewhere serves the folder `FAST_APP_DIR` names. No absolute build-machine path appears in the binary (a test checks its bytes).

**FR3 It is tested.** `tests/e2e-prod` gains a binary run of its suite, and `fast build --compile` fails (non-zero exit) when the bundling or compile step fails, instead of printing an error and exiting 0 as now.

## Testing

- CLI: build the fixture app with `--compile`; start the binary from a temporary directory; request each kind of response in FR1; grep the binary for the build path.
- e2e: `tests/e2e-prod` against the binary.
- App check: `apps/rail-connect` `bun run test:e2e:bin` (86 specs) passes.

## Migration

- Docs: `docs/tooling/cli-and-compiler.mdx` describes what is embedded, the environment the binary reads, and that app-opened files (databases) come from the app's own variables.
- PRD-130 (deploy kit) can offer the binary as its container's entry.

## Out of scope

- Cross-compiling for another OS or CPU (`--target`).
- Shrinking the binary below Bun's runtime size.
