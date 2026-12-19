---
title: "Icons"
---

# Icons

Any icon from an installed [Iconify](https://icon-sets.iconify.design) set, and any SVG
file, as a component that renders inline `<svg>`. The compiler builds each component from
the icon's data, so only the icons a page imports ship, and no icon library reaches the
browser.

## API

```bash
bun add -d @iconify-json/lucide        # one set: lucide, mdi, tabler, heroicons...
# or every set at once: bun add -d @iconify/json
```

```tsx
import Home from "~icons/lucide/home";                    // path form: the icon's own name
import { House, ArrowRight as Next } from "~icons/lucide"; // named form: PascalCase
import Logo from "./logo.svg?component";                  // a local SVG file

<House class="size-5 text-primary" />
<Next aria-label="Next page" width={20} height={20} />
<Logo title="Acme" />
```

Every icon component takes:

| Prop                  | Default                     | Effect                                                                             |
| --------------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| `class` / `className` | none                        | The `<svg>`'s class, after `icons.defaultClass`                                    |
| `style`               | none                        | A string or an object, as on any element                                           |
| `width` / `height`    | `1em` (times `icons.scale`) | The rendered size. A non-square icon keeps its ratio, with the shorter side `1em`  |
| `aria-label`          | none                        | Labels the icon: `role="img"` instead of `aria-hidden="true"`                      |
| `title`               | none                        | Renders an SVG `<title>` as the first child, and labels the icon like `aria-label` |
| any SVG attribute     | the icon's own              | `stroke-width`, `fill`, `data-*`, event handlers: all set on the `<svg>`           |

With neither `aria-label` nor `title`, the icon is `aria-hidden="true"`: a decorative
icon next to text is skipped by screen readers. Iconify sets draw in `currentColor`, so an
icon takes the text colour of whatever it sits in.

`fast.config.ts`:

```ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  icons: {
    sets: ["lucide", "mdi"], // the sets .fast/icons.d.ts types; default: every installed @iconify-json set
    scale: 1.25, // default size 1.25em; default: 1
    defaultClass: "icon", // on every icon, before its own class; default: none
  },
});
```

`fast dev` and `fast build` write `.fast/icons.d.ts`: one module per icon, and one per set
with a named export per icon. An editor completes both forms from it, and a misspelt icon
is a type error. With only the full `@iconify/json` installed, list the sets you use in
`icons.sets`: it holds over 200 sets, too many to type up front.

## Why

An `.svg` import is a URL, which an `<img>` can show but cannot colour with `currentColor`
or size with CSS. The common React answers, `lucide-react` and `react-icons`, are React
components and do not run in Fast. A runtime icon component would fetch or bundle icon
data in the browser.

So the work happens at compile time. The compiler reads the icon from the installed set,
parses its SVG into a tree, and replaces the import with
`const House = _icon([...tree])`. The page ships that icon's paths and a component helper
of about 1 KB, nothing else: a page importing one Lucide icon builds about 1.3 KB larger
than the same page without it, and each further icon adds about 500 bytes (measured by
`packages/cli/tests/icons-build.test.ts`). The component renders through the same `h()`
as any element, so it server-renders, hydrates and renders after a client navigation like
the rest of the page.

Iconify is the source because it already packages over 200,000 icons from 200+ open
sets in one JSON format, with aliases (`home` is Lucide's alias of `house`), so Fast does
not maintain an icon set of its own.

## How to use

Install a set as a dev dependency and import from `~icons/<set>`. Both forms compile to the
same component; use whichever reads better. Icons are imported in `.tsx` files, where the
compiler runs; a `.ts` module cannot import one.

A missing set or icon stops the dev server's page and `fast build` with the import and the
fix:

```
[Fast compiler] routes/index.tsx:2:1: import Bolt from "~icons/mdi/flash": the icon set "mdi" is not installed. Run: bun add -d @iconify-json/mdi
[Fast compiler] routes/index.tsx:3:1: import { Hosue } from "~icons/lucide": the lucide set has no icon named Hosue (from "@iconify-json/lucide"). Did you mean House?
```

**SVG files as components.** `import Logo from "./logo.svg?component"` inlines the file with
the same props. The file's root attributes on the allowlist below are kept, its own `width` and `height` too; a
file without them gets `1em`. A plain `import url from "./logo.svg"` is still a URL.

The file is parsed into data and sanitized against an allowlist; nothing in it runs, and
nothing in it can make the browser load anything. Element and attribute names are checked
after their namespace prefix is stripped and their case normalised, so `svg:script` or
`<SCRIPT>` are caught like `<script>`.

| Kept                    |                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Elements                | `svg`, `g`, `path`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `rect`, `defs`, `symbol`, `use`, `title`, `desc`, `linearGradient`, `radialGradient`, `stop`, `pattern`, `clipPath`, `mask`, `marker`, `filter`, the `fe*` filter primitives (`feGaussianBlur`, `feColorMatrix`, `feOffset`...), `text`, `tspan`, `textPath` |
| Attributes              | Geometry (`viewBox`, `x`, `cx`, `r`, `d`, `points`, `transform`...), presentation (`fill`, `stroke`, `stroke-width`, `opacity`, `font-size`...), gradient, pattern, clip, mask, marker and filter parameters, `id`, `class`, `role`, `aria-*`, `data-*`                                                                              |
| `href`, `xlink:href`    | Only a same-document reference: `#id`                                                                                                                                                                                                                                                                                                |
| `url(...)` in any value | Only `url(#id)`; otherwise the attribute is dropped                                                                                                                                                                                                                                                                                  |

| Dropped                               |                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Elements, with everything inside them | Everything not kept, including `script`, `style`, `foreignObject` (and any HTML in it: `iframe`, `form`, `button`, `object`, `embed`), `a`, `image`, and the SMIL animation elements `animate`, `set`, `animateTransform`, `animateMotion` |
| Attributes                            | Everything not kept, including every `on*` handler, `style`, `formaction`, and namespace declarations                                                                                                                                      |
| URLs                                  | `javascript:`, `data:`, and any other URL that leaves the document                                                                                                                                                                         |

Iconify set data, which comes from an installed package rather than a file in the app,
passes the same lists with one addition: SMIL animation is kept (animated spinner sets
use it), and an animation's `attributeName` must name a kept drawing attribute, never a
handler or `href`.

A file that is not one root `<svg>`, does not parse, or holds an invalid character
reference such as `&#x110000;` is a compile error naming the file, the line and the
column.

Caveats:

- Types come from `.fast/icons.d.ts`, so run `fast dev` or `fast build` once after
  installing a set and before `tsc`. A fresh clone has no `.fast/` folder until then. A
  running `fast dev` rewrites the file when `bun add` or `bun remove` changes the app's
  `package.json` or lockfile.
- `title` is read once, when the icon renders; a reactive `title` does not update.
- Editing a `?component` SVG file does not hot-reload the page that imports it; save the
  page, or reload.

## Compared with

|                         | Fast                             | Next.js                                             | Astro                     | TanStack Start                |
| ----------------------- | -------------------------------- | --------------------------------------------------- | ------------------------- | ----------------------------- |
| Icon sets               | Any Iconify set, `~icons/<set>`  | A React package per set (`lucide-react`)            | `astro-icon` with Iconify | `unplugin-icons` with Iconify |
| What ships              | The imported icons' paths        | The imported components, if the package tree-shakes | The imported icons        | The imported icons            |
| Setup                   | `bun add -d @iconify-json/<set>` | `npm i lucide-react`                                | An integration plus a set | A Vite plugin plus a set      |
| SVG file as a component | `?component`                     | SVGR, configured in the bundler                     | Built in                  | A Vite plugin (`?react`)      |
| Typed names             | `.fast/icons.d.ts`, generated    | The package's own types                             | Typed name strings        | The plugin's types            |

The design is closest to `unplugin-icons`: the same Iconify data and the same import
specifiers, compiled into the page. The difference is that it is built in, works the same
in `fast dev`, `fast build` and `fast start`, and renders through Fast's own component
model, so the icon hydrates with the page instead of being re-created.

## Examples

A nav with labelled and decorative icons:

```tsx
import { House, Settings } from "~icons/lucide";

export default function Nav() {
  return (
    <nav class="flex gap-4">
      <a href="/" aria-label="Home">
        <House class="size-5" />
      </a>
      <a href="/settings">
        <Settings class="size-4" /> Settings
      </a>
    </nav>
  );
}
```

An icon whose class follows state:

```tsx
import { state } from "@fast/core";
import { Star } from "~icons/lucide";

export default function Favourite() {
  const on = state(false);
  return (
    <button onClick={() => (on.value = !on.value)} aria-pressed={on.value}>
      <Star class={on.value ? "fill-current text-yellow-500" : "text-muted"} title="Favourite" />
    </button>
  );
}
```

Two sets side by side, and a brand mark from a file:

```tsx
import Bell from "~icons/lucide/bell";
import { Accessibility } from "~icons/radix-icons"; // 15x15 icons, still 1em high

import Logo from "./logo.svg?component";

export default function Header() {
  return (
    <header style={{ color: "rebeccapurple" }}>
      <Logo class="h-8 w-auto" title="Acme" />
      <Bell />
      <Accessibility aria-label="Accessibility options" />
    </header>
  );
}
```
