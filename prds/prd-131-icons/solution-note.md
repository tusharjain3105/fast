# PRD-131 solution note

## What shipped

- `packages/compiler/src/icons.ts`: `compileIconImports()`, run first inside `transform()`. Each `~icons/<set>/<name>`, named `~icons/<set>` and `./file.svg?component` import is replaced, in place and on the same lines, by `const Name = /* @__PURE__ */ __fastIcon([svg tree])`, with `_icon` imported from `@fast/core`. Icon data is read from the installed set's `icons.json` (`@iconify-json/<set>`, then `@iconify/json/json/<set>.json`), resolved from the importing file's directory, cached by path and mtime. Aliases are followed, and their `rotate`, `hFlip` and `vFlip` are baked into the body the way Iconify's `iconToSVG` does. Named imports map PascalCase to icon names through a table of every icon and alias (icons win a clash, as with `arrow-down-0-1` and the alias `arrow-down-01`).
- `packages/compiler/src/svg.ts`: a small SVG parser into `[tag, attributes, children]` data, sanitized against allowlists (after review, see below). Malformed markup and invalid character references are errors located by line and column.
- `packages/core/src/dom/icon.ts`: `_icon(tree)` returns the component; `IconProps`, `IconComponent`, `IconNode` are exported from `@fast/core`. SSR string mode renders through `h()`; the client and hydration build the inner nodes with `createElementNS`, so every node is SVG even where `h()`'s fixed SVG tag list does not know the tag (`animate`). Props: `class`/`className` (after the compiled default class), `style`, `width`/`height`, `aria-label`, `title` (an SVG `<title>`), any SVG attribute. Unlabelled: `aria-hidden="true"`; labelled: `role="img"`.
- Errors: a missing set names the import and `bun add -d @iconify-json/<set>`; a missing icon names the import, the set and its package, with a suggestion (another case, the shortest name it starts, one edit or swap away). A whole-set default or namespace import, a non-default import of a path, and an unreadable or unparsable SVG file are errors too. They surface in `fast dev` as the compile error page and fail `fast build`.
- `packages/cli/src/icon-types.ts`: `.fast/icons.d.ts`, written by `fast dev` and `fast build` next to `routes.d.ts`, only when it changed. One `declare module "~icons/<set>/<name>"` per icon and alias, one `"~icons/<set>"` module with a named export each. Without `icons.sets`, every `@iconify-json/*` package from the app up to the filesystem root is typed; with it, exactly those sets from either package.
- `icons: { sets, scale, defaultClass }` on `FastConfig` (`FastIconsConfig`), in `CONFIG_KEYS`, the validator (`icons.sets` must be an array of set names, `icons.scale` a number above 0) and the docs table. `packages/cli/src/icon-config.ts` reads it; every app compile (SSR plugin, build plugins, dev browser modules) gets the options.
- `*.svg?component` is declared in `packages/core/src/assets.d.ts`.
- create-fast: the Tailwind option adds `@iconify-json/lucide` and a `Zap` icon in the home page's card title; its README's Styling section explains icons. `.fast/icons.d.ts` is in the tsconfig `include` of the base template, the fixture, the blog starter, the website and `fast create`.
- Docs: new `docs/components/icons.mdx` (five sections), linked from `docs/README.md`; the four keys in `docs/tooling/config.mdx`.
- e2e: `tests/e2e/fixture-app/routes/icons/` (both forms, a second set, a hostile `?component` SVG, a reactive class, client navigation) and `tests/e2e/icons.spec.ts`, run by the dev and the start configs.

## Review fixes (2026-10-18)

