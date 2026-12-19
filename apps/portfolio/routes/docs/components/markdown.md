---
title: "Markdown content"
---

# Markdown content

A Markdown file is a component, and under `routes/` it is a page. The compiler turns the
file into ordinary Fast JSX at dev and build time: nothing is parsed in the browser,
nothing is inserted as an HTML string, and the page is static unless something around it
reads the request.

## API

```tsx
import Post, { headings, meta } from "../content/quiet-interfaces.md";

<Post />                                              // the document
<Post components={{ a: Link, pre: CodeBlock }} />     // chosen elements as app components

meta: Record<string, unknown>;                        // the frontmatter, {} when there is none
headings: { depth: number; text: string; id: string }[];  // every heading, in order
```

```text
routes/about.md          -> /about, a page in its layouts
routes/docs/index.md     -> /docs
routes/_draft.md         -> not a route (an _ prefix opts out, as for any file)
```

The types come with `@fast/core`: `assets.d.ts` declares `*.md` modules, and
`MarkdownComponent`, `MarkdownHeading`, `MarkdownElement`, `MarkdownOverride` and
`MarkdownProps` are exported for your own code.

| Export     | What it is                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `default`  | A component rendering the document. Takes `components?: Partial<Record<tag, Component>>`.               |
| `meta`     | The YAML between the leading `---` lines, parsed. Values are `unknown` until you narrow them.           |
| `headings` | `{ depth, text, id }` for each heading, for a table of contents. Each heading element carries its `id`. |

What the compiler supports is what `Bun.markdown` parses: CommonMark plus GFM tables,
strikethrough, task lists and autolinks.

| Markdown                      | Output                                                         |
| ----------------------------- | -------------------------------------------------------------- |
| `# Title`                     | `<h1 id="title">`: a GitHub-style slug, `-1`, `-2` for repeats |
| `**b**`, `*i*`, `~~s~~`       | `<strong>`, `<em>`, `<del>`                                    |
| Lists, nested lists           | `<ul>`, `<ol start>`, `<li>`                                   |
| `- [x] done`                  | `<li class="task-list-item">` with a disabled checkbox         |
| Tables                        | `<table>` with `align` on cells                                |
| ` ```ts `                     | `<pre><code class="language-ts">`, text exact                  |
| `[a](url "t")`, `![alt](src)` | `<a href title>`, `<img src alt title>`                        |
| `> quote`, `---`              | `<blockquote>`, `<hr>`                                         |
| Raw HTML                      | Kept through `sanitizeHtml`, ids dropped (below)               |

## Why

Content kept in files (posts, docs, legal pages) used to need a Markdown library, an HTML
string and the [`innerHTML` prop](/docs/components/inserting-html), which means a parser in the bundle
or a string to trust. Compiling the file instead makes it the same as hand-written JSX:
it renders on the server, hydrates like any component, ships no parser, and is static by
default under [static by default](/docs/rendering/static-by-default).

`Bun.markdown` already parses Markdown, so there is no dependency. The compiler walks the
tree its `react()` output gives (heading levels, code languages, task state, alignment,
hard breaks) and writes JSX, so every element compiles to the same static templates as
your own markup.

## How to use

### Import a file

```tsx
// routes/posts/quiet.tsx
import Post, { headings, meta } from "../../content/quiet-interfaces.md";

export const title = String(meta.title);

export default function Page() {
  return (
    <article class="prose">
      <nav>
        {headings.map((h) => (
          <a href={`#${h.id}`}>{h.text}</a>
        ))}
      </nav>
      <Post />
    </article>
  );
}
```

### A file as a page

A `.md` file under `routes/` is a page at its file path, wrapped by the layouts above it.
`meta.title` and `meta.description` are its title and description, exactly as
`export const title` and `export const description` are for a `.tsx` page. It appears in
the `routes` object (`routes.about`), `.fast/routes.d.ts` and the build's route table.

```md
---
title: About us
description: Who we are and what we build.
---

# About us

