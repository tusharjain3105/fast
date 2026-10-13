# PRD - PRD-106: A `public/` folder for static files

**Type:** feature
**Services:** `@fast/cli`, docs, `create-fast` templates
**Depends on:** nothing. It follows PRD-68 round 2, because both change `fast start`'s routing in
`packages/cli/src/index.ts`.
**Approved:** 2026-10-13 (PM, on the user's delegation; the user asked why Fast has no `public/`).
This pulls `public/` out of the planned "PRD-72, production defaults" row in PRD-70's parity
table, which was never written.

## Overview

Fast serves only its own build output: hashed client assets from `.fast/dist`, with 4 MIME types.
A favicon, `robots.txt`, images, fonts or a downloadable PDF have nowhere to live except a route
that reads the file by hand. Every comparable framework (Next.js, SvelteKit, Astro, Vite) has a
`public/` folder whose files are served at the site root as they are.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Folder and URL | `public/` at the app root; `public/a/b.png` is served at `/a/b.png` | A `/public` URL prefix |
| Setting and off switch | `publicDir` in `fast.config.ts`, default `"public"`; `false` turns it off | Always on |
| A route and a file at the same URL | `fast build` and `fast dev` fail with both paths named | Route wins; file wins |
| MIME types | From the file extension, the full table (`Bun.file().type`) | The current 4 |
| Caching | `Cache-Control: public, max-age=0, must-revalidate` plus `ETag` and `304` (the names are not hashed) | Long max-age (stale after a deploy) |
| Production serving | Files are listed at `fast start` and served through Bun.serve `routes`: no JS route logic, no middleware, no page pipeline. Files up to `publicMaxMemoryBytes` (default 256 KB each, 32 MB in total) are read once and served from memory; larger ones as file responses (revised 2026-10-14 after the first measurement: file responses read the disk on every request, which held them at about 27k rps) | Through `fetch`; file responses only |
| Dev serving | Read from disk on each request, so added or changed files show at once | Listed at startup |
| Middleware | Static files do not run user middleware, as PRD-48 already says for assets | Run middleware |
| Hidden and unsafe paths | Dotfiles (`.env`, `.git`) are never served, except `public/.well-known/` (ACME, `security.txt`, app links), and nothing hidden inside it; path traversal and encoded slashes are refused | Serve everything; refuse `.well-known` too |
| A public file and a pattern route (`[slug].tsx`) | The file wins, the same in dev and start (Bun's router does this in start) | The route wins |
| `fast build` | Copies `public/` into `.fast/dist/public`, so a built app carries its files | Read the source folder at start |

## Functional requirements

**FR1** A file under `public/` is served at the same path from the site root in `fast dev` and
`fast start`, with the right `Content-Type` for its extension.
**FR2** `publicDir: false` serves nothing from it; `publicDir: "static"` uses that folder.
**FR3** A route and a public file with the same URL fail the build and dev start, naming both.
**FR4** Responses carry `Cache-Control: public, max-age=0, must-revalidate` and an `ETag`; a
matching `If-None-Match` gets `304`.
**FR5** Dotfiles, `..` segments and encoded slashes are never served (404).
**FR6** In `fast start`, public files are served through Bun's router with no middleware or page
pipeline. A benchmark row records the requests per second for a small file.
**FR7** `create-fast` templates ship a `public/` folder holding `favicon.ico` and `robots.txt`.
The docs have a page for `public/`.

## Testing

- CLI tests for FR1 to FR5 in dev and start (a real server).
- An e2e test in the root and production configs for an image and `robots.txt`.
- `verify:scaffold` passes, and a scaffolded app serves its favicon.
