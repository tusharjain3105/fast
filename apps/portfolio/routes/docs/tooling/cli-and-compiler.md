---
title: "CLI, compiler and Studio"
---

# CLI, compiler and Studio

`fast` is the only binary. The compiler runs inside it. Studio is a database browser it can launch.

## API

`fast` is not on your PATH inside a project. Run these as `bunx fast <command>`,
or through the project's scripts (`bun run dev`, `bun run db:migrate`).

```bash
fast create <name>       # scaffold a new project
fast dev                 # development server with HMR
fast build               # production build
fast build --compile     # production build, plus a standalone binary
fast build --no-audit    # skip the client bundle audit
fast start               # serve a production build
fast config [--json]     # print the resolved fast.config.ts
fast types               # write .fast/routes.d.ts and each route's ./$types, then exit
fast env example [--check] # write .env.example from env.ts (--check: fail if stale)
fast studio [dir]        # Studio on 127.0.0.1:4700 with a token, supervising fast dev
fast studio mcp [dir]    # the Fast MCP server over stdio, for Claude Code
fast upgrade             # move the app to the newest local release
fast patch [--dry-run] [--force]   # security advisories for the installed @fast/*; update to the fix
fast patch --status [--port <n>]   # a running server's patch level and shields
fast --version           # print the CLI version

fast db:new <name>       # create the next db/migrations/NNNN_<name>.sql and .down.sql pair
fast db:push             # apply db/index.ts directly, development only
fast db:migrate          # apply pending db/migrations/*.sql files; generates nothing
fast db:rollback         # revert the most recent migration with its .down.sql
fast db:seed [--reset]   # run db/seed.ts

fast flows [--db <path>] [--json]            # flows, live runs per state, failing effects
fast flows show <run-id>                     # a run's timeline
fast flows retry <run-id> <effect>           # run a failed effect again
fast flows cancel <run-id>                   # end a live run in cancelled
fast flows send <run-id> <event> [json]      # send a server event
fast flows advance <run-id> <duration>       # development only: move its timers earlier
fast flows upgrade <flow> [--from <v>] [--map old:new]
```

Compiler, from `@fast/compiler`:

```ts
function transform(filename: string, source: string, options?: TransformOptions): TransformResult;
function stripServerExports(filename: string, source: string): StripServerExportsResult;
```

What `transform` does to your source:

| Input                                                | Output                                                         |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| JSX element                                          | An `h()` call                                                  |
| JSX expression `{count.value}`                       | Wrapped in `compute()`, which is what makes it reactive        |
| `onClick={fn}`                                       | A handler id, plus `data-fast-ev` on the element in SSR output |
| `onMount`, `onUnmount`, `onRender`, `onBeforeRender` | `registerLifecycle` calls                                      |
| `onClickOutside`, `onVisible`, and the other seven   | The matching `register*` call                                  |
| `key={item.id}` on a component                       | `data-fast-key` on the component's SSR root                    |

With `{ ssr: true }`, `transform` also compiles the module for the server: each HTML element becomes a precomputed string template with its dynamic values in place, and renders byte-identical markup to the default path. An element with both `class` and `className` keeps the default path, where the runtime joins them into one class list, `class` first. An `<a>` with `activeClass` keeps the default path too, where the runtime joins that class on the active link. An element whose dynamic attributes are all plain names (not `className`, `style` or an `on` handler) also gets a renderer of its own, which writes the markup in one concatenation when every value is plain text, a number or already rendered markup, and hands anything reactive to the template. The CLI applies it to server modules only; a browser never receives this output.

`stripServerExports` removes method exports by span, across every export form, which is how a `.server.ts` becomes a client stub.

`fast.config.ts` keys, with their types and defaults, are in [fast.config.ts](/docs/tooling/config). The ones this page covers: `ssr.templates` compiles server modules' markup to string templates (`false` renders every element through the JSX runtime), and `dev.fastUpdateNotice` has `fast dev` say when Fast's own server code changed under it.

`FAST_SSR_TEMPLATES` overrides `ssr.templates` in either direction: `0` or `false` turns it off, `1` or `true` turns it on. Any other value is ignored with a warning.

