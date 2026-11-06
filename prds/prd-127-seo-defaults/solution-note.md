# PRD-127 solution note

## What shipped

- A typed `seo` block in `fast.config.ts` (`description`, `image`, `sitemap`, `robots`), checked by the PRD-126 validator. The site URL is `server.origin`. Pages and layouts export `description` and `image`, a string or `(params, { data })`, with `title`'s precedence (page, nearest layout, config). Images become absolute against the origin; anything that is not http or https is dropped.
- Description, canonical, Open Graph and Twitter tags in dev, `fast start` (fast path included) and the static build, for SSR, static, ISR and PPR pages. Navigation partials carry description and image; client navigation updates or removes every tag with `setAttribute`.
- `sitemap.xml` and `robots.txt` from the route table: static pages plus each `params()` set, `export const sitemap = false` to leave a page out, `sitemap: false` / `robots: false` to turn each off. A `public/` file or a route at those paths wins, with one dev notice. At most 50,000 URLs, with a warning past that.
- create-fast asks "Set up SEO?" (`--seo` / `--no-seo`), writes placeholders, a 1200x630 `public/og.png` and a README section; `fast build` warns, naming the key and `fast.config.ts`, while placeholders remain. Docs: `docs/rendering/seo.mdx`. The website and the blog starter adopt the block.
- Off switch: no `seo` block gives byte-identical output, pinned by `seo-off.test.ts` against bytes captured from `5527af59` (the review reran it on main).

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-06):
- With no `server.origin`, canonical, `og:url` and relative-image tags are left out; the Host header is never used.
- Pages behind middleware are still listed; they opt out with `sitemap = false`, which the templates do for admin and draft pages.
- `og:title` is exactly what `<title>` shows; partials carry the resolved image too.
- The SEO prompt is for blank apps only; the placeholder warning fires only when a `seo` block exists.
- `params()` values are encoded per segment in pre-rendered paths, canonicals and the sitemap; `fast start` finds the pre-rendered file from a raw or encoded request path. A `params()` set missing a param is skipped with the usual notice. Values that are empty, `.`, `..` or contain `/` fail the build. A `params()` that throws leaves its page out of the sitemap with one warning. Canonicals drop a trailing slash except on `/`.

## What running it found

- Review: canonicals of pre-rendered pages used raw param values (`&` escaped, `?` and `#` truncating), unlike the sitemap; a `/grp/` request kept its trailing slash; a throwing `params()` failed the sitemap. All fixed.
- Pre-existing, fixed here: a `params()` value of `..` made `fast build` write `static/index.html`, overwriting the home page.
- Open: the website and the blog starter have no `server.origin` in the repo, so neither gets canonicals or a sitemap yet. create-fast's placeholder origin is `https://example.com`; an app that ignores the build warning ships canonicals pointing there.
