---
title: "Environment variables"
---

# Environment variables

`env.ts` at the app root declares the app's environment variables once: typed, checked before any page loads, and split into what stays on the server and what the browser may see. The file is optional; without it Fast checks and inlines nothing, and `process.env` works as it always has.

## API

```ts
import { boolean, defineEnv, number, oneOf, string, url } from "@fast/core/env";

function defineEnv(schema: {
  server?: Record<string, Validator>;
  client?: Record<`PUBLIC_${string}`, Validator>;
}): Readonly<{ [key: string]: Output }>;
```

`defineEnv` reads each key from `process.env`, coerces and validates it, and returns a frozen object typed from the schema. A missing or invalid key throws an `EnvError` that lists every problem at once. A value set to the empty string counts as missing, so a `.env` copied from `.env.example` with its lines left empty reports each one.

| Validator           | Output       | Accepts                                                                        |
| ------------------- | ------------ | ------------------------------------------------------------------------------ |
| `string()`          | `string`     | any non-empty text                                                             |
| `number()`          | `number`     | a decimal such as `3000`, `-1.5` or `2e3`                                      |
| `boolean()`         | `boolean`    | `true`, `false`, `1` or `0`, in any case                                       |
| `url()`             | `string`     | an absolute URL, kept as its text                                              |
| `oneOf(["a", "b"])` | `"a" \| "b"` | one of the listed strings                                                      |
| any Standard Schema | its output   | what the schema accepts; it receives the raw string, or `undefined` when unset |

Each built-in takes `.optional()` (missing is `undefined`) and `.default(value)` (missing is `value`). Both return a new validator. A Standard Schema validator must answer synchronously.

| Command                    | What it does                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `fast dev`, `fast start`   | Load `env.ts` before any route. A problem is listed, then the process exits 1. A compiled binary does the same. |
| `fast build`               | Checks the `client` keys only, and inlines them. Server keys are checked by `fast start`.                       |
| `fast env example [path]`  | Writes `.env.example` from `env.ts`: each key, its type and whether it is required, with no values.             |
| `fast env example --check` | Exits 1 when `.env.example` is out of date, for CI.                                                             |

## Why

A missing `DATABASE_URL` used to surface as a crash on the first request that needed it, in production. Checking at startup moves that to the deploy, with every missing key named at once rather than one per restart.

The split into `server` and `client` exists because a page runs on both sides. A server secret read in a component would be bundled into JavaScript any visitor can download. Fast decides at build time: only `client` keys reach the browser, and the `PUBLIC_` prefix makes that visible at every read. `.env.example` is generated so it cannot drift from what the app reads.

## How to use

```ts
// env.ts
import { defineEnv, number, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: {
    DATABASE_URL: url(),
    SESSION_SECRET: string(),
    PORT: number().default(3000),
  },
  client: {
    PUBLIC_API_URL: url().optional(),
  },
});
```

```
$ fast start
Environment is not valid (env.ts):
  DATABASE_URL     missing, expected a URL
  SESSION_SECRET   missing, expected a string
Set them in .env or the process environment. See .env.example.
```

Import `env` wherever `process.env` was read. Bun loads `.env`, `.env.development` or `.env.production`, and `.env.local` from the app folder; a variable set in the shell wins over all of them. In `fast dev`, an edit to any of them or to `env.ts` runs the check again: a problem shows in the error overlay on every page until it is fixed, and the dev server keeps running.

The client boundary is about where a read happens. A read inside a `loader`, a route handler, an `rpc()` function in a `.server` module or `_middleware` runs on the server only and may read any key. A read in a component body, or in a module the browser imports, is browser code:

```
routes/index.tsx:4:14: env.DATABASE_URL is a server variable
Read it in a loader, a route handler, an rpc() function or _middleware, or declare it under client with a PUBLIC_ name.
```

Caveats:

- A `client` value is fixed when the app is built, so changing one means building again.
- A static page (`renderMode = "static"`) renders when `fast build` runs, loader included. A server key it reads must be set for the build, and its value is written into the page's HTML; one that is not set fails the build, naming the page and the key. Drop `renderMode = "static"` to read it per request instead: a page with a `loader` that declares no mode is SSR.
- In the browser, `env` holds only the `client` keys: the client build replaces `env.ts` with its client values. The compile check sees `env.KEY`, `env["KEY"]`, `config.env.KEY` through `import * as config`, and destructuring (`const { KEY } = env`), through any alias. A read it cannot see statically (a computed key, a dynamic `import()`) finds no server value. A browser module that re-exports `env` fails the build, since reads through it could not be checked; import `env` from `env.ts` where it is read.
- The check matches names, not scopes: a local variable or parameter that shadows the imported `env` (`function f(env) { return env.DATABASE_URL; }`) is read as the import, and a server key on it fails the build. Rename the local.
- **Server-rendered output is not covered.** A page renders on the server first, where `env` holds every key. Passing the whole `env` object into what a component renders, as props or through `JSON.stringify(env)`, writes server values into the HTML. Read single client keys in components, and never render `env` itself.
- Error messages, logs, the overlay and `.env.example` never show a value. A built-in validator says what it expected; a Standard Schema validator's own message is never shown, since it may quote the value, so its key reads `invalid (zod schema)` or `missing (zod schema)`. A validator that throws reads `invalid (validator threw)`.
- `NODE_ENV` is Fast's own and stays a `process.env` read.

## Compared with

|                            | Fast                                              | Next.js                                 | Astro                          | TanStack Start         |
| -------------------------- | ------------------------------------------------- | --------------------------------------- | ------------------------------ | ---------------------- |
| Declared schema            | `env.ts`, built-ins or Standard Schema            | none built in (t3-env is common)        | `env.schema` in `astro.config` | none built in          |
| Checked at startup         | yes, every key listed at once                     | no                                      | yes                            | no                     |
| Browser exposure           | `client` keys, `PUBLIC_` prefix, inlined at build | `NEXT_PUBLIC_` prefix, inlined at build | `context: "client"`            | `VITE_` prefix         |
| Server key in browser code | build error with file, line and key               | `undefined` at runtime                  | build error                    | `undefined` at runtime |
| `.env.example`             | generated, `--check` for CI                       | hand-written                            | hand-written                   | hand-written           |

## Examples

A Standard Schema validator, with its own coercion:

```ts
import { defineEnv } from "@fast/core/env";
import { z } from "zod";

export const env = defineEnv({
  server: { WORKERS: z.coerce.number().int().min(1) },
});
```

Reading server keys in a loader and a client key in the component:

```tsx
import { env } from "../env";

export async function loader(): Promise<{ healthy: boolean }> {
  const response = await fetch(env.DATABASE_URL);
  return { healthy: response.ok };
}

export default function Status({ data }: { data: { healthy: boolean } }) {
  return <a href={env.PUBLIC_API_URL}>{data.healthy ? "up" : "down"}</a>;
}
```

Keeping `.env.example` current in CI:

```bash
bunx fast env example --check
```
