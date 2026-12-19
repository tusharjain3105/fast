---
title: "Inserting HTML"
---

# Inserting HTML

An HTML string as an element's content, on first paint: the `innerHTML` prop, which takes
only a `TrustedHtml`, and `sanitizeHtml`, the built-in sanitizer that makes one from HTML
you did not write.

## API

```tsx
import { sanitizeHtml, trustedHtml, type SanitizeHtmlOptions, type TrustedHtml } from "@fast/core";

function trustedHtml(html: string): TrustedHtml;
function sanitizeHtml(input: string, options?: SanitizeHtmlOptions): TrustedHtml;

// On every HTML element:
innerHTML?: TrustedHtml | Reactive<TrustedHtml>;

interface SanitizeHtmlOptions {
  allowElements?: readonly string[];                               // more elements to keep
  allowAttributes?: Readonly<Record<string, readonly string[]>>;   // by element, or "*" for all
  allowUrlSchemes?: readonly string[];                             // more schemes, such as "tel"
  maxLength?: number;                                              // default 1,000,000 characters
  idPrefix?: string;                                               // prefixes ids and their #links
  ids?: "keep" | "drop";                                           // default "keep"
}
```

Import from `@fast/core` or `@fast/core/client`. Both functions run the same on the server
and in the browser. `SANITIZE_HTML_ELEMENTS` and `SANITIZE_HTML_ATTRIBUTES` export the
default allowlist.

|                       | What it does                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `trustedHtml(html)`   | Marks `html` as trusted and changes nothing in it. Your promise: you produced it, it is balanced markup, and it holds nothing unsafe. |
| `sanitizeHtml(input)` | Parses `input`, keeps only the allowlist below and writes the result back out, balanced and escaped. For anything a visitor wrote.    |
| `innerHTML={...}`     | Sets the element's content to the HTML. The element gets a `data-fast-html` attribute.                                                |

What is refused, as a type error and a dev error (production inserts nothing, or ignores
the prop):

- a plain string, `innerHTML={post.bodyHtml}`: wrap it in `trustedHtml()` or `sanitizeHtml()`
- JSX children together with `innerHTML`: the HTML is the whole content. In production `innerHTML` wins
- a `bind:` prop together with `innerHTML`: the binding owns the field's content and wins in production
- a void element (`<img>`, `<input>`, ...)
- the raw-text and inert elements `script`, `style`, `textarea`, `title`, `xmp`, `iframe`,
  `noembed`, `noframes`, `noscript`, `plaintext` and `template`: their content is never
  inserted HTML

## Why

Fast had no way to insert an HTML string. An unknown prop is an attribute, so
`<div innerHTML={html}>` used to render an attribute, and the only workaround,
`onMount={(el) => { el.innerHTML = html }}`, paints after hydration, is empty in server and
static output, and is not reactive. A blog that stores post bodies as HTML, or renders
Markdown to HTML on the server, could not show them on first paint.

The prop takes a branded value rather than a string so that inserting HTML is always a
decision someone made in code: a string from a database or a form cannot reach it by
accident. There are exactly two ways to make the brand, and they say who is responsible.
`trustedHtml()` says the app produced this HTML; `sanitizeHtml()` says Fast checked it.

The sanitizer is built in, with no dependency, because the server and the browser must
produce the same string from the same input, or hydration would see two different pages.
It follows the approach of the [icons](/docs/components/icons) SVG parser: it never copies the input. It
tokenizes it as a browser would, builds the tree, and writes out only what the allowlist
keeps, with every end tag present and every value escaped.

For Markdown you keep in files, you do not need either: [Markdown content](/docs/components/markdown)
compiles a `.md` file to JSX at build time, with its raw HTML sanitized, and nothing to
insert.

## How to use