The build also runs a bundle audit over the emitted client chunks and fails when server-only content appears. Apps can carry an exemption in `package.json`, which must state why.

## Why

**oxc-parser plus MagicString, not a full AST rewrite.** The compiler parses to find spans and patches the original source in place rather than regenerating it from a tree. That preserves formatting, keeps source maps honest, and means a construct the compiler does not care about passes through untouched instead of being reprinted slightly differently.

**The compiler decides what is reactive, from names it can see.** A JSX expression is wrapped in `compute()` only when it contains a `.value` read, a conditional or logical operator, or an identifier assigned in the same file from a reactive factory. `state()` and `compute()` results are signals, so a bare `{name}` becomes `compute(() => name.value)`. `store()`, `form()`, `query()`, `channel()` and `live()` results are roots whose members are reactive on their own, so `{f.name.error}` and `{q.loading}` are wrapped with nothing appended. Anything else is left alone: `{item.label}` on a plain object is not a `Computed`. A test fails when `@fast/core` exports a factory the compiler does not know, which is how `form()` went unnoticed before.

Optional chaining reads the same as the plain form: `{preset.value?.heading}`, `{preset?.value?.heading}`, `{s.user?.name}`, `{s.list?.[0]}` and `{fn?.()}` are wrapped wherever the same read without `?.` is, in children, attributes, component props and `<Show when>`. A bare signal inside an expression gets `.value` too, so `<Show when={!!preset}>`, `{!open}`, `{open && <Panel />}`, `{open ? a : b}` and `{mode === "edit"}` all follow the signal's value rather than testing the signal object, which is always truthy.

Imported names cannot be classified at compile time. A member read on an import (`{shared.user?.name}`) goes through `_readImported()`, which returns a `Computed` only when the read touched a reactive source. A bare import that an expression tests (the operand of `!`, either side of `&&`, `||` or `??`, a conditional's test, a comparison's operand) is passed through `_unwrapImported()`, which reads `.value` from a `state()` or `compute()` and returns anything else as itself, so `<Show when={!!authPreset}>` toggles when `authPreset` is an imported `compute()`. An import passed to a call or used alone (`{authMode}`) keeps its identity.

The decision is per file and per name, so two shapes are not seen. A field forwarded as a prop (`<FieldError field={f.name} />` reading `{props.field.error}`) is not tracked, because `props` was not assigned from a factory. A destructured field (`const { name } = f`) is not either. In both cases write the read yourself: `{compute(() => props.field.error)}`. Wrapping every expression that is not provably static would close these holes, and it would also allocate a `Computed` for every `{item.name}` inside a `<For>`, in the hot path the framework exists to be fast in.

