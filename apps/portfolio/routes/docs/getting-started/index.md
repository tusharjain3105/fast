---
title: "Get started"
---

# Get started

Scaffold a project, run it, and change something. Every command here was run against this repo, and the output shown is what it printed.

## Before you start: Fast is not on npm yet

`@fast/core`, `@fast/cli` and `@fast/compiler` are unpublished. `bun install` outside this repository fails with a 404, and no amount of configuration fixes that.

So a new project has to live inside this monorepo, under `apps/`, where `workspace:*` resolves. That is the only working path today, and it is a real constraint rather than a preference.

```bash
cd ~/projects/agentic-playground/pulse-v1
```

## Scaffold

```bash
cd apps
bunx create-fast my-fast-app --yes --tailwind --db --no-git --no-install
```

| Flag                           | Effect                                                     |
| ------------------------------ | ---------------------------------------------------------- |
| `--yes`                        | Accept defaults, no prompts                                |
| `--tailwind` / `--no-tailwind` | Tailwind 4 plus a small UI kit (`Button`, `Card`, `Input`) |
| `--db` / `--no-db`             | SQLite, a `todos` table, a seed script                     |
| `--git` / `--no-git`           | Initialise a repository                                    |
| `--install` / `--no-install`   | Run the install for you                                    |

Omit a flag and it prompts. `--no-install` is right here because the install has to run from the repo root, not from the app. The name `my-fast-app` is in the repo's `.gitignore`, so this scratch app cannot be committed by accident.

What you get:

```
apps/my-fast-app/
  fast.config.ts
  package.json
  tsconfig.json
  README.md
  .env.example
  public/
    favicon.ico
    robots.txt
  db/
    index.ts
    seed.ts
    migrations/0001_init.sql
    migrations/0001_init.down.sql
  server/
    todos.server.ts
  routes/
    _layout.tsx
    index.tsx
    about.tsx
    todos.tsx
    global.css
    _ui/{button,card,input}.tsx
```

`fast.config.ts` is typed, and sets the keys a new app is most likely to change:

```ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "my-fast-app",
  // Wraps every page title. Remove it to show page titles as they are.
  titleTemplate: "%s | my-fast-app",
  // The document language, for screen readers and search engines.
  lang: "en",
  // Static files served at the site root.
  publicDir: "public",
});
```

Every other key completes in the editor, with its default in the hover. A misspelt key fails `fast dev` with the one it meant, and `bunx fast config` prints every resolved value and where it came from. See [fast.config.ts](/docs/tooling/config).

## Install and migrate

Install from the repository root so Bun resolves the workspace:

```bash
cd ~/projects/agentic-playground/pulse-v1
bun install
```

`bun install` links the `fast` binary into `node_modules/.bin`, at the root and in every app. Three ways to reach it:

```bash
bun run dev            # the app's own scripts already say "fast dev"
bunx fast db:migrate   # any command, from an app directory
./node_modules/.bin/fast db:migrate
```

`bun run` and `bunx` both put `node_modules/.bin` on PATH, so plain `fast` works inside them. A bare `fast` in your shell does not, until you link it globally:

```bash
cd packages/cli && bun link      # then `fast` works anywhere
```

Then create the table:

```bash
cd apps/my-fast-app
bunx fast db:migrate
# ✓ Applied: 0001_init.sql
```

To change a table later, follow [Database: add a column](/docs/data/database#add-a-column): add it in `db/index.ts`, `bun run db:new <name>`, write the SQL, `bun run db:migrate`.

## Run it

```bash
bun run dev -- --port 3999
# or: bunx fast dev --port 3999
```

Three things to check, and all three answer 200:

```bash
curl -s -H 'Sec-Fetch-Dest: document' localhost:3999/ | grep '<title>'   # <title>Home | my-fast-app</title>
curl -s -o /dev/null -w '%{http_code}\n' localhost:3999/about            # 200
curl -s -o /dev/null -w '%{http_code}\n' localhost:3999/__studio         # 200
```

`/__studio` is the database browser, served alongside the app in development.

## Things worth trying

**Fine-grained updates.** Add a counter to `routes/index.tsx` and watch the component body log once, no matter how many times you click:

```tsx
import { state } from "@fast/core";

export default function HomePage() {
  const count = state(0);
  console.log("body ran"); // once, ever
  return <button onClick={() => count.value++}>Clicked {count.value} times</button>;
}
```

**A page and an API from one file.** Add a `GET` to the same file and both work at `/`:

```tsx
export default function HomePage() { ... }

export async function GET() {
  return Response.json({ ok: true });
}
```

```bash
curl -H 'Sec-Fetch-Dest: document' localhost:3999/   # HTML
curl -H 'Accept: application/json' localhost:3999/   # {"ok":true}
curl -X PUT -i localhost:3999/                       # 405, with an Allow header
```

**A new route with no config.** Create `routes/explore.tsx` with a default export and it serves at `/explore`. The filename is the route. Only `index` adds no URL segment; any other filename, `page` and `route` included, is a segment, and `fast dev` prints a hint for a leftover `page.tsx` or `route.ts`.

**The server-only boundary.** Put a database import in a page and watch the build refuse it:

```bash
bunx fast build
# 🔒 Client bundle audit passed     ← before
# ...audit failure naming the module   ← after you import db/index.ts from a page
```

Move the import into `routes/api/todos.ts` and the audit passes again.

**Hydration and the query key.** Add a `query()` without a `key`, then with one, and compare:

```tsx
const todos = query(() => fetch("/api/todos").then((r) => r.json())); // drifts
const todos = query(() => fetch("/api/todos").then((r) => r.json()), { key: "todos" }); // stable
```

Without the key the client's first render differs from the server's, hydration ids shift, and the layout's handlers stop working. This is the single most common way to break a Fast page, and it is worth breaking on purpose once so you recognise the symptom. See [modes and hydration](/docs/rendering/modes-and-hydration).

## Build and serve

```bash
bunx fast build
# ✅ Build complete in 144ms!
# 🔒 Client bundle audit passed
bunx fast start
```

`fast start` does not check that the build is current, so it will happily serve a stale `dist`. Keep them adjacent:

```json
{ "scripts": { "start": "fast build && fast start" } }
```

## Clean up

```bash
cd ~/projects/agentic-playground/pulse-v1
rm -r apps/my-fast-app
bun install
```

## Where to go next

- [The reactivity model](/docs/concepts/reactivity-model), which everything else assumes
- [The server/client boundary](/docs/concepts/server-client-boundary), which is what the bundle audit enforces
- [Routing](/docs/routing/introduction) and [export-based routing](/docs/routing/export-based-routing)
- [Reference index](/docs/reference)
