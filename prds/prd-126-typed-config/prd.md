# PRD - PRD-126: A new app starts with a typed fast.config.ts and a production-ready document

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `create-fast`, docs
**Depends on:** PRD-125 task 2 (adds `title` and `titleTemplate` to the config)
**Approved:** 2026-10-18 (user chose approach B and a Next-style typed config; details decided by the PM under the 2026-10-11 delegation, see Review log)

## Overview

A new app has no `fast.config.ts`, and the file is untyped when one is written:

- `create-fast`'s base template ships none (`packages/create-fast/templates/base`), so
  every app hand-writes it. The user did exactly that for `apps/sample`.
- The CLI loads it as `Record<string, unknown>` (`packages/cli/src/index.ts`,
  `loadFastConfig` in `packages/cli/src/routes-dir.ts`). Each key is checked by hand in
  its own module (`routes-dir.ts`, `constant-routes.ts`, `dev-config.ts`,
  `public-dir.ts`, `ssr-templates-config.ts`). There is no type to import, no editor
  completion, and a misspelt key (`publicdir`) is silently ignored.
- The document shell writes `<html>` with no `lang` and no viewport meta
  (`documentShell()` in `packages/cli/src/index.ts`, `wrapDocument()` in
  `packages/cli/src/build.ts`). A new app fails mobile layout and the most basic
  accessibility audit before the developer writes a line.

Next.js ships `next.config.ts` typed by `NextConfig`. Fast should match that and go
further: unknown keys are errors with a suggestion, every key's hover docs state its
default, and the resolved config can be printed.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where defaults live | Framework defaults, plus a scaffolded file that sets the keys most apps change (user, 2026-10-18: approach B) | Scaffold only; a separate package |
| Config file shape | Like Next's typed config, extended, everything typed (user, 2026-10-18: "Something similar to next but enhanced with higher capabilities we discussed all typed"): `export default defineConfig({ ... })`, `defineConfig` and `FastConfig` from `@fast/core/config`. `defineConfig` is an identity function that exists for types | A bare object with a `satisfies FastConfig` annotation (still accepted, since the type is exported) |
| Typing (PM, 2026-10-18; user approved 2026-10-18) | One `FastConfig` interface covers every key the framework reads today, each with a doc comment that ends `Default: ...`, like `route-type.ts` | Types per package, merged by declaration |
| Validation (PM, 2026-10-18; user approved 2026-10-18) | One validator built from the same key list. An unknown key fails at load: `fast.config.ts: unknown key "publicdir". Did you mean "publicDir"?`. The existing per-key checks move behind it with their messages unchanged | Keep per-module checks, warn on unknown keys |
| The scaffolded file (PM, 2026-10-18; user approved 2026-10-18) | Sets `title`, `lang`, `titleTemplate` and the keys a new app is most likely to change, each with a one-line comment; every other key is discoverable through completion | Every key with its default value; no file |
| `lang` and viewport (PM, 2026-10-18; user approved 2026-10-18) | Always emitted. `lang` defaults to `"en"`, viewport to `width=device-width, initial-scale=1`; both set in config | Off unless configured |
| Seeing the result (PM, 2026-10-18; user approved 2026-10-18) | `fast config` prints the resolved config, marking each value as from the file or a default | None |
| Off switch | Every key is optional and the file itself is optional. `lang: false` and `viewport: false` drop the attribute or tag for apps that write their own | None |

## The shape

```ts
// fast.config.ts, as create-fast writes it
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "My App",
  // Wraps every page title. Remove it to show page titles as they are.
  titleTemplate: "%s | My App",
  // The document language, for screen readers and search engines.
  lang: "en",
  // Static files served at the site root.
  publicDir: "public",
});
```

```
$ fast config
title          "My App"                  fast.config.ts
titleTemplate  "%s | My App"             fast.config.ts
lang           "en"                      fast.config.ts
viewport       "width=device-width, initial-scale=1"   default
publicDir      "public"                  fast.config.ts
routesDir      "routes"                  default
...
```

## Functional requirements

**FR1 One type.** `FastConfig` in `@fast/core/config` lists every key read today
(`routesDir`, `publicDir`, `publicMaxMemoryBytes`, `cache`, `server` and its fields,
`dev`, `studio`, `ssr`, PRD-125's `title` and `titleTemplate`) and the new `lang` and
`viewport`. Each key has a doc comment ending `Default: ...`. A test fails when the CLI
reads a config key that is not on the type, the same way `route-export-list.test.ts`
guards route exports.

**FR2 One validator.** Loading checks every key against the type's key list. An unknown
key, at any depth, fails with the file, the key path and the closest known key. A wrong
type fails with the key path and the expected type. Existing per-key error messages stay
as they are.

**FR3 Document defaults.** `documentShell()` and `wrapDocument()` write
`<html lang="...">` and `<meta name="viewport" ...>` from the config, with the defaults
above, and drop them when set to `false`. Dev, `fast start` and static output agree.

**FR4 `fast config`.** Prints each resolved key, its value and its source (file or
default). `--json` prints the resolved object. Exit code 1 with the validator's message
when the file is invalid.

**FR5 Scaffold.** Every create-fast option combination writes the file in The shape,
with the app's name in `title`, and type-checks. The starters and `apps/sample` get the
same file.

## Testing

- Unit (`packages/core/tests/config/`): the type-to-key-list guard, `defineConfig` identity.
- CLI (`packages/cli/tests/`): unknown key with suggestion, nested unknown key, wrong type, the existing messages unchanged, `lang` and viewport in dev, start and build, `false` drops them, `fast config` text and `--json`.
- `verify:scaffold` across every option combination, including `tsc` on the generated file.

## Migration

- `docs/` gets a config reference page generated from the doc comments, one row per key.
- `PRODUCT.md` config section; `docs/getting-started/index.mdx` shows the new file.
- Starters, `apps/website`, riffline and `apps/sample` move to `defineConfig`.
- `create-fast` templates; run `sync-create-fast` afterwards.
- PRD-73's `fast.config.ts` server section adds its keys to `FastConfig` rather than defining its own type.

## Out of scope

- Environment variables and their validation: PRD-129.
- The `seo` block: PRD-127.
- Per-environment config files (`fast.config.production.ts`).