```tsx
import { sanitizeHtml, trustedHtml } from "@fast/core";

// The app's own Markdown, rendered on the server: trusted.
<article class="prose" innerHTML={trustedHtml(renderMarkdown(post.body))} />

// A comment a visitor wrote: sanitized.
<div class="comment" innerHTML={sanitizeHtml(comment.bodyHtml, { idPrefix: "c-" })} />
```

### The trust model

`trustedHtml` is a promise, not a check. Fast writes the string exactly as given, so it must
be:

- **Balanced.** An unclosed or stray end tag can close the element early, and whatever
  follows lands outside it, in markup Fast thinks it owns. `sanitizeHtml` output is always
  balanced.
- **Free of anything unsafe.** Under Fast's default CSP, `<script>`, `onclick="..."` and
  `javascript:` URLs in it are blocked. With `csp: false` they run when the HTML is
  server-rendered. `trustedHtml` never removes them; only `sanitizeHtml` does.

Use `trustedHtml` for HTML the app generates from content it controls: its own Markdown,
a template, a CMS your team writes in. Use `sanitizeHtml` for anything a visitor wrote, or
anything from a source you do not control, including Markdown a visitor wrote and the app
rendered (most Markdown renderers pass inline HTML through).

### First paint and hydration

Server, static, ISR and PPR rendering write the HTML into the element in the response, so
it is on screen before any script runs, and static and ISR pages keep it in their files.
The client sets it when it creates the element. Hydration adopts the server's nodes
untouched: it does not re-parse or replace them, so nothing flickers and focus and
selection inside them survive. Nothing in Fast looks inside a `data-fast-html` element:
hydration, event lookups, control flow, PPR holes, `<Dynamic>`, portals and Fast's own
state readers skip it, so content that looks like Fast's markers (`data-dynamic-id`,
`id="fast-state"`, marker comments) cannot be mistaken for them.

### Reactive values

A reactive value replaces the content once per change:

```tsx
const draft = state("");
<div class="preview" innerHTML={compute(() => sanitizeHtml(renderMarkdown(draft.value)))} />;
```

An inline expression that reads a signal works too, because the compiler wraps it in
`compute()` as it does any other prop. A replace is a fresh `innerHTML` write: anything
inside, focus and scroll position included, is rebuilt.

### Loaders and server functions

`TrustedHtml` does not survive JSON. Returned from a loader or a server function, it
arrives in the browser as a plain object, and dev throws naming the fix. Return the
string, and wrap it where it renders:

```tsx
export async function loader({ params }: LoaderArgs) {
  const post = await getPost(params.slug);
  // Sanitize once, on the server; the page wraps the result.
  return { title: post.title, bodyHtml: String(sanitizeHtml(post.bodyHtml)) };
}

export default function Post({ data }: PageProps<typeof loader>) {
  return <article innerHTML={trustedHtml(data.bodyHtml)} />;
}
```

Sanitizing in the loader keeps the sanitizer out of the page's client bundle. Calling
`sanitizeHtml` in the page works too: it runs again in the browser while hydrating, gets
the same string, and hydration keeps the server's nodes.

### Scripts never run

A `<script>` in inserted HTML never runs: the browser does not run scripts set through
`innerHTML`, and in server-rendered HTML the default CSP blocks it, because it carries no
nonce. Inline handlers and `javascript:` URLs are blocked by the same policy. With
`csp: false` nothing blocks them in server-rendered HTML, so only `sanitizeHtml` output is
safe there for content you did not write. Load code
from a module and attach behaviour in JSX, never inside inserted HTML.

### What sanitizeHtml keeps