**`bind:value=` and `bind:checked=` are the only two way positions.** Plain `value=` and `checked=` are wrapped like any other attribute, so they are one way. Under `bind:`, a `state()` signal or a `form()` field reaches `h()` as itself, and a `store()` member (including a `<For>` item's) becomes `{ get value() { return s.x }, set value(v) { s.x = v } }`, which stays reactive and writes back. Any other source, any other `bind:` name, and `bind:` on a component or on an element without that attribute fail the compile with the file, line and column. See [form](/docs/reactivity/form) for the control matrix.

**Handler ids rather than inline attributes** is what makes server rendering possible at all. A function cannot be an HTML attribute, so the compiler assigns an id and hydration matches it up. The ordering sensitivity that follows is covered in [hydration](/docs/rendering/modes-and-hydration).

**A route manifest with static imports.** The production build emits the route table as a generated TypeScript module with static imports rather than scanning the filesystem at runtime. Scanning works in development and breaks in a standalone binary, where the files are not on disk. Static imports mean the bundler includes every handler and the binary is self-contained.

**One bug worth naming, because it cost a day.** A swallowed exception in the SSR transform's error path returned untransformed source, so hydration markers silently dropped from 86 to 33 and the symptom appeared in the browser as a DOM insertion error. The lesson recorded in this repo is: run `oxlint` before chasing browser symptoms. It named the undefined reference in a second.

## How to use

```bash
bun create fast my-app
cd my-app
bun install
fast dev
```

`fast dev` transforms on demand, serves the client bundle, and hot-reloads. It hot-reloads your app's files, not Fast's own server code, which it loaded when it started. When a `@fast/*` package changes under it (a `git pull`, an upgrade, a framework edit), it prints one notice in the terminal and the browser console:

```
[fast] Fast was updated (@fast/core/src/router/match-path.ts); restart `fast dev` to use it.
```

The browser runtime needs no restart: `fast dev` reads and compiles it from disk on every request. To turn the notice off:

```ts
// fast.config.ts
export default { dev: { fastUpdateNotice: false } };
```

`fast build` produces the production bundle, the route manifest and the server entry, and runs the audit. `fast start` serves the result.

The server entry, `.fast/dist/server/index.js`, is a single file holding the app: its compiled routes and the route manifest. Fast itself is not in it: every `@fast/*` import is loaded from the app's `node_modules` when the server starts, so a patch release of Fast reaches a built app with a restart and no rebuild, and the bundle needs `@fast/cli` and `@fast/core` installed beside it, as the app's dependencies (create-fast lists them there, so a production install keeps them). `bun .fast/dist/server/index.js` starts the same production server as `fast start`, with the same environment (`PORT`, `HOST`, `NODE_ENV`, which defaults to `production`, and the env.ts check before any route loads), with no `fast` command needed. It serves the app folder it was built in, by its absolute path, and reads `fast.config.ts`, `public/` and the rest of `.fast/dist` from there, so run it where it was built. For a server that can move, use `--compile`.

`fast build --compile` does everything `fast build` does, then compiles the server into a
single executable at `.fast/dist/bin/server-entry`. The binary carries the route manifest, the
server, and the app modules `fast start` would otherwise import from source: `fast.config.ts`,
`flows/**/*.flow.ts`, `db/index.ts` and every `.server` module. It runs without `bun`, without
`node_modules` and without the CLI, and reads the same environment as `fast start` (`PORT`,
`HOST`, `NODE_ENV`, which defaults to `production`, and the app's own variables).

It serves the app folder it sits in (`<app>/.fast/dist/bin/`), or the one `FAST_APP_DIR` names,
and nothing about the machine it was built on, so the folder can move. From that folder it reads
the built output (`.fast/dist`) and `public/`; deploy those with it. In the app's own modules,
`import.meta.dir` (and `dirname`, `path`, `filename`, `url`) point into that folder, so a database
opened beside `db/index.ts` is found where it is on disk, not inside the binary. The compiler is
not loaded: the pages were compiled at build time. A build whose bundling or compile step fails
exits non-zero.

Server rendering compiles each page's markup to string templates, which is faster than walking every element through the JSX runtime and produces the same bytes. Whether it does is decided at `fast build` time: the build reads `ssr.templates` (and `FAST_SSR_TEMPLATES`), records its choice in `.fast/dist/ssr.json`, and `fast start` serves with that choice even if the config has changed since. `FAST_SSR_TEMPLATES` set when running `fast start` against a source tree still overrides it, with a warning when it disagrees with what the build recorded. It has no effect on a bundled server, `.fast/dist/server/index.js` or the `fast build --compile` binary: their pages were compiled into the bundle at build time, so set it for `fast build` instead. `fast dev` reads the config when it starts. To turn templates off:

```ts
// fast.config.ts
export default { ssr: { templates: false } };
```

`fast start` compresses HTML, JS, CSS, JSON and SVG responses of 1 KB or more: Brotli when the request accepts it, else gzip, else the plain bytes, with `Vary: Accept-Encoding` on every one of those types. It compresses the finished response, after the security headers and the CSP nonce or hashes, so a page with a nonce is compressed per response. A pre-rendered page, a public file and a constant handler are compressed once at startup and kept, within the same `publicMaxMemoryBytes` budget the public folder uses; one that does not fit is served as it is. A page with a public `Cache-Control` (a static or ISR page, a hashed client script) is compressed once per distinct body. A response that already has a `Content-Encoding`, sets `Cache-Control: no-transform`, sets a cookie, or answers a request that called `csrfToken()` is sent as it is; the last two keep a secret out of reach of a compression side channel (see the `server.compression` caveat in [configuration](/docs/tooling/config)). If compressing fails, the plain bytes are sent. The body is read whole before it is compressed, so a route that streams HTML or JSON should set `no-transform`. `fast dev` never compresses. Behind a proxy or CDN that compresses, turn it off:

```ts
// fast.config.ts
export default { server: { compression: false } };
```

One caveat: `fast start` does not check that the build is current. A stale `dist` is served silently, so make `build` and `start` adjacent in your deploy script rather than trusting whatever is on disk.

Studio:

```bash
fast dev       # Studio at http://localhost:3000/__studio, served by the dev server
fast studio    # Studio as its own process with the Fast MCP server; see tooling/studio.mdx
```

Its database panel browses tables, edits rows and runs queries against the development database. It is a development tool and expects to talk to a database you are willing to break. In an app with flows, its Flows and Mail panels show runs and caught mail; see [Studio](/docs/studio/overview).

### fast patch

Reads Fast's signed advisory feed (or the `FAST_ADVISORY_FEED` mirror; `off` turns it off) and lists each advisory that affects the `@fast/*` versions installed in `node_modules`: its id, severity, the installed and fixed versions, whether it carries a shield and whether its fix needs a rebuild. Then it moves every `@fast/*` the app lists to the lowest patch release that fixes them (they are released together, and `@fast/cli` depends on its exact `@fast/core`), never to another minor or major, rewriting each range in `package.json` (`^`, `~` and exact keep their form; a tag such as `latest` becomes `^<fix>`) and running `bun install`. It says what changed and to restart the server.

| Option                  | Does                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`             | Lists and says what would change; changes nothing                                                                                                                                                                                                           |
| `--force`               | Updates even with uncommitted changes to `package.json` or `bun.lock` (refused otherwise, in a git repository)                                                                                                                                              |
| `--status [--port <n>]` | Asks the server on `127.0.0.1:<port>` (default `PORT`, else 3000) for its local `/__fast/health` details: the versions it runs, what it was patched from, the feed and each shield's hit count. With no supervised server there, the feed's view of the app |

A `workspace:`, `file:`, `link:` or git range is not rewritten: move it yourself. A failed install puts `package.json` back.

| Exit code | Meaning                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| 0         | Nothing to do, or updated                                                                                     |
| 1         | Refused (uncommitted lockfile, a range it does not rewrite) or the install failed                             |
| 2         | An unknown option                                                                                             |
| 3         | No verified feed: `off`, no key pinned in this Fast version, or none fetched or cached                        |
| 10        | Advisories pending: listed, a dry run, a fix in another minor, or a server running a patch the lockfile lacks |

`fast dev` prints one line for each advisory affecting the installed version, and one when `.fast/patches` holds a patch release newer than the lockfile installs (production ran it, the repository does not have it); Studio shows the same lines. See [security patches](/docs/security/patches).

### fast flows

The [flows](/docs/server/flows) commands. They appear in `fast --help` only in an app
with flow files, and refuse to run without them unless `--db` names a database.

| Command                                   | Does                                                                                                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fast flows`                              | Each flow, its live runs per state (every state of the definition, built-ins included), then the failing effects: failed, or retrying after an error |
| `fast flows show <run-id>`                | The run, its timeline (events with masked inputs, the states they moved between, effects with tries and last error) and pending timers               |
| `fast flows retry <run-id> <effect>`      | Queues the run's failed effect, by name or id, to run now with its tries reset. Also takes one still backing off after an error                      |
| `fast flows cancel <run-id>`              | Ends a live run in `cancelled`: its timers are cancelled, queued effects still finish                                                                |
| `fast flows send <run-id> <event> [json]` | Sends a server event with optional JSON input; the flow's handler runs in the CLI                                                                    |
| `fast flows advance <run-id> <duration>`  | Moves the run's pending timers and idle time earlier, in development only                                                                            |

Every action is recorded in the run's history with the actor `cli`. Each command prints
text, or the same data Studio reads with `--json`. Times are ISO 8601 in UTC.

**Which database.** Without `--db`, the app's flow store: the database `db/index.ts`
exports, else `.fast/flows.db`. `--db <path>` opens any SQLite file the engine wrote,
such as a copy of production or the file of a stopped app; a missing file or one without
flow tables is refused and nothing is created. `fast flows` and `show` open it read-only;
no command ever creates or upgrades its tables, and a file whose flow schema is older
than the CLI is refused (start the app with this Fast version to upgrade it). Flows the file has but the app does not
define are listed without a graph, and `send` is refused for them, since only the flow
files have the handlers. `send` and `cancel` with `--db` run the flow code stored in that
database for each run's version (the code its deploy pinned), not this checkout's, and
never write this checkout's versions into it; a run whose version has no stored code
there runs this checkout's latest.

**Beside a running app.** Writes go through the engine's revision-checked step, so they
are safe while the app's runner works on the same file. The CLI never runs effects:
those `retry`, `send` or `cancel` queue are run by the app's runner, at once when it is
running, or on its next start.

**`advance` is for development only.** It is refused when `NODE_ENV` is `production`,
and on any store that is not the app's own development store: the database `db/index.ts`
exports, else `.fast/flows.db`, whether reached with or without `--db`. Finding that
path imports `db/index.ts`, as `fast dev` does. A production clock is never moved, even
on a copy.

Data and effect args are shown with the same fields masked as event inputs (`password`,
`code`, `otp`, `token` and the flow's `secret`), in text and in `--json`.

## Compared with

|                     | Fast                                 | Next.js                                 | Astro                          | TanStack Start    |
| ------------------- | ------------------------------------ | --------------------------------------- | ------------------------------ | ----------------- |
| Bundler             | Bun's, native                        | Turbopack (webpack previously)          | Vite                           | Vite              |
| Parser              | oxc, Rust                            | SWC, Rust                               | esbuild plus Vite              | esbuild plus Vite |
| Dev server start    | Fast, Bun runs TypeScript directly   | Fast with Turbopack                     | Fast                           | Fast              |
| Database commands   | Built into the CLI                   | None                                    | `astro db`                     | None              |
| Database GUI        | Studio database panel, in `fast dev` | None                                    | Astro Studio                   | None              |
| Bundle safety check | Yes, audit fails the build           | RSC boundaries enforced by the compiler | Structural                     | Compiler-enforced |
| Runtime             | Bun only                             | Node, and edge runtimes                 | Node, Deno, edge, via adapters | Node, and edge    |

The runtime row is the important one. Astro and TanStack Start deploy almost anywhere through adapters, and Next runs on Node and on edge runtimes across many hosts. Fast requires Bun, which buys native SQLite, native Redis, native WebSockets and a fast startup, and costs you every deployment target that does not offer Bun. That is the central trade in the whole framework, and it is worth deciding on before adopting rather than after.

Vite's plugin ecosystem is the other thing the others have and Fast does not. Astro and TanStack Start inherit years of Vite plugins; Fast's pipeline is its own, so an integration that exists as a Vite plugin has to be ported.

The database tooling runs the other way. `fast db:migrate` in the same binary as `fast dev`, and a database panel inside Studio, is genuinely less setup than installing an ORM's CLI and wiring scripts, and only Astro offers anything comparable.

## Examples

A deploy script that cannot serve a stale build:

```json
{
  "scripts": {
    "start": "fast build && fast start"
  }
}
```

Resetting a development database between test runs, which is the pattern this repo settled on after deleting the file broke a server that still held it open:

```bash
fast db:seed --reset
```

Auditing what actually reached the client bundle:

```bash
fast build
grep -rl "bun:sqlite" .fast/dist/client/ || echo "clean"
```

Transforming a file directly, which is how the compiler tests work:

```ts
import { transform } from "@fast/compiler";

const out = transform("Counter.tsx", source);
expect(out.code).toContain("compute(");

// The server build of the same module: elements become string templates.
const server = transform("Counter.tsx", source, { ssr: true });
expect(server.code).toContain("_ssrElement");
```
