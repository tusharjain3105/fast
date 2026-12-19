---
title: "fast studio and the Fast MCP server"
---

# fast studio and the Fast MCP server

`fast studio` runs Fast Studio as its own process beside your app. It supervises the app's
`fast dev`, survives the app crashing, works before the app has any routes, and serves Fast's
MCP server so Claude Code can read the live app and build with Fast's generators.

The `fast dev` it runs is the app's own: the nearest `node_modules/@fast/cli` from the app's
folder up, as `bun run dev` would find it, so the dev server matches the `@fast/core` the app
imports even when Studio is a newer CLI. Only an app with no `@fast/cli` installed runs on
Studio's own, and Studio says so in the terminal and above the app frame.

That `fast dev`, and History's preview server, runs in Anthropic's sandbox-runtime
(`@anthropic-ai/sandbox-runtime`, Seatbelt on macOS, bubblewrap on Linux), since it runs the
code Claude writes. It cannot read `~/.ssh`, `~/.aws`, `~/.claude`, the keychains, other
credential files or `~/.fast/studio`; it writes only in the app (never `.git`, `.claude`,
`node_modules`, `package.json`, `bun.lock`, `bunfig.toml`, `.npmrc` or `.env`) and a temp folder
of its own (`TMPDIR`). It listens on its loopback port, may connect to loopback ports, and its
outbound requests go through the sandbox's proxy, which allows every host: an app calls APIs.
Raw TCP to a remote host (a hosted database, say) does not go through that proxy and is refused.
It still sees file changes, so a route Claude writes is served. Its environment is Studio's own,
as before. When the sandbox cannot start here, Studio does not run the app: the App area shows
why, with "Run without a sandbox" (`POST /api/dev/run-unsandboxed`), which runs it and its
previews unsandboxed for that Studio run. `GET /api/status` reports it as `devServer.sandbox`.

Studio inside the dev server (`/__studio` under `fast dev`) is unchanged. An app that never runs
`fast studio` gets nothing new.

## API

```bash
fast studio [dir]                 # serve Studio for the app in dir (default: the current folder)
fast studio mcp [dir]             # the Fast MCP server over stdio, for Claude Code
```

| Flag            | Default     | Meaning                                                                                               |
| --------------- | ----------- | ----------------------------------------------------------------------------------------------------- |
| `--port`, `-p`  | `4700`      | The first port to try; the next free one up to 4749 is used. `0` picks any free port                  |
| `--host`        | `127.0.0.1` | The interface to bind. Anything but loopback is refused without `--unsafe-host`                       |
| `--unsafe-host` | off         | Allows `--host` elsewhere, with a warning                                                             |
| `--open`        | off         | Opens the URL in a browser, only when stdout is a terminal and neither `CI` nor `FAST_NO_OPEN` is set |

It prints `http://127.0.0.1:<port>/?token=<token>`. Its HTTP surface, every path behind the token:

