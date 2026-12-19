---
title: "Installation"
---

# Installation

Fast is built on **Bun**. Before you begin, make sure you have Bun installed.

## Prerequisites

- **Bun** — version 1.0 or higher.

If you don't have Bun yet, install it with:

```bash
curl -fsSL https://bun.sh/install | bash
```

## Create a new project

Fast is not on npm yet, and `bun create fast` fetches an unrelated package that
owns that name there. Projects come from a local release instead: tarballs built
from the Fast repo into `~/.fast/releases`.

Once, in the Fast repo, make a release and install its scaffolder:

```bash
bun run release minor          # bumps, tags, packs into ~/.fast/releases/<version>/
bun add -g file:$HOME/.fast/releases/<version>/create-fast-<version>.tgz
```

Then, anywhere:

```bash
create-fast my-app             # asks: Build in Studio or in the terminal?
cd my-app
```

After the name it asks where to build:

- **In Fast Studio**: it writes Studio's base app (Tailwind, SEO and deploy files, no database
  yet), installs it, makes one git commit ("New Fast app, ready for Studio") and prints the
  command that opens it:

  ```bash
  cd my-app
  bunx fast studio --open      # without --open it prints the URL instead
  ```

  Studio then asks what to build, your own Claude Code plans it with you, and Build it writes the
  app on a git branch. See [fast studio](/docs/tooling/studio). Nothing opens a browser until
  you pass `--open`.

- **In the terminal**: the questions it always asked (how to start, Tailwind, SQLite, a protected
  `/admin`, SEO, deployment files, git, install), with the same output as before.

`--studio` and `--terminal` choose without asking. A flag that answers a terminal question
(`--db`, `--tailwind`, `--template`, `--yes` and the like) means the terminal; with `--studio` it
is refused, as is `--no-git` (Studio keeps its checkpoints in git). A run that is not in a
terminal (CI, a script, piped input) takes the terminal path. `--no-install` skips the install
on either path.

The project's `@fast/*` dependencies point at that release's tarballs. Inside the
Fast repo itself, `create-fast` uses `workspace:*` instead, so an app under `apps/`
always runs the checkout.

This generates a minimal, ready-to-run project:

```text
my-app/
  package.json
  tsconfig.json
  routes/
    index.tsx       → your home route ("/")
```

Fast is **file-based**: every file under `routes/` with a default export becomes a route. Only `index` adds no URL segment. The generated
`tsconfig.json` is already wired to Fast's JSX runtime:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@fast/core"
  }
}
```

## Add Fast to an existing project

From a local release (see above), with `<v>` its version:

```bash
R=$HOME/.fast/releases/<v>
bun add file:$R/fast-core-<v>.tgz file:$R/fast-compiler-<v>.tgz file:$R/fast-cli-<v>.tgz
```

Then set the JSX runtime in your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@fast/core"
  }
}
```

## Staying up to date

`bun run dev`, `bun run build` and `bun run start` print a notice when a newer local
release exists than the one the app runs:

```text
Fast v0.3.0 is available (you have v0.2.0). Run "bunx fast upgrade" to update.
```

`bun run upgrade` (or `bunx fast upgrade` in an app without the script) points the app's `@fast/*` dependencies at the newest release and
runs `bun install`. `create-fast` warns the same way when it is older than the
newest release, and prints the command to replace it (`bun remove -g create-fast`
first: adding a newer tarball over an existing global install keeps the old one).
It also warns when its templates were last synced for an older Fast.

## Run the development server

```bash
bun fast dev
```

You'll see both URLs printed on start:

```text
🌍 Server active at http://localhost:3000
🎨 Studio active at http://localhost:3000/__studio
```

- **App** → [http://localhost:3000](http://localhost:3000)
- **Fast Studio** → [http://localhost:3000/__studio](http://localhost:3000/__studio)

Studio runs **same-origin** on the dev server — there's no second port or separate
process to start. To use a different port: `bun fast dev --port 4000` (Studio follows at
`/__studio` on the same port).

Next: build [Your First App](/docs/getting-started/minimal-app).
