# PRD - PRD-165: Every page has a markdown twin for agents

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/compiler`, docs, `apps/portfolio`
**Depends on:** PRD-164 (`.md` routes), PRD-74 (route exports), PRD-160 (static pages)
**Status:** Draft. Rows without "Proposed" are approved (user, 2026-12-12); the Proposed rows stay open

## Overview

Fast serves a page, its JSON and its Fast-navigation partial from one URL
(`getRequestType` in `packages/core/src/server/request-type.ts`: `html`, `nav`,
`api`). It has no representation for an agent. A coding agent that fetches a
docs page downloads the whole rendered document, nav and scripts included.

Evidence:

- `/docs/introduction` is a `.md` route (PRD-164) and returns `200 text/html`;
  `/docs/introduction.md` returns `404`. The file is the best possible
  markdown answer and is never served.
- Claude Code, OpenCode and Cursor send `Accept: text/markdown` on their fetch
  tools; other agents do not negotiate, so they need a URL they can guess and a
  file that lists the URLs (`/llms.txt`).
- There is no `markdown`, `llms.txt` or `Vary: Accept` handling in
  `packages/core/src` or `packages/cli/src`.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Triggers | `/x.md` suffix and `Accept: text/markdown` (user, 2026-12-12) | UA sniffing |
| Accept rule | Markdown wins when `text/markdown` ranks above `text/html` by q-value, in list order on a tie; a bare `*/*` stays HTML | Any mention of markdown wins |
| Route export | `export const markdown` is a string, a function `({ params, data, url }) => string`, or `false` (user, 2026-12-12) | Config only |
| Native `.md` routes | Served as written, with `Content-Type: text/markdown; charset=utf-8` (user, 2026-12-12) | Converted from HTML |
| Component side | A component carries its own markdown: `Chart.markdown = (props) => string`, `Carousel.markdown = false`; an element takes `markdown={false}` (Proposed) | An inline `<Markdown>` / `<HumanOnly>` wrapper (rejected by user: confusing names) |
| Global settings | `markdown` in `fast.config.ts`; a layout may export `markdown = {...}` for its subtree (user, 2026-12-12: "sounds good") | A `<MarkdownProvider>` component (cannot configure `llms.txt`, which has no render) |
| Pages with no export | Auto-convert by rendering the tree in markdown mode (user, 2026-12-12) | Opt-in per route; HTML-to-markdown conversion of the finished page |
| Default on or off | On by default, with `markdown: false` in config as the off switch (user, 2026-12-12) | Opt-in per route |
| Front matter of a `.md` route | Sent as written, so the file is the response (user, 2026-12-12) | Stripped from the response |
| Caching | Every response that can differ by `Accept` sends `Vary: Accept` (user, 2026-12-12) | |
| Discovery | `/llms.txt` built from the route table, `Link: rel="alternate"; type="text/markdown"` on HTML responses (Proposed) | |
| Same guards | `.md` and `Accept` responses pass through the same middleware and `requireAuth` as the HTML (user, 2026-12-12) | |
| Not in v1 | MDX, UA allowlist (user, 2026-12-12) | |
| Off switch | `markdown: false` in config removes the `.md` URLs, the Accept branch, `llms.txt` and the `Link` header; a route's `export const markdown = false` removes it for that route | |

## The shape

```tsx
// routes/docs/introduction.md          -> /docs/introduction (HTML), /docs/introduction.md (as written)

// routes/pricing.tsx
export const markdown = ({ data }) => `# Pricing\n\n${table(data.plans)}`;   // or a string, or false

// a component with an interactive part
PricingToggle.markdown = ({ plans }) => table(plans);
Carousel.markdown = false;
<aside markdown={false}>...</aside>

// fast.config.ts
export default { markdown: { siteName: "Fast", exclude: ["/admin/*"], frontmatter: ["title", "description"] } };
```

## Functional requirements

**FR1 Raw native routes.** For a route backed by a `.md` file, `GET /x.md` and
`GET /x` with `Accept: text/markdown` return the file as written with
`Content-Type: text/markdown; charset=utf-8`, `Vary: Accept` and the security
headers of any other response. The HTML response is unchanged.

**FR2 Negotiation.** One function decides the format from the path suffix and
`Accept` (q-values honoured), before `getRequestType`'s `html`/`api` split. A
browser navigation (`Sec-Fetch-Dest: document`) never gets markdown from `Accept`
alone; the `.md` suffix still works. A route with no markdown twin answers `.md`
with 404 and `Accept` with HTML.

**FR3 `export const markdown`.** String, function or `false` on any page route.
The function gets the route's `params`, loaded `data` and `url`, and runs after
the loader. `false` makes `.md` return 404 for that route.

**FR4 Auto-convert.** A page with no export is rendered in a markdown mode: headings,
paragraphs, lists, tables, links, code and images map to markdown; layout chrome
(`nav`, `footer`, `aside`, `script`, `style`) is skipped; `Component.markdown` and
`markdown={false}` apply. Interactive state renders its initial value.

**FR5 Settings.** `markdown` in `fast.config.ts` and a layout's `export const markdown`
set `siteName`, `exclude`, `frontmatter` fields and the base URL for links;
a deeper layout overrides a shallower one.

**FR6 Discovery.** `/llms.txt` lists each included route with title, description and
its `.md` URL; HTML responses carry `Link: <x.md>; rel="alternate"; type="text/markdown"`.

**FR7 Untrusted content.** Text from loaders, params or user input is escaped in
generated markdown so it cannot open a link, image or heading, or smuggle
instructions through markdown syntax. Authenticated routes stay behind their guards.

## Non-functional requirements

- No cost when off: with `markdown: false`, no extra branch runs per request.
- Static pages write their `.md` files at build time; dynamic pages render on request.

## Testing

Unit tests per FR in `packages/core/tests` and `packages/cli/tests` (negotiation table,
`Vary`, 404 cases, escaping, `llms.txt`); a Playwright spec that fetches `.md` and
`Accept: text/markdown` from `apps/portfolio` and checks the HTML is unchanged.

## Migration

`docs/` gets a "Markdown for agents" page and `docs/README.md` a line; `PRODUCT.md` a
section; `apps/portfolio` uses it for its docs; the `create-fast` blog starter's about
page is the first example. No existing route changes behaviour.

## Out of scope

- MDX (components inside `.md`), as PRD-164.
- UA-based detection.
- Per-agent shaping of the content.