| Path                                                                              | What                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                                                           | The workbench: App, Map, Data, Flows, Inspect, History and Settings, a Proof chip, and Claude as a bar, a sidebar or full screen                                                                                                                                                                                                                          |
| `GET /api/status`                                                                 | `{ app: { state, name, routesDir, routeFiles }, devServer: { state, url, pid, restarts, lastExit, cli } }`. `app.state` is `no-app` (no package.json), `no-routes` or `ready`; `devServer.state` is `not-started`, `starting`, `running`, `backoff` or `stopped`; `devServer.cli` is `{ source: "app" \| "studio", version }`, the CLI running `fast dev` |
| `GET /ws`                                                                         | A WebSocket that sends the status above on connect and on every dev server change                                                                                                                                                                                                                                                                         |
| `POST /mcp`                                                                       | MCP over Streamable HTTP (JSON responses; `GET` is 405)                                                                                                                                                                                                                                                                                                   |
| `GET /api/routes`                                                                 | `list_routes`, for the workbench                                                                                                                                                                                                                                                                                                                          |
| `GET /api/claude`                                                                 | `{ availability: { state: "missing" \| "logged-out" \| "ready", version }, running }`; `?refresh` checks again                                                                                                                                                                                                                                            |
| `GET /api/threads`, `GET /api/threads/<id>`                                       | Claude threads, newest first, and one thread with its turns                                                                                                                                                                                                                                                                                               |
| `POST /api/claude/turn`                                                           | `{ threadId?, prompt, context? }` starts a turn; 409 while one runs or when Claude Code is not ready                                                                                                                                                                                                                                                      |
| `POST /api/claude/stop`                                                           | Stops the running turn's process                                                                                                                                                                                                                                                                                                                          |
| `POST /api/claude/undo`                                                           | `{ threadId, turn }` puts the app back to that turn's checkpoint                                                                                                                                                                                                                                                                                          |
| `GET /api/git`, `POST /api/git/init`                                              | Whether the app is in a git repo; set one up with a `.gitignore`                                                                                                                                                                                                                                                                                          |
| `GET /api/history`                                                                | Studio's checkpoint commits, newest first                                                                                                                                                                                                                                                                                                                 |
| `GET /api/plan`                                                                   | Onboarding's plan (`plan.json` in Studio's state folder) and what still keeps it from being built                                                                                                                                                                                                                                                         |
| `POST /api/plan/start`                                                            | `{ description, likeSite? }` runs the first planning turn; without Claude Code it opens the forms                                                                                                                                                                                                                                                         |
| `POST /api/plan/attachments?name=`                                                | A raw upload, up to 6 MB: a text spec (200 KB) or a PNG, JPEG, GIF or WebP sketch (5 MB), kept in `.fast/attachments`                                                                                                                                                                                                                                     |
| `POST /api/plan/answer`, `/reply`, `/setting`, `/edit`, `/name`, `/mode`          | Answer a question (`{ question, option }` or `{ later: true }`), reply in words, set a graph answer (`{ id, value }`, `null` resets), add, change or remove a page, entity or flow (`{ kind, key, value }`), rename the app, switch between the conversation and the forms                                                                                |
| `POST /api/plan/build`, `/reopen`, `/retry`, `/stop`, `/reset`                    | Build it (checks the plan; building itself is the next step), back to the plan, retry a failed update, stop a planning turn, start over                                                                                                                                                                                                                   |
| `GET /dev/__studio/api/traces[/<id>[/details]]`, `GET /dev/__studio/trace-events` | The dev server's traces, read through Studio. Nothing else of the dev server's Studio API is passed on                                                                                                                                                                                                                                                    |

`/mcp` and `/api` refuse a request body over 1 MB with 413.

Studio keeps its own state outside the app, in `~/.fast/studio/<hash of the app's real path>/`
(0700; `FAST_STUDIO_HOME` moves it): the session, the MCP config, the plan, the build, threads,
the provenance ledger and History's previews. Inside the app, a command Claude runs could move
`.fast` aside and write files Studio trusts; out here it cannot. An app's older `.fast/studio` is
moved in once, plain files only, and removed.

While it runs, Studio writes `session.json` (port, token and pids, created 0600) and `mcp.json`
(a Claude Code config for the stdio server) in that folder. They are removed however Studio
ends: Ctrl+C, SIGTERM, a closed terminal (SIGHUP), or a crash, which also stops the dev server. A
Studio that starts beside the files of one that died stops that old dev server, only if its
command line is still `fast dev` for this app, and removes them.

### MCP tools

Read tools describe the live app. None of them runs the app's code in Studio's process:

| Tool              | Input                              | Returns                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_routes`     | none                               | Every page, API handler, socket, layout and middleware: `path` in `[id]` syntax, router `pattern`, `kind`, `renderMode` (the resolved mode for a page that declares none), `renderModeDeclared`, `renderModeSource` (`declared`, `auto` or `resolving`), `renderModeLabel`, `renderModeReason` and `renderModeAt` for pages, `params`, `methods`, `file` |
| `read_schema`     | none                               | The entities in `db/index.ts`, read from source: table and fields (type, primary key, not null, unique, default), and the migration files                                                                                                                                                                                                                |
| `read_config`     | none                               | The resolved `fast.config.ts` with secret-looking values (`secret`, `password`, `token`, `apiKey`, ...) redacted, and where                                                                                                                                                                                                                              |
| `last_error`      | none                               | The dev server's most recent error with `file`, `line` and `column` in the app, and the output around it                                                                                                                                                                                                                                                 |
| `recent_requests` | `limit?` (1 to 200), `errorsOnly?` | Method, path without query string, status, duration, span count. Timings only                                                                                                                                                                                                                                                                            |
| `trace`           | `id`                               | One request's spans with start and duration. Timings only: no SQL text, bodies, headers or cookies                                                                                                                                                                                                                                                       |
| `project_status`  | `runCheck?`                        | App state, dev server state, last error, and the last type check (`runCheck: true` runs `fast types` and `tsc --noEmit`)                                                                                                                                                                                                                                 |

Build tools write plain Fast code and return `{ files: [{ path, action }], notes }`, where
`action` is `created`, `edited`, `overwritten` or `removed`:

| Tool            | Input                                                                                      | Writes                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_entity` | `name`, `fields: [{ name, type: text \| integer \| real \| boolean, required?, unique? }]` | The table in `db/index.ts` (created if missing), `db/migrations/NNNN_create_<table>.sql` and `.down.sql`, `server/<table>.server.ts` with `list`, `get` and `create` rpc functions |
| `add_route`     | `kind: page \| api \| layout \| middleware`, `path`, `renderMode?`, `title?`, `methods?`   | `routes/<path>/index.tsx`, `routes/<path>.ts` (inputs declared with `route()`), `_layout.tsx` or `_middleware.ts`, then route types                                                |
| `add_auth`      | none                                                                                       | create-fast's auth option: `/login`, `/logout`, and `/admin` behind middleware                                                                                                     |
| `add_socket`    | `path`                                                                                     | A route file exporting `socket = defineSocket(...)`                                                                                                                                |
| `add_flow`      | `name`, `states?`                                                                          | `flows/<name>.flow.ts`, states in order with `next` and `back`                                                                                                                     |
| `add_seo`       | none                                                                                       | create-fast's SEO option: the `seo` block and `server.origin`, `public/og.png`, the stock `robots.txt` removed                                                                     |
| `add_deploy`    | none                                                                                       | create-fast's deploy option: Dockerfile, `.dockerignore`, CI workflow, `server.health`                                                                                             |

