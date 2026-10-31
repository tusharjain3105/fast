# PRD-152 solution note

## What shipped

- `packages/compiler/src/oxc.ts`: oxc-parser is required on first use, so a process that never parses (a production server) never loads its native binding. Every compiler module imports the parser from here.
- The CLI imports its own `package.json` (for `--version`) instead of reading it from disk.
- `fast build --compile`:
  - the generated entry first finds the app folder (`FAST_APP_DIR`, else `<app>/.fast/dist/bin/../../..`, else the working directory), changes into it and sets `FAST_RERUN_IN_APP`, so the CLI does not start itself again in a build-machine path;
  - it then imports the app's `fast.config.ts`, flow files, `db/index.ts` and `.server` modules (`packages/cli/src/embedded-app.ts`), and the start path takes them from there: `loadFastConfig`, `startFlows` (and the flow store's database), `registerServerModules`;
  - a compile-only loader (`binaryAppPlugin`) rewrites `import.meta.dir|dirname|path|filename|url` in the app's own modules to the runtime app folder (`packages/cli/src/binary-paths.ts`), and compiles `.tsx` as before;
  - a failed bundle or compile exits 1.
- The preference `apply` self-containment check is skipped inside a binary: the build ran it, and it needs the parser.
- `playwright.binary.config.ts` and `bun run test:e2e:bin` run the production suite against the binary; `test:e2e` includes it.

## Decided while building (PM, not asked)

- Built output and `public/` stay in the app folder instead of being embedded: the binary needs to run from anywhere, not to be one file, and embedding the whole `dist/` would grow it for no gain. The PRD's decision row says so.
- `import.meta` paths are rewritten only in the app's own modules (not `node_modules`, not `.fast/`).

## What running it found

- The binary crashed on the native binding, then on the CLI's `package.json`, then on the respawn into the build path, then on every app module imported from disk (config, flows, db, rpc modules), then on `import.meta.dir` pointing inside the binary, then on the config check needing the parser. Each was a separate fix; the e2e against the binary is what found the last four.
- Results: `bun run test` 5483 pass, 2 fail (the known bench CSP nonce tests, failing on main); `test:e2e:prod` 80/80; `test:e2e:bin` 80/80; dev e2e 302 passed, 1 flaky (Studio Playground, dev only).
