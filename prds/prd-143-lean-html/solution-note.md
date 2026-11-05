# PRD-143 solution note: a page's HTML is sent once and compressed

## What shipped

- **Task 1, no duplicate:** the server no longer writes markup-valued reactive children into the hydration state. These are compiler compute-wrapped conditionals and `.map()` lists, serialised as `{"value":{"html":...}}`. The client never read them back: it re-registers every id while hydrating. Markup is detected by `SafeHtml` instance, not by shape, so user data with an `html` key is kept.
- **Task 1, text in place:** a reactive text update sets `textNode.data` on the text node Fast owns, both after hydration and on the client. A `Text` node the app returns as a value is replaced, never written over.
- **Task 2, compression:** `fast start` compresses HTML, CSS, JS, JSON (`+json` included) and SVG over 1 KB. It uses Brotli when accepted, else gzip, and sits after PRD-77 sealing (`packages/cli/src/compression.ts`).
  - Compressible types always get `Vary: Accept-Encoding`, including HEAD and 304 responses.
  - `fast dev` does not compress.
  - `server.compression: false` (typed, in `CONFIG_KEYS`) restores the old behaviour, including Bun's static routes.
- **Compressed once:** prebuilt pages, public files and constant routes are compressed at startup (Brotli q11) within the PRD-106 `publicMaxMemoryBytes` budget. What does not fit is served identity with `Vary`. Dynamic shared pages (public `Cache-Control`, no nonce) go into a 32 MB LRU keyed by body digest, with single-flight. Nonced pages are compressed per response at Brotli q5.
- **Safety:**
  - A failed encode falls back to identity bytes, not a 500.
  - These are not compressed: responses with an existing `Content-Encoding`, `no-transform`, status 204, 206 or 304, or a dynamic HEAD.
  - ETags become weak when compressed, and static variants get per-encoding ETags.

## Decided

| Decision | By |
|---|---|
| One PRD for duplicated state and compression | user, 2026-10-24 |
| Compressible types, `Vary` on every compressible response, q11 stored and q5 per response, weak ETags | implementer, kept (PM) |
| Stored variants count against `MemoryLimits`; no Brotli work for routes that cannot fit | PM, not asked |
| BREACH: a response that issued `csrfToken()` or sets a cookie is not compressed | PM, not asked |
| A response that issued `csrfToken()` is never stored in a shared cache and is sent `private, no-store` | PM, not asked |

## What running it found

- **Security bug, fixed here, live on main before this PRD:** `fast build` pre-rendered static pages that call `csrfToken()` with one token baked in, served to every visitor. `csrfToken()` now refuses inside a prebuild, and the page renders live. ISR, the PPR shell, runtime static fill, constant routes and the compression cache already refused such pages through cookie-read tracking. `packages/cli/tests/csrf-caches.test.ts` pins all nine modes.
- **Missing header, fixed:** a returning visitor's token page set no cookie and so carried no `Cache-Control`. It now gets `private, no-store`, in dev too.
- **Not covered:** an app that caches a token through `@fast/cache` (`cache.remember()` in a loader) can still share it. Fast cannot see that. It belongs in the `@fast/cache` docs (follow-up).
- **Pre-rendered pages:** with compression on they are answered by a small function that picks the stored encoding, instead of Bun's static route. That adds a little per request.
- **Streamed bodies:** a route that streams HTML or JSON is buffered whole before compressing. The docs tell such routes to set `no-transform`.
- **Tests:**
  - Two e2e specs asserted the old behaviour: the landing-v2 demo expected text nodes to be replaced, and the loader spec expected `Vary` without `Accept-Encoding`. Both were updated.
  - The flows `link.test.ts` random-token test is flaky: a random 32-character token can contain "ada".
  - `buildStaticPages()` throws the generic "no request" error rather than `CSRF_PREBUILT` (the order of the checks in `csrf.ts`). Cosmetic.
- **Not done:** the `self` benchmark before and after, paused by the user. The dead dev-warning strings from PRD-139 still ship.

## Counts

- `bun run test`: 5699 pass, 0 fail. `bun run check`: clean.
- e2e: dev 312, blog 35, landing-v2 16 + 17, prod 84, start 75, binary 84 passed.

| Page (`fast start`) | Raw HTML | State script | Wire, br | Wire, gzip |
|---|---|---|---|---|
| landing-v2 `/` before | 163,546 | 97,253 | 163,546 | 163,546 |
| landing-v2 `/` after | 66,439 | 452 | 10,889 | 13,318 |
| fixture `/` before | 4,421 | 199 | 4,421 | 4,421 |
| fixture `/` after | 4,421 | 199 | 1,702 | 1,913 |
