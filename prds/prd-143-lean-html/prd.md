# PRD - PRD-143: A page's HTML is sent once and compressed

**Type:** performance fix
**Services:** `@fast/core` (SSR state, hydration, text updates), `@fast/cli` (`fast start` responses), `fast.config.ts`
**Depends on:** PRD-77 (sealing and headers wrap every response; compression must come after sealing)
**Approved:** 2026-10-24 (user: "a", one PRD for the duplicated hydration state and compression, queued after PRD-78). Rows marked *PM* were decided by the PM on that answer and are open to review.

## Overview

Found while building `apps/landing-v2` (PRD-142, 2026-10-24):

- **Duplicated HTML.** `fast start` puts the HTML of every list and conditional into the page a second time, inside the hydration state: about 124 KB of a 195 KB page before the app trimmed it. The browser downloads and parses it twice.
- **No compression.** `fast start` sends HTML (and other text responses) uncompressed. Every competitor's production server or host compresses by default.
- **Text updates replace the node.** After hydration, a reactive text update removes the text node and inserts a new one instead of setting its data. Still one node per change, but two DOM mutations and a lost node identity.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Hydration state | *PM:* the state carries only what the client cannot read from the DOM it is adopting (signal values, query results, keys); control-flow branches and `For` rows hydrate from the server markup, never from a second copy of it. The implementer finds where the copy is written and proves each removal with hydration tests in every render mode | Compress the copy and keep it |
| Compression | *PM:* `fast start` compresses text responses (HTML, JS, CSS, JSON, SVG) with Brotli when the client accepts it, else gzip; prebuilt and cached pages store their compressed bytes once; small responses (under 1 KB) and already-compressed types are left alone; `Vary: Accept-Encoding` set | gzip only; leave it to a proxy |
| Where it sits | *PM:* after PRD-77 sealing (nonces are per response, so a page with a nonce is compressed per response; hashed pages compress once and are cached) | Before sealing |
| Dev | *PM:* `fast dev` does not compress (readable responses, faster reloads) | Same as start |
| Text updates | *PM:* a reactive text binding sets `textNode.data` on update | Replace the node |
| Off switch | `server.compression: false` in `fast.config.ts` (typed, in `CONFIG_KEYS`), for apps behind a proxy that compresses | None |

## Functional requirements

**FR1 No duplicate.** A page with lists and conditionals carries no second copy of their HTML in its hydration state; hydration, nav partials, PPR holes and every existing hydration test unchanged.

**FR2 Compressed.** `fast start` returns Brotli or gzip per `Accept-Encoding` for text responses over 1 KB, with `Vary`; cached and prebuilt pages are compressed once; per-response nonced pages are compressed per response; `server.compression: false` turns it off.

**FR3 Text in place.** After hydration and on the client, a reactive text update keeps the same text node and changes its data.

## Non-functional requirements

- Measured on `apps/landing-v2` and the e2e fixture: HTML bytes before and after (raw and on the wire), and the `self` suite's SSR and hydrate scenarios, before and after on a quiet machine.

## Testing

- Unit: hydration state contents per control-flow kind; text node identity across updates.
- CLI: `Accept-Encoding` br, gzip, none; `Vary`; small responses; cached pages compressed once; `server.compression: false`.
- e2e (prod): every existing hydration spec passes; landing-v2 page size drops.

## Out of scope

- Streaming SSR (PRD-102).
- HTTP/2 and caching headers beyond `Vary`.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-11-05 | Compression details the PRD left open: types, Vary on small responses, Brotli levels, what "compressed once" means, weak ETags | Implementer's conservative choices kept (PM, not asked) | Solution note |
| 2026-11-05 | Review: stored compressed variants had no memory bound | Count them against PRD-106 `MemoryLimits`; what does not fit is served identity and never Brotli-encoded at startup (PM, not asked) | Solution note |
| 2026-11-05 | Review: BREACH, the CSRF token is unmasked in the page | A response that issued `csrfToken()` or sets a cookie is never compressed; residual risk documented by the off switch (PM, not asked) | Solution note |
| 2026-11-05 | Re-review: could a cache share a token page | Never stored in any shared cache, sent `private, no-store`; `fast build` no longer prebuilds such pages (PM, not asked) | Solution note |
