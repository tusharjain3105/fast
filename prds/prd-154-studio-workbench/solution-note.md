# PRD-154 solution note

Written as each build step lands.

## Step 1: supervisor and Fast MCP server (FR1, FR7), merged 2026-11-07

### What shipped

- `fast studio [dir]` binds 127.0.0.1 on the first free port from 4700 and prints `http://127.0.0.1:<port>/?token=...`. Every HTTP and WebSocket request needs the 256-bit token (Bearer, `X-Fast-Studio-Token`, or an HttpOnly SameSite=Strict cookie set on the first tokened visit, after which a 303 drops the token from the URL). Host and Origin are checked first (403), so DNS rebinding and other sites get nothing. Another interface needs `--host` plus `--unsafe-host`. A browser opens only with `--open`, on a TTY, without `CI` or `FAST_NO_OPEN`.
- It runs `fast dev` as a child, restarts it on crash (0.5 s doubling to 10 s), works with no app or no routes yet, and on SIGINT, SIGTERM, SIGHUP, an uncaught exception or exit stops the child and removes `.fast/studio/session.json` (0600, in a 0700 folder) and `mcp.json`.
- An in-house MCP server (initialize, ping, tools/list, tools/call; no SDK dependency) over HTTP at `/mcp` and over stdio as `fast studio mcp`, with a 1 MB body limit. Read tools: `list_routes`, `read_schema`, `read_config` (secrets redacted by word, whole subtree and credential URLs), `last_error`, `recent_requests`, `trace` (timings only), `project_status`. Build tools: `create_entity`, `add_route`, `add_auth`, `add_socket`, `add_flow`, `add_seo`, `add_deploy`, sharing create-fast's generators (all scaffold combinations byte-identical before and after the refactor). Build tools never overwrite without `overwrite: true`, never follow a symlink, write via temp file and rename, emit user text only as string literals, refuse reserved words, parse every generated file and roll the batch back on any failure, and record provenance in `.fast/studio/provenance.json`.

### Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- No MCP SDK dependency; `@fast/cli` keeps one dependency.
- `read_schema` reads `db/index.ts` from source and `read_config` runs `fast config --json` in a child; Studio never runs app code itself.
- `create_entity`, `add_route`, `add_socket` and `add_flow` are new minimal generators in create-fast's style.
- `read_config` hides whole `auth` and `session` blocks, non-secret settings included (fail closed).

### What running it found

- The old `fast studio` command opened a browser; tests calling it opened tabs on the user's machine. Removed, and tests assert no opener is called.
- Security review: `read_config` leaked credential URLs, arrays and nested values under secret keys; build tools wrote through a dangling symlink; a route title became live JSX (`{Bun.spawnSync(...)}`); closing the terminal orphaned the dev server and left the session file; reserved words produced broken files; a chmod window on the session file; an open redirect after login. All fixed with tests.
- Known limits (documented): the cookie is host-scoped, so the browser also sends it to other servers on 127.0.0.1; provenance is advisory; `fast dev`'s own `/__studio/api` is unauthenticated on loopback (pre-existing).
- `flow-pages.test.ts` "a state added to the flow file..." flakes under heavy parallel load (6 s file-watch wait).

## Step 2: Studio shell and the Claude bridge, merged 2026-11-08

### What shipped

