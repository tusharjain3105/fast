# PRD - PRD-164: A Markdown file is a component, and a page

**Type:** feature
**Services:** `@fast/compiler` (Markdown to JSX), `@fast/cli` (dev, build, route scan), `@fast/core` (types), docs, starters
**Depends on:** PRD-74 (export-based routes), PRD-163 (the HTML trust model this avoids needing)
**Approved:** 2026-11-22 (user: option D, Markdown imports; the rest is PM, not asked)

## Overview

Content written in Markdown has no first-class place in Fast: an app renders it to an HTML string and
needs to insert it (PRD-163). For content kept in files (posts, docs, legal pages) the better shape is to
compile Markdown to ordinary JSX at build time: nothing to sanitize, nothing parsed in the browser,
static by default under PRD-160. Bun ships a Markdown parser (`Bun.markdown`, with `html`, `render`
and `react` outputs), so this needs no dependency.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Importing | `import Post, { meta } from "./hello.md"`: the default export is a component (`<Post />`), `meta` is the frontmatter (user, 2026-11-22: D) | Return an HTML string |
| Parser | `Bun.markdown` at compile time (CommonMark plus the GFM extensions it supports); the output is compiled to Fast JSX, not inserted as HTML. Nothing of the parser ships to the browser (PM, not asked) | A third-party parser |
| Frontmatter | YAML-style frontmatter between `---` lines, parsed with Bun's YAML support, exported as `meta` and typed loosely (`Record<string, unknown>`) unless the app declares a type (PM, not asked) | No frontmatter |
| Pages | A `.md` file under `routes/` is a page at its file path (PRD-74's rule), wrapped by the layouts; `meta.title` and `meta.description` feed the page's title and SEO like `export const title` (PM, not asked) | Imports only |
| Raw HTML inside Markdown | Kept only through `sanitizeHtml`'s allowlist (PRD-163), so a `.md` file cannot carry scripts or handlers (PM, not asked) | Passed through |
| Component overrides | `<Post components={{ a: MyLink, pre: CodeBlock }} />` maps Markdown elements to components (PM, not asked) | None |
| Headings | Each heading gets a slug `id` (for hash links, PRD-93) and the module exports `headings` (`{ depth, text, id }[]`) for a table of contents (PM, not asked) | |
| Not MDX | JSX inside Markdown is out of scope; `.mdx` is not handled (PM, not asked) | MDX |
| HMR | Editing a `.md` file hot-updates its importers and its page in `fast dev` (PM, not asked) | |
| Off switch | Opt-in by use: apps without `.md` files or imports see nothing (PM, not asked) | |

## The shape

```md
---
title: Designing Quiet Interfaces
date: 2026-11-18
tags: [design]
---

# Designing Quiet Interfaces

Why the best developer tools rely on **restraint**.
```

```tsx
import Post, { headings, meta } from "../content/quiet-interfaces.md";

export const title = meta.title as string;
export default function Page() {
  return <article class="prose"><Post components={{ a: ExternalAwareLink }} /></article>;
}
```

```text
routes/about.md        -> /about, a page, static by default
```

## Functional requirements

**FR1 Compile.** A `.md` import compiles at dev and build time to a module whose default export is a
component rendering the document as Fast JSX, plus `meta` and `headings`. Code fences keep their
language as a `class="language-x"` on `<code>`. Raw HTML in the source passes through `sanitizeHtml`.

**FR2 Pages.** A `.md` file under `routes/` is a page at its path, with layouts, `meta.title` and
`meta.description` as its title and SEO, and resolves static under PRD-160.

**FR3 Overrides and types.** `components` overrides render chosen elements with app components. A
generated or ambient type declares `*.md` modules (`default`, `meta`, `headings`).

**FR4 Dev.** Editing a `.md` file hot-updates it; a frontmatter error is a dev overlay error with the
file and line.

## Testing

- Compiler: a fixture document per Markdown feature (headings, lists, tables, code, links, images,
  emphasis, blockquotes, footnotes if supported) to expected JSX output; frontmatter; heading ids;
  raw HTML sanitized.
- CLI: `.md` routes in the route scan and route table (static), title and SEO from `meta`, HMR.
- E2E: a `.md` page and an imported `.md` component render on first paint, hydrate with no warning,
  and a `components` override renders.
- `verify:scaffold` if a starter adopts it.

## Migration

- `docs/`: "Markdown content" page.
- The blog starter: optional sample post in `.md` (PM: add one about page as `.md`).
- `PRODUCT.md`; the Fast Field Guide.

## Out of scope

- MDX (JSX inside Markdown).
- Syntax highlighting (an app can override `pre`/`code`).
- Content collections (globbing a folder of posts with typed frontmatter): a follow-up.
