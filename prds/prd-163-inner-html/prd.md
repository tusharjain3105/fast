# PRD - PRD-163: Insert trusted HTML that paints with the page

**Type:** feature
**Services:** `@fast/core` (the `innerHTML` prop, `trustedHtml`, `sanitizeHtml`, SSR, hydration), `@fast/compiler` (JSX types and the static-template path), docs
**Depends on:** PRD-131 (the allowlist SVG parser whose approach `sanitizeHtml` follows), PRD-77 (strict CSP)
**Approved:** 2026-11-22 (user: option A, an `innerHTML` prop taking trusted values, built now; the built-in sanitizer and the order are PM, not asked)

## Overview

Fast has no way to insert an HTML string. An unknown prop becomes an attribute
(`packages/core/src/dom/h.ts:998`), so `<div innerHTML={html} />` renders an `innerHTML="..."`
attribute, and `SafeHtml` (`h.ts:178`) is internal to server rendering. The only workaround,
`onMount={(el) => { el.innerHTML = html }}`, paints after hydration, is empty in server and static
output, and is not reactive (user, 2026-11-22: "onMount doesn't fit well as it paints later"). A blog
that stores post bodies as HTML (or renders Markdown to HTML on the server) cannot show them on first
paint.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Shape | `innerHTML` prop on any HTML element, accepting only a branded `TrustedHtml` (or a reactive of one) (user, 2026-11-22: A) | `dangerouslySetInnerHTML` (B); an `<Html>` component (C) |
| Making a `TrustedHtml` | `trustedHtml(string)`: the developer vouches for it, no change to the string. `sanitizeHtml(string, options?)`: Fast's allowlist sanitizer returns a `TrustedHtml` (PM, not asked) | Accept plain strings with a lint |
| Sanitizer | Built in, no dependency, following PRD-131's parser and allowlist approach: common text and layout elements (headings, paragraphs, lists, tables, `pre`/`code`, `blockquote`, `figure`, `img`, `a`, inline formatting), safe attributes, `http(s)`/`mailto`/relative URLs only, every `on*` and `style` attribute and `script`/`style`/`iframe`/`object`/`embed`/`form` elements dropped with their content. Options widen the allowlist explicitly (PM, not asked) | No sanitizer; a third-party one |
| Children | An element with `innerHTML` must have no JSX children: a type error, and a dev error if both reach the runtime (PM, not asked) | Children appended after the HTML |
| Server render | The HTML is written into the element verbatim (it is trusted by type); static and ISR pages keep it in their files (PM, not asked) | |
| Hydration | The browser adopts the server's nodes without re-parsing or replacing them; hydration skips the element's subtree, and a mismatch check never descends into it (PM, not asked) | Re-set `innerHTML` on hydration (flicker, lost focus) |
| Reactive values | `innerHTML={compute(() => trustedHtml(...))}` replaces the content when the value changes (one `innerHTML` write per change) (PM, not asked) | Static only |
| CSP | Scripts inside inserted HTML never run (the browser never runs scripts set through `innerHTML`, and strict CSP blocks inline handlers); the docs say so. Inline `style` attributes inside trusted HTML are allowed by Fast's CSP only if the app's policy allows them (PM, not asked) | |
| Off switch | Opt-in by use: nothing changes for apps that never write `innerHTML` (PM, not asked) | |
| Order | Built right after PRD-161, before PRD-162 (PM, not asked) | |

## The shape

```tsx
import { sanitizeHtml, trustedHtml } from "@fast/core";

// The app's own Markdown, rendered on the server: trusted
<article class="prose" innerHTML={trustedHtml(renderMarkdown(post.body))} />

// A comment written by a visitor: sanitized
<div innerHTML={sanitizeHtml(comment.bodyHtml)} />

// @ts-expect-error: a plain string is not TrustedHtml
<div innerHTML={post.bodyHtml} />
```

## Functional requirements

**FR1 The prop and the brand.** `innerHTML` is typed on every HTML element as
`TrustedHtml | Reactive<TrustedHtml>`; `trustedHtml` and `sanitizeHtml` are exported from
`@fast/core` (usable on server and client); a plain string, and `innerHTML` together with JSX
children, are type errors and runtime dev errors.

**FR2 Rendering.** Server and static rendering write the HTML verbatim inside the element. The client
sets `innerHTML` when it creates the element. Hydration adopts the server's content untouched. A
reactive value replaces the content on change. This works through the compiler's static-template
path as well as `h()`.

**FR3 The sanitizer.** `sanitizeHtml` parses the string, keeps only the allowlist, rewrites nothing it
keeps, and returns the result serialised. It is deterministic (same output on server and client, so
hydration never mismatches) and bounded (input size limit, nesting depth limit, linear time).

## Non-functional requirements

- No new runtime dependency.
- `sanitizeHtml` processes a 100 kB post in well under 50 ms on the server.

## Testing

- Core: SSR output, client creation, hydration adoption with no re-parse (the nodes keep identity),
  reactive replacement, children plus `innerHTML` refused, plain strings refused at runtime in dev.
- Sanitizer: an allowlist test table and an XSS corpus (event handlers, `javascript:` and `data:` URLs,
  SVG and MathML tricks, malformed and nested markup, comment and CDATA tricks); output identical on
  server and client; size and depth limits.
- Types (`tsc`): plain string and children errors; reactive values accepted.
- E2E: a static page and an SSR page with inserted HTML show it on first paint (in the HTML response)
  with no hydration warning and no console error, and a reactive value updates it.

## Migration

- `docs/components/`: "Inserting HTML", with the trust model and the sanitizer's allowlist.
- `docs/server/security-headers.mdx`: replace the raw `innerHTML` mention with the prop.
- `PRODUCT.md`; the Fast Field Guide.

## Out of scope

- Markdown files as components (PRD-164).
- `dangerouslySetInnerHTML` as an alias.
- Sanitizing SVG and MathML beyond dropping them (PRD-131 owns SVG).
