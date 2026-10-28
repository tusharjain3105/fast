# PRD - PRD-148: User-written HTML can be rendered safely with one allowlist-based call

**Type:** feature
**Services:** `@fast/core` (`sanitizeHtml()`, an `html` JSX prop that accepts only its output), docs
**Depends on:** PRD-77 (CSP stays the second layer)
**Approved:** 2026-10-25 (user: "I'll go as recommended": no global input sanitizer; an opt-in helper where user HTML is rendered on purpose)

## Overview

JSX escapes text, so most apps never render user HTML. The ones that do (rich text, markdown output, CMS fields) need an allowlist sanitizer, and today they must pick one, wire it, and remember to call it before every raw insert.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where it runs | On the server and in the browser, same allowlist, same output; parsing with Bun's HTMLRewriter on the server and a `<template>` element in the browser | Server only |
| Default allowlist | Text formatting, links, lists, headings, code, blockquote, tables, images with `http(s)` or relative `src`; no `script`, `style`, `iframe`, event attributes, `javascript:`/`data:` URLs (except `data:image/` for `img`); links get `rel="noopener noreferrer"` | Strip everything |
| Typed result | `sanitizeHtml()` returns a branded `SafeHtml`; the raw-HTML JSX prop accepts only `SafeHtml`, so passing an unsanitized string is a type error | Accept strings |
| Custom rules | `sanitizeHtml(input, { allow: { tags, attributes, protocols } })`, extending or replacing the default | |
| Off switch | Opt-in: not used unless called | |

## The shape

```tsx
import { sanitizeHtml } from "@fast/core";

<article html={sanitizeHtml(post.bodyHtml)} />
<article html={post.bodyHtml} />   // type error: string is not SafeHtml
```

## Functional requirements

**FR1 Sanitizer.** As decided, identical output on server and browser for a shared test corpus (including the OWASP XSS filter evasion list).

**FR2 Typed sink.** The raw-HTML prop accepts only `SafeHtml`.

## Testing

- Unit: the corpus on both parsers; custom allowlists; URL protocols; nested and malformed markup.
- e2e: a stored XSS payload rendered through `sanitizeHtml` runs nothing and raises no CSP violation.

## Out of scope

- Markdown parsing.
- Sanitizing input on the way in.