Every build tool also takes `overwrite?: boolean`.

### Claude in the workbench

Studio runs the user's own `claude` CLI (found on `PATH`) once per message, headless, in the
app's folder. It never passes or stores an API key; Claude Code uses whatever login the user has.
The prompt goes on stdin. A thread's first message creates its session, later ones resume it:

```bash
claude -p --output-format stream-json --verbose \
  --mcp-config ~/.fast/studio/<hash>/mcp.json --strict-mcp-config \
  --permission-mode dontAsk --permission-prompts none \
  --setting-sources "" --settings '<Studio settings JSON>' \
  --session-id <uuid>            # or --resume <uuid> on later messages
  --allowedTools "Read(./**)" "Edit(./**)" Glob Grep mcp__fast__<each Fast tool> \
    "Bash(bun run check)" "Bash(bun run test)" "Bash(bun test)" "Bash(bun run build)" \
    "Bash(bun run db:migrate)" "Bash(bunx tsc --noEmit)" "Bash(bun run types)" \
  --disallowedTools "Edit(.git/**)" "Edit(.claude/**)" "Edit(.fast/studio/**)" "Edit(node_modules/**)" \
    "Edit(package.json)" "Edit(bun.lock)" "Edit(bunfig.toml)" "Edit(.npmrc)" "Edit(.gitattributes)" \
    "Edit(.env*)" "Edit(**/.env*)" "Edit(CLAUDE.md)" "Edit(**/CLAUDE.md)" "Edit(.gitignore)" \
    "Edit(**/.gitignore)" "Edit(.fast/flows-versions/**)" "Edit(.fast/flows.db*)" "Edit(.fast/dev-mail*)" \
    "Read(.fast/studio/**)" "Read(.env*)" "Read(**/.env*)" \
  --append-system-prompt "<you are building a Fast app; prefer Fast's MCP tools; run the checks>"
```

