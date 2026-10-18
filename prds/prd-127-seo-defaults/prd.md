# PRD - PRD-127: An app that wants search traffic gets meta tags, a sitemap and robots.txt from one config block

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `create-fast`, docs
**Depends on:** PRD-125 (the title resolver this extends), PRD-126 (`FastConfig`, where `seo` is typed)
**Approved:** 2026-10-18 (the user chose the approach and the prompt; details decided by the PM under the 2026-10-11 delegation, see Decisions)

## Overview

A new Fast app is invisible to search and to link previews:

- The document shell carries a charset and a title, nothing else (`documentShell()` in
  `packages/cli/src/index.ts`). There is no meta description, canonical link or
  Open Graph tag, and no way for a page to supply one.
- The base template ships a static `public/robots.txt` that allows everything and names
  no sitemap (`packages/create-fast/templates/base/public/robots.txt`).
- Nothing generates `sitemap.xml`, though the route table already knows every page and
  `params()` already lists every static param set.
- The site's public URL already exists as `server.origin` (`packages/cli/src/render-modes.ts`),
  used for cache fills, but nothing else reads it.

The user, 2026-10-18: "I think there is no default seo plugins. Let's ask during app
creation if seo is required or not. If yes, let's include reasonable defaults."

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where SEO is configured | Framework support behind a `seo` block in `fast.config.ts`, which the scaffold writes (user, 2026-10-18: approach B) | Scaffold-only files; a separate `@fast/seo` package |
| Ask at creation | create-fast asks one yes/no question, "Set up SEO?" (user, 2026-10-18) | Always on; never asked |
| What the yes answer asks | Nothing more: it writes placeholder values (user, 2026-10-18: option C) | Ask for the site URL and description; ask for those plus social image and Twitter handle |
| Placeholders are not forgotten | `fast build` warns, naming the key and file, while `server.origin` is `https://example.com` or `seo.description` starts with `TODO` (PM, 2026-10-18; user approved 2026-10-18) | No check; refuse to build |
| Site URL | `server.origin`, the existing key; no second URL setting (PM, 2026-10-18; user approved 2026-10-18) | A new `seo.siteUrl` |
| Per-page values | Pages export `description` and `image`, string or `(params, { data })`, resolved like PRD-125's `title`; layouts may export defaults (PM, 2026-10-18; user approved 2026-10-18) | Config only; a `<Head>` component |
| A hand-written public file | A `public/robots.txt` or `public/sitemap.xml` wins over the generated one, with one dev notice saying so (PM, 2026-10-18; user approved 2026-10-18) | Generated always wins; error |
| Sitemap contents | Every static page, plus each dynamic page's `params()` sets. A dynamic page with no `params()` is left out. `export const sitemap = false` leaves a page out (PM, 2026-10-18; user approved 2026-10-18) | Every route; a hand-listed file |
| Off switch | Opt-in: no `seo` block means no new tags or files, byte-for-byte today. Inside it, `sitemap: false` and `robots: false` turn each file off | None |

## The shape

```ts
// fast.config.ts, as create-fast writes it after "Set up SEO?" -> yes
export default defineConfig({
  title: "My App",
  titleTemplate: "%s | My App",
  server: { origin: "https://example.com" },          // TODO: your site's public URL
  seo: {
    description: "TODO: one sentence about My App",   // the default meta description
    image: "/og.png",                                  // default social preview, in public/
  },
});
```

```tsx
// routes/blog/[slug].tsx
export function params() { return posts.map((p) => ({ slug: p.slug })); }
export const description = (_params, { data }) => data.post.summary;
export const image = (_params, { data }) => data.post.cover;
```

Served for `/blog/hello`:

```html
<meta name="description" content="How we built it">
<link rel="canonical" href="https://example.com/blog/hello">
<meta property="og:title" content="Hello | My App">
<meta property="og:description" content="How we built it">
<meta property="og:url" content="https://example.com/blog/hello">
<meta property="og:image" content="https://example.com/covers/hello.png">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
```

## Functional requirements

**FR1 Config.** `seo` on `FastConfig`: `description` (string), `image` (a path in
`public/` or an absolute URL), `sitemap` (boolean, default true), `robots` (boolean,
default true). Validated by PRD-126's validator.

**FR2 Head tags.** With `seo` set, every page's shell carries a description, canonical
link, Open Graph title, description, URL, image and type, and a Twitter card
(`summary_large_image` when an image resolves, `summary` otherwise). Titles come from
PRD-125's resolver. Relative image paths become absolute against `server.origin`. A tag
whose value does not resolve is left out. All values are HTML-escaped. Server-navigation
partials carry the description so the client can update it; client navigation updates
the description and Open Graph tags like PRD-125 FR5 updates the title.

**FR3 Sitemap.** `fast build` writes `sitemap.xml` from the route table and `params()`,
with absolute URLs against `server.origin`. Dev and `fast start` serve the same document
at `/sitemap.xml`. Pages exporting `sitemap = false` are left out. With no
`server.origin`, no sitemap is written and the build warns once.

**FR4 robots.txt.** Generated `User-agent: *`, `Allow: /` and a `Sitemap:` line when a
sitemap exists. A file in `public/` wins for either file, with one dev notice.

**FR5 create-fast.** A "Set up SEO?" confirm, default yes, flag `--seo` / `--no-seo`.
Yes writes the `seo` block and `server.origin` placeholders in The shape, a placeholder
`public/og.png`, and removes the template's static `robots.txt`. No writes neither.
`fast build` warns while placeholders remain.

## Testing

- Unit: description and image resolution through the PRD-125 resolver, absolute URL building, escaping.
- CLI: tags in dev, start and build output; sitemap from static pages and `params()`; `sitemap = false`; public files winning; the missing-origin warning; the placeholder warning; no `seo` block gives today's output.
- e2e: client navigation updates the description and Open Graph tags.
- `verify:scaffold` for both answers to the prompt.

## Migration

- New `docs/` page "SEO", plus the `description`, `image` and `sitemap` rows in `export-based-routing.mdx` and `ROUTE_EXPORTS`.
- `apps/website` adopts the block; the blog starter answers yes.
- `create-fast` templates; run `sync-create-fast`.

## Out of scope

- JSON-LD structured data, `hreflang` and per-locale sitemaps.
- Generating social images.
- Sitemap index files for sites beyond 50,000 URLs.