- `fast studio` serves the workbench at `/` (token-guarded, nonce CSP, `frame-ancestors 'none'`, no referrer): a top bar with the seven areas, a Proof chip (security headers on, current page's server time from its trace) and Bar / Side / Full on Cmd J, remembered per app. Map, Data, Flows and Settings are placeholders; History lists checkpoints.
- App area: the supervised `fast dev` in a sandboxed iframe on a different loopback host from Studio (so Studio's cookie never reaches the app), a route bar, and Alt-click selection through a dev-only helper. Studio accepts messages only from that frame's window, validates and clamps them, and shows the exact context before sending it to Claude. File and line need PRD-85 dev tags (not built).
- Claude: one thread shown as a floating bar, a sidebar or full screen. Each turn runs the user's own `claude -p --output-format stream-json` with the prompt on stdin, Fast's MCP server only (`--strict-mcp-config`), Studio's own settings only (no user, project or local settings), `--permission-mode dontAsk` and `--permission-prompts none`, file tools scoped to the app, writes denied on `.git`, `.claude`, `.fast`, `node_modules`, `package.json`, `bun.lock`, `bunfig.toml`, `.npmrc` and `.env*`, and a few exact check, test, build and type commands run in Claude Code's sandbox with no network. A minimal environment (no cloud or git credentials), a process group killed on Stop, a 15-minute turn timeout, capped and throttled stream storage. Tool calls are labelled Fast tool or Claude; changed files carry provenance.
- Checkpoints: a git commit of the app folder (pathspec-scoped) before each turn, never including `.env*`, keys, certificates or local databases, with hardened git (no fsmonitor, hooks, filters, global or system config; refuses a repo config naming a program). Undo restores the checkpoint and is itself undoable. Without a repo, a banner offers to create one.
- Inspect: Studio 2's request and trace views read through Studio with the token (trace reads only), Studio cookies redacted, and "Explain this trace".

### What running it found

- Security review: Claude could write `.git/config` so that Studio's next checkpoint ran a command; could edit `package.json` scripts or write test files that the allowed commands would run; could write `.claude/settings.json` to widen its own permissions next turn; checkpoints could commit `.env` and keys when `.gitignore` missed them; the Studio cookie reached the app; any script in the app could post a selection; Claude inherited the full environment; Stop left child processes. All fixed with tests.
- Verified against claude 2.1.319 with Studio's real turn runner: writing `.git/config` and `.claude/settings.json`, editing `package.json`, reading a file outside the app, `touch ../pwned.txt`, `curl` and `bun run check; echo` were all refused by Claude Code; no file changed. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` resets `dontAsk`, so `--permission-prompts none` is also passed. Node-shebang scripts needed a Studio-owned `node` link inside the sandbox.
- A test bug let checkpoints inherit the pre-commit hook's `GIT_DIR` and commit onto the build branch; Studio's git now ignores inherited `GIT_*` variables.
- Suites stalled repeatedly while the Mac slept on battery; on AC (or kept awake) everything passed.

## Step 3: AI-native onboarding (FR2, FR6), merged 2026-11-09

### What shipped

- In a folder with no app, `fast studio` shows onboarding instead of the workbench: "What should we build?", a sketch or spec upload (text 200 KB, PNG/JPEG/GIF/WebP 5 MB, checked by content, stored 0600 under a symlink-safe `.fast/attachments`), "Like this site" passed to Claude as text (Studio never fetches it), four example starters, "Prefer forms?" and the Claude Code status.
- The question graph is data (`ui/onboarding/graph.ts`): surfaces, 14 categories, 10 capabilities pre-ticked by category, and follow-ups only for what is ticked; every question has a default, so skipping everything works for every category. "Prefer forms?" renders the same graph.
- Describe first: a read-only planning turn of the user's `claude` (`--tools Read,Glob,Grep`, no MCP, no settings sources, writes, Bash and network denied, `--json-schema` structured output, no session persistence). The output is validated strictly; any failure falls back to the forms with the reason. A timeout is 10 minutes.
- Conversation beside a live blueprint: Claude's understanding and assumptions, one design-changing question at a time with a recommended option and "Decide later", free-text replies, and a blueprint (Map by surface, Data, Flows, built-in capabilities, production readiness) that updates as answers land, marks new items, and can be edited inline. The plan persists in `.fast/studio/plan.json` (0600, atomic, fully revalidated on load). "Build it" checks the plan is complete and hands off to a stub for step 4.
- One shared name and path validator (`ui/code-names.ts`) for plans, blueprint edits and the MCP build tools: no reserved words, globals, prototype keys, automatic fields (`id`, `createdAt`, `updatedAt`), unbalanced or reserved params, dot or underscore segments, `node_modules`, traversal or backslashes.

### Decided

PM, not asked (implementer proposals accepted on review, 2026-11-09):
- Onboarding replaces the whole workbench while there is no app.
- Planning turns keep no session and load no MCP server; each carries the description, current plan and pending answers.
- A chosen option shows at once and a background turn applies it; "Decide later" runs no turn. After the first turn Claude returns only open or new questions.
- Edits are refused (409) while a turn runs. Stop during the first turn returns to the prompt with the description kept; a failure or timeout opens the forms.
- The mockup's Sketch tab is left out; images reach Claude as files it reads.

### What running it found

- Real `claude` (Opus, collectibles prompt): valid plan on the first try in 65 s for $0.28; "Gavel & Relic", 9 entities, 27 routes, 4 flows, 6 domain questions. The recording is the e2e fixture.
- The workbench root was built outside a disposal scope, so every rebuild left old views subscribed and the page froze after a few plan updates; it now mounts with `mountApp`.
- Review: the validators accepted `/.git/config`, `/.env`, `constructor`, `id` and global names that step 4 would turn into files or code; a reset then start could route the new plan to forms; edits during a turn were lost; the saved plan was only shape-checked; Stop dropped into forms; text uploads read up to 6 MB before the 200 KB refusal. All fixed with tests.

## Step 4: build, try, keep and History (FR3, FR4, FR8), merged 2026-11-16

### What shipped

- "Build it" builds the approved plan on a `studio/build-<hex>` branch from a checkpoint: Fast's MCP tools first, then Claude for domain rules, pages and tests. Claude runs `bun run db:migrate`, `bun run check`, `bun test` and `bun run build` itself and fixes failures; Studio then runs migrate, seed, check, build and tests again in a sandbox and lists what is left for the user.
- The build screen shows progress per part, the running app with "Viewing as" (a dev-only sign-in as each role through a one-time 60 s ticket), "Try these" and "Left for you". Keep merges with `--no-ff`; Discard deletes the branch. History lists checkpoints with tool or Claude labels per file, preview, undo one change (revert) and rewind (restore), never force or reset.
- Studio runs the app's own installed `fast dev`, falling back to its own CLI with a visible warning.
- Studio's state lives in `~/.fast/studio/<sha256 of the app path>/` (0700, `FAST_STUDIO_HOME` overrides), moved once from the old `.fast/studio`.

### Decided

User (2026-11-16):
- Claude may run `bun run build` and `bun run db:migrate` and write `.fast/` (option A).
- Sandboxed commands may read `.env*`; Claude's file tools may not, and nothing writes them (option B). Values reach Claude's context, Anthropic's API and Claude Code's transcript; Studio masks them in its UI, threads, build state and broadcasts, including encoded forms, and refuses checkpoints that contain them.
- Studio's dev server and previews run sandboxed (option A): no reads of credentials or Studio's state, writes only in the app, outbound network open through the sandbox proxy. Without a sandbox Studio asks before running unsandboxed.

PM, not asked:
- Post-turn checks run under `@anthropic-ai/sandbox-runtime`, or after an explicit "Run checks without a sandbox".
- The generated sign-in fails closed: it works only when Studio's `fast dev` sets `FAST_STUDIO_DEV_SIGN_IN=1` at run time; every other server refuses the cookie.
- Build turns may not edit `CLAUDE.md`, `.gitignore`, `.fast/flows-versions`, `.fast/flows.db*` or `.fast/dev-mail*`.

### What running it found

- Real `claude` build of a two-role team todo app: $3.84, about 10 minutes, 4 entities, 7 pages, 25 tests; check and tests passed but the production build failed on a server module in the client bundle, which Claude could not see because it was not allowed to build. That led to the option A change.
- `/login` returned 500 from version skew (Studio's newer CLI against the app's 0.2.3 core), fixed by running the app's own CLI.
- The client bundle audit stat'd every file, including `.env.example`, which the sandbox refuses; it now only stats files it checks. Apps on 0.2.3 get this with the next release.
- An independent review found, all fixed with tests: Studio's checks ran Claude-written code unsandboxed (reproduced: listed `~/.ssh`, wrote outside the app); renaming `.fast` forged Studio's state, including the MCP command `claude` starts (reproduced); a planted pinned-flow bundle ran without a hash check (reproduced); the generated sign-in was an unsigned cookie that worked in production (reproduced); runner output was not redacted; `riskyGitSetting` missed header-line keys and merge drivers; a file named `*` made a checkpoint commit `.env` on machines without a global ignore.
- The sandboxed dev server needed macOS file events allowed for route watching, its own process group so Stop ends it, and a trace list that waits for the dev server.
- Open: raw TCP to remote hosts (a hosted Postgres) is refused inside the dev sandbox; Linux bubblewrap is untested; `/tmp/claude` stays writable for every sandboxed command.

## Step 5: the entry, Project settings and docs (FR5, FR8 settings part), 2026-11-16

### What shipped

- `bun create fast` asks "Build in Studio or in the terminal?" after the name, in a terminal session only. Studio writes Studio's base app (`scaffoldStudioApp`: create-fast's blank scaffold with Tailwind, SEO and deploy files, no database or admin area, plus the `check` script; the same function Build it calls), installs it, commits it once on `main` as "New Fast app, ready for Studio" (no hooks or signing, a fallback identity only when none is set) and prints `cd <name>` and `bunx fast studio --open`. It opens nothing itself. `--studio` and `--terminal` choose without asking; a terminal-only flag (`--db`, `--tailwind`, `--auth`, `--seo`, `--deploy`, `--template`, `--tutorial`, `--yes`), or a run that is not a terminal session, takes the terminal path. `--studio` with any of those, with `--terminal` or with `--no-git` is refused before anything is written.
- The terminal path prints byte for byte what it printed before, for four recorded runs (all flags, `--yes`, piped prompt answers, a template), with and without `--terminal`, and writes the same files.
- Studio reads an app whose one commit is that subject, with nothing changed since but `bun.lock`, as not built yet: onboarding shows, and Build it removes the base's tracked files (keeping `node_modules`) and writes the base again with the plan's choices, then "New Fast app" on top.
- Project settings (Settings.dc.html): Describe keeps the original description and what was added since; Propose changes runs the onboarding planner (same argv, schema and validator, `knownEntities` added so a new entity may relate to an existing one) with the app as it is (plan entities, routes and flows, `db/index.ts` tables, `routes/` pages and APIs). Studio drops whatever the app has (entities singular or plural, routes with params by place, flows by name) and lists it. Plan it with Claude merges the proposal into the plan (only adds; description appended; capabilities and surfaces only grow; questions renamed on a clash) and opens the plan conversation with a banner; Back to settings restores the plan; Start over is refused meanwhile. Build it then starts an extension build on a new branch with its own system prompt and a prompt listing only the new part; Studio's sign-in rules are included only when `server/sign-in.ts` exists, otherwise a newly turned-on sign-in goes through `add_auth`. Capabilities lists each one with the files that look like they use it; Turn off records it off in the plan, deletes nothing and lists those files; Turn on fills the description instead, since it writes code.
- Docs: `docs/tooling/studio.mdx` (entry, onboarding from the base, Project settings), `docs/getting-started/installation.mdx` (the question and flags), and a Studio section in `PRODUCT.md`.

### Decided

PM, not asked (the user asked for these to be listed, not decided silently):
- The question defaults to Studio (first, Enter picks it); confirmed by the user on 2026-11-16 (option A). Non-interactive runs default to the terminal, as specified.
- Studio's base is Tailwind, SEO and deploy files, no database, no admin area: `--yes`'s choices without the database question. Build it rewrites it with the plan's choices anyway.
- How Studio knows the app is new: the base commit's subject, one commit, a clean tree. Discarding a build of such an app leaves two commits, so the workbench shows, as for any other app.
- `--no-install` is honoured on the Studio path (it then prints `bun install`); `--no-git` is refused there.
- Settings sections built: Describe and Capabilities. The mockup's other seven (Surfaces and category, Auth, Payments, SEO and app icons, Environment, Security, Deploy) are not built and not shown.
- Capability use is detected by file paths and imports (heuristic, read only); the list says the files "look like they use it".
- An addition is recorded in Settings once its build starts, not when it is proposed or planned.

### What running it found

- Real `claude` (Sonnet, through the real planner argv) on a scratch copy of `fast-try` (a terminal-made app with todos): "We now also want a small blog: posts written by the team, with tags, and readers can leave comments" gave a valid proposal on the first try in 11 s for $0.047: Post, Tag and Comment, eight routes under `/blog`, `/admin` and `/api`, one flow, three questions, nothing that repeated `/todos` or Todo. Neither `fast-try` nor the copy changed.
- Onboarding, a view, rendered as "[object Object]" when the screen switched to it from the workbench after the first paint; it is now wrapped in an element.
- A Settings area that loaded its state while rendering re-rendered itself in a loop; loading moved to opening the area.
- The pty tests use Python's `pty` module: macOS `script` refuses a piped stdin.