| Part            | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompts         | Nothing ever prompts: `--permission-prompts none` denies anything that would. (Claude Code switches `dontAsk` back to its default mode when `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` is set, and says so on stderr; denials are the same)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Commands        | Bash runs only `bun run check`, `bun run test`, `bun test`, `bun run build`, `bun run db:migrate`, `bunx tsc --noEmit` and `bun run types`, exactly as written: no arguments added, nothing chained or piped. `dontAsk` denies anything else instead of prompting. Commands Claude Code itself treats as read-only (such as `ls` or `cat`) are not prompted for, but they too stay in the sandbox and inside the app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Sandbox         | Every Bash command runs in Claude Code's sandbox (Seatbelt on macOS): no network at all, writes only inside the app and the temp folder, and never to the paths above that Claude may not edit (the sandbox also protects git config and hooks itself). There is no unsandboxed retry, and a turn fails rather than run Bash unsandboxed. The real bun is put first on `PATH`, then a Studio-owned folder (in the temp folder) with `node` linked to that same bun for scripts with a node shebang such as `tsc`; both are readable in the sandbox, so the checks run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Settings        | No user, project or local Claude settings are loaded (`--setting-sources ""`), so neither your global allow rules nor an app's `.claude/settings*.json`, including one Claude writes, can widen a turn or add a hook. Studio passes its own with `--settings`: `disableAllHooks`, `permissions.defaultMode: "dontAsk"`, the deny list above without its two `.env` reads (Claude Code turns the settings' deny rules into the sandbox's too), `blockReadsOutsideWorkingDirectories` and `blockWritesOutsideWorkingDirectories`, and bypass mode disabled. Managed (organisation) settings still apply. Only Fast's MCP server is loaded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Files           | Read and edit only inside the app (`Read(./**)`, `Edit(./**)`; an Edit rule also covers Write). Never edited: `.git`, `.claude`, `.fast/studio`, `.fast/flows-versions`, `.fast/flows.db*`, `.fast/dev-mail*`, `CLAUDE.md` and `.gitignore` at any depth, `node_modules`, `package.json`, `bun.lock`, `bunfig.toml`, `.npmrc`, `.gitattributes`, `.env*`. Never read by Claude's own tools: `.fast/studio` and `.env*`, at the root or in any folder (key names are still visible in `env.ts` and `.env.example`). Sandboxed commands may read `.env*`, because Bun loads `.env` into every command and the build reads it for client keys, but nothing writes it. A command's output can therefore show a value to Claude: Studio replaces each value of 8 or more characters from the app's `.env` files (not `.env.example`), as printed or JSON-escaped, base64 or hex, with `[redacted]` in what its UI shows, its threads keep and `build.json` holds. That is all it hides: the value has still reached Claude's context, so it is sent to Anthropic's API and kept in Claude Code's own transcript under `~/.claude/projects`. A checkpoint refuses to commit a file holding an `.env` value that looks like a secret (a key naming one, a URL with credentials, or a long generated-looking value), and names the file. The rest of `.fast` is the app's generated output, so `bun run build` can write `.fast/dist` and the route and icon types; `bun run db:migrate` writes the dev database the app's `db/index.ts` names (`db/app.db` by default). Claude asks the user to add a dependency rather than editing `package.json`, so it cannot change what those scripts run |
| Checkpoint      | Before each message, a commit on the current branch of every change in the app's folder (never `.fast` or `node_modules`), `fast studio: checkpoint before "<thread>"`. Studio's git reads no system or global config (only your name, email and global excludes file, read without running anything), forces off hooks, fsmonitor, signing, the untracked cache and `file://` transport, and runs each command with a timeout. It will not run git at all in a repository whose own config names a program (`core.fsmonitor`, `core.hooksPath`, a filter driver, `sshCommand`, a pager or editor, a credential helper, an include, and the like): the turn then runs without a checkpoint and says why. With nothing changed, the checkpoint is the current HEAD                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Secrets         | A checkpoint never holds `.env*` (but `.env.example`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_*`, `credentials.json`, `service-account*.json`, `.netrc`, `*.db`, `*.db-*`, `*.sqlite*` or `.npmrc`, whatever `.gitignore` says, even one you already track; changed-file lists and undo leave them alone too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| No git          | A one-time banner offers to set git up (`git init`, a `.gitignore` listing the secrets above when there is none, an initial checkpoint). Until then messages run without a checkpoint and cannot be undone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| After a message | The files changed since the checkpoint, each labelled Fast tool (the provenance ledger has it from this turn and it is unchanged), Fast tool then Claude, or Claude                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Undo            | Commits the current state as a checkpoint, then restores the folder to the message's checkpoint and commits that, so an undo can be undone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Threads         | `threads/<id>.json` in Studio's state folder (0600): title, Claude session id, and each message's prompt, text, tool calls, files and checkpoint                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Environment     | `claude` gets only `PATH` (the real bun first, then the system's folders), `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`, `TMPDIR`, `CLAUDE_CONFIG_DIR`, its own auth (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`) when set, and proxy settings (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`). No `AWS_*`, `GITHUB_*`, `GIT_*`, `NPM_*` or app secrets. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` keeps Claude's own credentials out of the commands it runs. Claude Code on Bedrock or Vertex, which needs cloud credentials, is not supported in Studio yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| One at a time   | A second message while one runs is refused. `claude` runs in its own process group: Stop, a turn's timeout (15 minutes; `FAST_STUDIO_TURN_TIMEOUT_MS` to change it) and Studio exiting end the whole group, its MCP server and any command it started included, and whatever a finished turn left running is ended too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### Onboarding

In a folder with no `package.json`, or in the base `bun create fast --studio` wrote (one commit,
"New Fast app, ready for Studio", and nothing changed since but `bun.lock`), Studio shows
onboarding instead of the workbench: "What
should we build?", with a sketch or spec to attach (read in the browser, kept on this machine), a
site you like (passed to Claude as text; Studio never opens it), examples, and "Prefer forms?".

Start runs one planning turn of your own `claude`, read-only, with a fixed JSON schema:

```bash
claude -p --output-format json --json-schema '<the plan schema>' \
  --tools Read,Glob,Grep --strict-mcp-config \
  --permission-mode dontAsk --permission-prompts none \
  --setting-sources "" --settings '<hooks off, the deny list, no reads or writes outside>' \
  --no-session-persistence --disable-slash-commands \
  --allowedTools "Read(./**)" Glob Grep \
  --disallowedTools Bash Edit Write NotebookEdit WebFetch WebSearch Task \
    "Read(.fast/studio/**)" "Read(.env*)" \
  --append-system-prompt "<plan only; ask only questions that change the design>"
```

The description goes on stdin to that process and nowhere else. The answer is validated against
the schema (app name, a message, surfaces, category, capabilities, entities with typed fields and
relations, routes by surface, flows, 2 to 7 domain questions with a recommended option, and
assumptions). An invalid or missing answer opens the forms with a note saying what was wrong.
The schema states every limit (at most 12 assumptions, 7 questions, 5 options a question, 30
entities, 80 routes, 20 flows), and the planning prompt repeats them. A list Claude still returns
longer than its limit keeps its first items, and overlong prose is cut, so a later turn is never
refused for one assumption too many; a wrong type, an unknown entity or a name that cannot become
code still fails the turn.

Then one conversation beside a live blueprint (pages by surface, data, flows, what is built in,
production readiness). Each answer is recorded at once and applied by a later planning turn,
one at a time, while you keep answering; what a turn added is marked new. Choosing the option a
question has already is a no-op; choosing another replaces it, and only the latest choice waits
for Claude. While an answer is being sent, the chosen option shows pressed and the others take no
click. Every item in the
blueprint can be changed or removed. "Prefer forms?" shows the same question graph as a form:
surfaces, one of 14 categories, capabilities ticked by the category, and follow-ups only for what
is ticked, each with a default, so skipping always works. The plan lives in
`plan.json` in Studio's state folder (0600), so a refresh or a restart resumes. Nothing of the app is written
during onboarding.

### Build it

Build it checks the plan is complete, then checks it again at the build boundary: the app's name,
every entity, field and route, and every role pass the same name and path rules the MCP build
tools use (no reserved words, globals, prototype keys, automatic fields, traversal, dot or
underscore segments), whoever edited `plan.json`. Then, in order:

1. **The base app**, when the folder has none, or still holds the untouched base
   `bun create fast --studio` wrote (whose files Studio removes first, keeping `node_modules`):
   create-fast's own scaffold function with the plan's
   answers (Tailwind or plain CSS, sign-in, SEO, deploy), a `check` script (`fast types && tsc
--noEmit`), `bun install`, the users table (`email`, `name`, `role`) through `create_entity`
   when the app signs people in, `git init`, and one commit, "New Fast app". An app that signs
   people in gets a dev sign-in: `server/sign-in.ts` reads and sets an unsigned `user` cookie
   holding an email, and works only in the dev server Studio starts, which sets
   `FAST_STUDIO_DEV_SIGN_IN=1` in its environment. It reads that at run time under a name no build
   inlines, so every other server, `fast start` of a build made with any `NODE_ENV` included,
   throws with a message to use `@fast/session`. `routes/login.tsx` signs in by email through it,
   and `tests/sign-in.test.ts` proves the refusal of `Cookie: user=admin@x` on every check. Outside the Fast repo
   it installs the local release matching create-fast's version, as `bun create fast` does.
2. **A branch**: a checkpoint of the current branch, then `studio/build-<id>` from it. Nothing else
   is switched or touched; an app inside another repository is refused.
3. **One Claude build turn** on that branch, with the same command line, permissions, sandbox,
   minimal environment and Stop as any Studio turn, a 45-minute limit
   (`FAST_STUDIO_BUILD_TIMEOUT_MS`), and a system prompt that adds the build's rules: use Fast's
   tools for entities, routes, sockets and flows, write the domain code, run `bun run db:migrate`
   after a schema change, run `bun run check`, `bun test` and `bun run build` (which also catches
   server code in the browser bundle) and fix what fails, add no dependency, end with "Left for
   you".
   The validated plan reaches Claude as JSON on stdin.
4. **Studio's own checks**, whatever Claude said it ran: `bun run db:migrate`, one dev user per
   role in the dev database (`<role>@studio.invalid`), `bun run check`, `bun run build` and the
   app's tests, each with a minimal environment (no cloud, git or npm credentials, no
   `DATABASE_URL`) and a timeout that kills its process group. They run the code Claude wrote,
   so they run in Anthropic's sandbox-runtime (`@anthropic-ai/sandbox-runtime`: Seatbelt on
   macOS, bubblewrap on Linux): no network, writes only in the app and a temp folder (never
   `.git`, `.claude`, `node_modules`, `package.json`, `bun.lock`, `bunfig.toml`, `.npmrc` or
   `.env`), and no reads of `~/.ssh`, `~/.aws`, `~/.claude`, the keychains, other credential
   files or Studio's state. Where the sandbox cannot start, Studio runs nothing and the build
   screen says why, with "Run checks without a sandbox" for the person to choose. Then every
   page and GET API route on the running dev server, as everyone and as each role, dynamic ones
   with an id from the dev database. Server errors and 404s are listed. The dev server they
   open runs in its own sandbox, described above.