| Kept                  |                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Elements              | `h1`-`h6` `p` `br` `hr` `ul` `ol` `li` `dl` `dt` `dd` `blockquote` `pre` `code` `kbd` `samp` `var` `em` `strong` `b` `i` `u` `s` `del` `ins` `mark` `small` `sub` `sup` `q` `cite` `abbr` `time` `span` `div` `section` `article` `aside` `header` `footer` `figure` `figcaption` `table` `thead` `tbody` `tfoot` `tr` `th` `td` `caption` `colgroup` `col` `a` `img` `picture` `source` `details` `summary` |
| On every kept element | `id` `class` `title` `lang` `dir`                                                                                                                                                                                                                                                                                                                                                                            |
| `a`                   | `href` `rel` `target`                                                                                                                                                                                                                                                                                                                                                                                        |
| `img`                 | `src` `srcset` `sizes` `alt` `width` `height` `loading` `decoding`                                                                                                                                                                                                                                                                                                                                           |
| `source`              | `srcset` `sizes` `type` `media`                                                                                                                                                                                                                                                                                                                                                                              |
| `th`, `td`            | `colspan` `rowspan` `scope`                                                                                                                                                                                                                                                                                                                                                                                  |
| `ol`                  | `start` `reversed`                                                                                                                                                                                                                                                                                                                                                                                           |
| others                | `li value`, `time datetime`, `col span`, `colgroup span`, `details open`                                                                                                                                                                                                                                                                                                                                     |

Everything else:

- **Dropped with its content**: `script`, `style`, `iframe`, `object`, `embed`, `form`,
  `input`, `textarea`, `button`, `select`, `template`, `svg`, `math`, `noscript`, `base`,
  `meta`, `link`, `frame`, `frameset`, `applet`, `title`, `xmp`, `plaintext`, `noembed`,
  `noframes`. Options can never allow these.
- **Unwrapped**: any other element is removed and its content kept, so
  `<custom-card>text</custom-card>` becomes `text`.
- **Dropped attributes**: everything not listed, and always every `on*`, `style`,
  `srcdoc`, `formaction`, `xmlns*`, `data-fast*`, `data-dynamic-*`, `data-portal*` and
  `data-key`, whatever the options say.
- **Comments** are dropped.
- **Markup is repaired** the way a browser repairs it: a block closes an open `<p>`, `<li>`
  closes `<li>`, a table gets its `<tbody>`, and every element is closed.

URLs in `href`, `src` and `srcset` (and any other URL attribute an option allows) are kept
only when they are `http:`, `https:`, `mailto:` or relative. A protocol-relative `//host`
(or `\\host`) is dropped, because it loads from another host. Controls, whitespace and
invisible characters are removed before the scheme is read, so `jav&#9;ascript:` is caught.
A link with `target` gets `rel="noopener noreferrer"` added.

### Ids

An `id` in content becomes a global on `window` and, for some names, on `document`, which
lets content shadow what a script reads (DOM clobbering). `sanitizeHtml` drops an id that is:

- one of Fast's own: `root`, `app`, anything starting `fast-` or `__`
- a `window`, `document` or `Object.prototype` name: `location`, `cookie`, `domain`,
  `document`, `defaultView`, `body`, `head`, `forms`, `images`, `links`, `scripts`,
  `attributes`, `children`, `parentNode`, `ownerDocument`, `innerHTML`, `getElementById`,
  `querySelector`, `createElement`, `write`, `constructor`, `prototype`, `toString`,
  `valueOf`, `hasOwnProperty`

This is a denylist, so it cannot know your app's globals. A page script that reads
`window.config` or `dataLayer` can still be shadowed by `<p id="config">` in a visitor's
post. For visitor content, use `idPrefix` or `ids: "drop"`:

```tsx
sanitizeHtml(comment, { idPrefix: "c-" }); // id="intro" -> id="c-intro", href="#intro" -> href="#c-intro"
sanitizeHtml(comment, { ids: "drop" }); // no ids at all
```

`idPrefix` takes letters, digits, `_` and `-`, and rewrites same-document links
(`href="#x"`, also behind leading spaces or an entity such as `&#35;x`) to match.
A prefix that would make every id a reserved one (`fast-`, `__`) is refused.

### Classes