We build **quiet** tools.
```

A `.md` page runs no code, so it resolves static and `fast build` pre-renders it. It is
ssr only when what is around it needs the request: a layout that reads a cookie or has a
`loader`, or a `_middleware` that is not pure.

A repository's own files are pages too if they sit in `routes/`. `fast dev` and
`fast build` warn once for `README`, `CHANGELOG`, `LICENSE`, `CONTRIBUTING` and
`CODE_OF_CONDUCT` (any case): `routes/README.md is served at /README; rename it to
_README.md to keep it out of routes`.

### Override elements

`components` maps a tag to an app component. It receives the element's attributes and
`children`, and it hydrates like any component, state included. It applies to every
element of the document, including the ones raw HTML kept.

```tsx
// A link whose URL was refused has no href: pass on only what the element has.
function Link(props: { href?: string; title?: string; children?: unknown }) {
  const { children, ...attributes } = props;
  return (
    <a {...attributes} class="underline">
      {children}
    </a>
  );
}

<Post components={{ a: Link }} />;
```

Without `components` the document is fully static markup. With it, the overridden tags
render through your components and the rest stay plain elements.

### Raw HTML

HTML inside Markdown goes through [`sanitizeHtml`](/docs/components/inserting-html) at compile time and
becomes JSX: the default allowlist applies, so a `<script>`, an `onclick` or a
`javascript:` URL never reaches the output. Raw HTML may wrap Markdown (`<div class="note">`,
a blank line, Markdown, a blank line, `</div>`), and the Markdown stays inside it.

Ids in raw HTML are dropped, so they can never collide with heading ids. A raw
`<a href="#install">` still reaches the `## Install` heading.

Links and images keep their URL only when it is `http(s)`, `mailto`, relative or `#...`,
after character references are decoded. Anything else is dropped: a link keeps its text,
an image is dropped whole.

### Frontmatter

YAML between `---` lines at the very top, parsed with Bun's YAML parser. A leading `---`
with no closing line is a horizontal rule. Errors name the file and the line:

```text
content/post.md:3:1: invalid YAML frontmatter (Unexpected token)
content/post.md:2:1: the frontmatter must be key: value pairs
content/post.md:2:1: the frontmatter is over 64 KB
content/post.md:2:1: the frontmatter expands to more than 10000 values
```

In `fast dev`, an edit that breaks the frontmatter shows the error on the dev overlay and
leaves the page as it was; the fix arrives as a hot update and clears it. A `__proto__`
key is dropped.

### Editing in fast dev

Saving a `.md` page or an imported `.md` file hot-updates it in place, like a component
edit: layout state survives.

### Limits

- No footnotes: `Bun.markdown` does not parse them, so `[^1]` stays text, and a
  `[^1]: ...` line reads as a link reference definition.
- Not MDX: JSX inside Markdown is not supported, and `.mdx` files are not handled.
- No syntax highlighting: override `pre` or `code` to add one.
- `meta` is typed loosely (`Record<string, unknown>`): narrow its values before use.

## Compared with

|                       | Fast                      | Next.js                 | Astro                | TanStack Start |
| --------------------- | ------------------------- | ----------------------- | -------------------- | -------------- |
| Import a `.md` file   | Built in                  | `@next/mdx` or a loader | Built in             | A plugin       |
| `.md` as a page       | `routes/about.md`         | With `@next/mdx`        | `src/pages/about.md` | No             |
| Parser in the browser | Never                     | No, with MDX            | Never                | Depends        |
| Frontmatter           | `meta`, YAML              | A plugin                | `frontmatter`        | A plugin       |
| Element overrides     | `components`              | `components` (MDX)      | MDX only             | MDX only       |
| Raw HTML              | Sanitized at compile time | Passed through          | Passed through       | Passed through |
| JSX in Markdown       | No                        | MDX                     | MDX                  | MDX            |

Astro is the closest: Markdown pages and imports are built in. Fast differs in sanitizing
raw HTML by default, so a `.md` file from a contributor cannot carry a script, and in
offering overrides without MDX.

## Examples

A post with a table of contents and external links:

```tsx
// routes/posts/quiet.tsx
import Post, { headings, meta } from "../../content/quiet-interfaces.md";

export const title = String(meta.title);
export const description = String(meta.description ?? "");

function Link(props: { href?: string; title?: string; children?: unknown }) {
  const { children, ...attributes } = props;
  return (
    <a {...attributes} class="underline">
      {children}
    </a>
  );
}

export default function Page() {
  return (
    <article class="prose">
      <ol class="toc">
        {headings
          .filter((h) => h.depth === 2)
          .map((h) => (
            <li>
              <a href={`#${h.id}`}>{h.text}</a>
            </li>
          ))}
      </ol>
      <Post components={{ a: Link }} />
    </article>
  );
}
```

An about page as a file, with nothing else to write:

```md
---
title: About
description: Who writes this blog.
---

# About

Every post is on [the front page](/).
```