The build screen streams each step under its section (config and security, data, sign-in and
payments, domain rules, pages, checks), labelled Fast tool, Claude or Studio with file counts,
beside the running app. "Viewing as" signs the app frame in as each role; "Try these" opens one
page per flow of the plan as the role it names; "Left for you" lists what the plan left for later,
placeholders (payments, the dev sign-in), Claude's own list, and every failing check or route.

- **Keep this app** merges the branch into the one it came from: a fast-forward when that branch
  has not moved, otherwise a merge commit; a conflict aborts the merge and changes nothing. Then
  it switches back and deletes the build branch. Nothing is forced or rewritten.
- **Ask for changes** goes back to the plan with the branch still checked out; Build it then runs
  another turn on the same branch, in the same Claude session.
- **Discard** switches back and deletes the branch.
- **See the diff** lists every file the branch changed, committed or not, with who wrote it
  (Fast tool, Claude, or a Fast tool then Claude) and its diff. Secrets are never listed.

The state lives in `build.json` in Studio's state folder, so a refresh shows the same build. Its branch names are checked on load (`studio/build-<hex>`, a base git accepts as a branch, a full sha) and a file that fails is dropped; a Studio stopped
mid-build shows what was built until then.

**How "Viewing as" signs in.** A sign-in through the app's own login would need the app's cookies,
which a third-party frame does not get. Under `fast studio` only, `fast dev` has
`POST /__fast/studio/sign-in`: it takes a one-time ticket Studio signs with a key derived from its
token (the token itself never reaches the app; the key is removed from the environment before any
app code loads), valid for a minute, used once, and only with `Origin` one of Studio's own. It sets
`user=<role>@studio.invalid`, the cookie the build's sign-in reads. `fast dev` without Studio has
no such path, and `fast build` stubs the module out of the server bundle, so `fast start` never has
it. Under Studio the dev server also marks the app's cookies `SameSite=None; Secure; Partitioned`,
so they work inside Studio's frame and stay in a jar of Studio's own: the app opened in its own tab
keeps its own cookies. Safari refuses third-party cookies in the frame; use Chromium or Firefox.

