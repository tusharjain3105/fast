# PRD-106 solution note: a `public/` folder for static files

Merged into `feat/export-routes` as `bd78425`, from `8734fca` (the folder), `6d54bf8` (memory)
and `a053a85` (review fixes).

## What shipped

- **`public/a/b.png` is served at `/a/b.png`** in `fast dev` and `fast start`, with the MIME type
  from the extension, plus `ETag`, `304` and `HEAD`.
  - `publicDir` sets the folder, and `false` turns it off.
  - `fast build` copies the folder and keeps file times.
- **Safety:**
  - dotfiles, `..`, encoded slashes, backslashes and NUL are refused;
  - symlinks must resolve inside the folder;
  - only a top-level `.well-known/` is served, with nothing hidden inside it;
  - exact-case lookup in dev and start alike.
- **Clashes:** a route and a public file at the same URL fail `fast dev` and `fast build`, naming
  both. A public file beats a pattern route.
- **Speed:**
  - in `fast start`, files up to `publicMaxMemoryBytes` (default 256 KB each, 32 MB in total) are
    served from memory as pre-built Bun responses, and larger ones as Bun file responses;
  - no middleware or page code runs for them;
  - in dev, public files are checked only after the framework's own paths.
- **Templates and docs:**
  - `create-fast` ships `public/favicon.ico` and `public/robots.txt`;
  - `docs/routing/public-folder.mdx` is new.

## Numbers

oha, 100 connections, 3 runs of 10 s each, median, Fast and Elysia interleaved (Elysia serving
the same files with `Bun.file`), on AC power:

| URL | Fast | Elysia | Ratio |
|---|---|---|---|
| `/robots.txt` (64 B) | 131,537 | 23,213 | 5.67 |
| `/hero.png` (50 KB) | 68,515 | 20,384 | 3.36 |

With file responses only, before the memory decision, they were 27,420 and 23,439.

## Decided along the way

- `.well-known/` is served.
- Files are held in memory, revising the original "file responses" decision.
- `publicMaxMemoryBytes` takes a number or `{ file, total }`.

## Follow-ups (low)

- The dev exact-case check lists each path segment's folder on every page request. Do realpath
  first, and check case only when the file exists.
- The docs claim that an ETag stays the same across deploys holds only for builds from the same
  working copy.
- In dev, project-root CSS and source files beat `public/`, and the deprecated `api.ts` hook runs
  before public files. Document both.

## Verification on the merged tree

- `bun run check` passes, and the unit suite has 2846 tests with 0 failures.
- e2e: root 126 (1 skipped), blog starter 21, production 32, start 18, website 25.
- `verify:scaffold` was 230/230 on the branch.
