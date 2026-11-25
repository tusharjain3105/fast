# PRD-163 solution note

## Task 1: the innerHTML prop, done 2026-11-22

Commits `472dd785`, `b64b5a01`, after one review.

### What shipped

- `TrustedHtml` (a frozen object branded with `Symbol.for("fast.trustedHtml")`) and `trustedHtml()`
  from `@fast/core`. `innerHTML` is typed on HTML elements as `TrustedHtml` or a reactive of it; a plain
  string, children with `innerHTML`, and any `bind:` with `innerHTML` are type or dev errors. In
  production a plain string inserts nothing, `innerHTML` wins over children, a binding wins over
  `innerHTML`, and a void element ignores it.
- Server, static and compiled-template rendering write the HTML verbatim with a `data-fast-html`
  attribute; the client sets it on creation; hydration adopts it untouched (node identity kept), and a
  reactive value rewrites it once per change through the guarded update path.
- Isolation: hydration, event and prop lookups, control-flow and outlet comment walkers, PPR holes,
  `<Dynamic>` and portals never match anything inside a `[data-fast-html]` subtree; Fast's marker
  comments inside trusted HTML are neutralised at render (a space after `<!--`), so server-side scans
  cannot match them. The presence check runs once per root per hydration pass.

### Decided

PM, not asked (task 1 review): neutralise marker comments rather than reject them; balanced markup is
the developer's promise for `trustedHtml()` (documented in task 3; `sanitizeHtml` guarantees it);
a binding wins over `innerHTML` in production.

### What running it found

- `TrustedHtml` does not survive JSON: from a loader or rpc it arrives as a plain object; dev says to
  return the string and wrap it where it renders.
- Unbalanced trusted HTML can close its element early and leave markup outside the skip region.

## Task 2: sanitizeHtml, done 2026-11-23

Commits `9cf6fb07`, `ddc70048`, after a security review and a re-review.

### What shipped

- `sanitizeHtml(input, options?)` in `@fast/core` and `@fast/core/client`: a bounded tokenizer and
  tree builder with no dependency; allowlisted elements and attributes; dangerous elements dropped with
  their content; comments and every `data-fast*`, `data-dynamic-*`, `data-portal*`, `data-key` dropped;
  URLs limited to `http(s)`, `mailto` and relative (protocol-relative and backslash forms refused);
  balanced, deterministic output identical on server and client; input over 1 MB refused, nesting past
  256 dropped. A 100 kB post takes about 2 to 4 ms.
- Reserved and DOM-property `id` values (`root`, `app`, `fast-*`, `__*`, `location`, `cookie`, ...) are
  dropped; `idPrefix` prefixes ids and their same-document links; `ids: "drop"` removes them.
- Defense in depth: Fast's browser readers of its own state (`fast-state`, `fast-flow-state`, the step
  announcer, the mini studio) accept only Fast's own element outside `[data-fast-html]`
  (`_fastDataScript`, `_fastElementById`), and server-side readers (PPR, nav partials, `renderPage`) take
  only the state script that ends the render (`_splitStateScript`).
- `innerHTML` on `script`, `style`, `textarea`, `title`, `xmp`, `iframe`, `noembed`, `noframes`,
  `noscript`, `plaintext`, `template` is a type error and a dev error.

### What running it found

- The first version let `<div id="fast-state">` in sanitized content forge hydration state: Fast read
  its own state with `getElementById`, and the forged element came first in the document. Fixed on
  both sides.
- Fast's own bundle audit flagged the sanitizer's element list as SQL in client code (`select button`);
  client code containing "select" followed by a word trips that audit.
- The corpus is 235 cases plus 2,000 random tag soups checked as a fixed point.
- The id filter is a denylist: app-specific globals (`config`, `dataLayer`) stay clobberable unless the
  app uses `idPrefix` or `ids: "drop"` for visitor content.

## Task 3: docs and review follow-ups, done 2026-11-25

Commits `f7599c47`, `7ff339c9`. All three tasks pass.

- `docs/components/inserting-html.mdx` (the trust model, first paint and hydration, reactive values,
  refusals, `TrustedHtml` not surviving JSON, the sanitizer's allowlist, URL rules and options, the id
  denylist, the `class` overlay risk, the `data:` scheme as the caller's risk, the bundle-audit note,
  and that with `csp: false` scripts in server-rendered `trustedHtml` do run);
  `docs/server/security-headers.mdx` and `PRODUCT.md` updated.
- Re-review follow-ups: the dev CSS import writes only into a `<style>` with its id; `idPrefix` strips
  leading invisible characters before matching `#`; the inline PPR patch script skips
  `[data-dynamic-id]` inside `[data-fast-html]`.
- Not done: the website's hand-written docs page has no `innerHTML` section yet.
