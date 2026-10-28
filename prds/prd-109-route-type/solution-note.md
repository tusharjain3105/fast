# PRD-109 solution note: a `Route` type that lists every route export

Merged into `feat/export-routes` as `4420f91`, from `d0a2d81` (the PRD) and `5e07f88` (review fixes).

## What shipped

- **`import type { Route } from "@fast/core"`:** one JSDoc member per route export, with its
  type and default:
  - `default`, the seven methods, `socket`, `loader`, `path`, `navigation`;
  - `renderMode`, `revalidate`, `pprPatchDelay`, `params`, `title`;
  - `guard`, marked `@deprecated`;
  - plus a note on module-level `query()` exports of any name.

  `Route<P>` types params, the loader and handlers, in line with `Ctx`, `LoaderArgs` and
  `PageProps`.
- **One source list:** `packages/core/src/router/route-export-list.ts`. A drift test scans every
  file in `packages/cli/src` and `packages/core/src`, and checks the docs table too.
- **A whole-file check with no annotations:** `.fast/routes.d.ts` references a generated
  `.fast/routes.check.ts` that checks each route module against `Route<P>`. It is a separate `.ts`
  file because the apps use `skipLibCheck`, which skips `.d.ts` files. Errors appear in that file.
- **The near-miss warning:** `fast dev` and `fast build` warn once per file on a name one edit
  away from a known export. Case-only matches count for the config exports and for lowercase
  methods. Helper exports and `query()` exports never warn. API-only files with a misspelled
  method (`get`) now warn too, through the scanner's new `helperFiles()`. Off switch:
  `routes: { warnUnknownExports: false }`.
- **Docs:** a "Route exports" table and a `Route` section in `export-based-routing.mdx`. The
  false `export const Page` claim is removed, and the `loader` annotation trap is documented.

## Decided along the way

- **Near misses only:** the implementer found that Fast awaits module-level `query()` exports
  of any name during SSR, so warning on every unknown export would have flagged real code.
- **`guard`:** listed as deprecated.

## Running it

- On the merged tree, `bun run check` passes and the unit suite has 2784 tests with 0 failures.
- e2e: root 122 (1 skipped), blog starter 21, production 28, start 18, website 25.

## Follow-ups (low)

- One edit can still match short ordinary words: `math` to `path`, `tile` to `title`, `rocket`
  to `socket`, `param` to `params`.
- A case change plus a typo (`RenderMod`) is silent.
- A dead `split` entry is left in the drift exclusions.