`class` is kept, so content can use any class your stylesheet defines. In a utility-class
app (Tailwind) a visitor can write `class="fixed inset-0 z-50 bg-white"` and cover the page
with their own content. Contain visitor content in a wrapper that clips it and holds its
fixed-position descendants, such as `.user-content { contain: paint; }`, or strip classes
before sanitizing.

### Options

```ts
sanitizeHtml(html, {
  allowElements: ["video"],
  allowAttributes: { video: ["src", "controls", "poster"], "*": ["aria-label"] },
  allowUrlSchemes: ["tel"],
  maxLength: 200_000,
});
```

- `allowElements` and `allowAttributes` widen the allowlist. A name on the never-allowed
  lists above throws. A URL attribute you allow (`poster`, `cite`) gets the same URL check.
- `allowUrlSchemes` adds schemes for every URL attribute at once. `javascript:` and
  `vbscript:` throw. **`data:` is at your risk**: it is then allowed in `href` too, where
  `data:text/html,...` is a page of the visitor's choosing. Allow it only for content you
  trust, or check `href` yourself.
- `maxLength` bounds the input: longer input throws a `RangeError`, so check length where
  you accept the content. Elements nested deeper than 256 levels are dropped with their
  content. Time is linear in the input: a 100 kB post takes a few milliseconds.

### Bundle audit

`fast build` fails when client code looks like SQL, and its check reads strings: "select"
followed by a word (`"select button"`) is a match. Client code that names HTML elements in
one string, as an allowlist might, can trip it. Split the string, or see the exemption in
[the server/client boundary](/docs/concepts/server-client-boundary).

## Compared with

|                    | Fast                                       | Next.js (React)                           | Astro                         | TanStack Start        |
| ------------------ | ------------------------------------------ | ----------------------------------------- | ----------------------------- | --------------------- |
| Prop               | `innerHTML={trustedHtml(s)}`               | `dangerouslySetInnerHTML={{ __html: s }}` | `set:html={s}`                | Same as React         |
| A plain string     | Type error, never inserted                 | Accepted                                  | Accepted                      | Accepted              |
| Built-in sanitizer | `sanitizeHtml`                             | None                                      | None                          | None                  |
| Server-rendered    | Yes, verbatim                              | Yes                                       | Yes                           | Yes                   |
| Hydration          | Adopts the server's nodes, never re-parses | Keeps the server's nodes                  | No hydration unless an island | Same as React         |
| Reactive           | One write per change                       | Re-renders the parent                     | Static                        | Re-renders the parent |

React's name says the danger and leaves the check to you: any string goes in, and the
usual answer is a third-party sanitizer (DOMPurify) that needs a DOM on the server. Fast
moves the decision into the type, so the review question becomes "who called
`trustedHtml`, and on what", and ships a sanitizer that runs without a DOM. The cost is a
wrapper call at every use, and a string again whenever the value crosses JSON.

## Examples

A blog post from the app's own Markdown:

```tsx
// routes/posts/[slug].tsx
import { trustedHtml } from "@fast/core";

import type { LoaderArgs, PageProps } from "./$types";

export async function loader({ params }: LoaderArgs) {
  return { html: await renderMarkdownFile(`content/${params.slug}.md`) };
}

export default function Post({ data }: PageProps<typeof loader>) {
  return <article class="prose" innerHTML={trustedHtml(data.html)} />;
}
```

Visitor comments, sanitized with their ids namespaced:

```tsx
<For each={comments}>
  {(c) => (
    <li key={c.id} class="user-content">
      <strong>{c.author}</strong>
      <div innerHTML={sanitizeHtml(c.bodyHtml, { idPrefix: `c${c.id}-` })} />
    </li>
  )}
</For>
```

A live Markdown preview:

```tsx
const source = state("# Hello");
<textarea bind:value={source} />
<div class="prose" innerHTML={compute(() => sanitizeHtml(renderMarkdown(source.value)))} />
```