### History

Every commit of the app's branch, Studio's (each carries a `Made-by: Fast Studio` trailer) and
your own ("you"), with the files each changed and who wrote them, and the build branches.

- **Preview here** checks the commit out in a temporary worktree in Studio's state folder,
  sharing the app's `node_modules`, and runs its own dev server beside the app. Stop removes it.
- **Undo only this** saves a checkpoint, then reverts that one commit as a new commit. A revert that
  conflicts with later changes is abandoned and nothing changes; a kept build's merge is rewound,
  not reverted.
- **Rewind to here** saves a checkpoint, then puts the app's files back as they were at that commit
  as a new commit. Every later commit stays reachable.

### Project settings

Settings in the top bar. Two sections:

- **Describe.** The app's original description, as onboarding kept it, and what was added since.
  "Add to the description" takes what changed ("we now also rent items out, with a deposit");
  Propose changes runs one planning turn of your own `claude`, the same read-only command line,
  schema and validator as onboarding, with a prompt holding the original description, earlier
  additions, the new text and the app as it is now: the plan's entities, routes and flows, plus
  the tables in `db/index.ts` and the pages and APIs under `routes/` (Claude may read the app's
  files too). Claude returns only what is new; Studio drops anything the app or plan has already
  (entities by name, singular or plural; routes by path, params by place; flows by name) and
  lists what it left out, so nothing existing is removed or changed. A new entity may relate to an
  existing one. The proposal shows the new entities, routes, flows, the capabilities it turns on
  and its questions. **Plan it with Claude** adds it to the plan, the new parts marked, and opens
  the plan conversation with a banner; there you answer its questions or edit the blueprint, and
  Build it builds only the new part on a new `studio/build-<id>` branch, with the original
  description appended to, never replaced. Its build prompt lists the new part and the whole plan
  as context, and tells Claude to keep every existing page, entity, flow and test. **Back to
  settings** puts the plan back as it was; Start over is hidden meanwhile. **Discard** drops the
  proposal. Keep, Discard and See the diff work as for any build.
