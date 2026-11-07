# PRD-128 solution note

## What shipped

- An `app` block in `fast.config.ts`: `name`, `shortName`, `themeColor`, `backgroundColor`, `icons` (`svg`, `png192`, `png512`, `apple`). Colours must be CSS colours (hex, named, or a colour function holding a number). Icon paths must be root paths inside `public/` in URL-safe characters with the right extension; `fast dev` and `fast build` stop when a listed icon is missing, differs in case, or links outside `public/`, naming the key and path.
- `/manifest.webmanifest` built per request in `fast dev`, written into the built public folder by `fast build`, served by `fast start` as `application/manifest+json`. A `public/manifest.webmanifest` or a route at exactly that path wins, with one dev notice.
- Four tags on every page (manifest link, theme-color, SVG icon, Apple touch icon) in dev, start, the fast path, pre-rendered files and every render mode, attribute-escaped. They need no nonce; a user `manifestSrc` sits beside `'self'`.
- create-fast writes the block and four icons (about 9 KB) in every scaffold, plus a README section; the blog starter and `apps/website` adopt it. Docs: `docs/rendering/icons-and-installability.mdx`.
- Off switch: no `app` block gives byte-identical output (the PRD-127 golden test, extended), `/manifest.webmanifest` is a 404 and nothing is added to the build.

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- `name` falls back to the page title, `shortName` to the name; unset fields are left out.
- The icon check runs in `fast dev` and `fast build` only; `fast start`, the bundle and the binary skip it, since a deployed app may have no source `public/`.
- The Apple icon is not listed in the manifest; no `purpose` field; PNG dimensions are not checked.
- `apps/landing-v2` is unchanged.

## What running it found

- Review: in `fast dev` a root `[slug]` page or catch-all hid `/manifest.webmanifest`, and PRD-127's `/sitemap.xml` and `/robots.txt` had the same bug, while `fast start` served them. Dev now serves all three before pattern routes; a route at exactly the path still wins.
- Review: colour functions such as `rgb()` passed validation, and the icon check was case-insensitive on macOS and followed links out of `public/`, unlike serving. Both fixed.
- Running the suites on battery: macOS maintenance sleeps of about 900 s froze dev-server tests into timeouts; on AC power every run passed.
