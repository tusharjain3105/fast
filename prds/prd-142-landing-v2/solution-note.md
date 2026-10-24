# PRD-142 solution note

## What shipped

- `apps/landing-v2`: a separate app on the latest Fast (PRD-77 strict CSP included), `bun run dev` on port 3412, `bun run build && bun run start` on 3413. `apps/website` untouched.
- Signature: a live demo modelled on DevTools paint flashing: a MutationObserver marks in green only what the DOM really wrote, with live "nodes written" and "components re-run" counters, beside an amber "re-render the tree" panel labelled as a model (state lifted into the parent; per-row state, memoization or the React Compiler change the picture).
- Sections in the order of a developer's argument: claim, live proof, what Fast ships (each feature names which competitors also have it, so nothing is called exclusive that is not), the matrix (Fast, Next.js, Elysia, TanStack Start, Vite, SolidStart; Elysia and Vite marked by category), measured numbers with method, where the others win and where Fast falls short, coming soon with PRD numbers, get started.
- `data/comparison.ts`: every competitor cell with its source URL and the date checked (2026-10-24); 69 sources; cells not confirmed in a project's own docs are "unverified".
- Numbers from `bun run bench self` on 2026-10-24 (commit ec1b96f, M1 Pro, Bun 1.4.4, machine under load and stated): 1.86 µs one changed value among 1,000 bound text nodes (happy-dom), 83 µs SSR of 100 rows, 17 ms cold start to first response, 20.6 KB gzip for a one-route counter app. No row-swap number (PRD-94).
- e2e in dev and start: no CSP violation, the demo changes only the clicked node, every link resolves, no horizontal scroll at 375 px, the page's own JavaScript (34.1 KB gzip) within 5%.

## Decided

| Decision | By |
|---|---|
| New app, honest comparison, measured numbers only, new identity, keep all features | user, 2026-10-24 |
| Features say which competitors also have them, instead of "exclusive" | implementer, kept by PM |
| Render modes: the four `RenderMode` values plus client rendering on navigation and `hydrate = false` (the code has no `client` mode) | implementer, confirmed against `routes.ts` |
| System monospace for display (zero bytes, no font origin under the strict CSP); DevTools graphite with paint-flash green and amber | implementer, recorded per marketing-design |
| Review screenshots gitignored (regenerable, 6.5 MB); `public/proof/` kept | PM, on review |

## Checks

- Lighthouse mobile 94 / 100 / 96 / 91, desktop 100 / 100 / 96 / 91 (SEO only loses the meta description: PRD-127). No axe violations.
- Fingerprint scan: one default (dark theme, asked for). Blind review: named Fast and its audience; second pass flagged four mild items, none on the defaults list.
- Claim review: three claims corrected (style attributes under the CSP, Elysia server functions "partly", SolidStart database "unverified") plus seven smaller wording and source fixes; numbers matched the saved benchmark file.

## What running it found

- `fast start` repeats every list's and conditional's HTML inside the hydration state (about 124 KB of a 195 KB page before trimming).
- `fast start` sends HTML uncompressed.
- After hydration a text update replaces the text node instead of editing it.
- `docs/` describe five render modes including `client`; the `RenderMode` type has four. One of them needs to change.
- `bun create fast` works only from `apps/` in the repo until the package is on npm; the page says so.
- Links to PRD-49, 139, 140 and 141 resolve once those PRDs merge to `main`.