- **Capabilities.** Each of the ten capabilities, on or off (from the plan, or for an app made
  without Studio, from its code), with the files that look like they use it. **Turn off** records
  it off in the plan and deletes nothing: it lists the files that still use it, to remove yourself
  or ask Claude to. **Turn on** writes code, so it goes through Describe: it fills in "We now also
  need ..." for you to propose.

Settings is refused while a build runs or waits to be kept. Its state is `settings.json` in
Studio's state folder (0600); a Studio stopped mid-proposal keeps the text and says so.

## Why

**Studio has to outlive the app.** Inside `fast dev`, Studio dies with the dev server, which is
exactly when you want it: after a bad edit, a crash, or before the app has routes. As its own
process it restarts the dev server (backoff from 0.5 s doubling to 10 s, reset after 10 s up) and
reports what broke.

**Studio can change your code, so it is locked down like Jupyter.**

- **Loopback only.** It binds `127.0.0.1`. Another interface needs `--host` and `--unsafe-host`.
- **A token per run.** 256 random bits, compared in constant time. Every HTTP request and
  WebSocket upgrade needs it as `Authorization: Bearer <token>`, `X-Fast-Studio-Token`, or the
  cookie. The first visit with `?token=` sets an `HttpOnly`, `SameSite=Strict` cookie named for the
  port and redirects to the same URL without the token.
- **Host and Origin checks against DNS rebinding.** A page on `evil.example` that rebinds its name
  to 127.0.0.1 sends `Host: evil.example:4700`; Studio answers 403 before looking at the token.
  `Origin`, when sent, must be `http://127.0.0.1:<port>` or `http://localhost:<port>`.

**Claude builds with Fast's own generators.** The auth, SEO and deploy tools call the functions
create-fast scaffolds with, so a tool-built app matches a scaffolded one byte for byte. A build
tool:

- never overwrites a file unless called with `overwrite: true`, and writes a batch all or nothing;
- refuses `..`, absolute paths, and any symlink on the way, dangling or not; it writes to a new
  file beside the target and renames it into place after checking again, so a link swapped in
  meanwhile is not followed;
- puts user text into code only as a string literal (a page title is `{"..."}`, never raw JSX),
  refuses JavaScript reserved words as names, and parses every `.ts` and `.tsx` file it wrote,
  rolling back on a parse error or a broken route table;
- records each file in `provenance.json` in Studio's state folder, so Studio can label it as written by a Fast
  tool.

**Known limitations of the security model:**

- **The cookie is scoped to the host, not the port.** Browsers send cookies for `127.0.0.1` to
  every port on it, so any other local server you visit (your app, another tool) receives the
  Studio cookie in its requests. Each Studio's cookie is named for its port, but the value is the
  token. Treat other servers on 127.0.0.1 as able to read it.
- **Provenance is advisory.** The ledger records what a Fast tool wrote and a hash of it; anyone
  who can edit the app can edit the ledger. It labels files, it does not prove who wrote them.
- **The app frame.** Under `fast studio`, the dev server lets Studio's own loopback origins frame
  its pages (`frame-ancestors`) and loads a small dev-only helper that reports the page path and
  Alt-clicked elements to those origins with `postMessage`. Without `fast studio` nothing changes.
  Studio frames the app on the other loopback name (`localhost` when Studio is open on
  `127.0.0.1`), so the Studio cookie is never sent to the app, and with
  `sandbox="allow-scripts allow-same-origin allow-forms allow-popups"`, so the app cannot navigate
  Studio. Studio accepts a message only from that frame, in the helper's exact shapes, clamps every
  string to 200 characters, and shows the exact text a picked element adds to the next message
  before it is sent. The frame is a different site from Studio, so under Studio the dev server
  marks the app's cookies partitioned (see "How Viewing as signs in"); Safari still refuses them.
- **Studio's referrer policy is `strict-origin`.** The app frame and the sign-in form send Studio's
  origin, never a path or query, so the dev server can check where a sign-in came from.
- **Inspect hides the Studio cookie.** Any `fast_studio_*` cookie in a request's details is shown
  as `[hidden by Studio]`.
- **The dev server's own Studio API is unauthenticated.** `fast dev` serves `/__studio/api/*`
  (requests, traces with their details, the database panel) on its own port with no token, as it
  did before `fast studio` existed. `fast studio` reads traces from it. Anything that can reach
  the dev server's port can call it; `studio: false` in `fast.config.ts` turns it off.

