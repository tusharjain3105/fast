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