- The `<script>`/`on*`/`javascript:` denylist became an allowlist. Kept elements: static shapes, structure, gradients, patterns, clips, masks, markers, filters and text (`SVG_ELEMENTS`); everything else is dropped with its content, including `foreignObject`, `style`, `a`, `image` and SMIL animation. Kept attributes: geometry, presentation and filter parameters (`SVG_ATTRIBUTES`), plus `aria-*` and `data-*`; `on*`, `style` and everything else are dropped. `href`/`xlink:href` keep only `#id`; any value with a `url()` other than `url(#id)` is dropped. Prefixes are stripped and case normalised before every check; attributes in a namespace other than none, `svg:` or `xlink:` are dropped. Each review vector has a parser test and a render test (`packages/core/tests/dom/icon-sanitize.test.ts`) that finds none of them in SSR or client output; the e2e fixture's `logo.svg` carries them too.
- Iconify set data passes the same lists plus SMIL animation, whose `attributeName` must be a kept drawing attribute, so animated sets still work (implementer, 2026-10-18).
- `&#x110000;`, `&#0;`, surrogates and other invalid code points are a parse error with the offset; the compile error gives `file:line:column` of the import and `line:column` in the SVG.
- `fast dev` rewrites `.fast/icons.d.ts` when `bun add` or `bun remove` changes the app's `package.json` or lockfile: one non-recursive watch of the app folder (`watchIconSets`), debounced 50 ms. The compiler's set lookup has no negative cache, so a new set compiles at once.

## Decided

- Icons are inlined into the importing module by the compiler, not served as virtual modules. Bun 1.4.3's runtime `plugin()` never calls `onResolve` for a static import inside a loaded module (checked: neither a bare `~icons/...` nor a namespace result resolves), so a module-based design could not work in SSR. Inlining runs wherever the compiler runs, in dev, build and start, with no resolver in any pipeline (implementer, 2026-10-18).
- Consequently icon and `?component` imports work in `.tsx` files only; a `.ts` module importing one fails to resolve. Documented. Routing `.ts` modules through a runtime `onLoad` would change how every server module loads (implementer, 2026-10-18).
- An icon used by two modules is emitted in each. Each copy is a few hundred bytes; sharing would need the module design above (implementer, 2026-10-18).
- `?component` keeps the file's own `width` and `height`; only a file without them gets `1em` times `icons.scale`. `icons.defaultClass` applies to `?component` too, before the file's own class (implementer, 2026-10-18).
- `title` renders an SVG `<title>` and is read once; a reactive `title` does not update (implementer, 2026-10-18).
- `icons.sets`, when set, names the typed sets from either package; when unset, every `@iconify-json/*` package is typed and the full `@iconify/json` contributes none. No sets and no existing file: no `.fast/icons.d.ts` is written, keeping the feature opt-in (implementer, 2026-10-18).
- `ConfigValueKind` gained `"array"` for `icons.sets` (implementer, 2026-10-18).
- `verify:scaffold` type-checks after the first `fast dev` instead of straight after install, and the scaffold tsc test writes the icon types first. A fresh Tailwind scaffold's `~icons/lucide` import has no types until `fast dev` or `fast build` writes `.fast/icons.d.ts`, as the PRD specifies; the README says so. A permissive `~icons/*` fallback would have hidden misspelt icons, which FR3 requires to fail (implementer, 2026-10-18).
- The second set for tests is `@iconify-json/radix-icons` (342 icons, 15x15, so it also covers non-24 sizes); both sets are root devDependencies (implementer, 2026-10-18).

## What running it found

- Bundle sizes from `packages/cli/tests/icons-build.test.ts` (`fast build`, client JS, minified, a page with a counter as the base): no icon 46,121 bytes; one Lucide icon 47,450 (+1,329: `house`'s paths plus the `_icon` helper); three icons 48,465 (about 508 bytes per further icon). No other Lucide icon's path data appears; the named and the path form build byte-identical bundles.
- `.fast/icons.d.ts` for Lucide (2,186 icons and aliases) is 328 KB, Radix 53 KB; rendering both takes about 7 ms.
- Comparing total bytes against an icon-free page that does not import `@fast/core` was misleading: Bun split that build into different chunks, so it came out 2 KB larger than the one-icon build. The base page now imports from `@fast/core` like an icon module does.
- The SSR golden test renders every fixture page through both compile targets; the icons pages render identically, and its expected key list gained four entries.

## Counts

- `bun run test`: 3638 pass, 15 skip, 0 fail (after the review fixes).
- `bun run test:e2e`: dev 194, blog starter 22, production 70, start 27, all passed (after the review fixes).
- `bun run verify:scaffold`: 278/278 checks (8 new: the Lucide icon renders inline in dev and start for both Tailwind combinations, in repo and release mode).
- `bun run check`: clean.