## How to use

```bash
cd my-app
fast studio
# 🎨 Fast Studio: http://127.0.0.1:4700/?token=...
```

Open the printed URL. The App area shows the running app live, with a route bar: the live tree of
layouts, page and component instances on the left, the Inspecting panel on the right, and the last
10 seconds of events below (see [Live view](/docs/studio/overview#live-view)). X-ray, Boundaries
and Off switch how the app is drawn; click or hold Alt and click an element to select it with its
component and `file:line`. The app's pages carry no mini studio here: the App area replaces it.
Ask Claude from the bar at the bottom; Cmd J (Ctrl J) or Bar / Side / Full switches between the bar, a sidebar and full screen with every thread, remembered per app.
Inspect is Studio 2's request list and waterfall, with "Explain this trace". The Proof chip shows
whether the shown page sent its security headers (CSP, `X-Content-Type-Options`,
`Referrer-Policy`) and its server time, from its latest trace. Map, Data and Flows say what is
coming; History lists every commit with undo, rewind and preview; Settings re-describes the app.

Open in editor in the Inspecting panel asks the dev server to run `$FAST_EDITOR`, else `$EDITOR`.
When the dev server runs sandboxed, a GUI editor that cannot start inside the sandbox does not
open.

A new app can start here: `bun create fast my-app` asks "Build in Studio or in the terminal?"
(`--studio` skips the question), writes Studio's base app, installs it, commits it and prints
`bunx fast studio --open`. Studio opens on onboarding.

Without Claude Code installed or signed in, Studio shows the command to run and everything else
works.

You can also connect Claude Code to the running Studio yourself, with the config it wrote (stdio, no token on the
command line; the stdio server forwards to the running Studio, or runs on its own when none is):

```bash
claude --mcp-config ~/.fast/studio/<hash>/mcp.json   # fast studio prints the path
```

Or over HTTP with the printed token:

```json
{
  "mcpServers": {
    "fast": {
      "type": "http",
      "url": "http://127.0.0.1:4700/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

What a Studio turn can and cannot do, plainly:

- It can read and edit the app's source, call Fast's MCP tools, and run the app's checks, tests,
  build and type generation.
- Tests and checks run code Claude wrote (a test file, a script), so they run sandboxed: no
  network, and no writes outside the app or to its git, Claude, package or secret files.
- It cannot read or change files outside the app, change `package.json`, the lockfile,
  `bunfig.toml`, `.npmrc`, `.env*`, `.git` or `.claude`, install packages, run git, reach the
  network from a command, or load your own Claude settings, hooks or other MCP servers.
- Fast's MCP server itself runs outside the sandbox, as Studio's own code; its build tools only
  write inside the app.
- Claude Code's own read-only commands still run, inside the sandbox.

Caveats:

- `recent_requests`, `trace` and `last_error` need the supervised dev server; `fast studio mcp`
  without a running Studio says so.
- `add_auth` installs the demo login (a plain cookie). Move it to `@fast/session` before shipping.
- `create_entity` writes the migration but does not run it: `bun run db:migrate`.
- The build tools need create-fast beside `@fast/cli`, as in this repository.

## Compared with

|                                 | Fast                                                                                                           | Next.js                                                 | Astro                                                   | TanStack Start                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| Where the dev tools run         | `fast studio`, a separate process that supervises the dev server and survives its crashes                      | An overlay inside the page, served by the dev server    | A toolbar inside the page, served by the dev server     | Devtools inside the page                                |
| Agent access to the running app | Fast's MCP server: routes, schema, config, last error, traces, and build tools over the framework's generators | Not part of the dev server described here; see its docs | Not part of the dev server described here; see its docs | Not part of the dev server described here; see its docs |
| Access control on the dev tools | Loopback bind, per-run token, Host and Origin checks                                                           | Whoever can reach the dev server                        | Whoever can reach the dev server                        | Whoever can reach the dev server                        |

## Examples

Add a data model and its page from Claude, or by hand over HTTP:

```bash
curl -s http://127.0.0.1:4700/mcp \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_entity",
       "arguments":{"name":"post","fields":[{"name":"title","type":"text","required":true}]}}}'
```

```json
{
  "files": [
    { "path": "db/index.ts", "action": "edited" },
    { "path": "db/migrations/0002_create_posts.sql", "action": "created" },
    { "path": "db/migrations/0002_create_posts.down.sql", "action": "created" },
    { "path": "server/posts.server.ts", "action": "created" }
  ],
  "notes": ["Run bun run db:migrate (fast db:migrate) to create the posts table."]
}
```
