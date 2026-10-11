# PRD - PRD-93: Hash links scroll to their target

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** nothing
**Approved:** 2026-10-11 (PM, on the user's delegation; reported by the user on `/docs#store`)

## Overview

The client router intercepts every same-origin link click (`packages/core/src/client.ts:66-100`),
calls `preventDefault()`, and runs `navigate(pathname + search + hash)`. `navigate()`
(`packages/core/src/router/url.ts:208`) never scrolls to the hash. So a same-page link like
`<a href="#store">` updates the URL and does nothing visible, and a link to another page's hash
lands at the top of that page. The website docs sidebar is broken by it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Same-page hash link | Not intercepted: the browser scrolls and fires `hashchange`, and the url store picks up the new hash | Intercept and scroll by hand |
| Cross-page link with a hash | After the new page renders, scroll to the element with that id, else to the top | Always top |
| Back and forward | Restore scroll as the browser does for hash changes; a page change keeps today's behaviour | |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1 Same-page hash.** Clicking `#id` on the current page scrolls to `id`, updates `url.hash`
reactively, and runs no page navigation.

**FR2 Other page with a hash.** Navigating to `/other#id` renders the page, then scrolls to `id`.

**FR3 History.** Back and forward between hashes on one page scroll to each target.

## Testing

- Core tests for the click handler: same-page hash not intercepted; cross-page hash scrolls after
  render; `url.hash` updates on `hashchange`.
- e2e in the fixture app: same-page hash scroll, cross-page hash, back and forward.
- The website docs sidebar spec (PRD-42 task 1).
