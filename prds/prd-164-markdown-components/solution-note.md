# PRD-164 solution note

## Task 1: compile .md imports, done 2026-11-25

Commit `927e16a2`, after one security review (no exploitable injection).

### What shipped

- A `.md` import compiles (in `fast dev` and `fast build`) to a Fast JSX component, `meta` (YAML
  frontmatter via `Bun.YAML`) and `headings` (GitHub-style slugs, deduplicated). It uses
  `Bun.markdown.react()` for a real tree (`render()` loses hard breaks; `html()` would mean parsing HTML
  back). Text and attribute values are emitted with `JSON.stringify`; code fence languages are
  filtered to `[\w#+.-]`.
- Raw HTML: a container's children become one HTML string with numbered `<md-slot>` placeholders for
  Markdown elements, sanitized with `sanitizeHtml` at compile time, read back into JSX and refilled.
- Unsafe link URLs lose their `href`; unsafe image sources drop the image. The default output is fully
  static; a second branch handles `components` overrides. Types for `*.md` live in `@fast/core`.

### What running it found

- `Bun.markdown` does not support footnotes.
- `fast dev` prints "Server active" before its project file watcher exists, so a file written right
  after that line can be missed (made `flow-hmr.test.ts` flaky under load; the test was hardened, the
  race itself is a separate fix).

## Task 2: Markdown pages and overrides, done 2026-11-25

Commits `9d20fdbb`, `502f8d42`, after one review.

- A `.md` file under `routes/` is a page in the scan, `.fast/routes.d.ts`, the `routes` object, the build
  route table and `fast start`; `meta.title`/`meta.description` become its title and SEO; it resolves
  static (no code is read from Markdown, so code fences never make it ssr) unless a layout or
  middleware above it needs the request (tested).
- `components` overrides render and hydrate, including for raw-HTML elements.
- `.md` edits hot-update in place. Any compile error during a hot update now shows in the dev overlay and
  keeps the page (it used to reload into a server error page that never refreshed); the next good
  update clears it, and an overlay that replaced it stays.
- Review fixes: entities in link and image attributes decoded exactly once before the URL check; line
  terminators stripped from the generated header comment; raw-HTML ids dropped so they cannot collide
  with heading slugs; `__proto__` dropped from `meta`; frontmatter capped at 64 KB and 10,000 alias
  values; slot tags carry a per-compile nonce.
- PM, not asked: a `.md` route named README, CHANGELOG, LICENSE, CONTRIBUTING or CODE_OF_CONDUCT stays a
  page (the routing rule) and `fast dev`/`fast build` warn once with the `_` rename.

## Task 3: docs and starter, done 2026-11-25

Commit `2a8edb08`. All three tasks pass.

- `docs/components/markdown.mdx`, linked from the docs index and the inserting-HTML page; `PRODUCT.md`.
- The blog starter has `routes/about.md` with an About nav link.
- Found: the blog layout fetches `/api/auth/me` in `onMount`, and PRD-160's source check counts that,
  so every blog page (the about page too) resolves ssr. A fetch inside client-only lifecycle code should
  not block static: a follow-up to PRD-160.
- Suites: unit 8516, main Playwright 396, production 105, start 110, blog 43, `verify:scaffold` 496.
