---
title: "SEO"
---

# SEO

Meta description, canonical link, Open Graph and Twitter tags on every page, and a generated `sitemap.xml` and `robots.txt`, all from one `seo` block in `fast.config.ts`. Without the block Fast writes none of them.

## API

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  server: { origin: "https://example.com" }, // the site's public URL, for every absolute URL
  seo: {
    description: "One sentence about the app", // the default meta description
    image: "/og.png", // the default social preview, in public/
    sitemap: true, // generate sitemap.xml; false turns it off
    robots: true, // generate robots.txt; false turns it off
  },
});
```

| Key               | Type    | Default | What it does                                                                                  |
| ----------------- | ------- | ------- | --------------------------------------------------------------------------------------------- |
| `seo.description` | string  | none    | The description of a page with none of its own or from a layout.                              |
| `seo.image`       | string  | none    | The social image of a page with none of its own: a path in `public/` or an http or https URL. |
| `seo.sitemap`     | boolean | `true`  | Generate `sitemap.xml`. Needs `server.origin`.                                                |
| `seo.robots`      | boolean | `true`  | Generate `robots.txt`.                                                                        |

Route exports, read only with a `seo` block:

| Export        | Type                                      | Default                                                  | What it does                                           |
| ------------- | ----------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| `description` | string, or `(params, { data }) => string` | the nearest layout `description`, then `seo.description` | The meta and Open Graph description.                   |
| `image`       | string, or `(params, { data }) => string` | the nearest layout `image`, then `seo.image`             | The `og:image`, made absolute against `server.origin`. |
| `sitemap`     | `false`                                   | listed                                                   | Leaves the page out of `sitemap.xml`.                  |

The tags each page carries, after `<title>`:

```html
<meta name="description" content="How we built it" />
<link rel="canonical" href="https://example.com/blog/hello" />
<meta property="og:title" content="Hello | My App" />
<meta property="og:description" content="How we built it" />
<meta property="og:url" content="https://example.com/blog/hello" />
<meta property="og:image" content="https://example.com/covers/hello.png" />
<meta property="og:type" content="website" />
<meta name="twitter:card" content="summary_large_image" />
```

## Why

A page that search engines and link previews can read needs a handful of tags that every app writes the same way, plus two files most apps forget. Fast already knows each page's title (the `title` export), its URL (the route table and `params()`) and the site's public URL (`server.origin`), so it writes them from what is already there instead of asking for a `<Head>` component on every page.

It is opt-in. An app without a `seo` block serves byte for byte what it did before, and no new routes.

## How to use

Add the block, set `server.origin`, then give pages their own values where the default does not fit:

```tsx
// routes/blog/[slug].tsx
import type { TitleContext } from "@fast/core";

export function params() {
  return posts.map((p) => ({ slug: p.slug }));
}
export function loader({ params }) {
  return { post: findPost(params.slug) };
}

export const title = (_p, { data }: TitleContext<typeof loader>) => data.post.title;
export const description = (_p, { data }: TitleContext<typeof loader>) => data.post.summary;
export const image = (_p, { data }: TitleContext<typeof loader>) => data.post.cover;
```

- **Precedence** is the title's: the page's export, then the nearest `_layout`'s, then the config. A function that returns nothing, or throws, falls back to the next level.
- **Tags** are in the served HTML of every render mode (SSR, static, ISR, PPR) and in `fast build`'s pre-rendered files. A cached page keeps the values it was rendered with. Server-navigation partials carry the description and image, and client navigation updates every tag as it updates the title.
- **URLs**: canonical and `og:url` are `server.origin` plus the path, without the query. A relative image path is made absolute against the origin. Without `server.origin` those tags are left out. An image that is not http or https, such as `javascript:`, is never written.
- **Escaping**: every value is attribute-escaped, so a description holding `"><script>` stays text.
- **`sitemap.xml`** lists every page with a static path, and each `params()` set of a dynamic page. A dynamic page with no `params()` is left out, as is a page exporting `sitemap = false`. URLs are absolute and XML-escaped. `fast build` writes it beside the public files and `fast start` serves it; `fast dev` builds it per request. With no `server.origin` there is no sitemap, and `fast build` says so once. It holds at most 50,000 URLs: past that the first 50,000 are written and the build warns (no sitemap index yet). A `params()` that throws leaves its page out with one warning. A param value that is empty, `.`, `..` or holds a `/` is left out of the sitemap, and stops `fast build` for a static page, since it would name another page's file.
- **`robots.txt`** allows every crawler and names the sitemap when one is served.
- **Your own files win**: a `public/robots.txt` or `public/sitemap.xml` is served instead of the generated one, and `fast dev` says so once. A route at either path wins too.
- **Private pages**: the sitemap does not know which pages a `_middleware.ts` guards. Export `sitemap = false` from a page that should not be listed, as the scaffold's `/admin` does.
- **Placeholders**: `bun create fast` asks "Set up SEO?" (default yes, `--seo` / `--no-seo`). Yes writes the block with `server.origin: "https://example.com"`, a `TODO` description and a placeholder `public/og.png`. `fast build` warns, naming the key and `fast.config.ts`, until both are replaced.

## Compared with

|                             | Fast                                   | Next.js                         | Astro                               | TanStack Start        |
| --------------------------- | -------------------------------------- | ------------------------------- | ----------------------------------- | --------------------- |
| Per-page description        | `export const description`             | `metadata` / `generateMetadata` | frontmatter or `<head>` in a layout | `head()` route option |
| Open Graph and Twitter tags | written from title, description, image | `openGraph` / `twitter` objects | by hand or an integration           | by hand               |
| Sitemap                     | generated from routes and `params()`   | `app/sitemap.ts` you write      | `@astrojs/sitemap` integration      | by hand               |
| robots.txt                  | generated, names the sitemap           | `app/robots.ts` you write       | static file                         | static file           |
| Off switch                  | no `seo` block                         | n/a                             | n/a                                 | n/a                   |

## Examples

A layout that sets the default description for a section:

```tsx
// routes/docs/_layout.tsx
export const description = "The Fast reference";

export default function DocsLayout({ children }) {
  return <main>{children}</main>;
}
```

A page left out of the sitemap:

```tsx
// routes/account.tsx
export const sitemap = false;

export default function Account() {
  return <p>Your account</p>;
}
```

A hand-written `robots.txt` that blocks a staging site:

```text
# public/robots.txt
User-agent: *
Disallow: /
```
