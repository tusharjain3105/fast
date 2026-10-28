# PRD-150 task 4: email links, step URLs, screens, focus (FR6, FR7)

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`, branch `feat/prd-150`. Read `prd.md` (FR6, FR7, Decisions "Email links", "Opt-ins from option B", "Accessibility", Review log rows 12a and 13a), `review-decisions.md` (9a: visitor run ids never in URLs, payloads or other cookies), `prds/prd-149-flows/03-user-experience.md` ("U12 in detail", U15), and the property reference in the API options page (summarised below). Tasks 1 to 3 are done; build on them.

## link() (FR6)

- `link(event, { expires?: "15m", otherDevice: "continue-here" | "code" | "approve" })` available to `enter` and `handle`; returns an absolute URL. Token: random (at least 128 bits), stored hashed with flow, run, event and expiry; the URL holds no run id, user id or event id. Expiry default 15 minutes.
- GET never applies the event (mail scanners). It shows a confirm page with one button that POSTs the event (CSRF as usual). The event id is derived from the token, so a second click returns the first result ("You already ... with this link").
- Same browser (its run cookie or session matches the run): the button applies the event; the page then lands on the flow page like typing the code.
- Another device, by mode:
  - `continue-here`: applies the event in the clicking browser's context (e.g. `session.signIn` signs in this device; set this device's run cookie where the flow is per visitor). The starting tab's run shows a notice "Finished on another device" through the live push and must not be signed in by the click. Spell out how the starting run reflects this and document it.
  - `code`: no event applied; the page shows a 6-digit code, valid for the link's expiry, that the starting device types (the flow's existing code event, or a built-in one; pick and justify).
  - `approve`: the page shows the requesting device and time and "Yes, it was me" / "No, secure my account"; each posts its own event to the waiting run. Device = parsed browser and OS from the starting request's User-Agent, time = when the run asked. Place only if the flow's `view()` supplies one (user 13a: Fast does no IP lookup, never fake one).
- Expired or used links: a clear page explaining what happened and offering to start again on this device (identifier kept only if the flow's view exposes it). Never a bare 404.
- Pages (user 12a): Fast renders plain, accessible defaults. An app replaces them with one route file (pick the exact name and props, e.g. `routes/_flow-link.tsx` receiving `{ kind: "confirm" | "used" | "expired" | "code" | "approve", title, device, time, place, action }`). Document it.
- Token storage lives with the flow store (same database), deleted after use plus a grace period and with the run's retention/erase.

## Opt-ins from option B (FR7)

- `urls: true` on a flow: each state gets a path under the page (`/login/otp`). A request for a step the run is not on 302s to the current one; client navigation updates the URL on step change; back/forward work. Off by default.
- `screen` on a state plus `run.Screen`: renders the current state's screen component without a `Switch`; a `Switch` keeps working.
- `redirect` on a final state: the page navigates there when the run reaches it (with JS, and via the 303 path without JS).
- Every state's `title`: used for the page title and announced on step change.

## Focus and announcement (U15)

- On a step change the new step's first heading gets focus (tabindex -1 if needed) and the state's `title` is announced through a polite live region. Not on first render. Honour `prefers-reduced-motion` for any scroll.

## Tests (first, see them fail)

- Unit: token random, hashed, single use, expiry, no ids in URL; GET applies nothing; second click returns the first result; each otherDevice mode; continue-here never signs in the starting device; approve shows UA-derived device and no place unless view gives one; used/expired pages; app override route; urls redirect to current step; Screen; redirect; focus and live region.
- e2e (U12, U15): same-browser link; other-device link (separate browser context) for all three modes, with the starting tab updating live; scanner-style GET does nothing; urls back/forward; focus moves to the new heading. One case in `tests/e2e-prod`.

## Done

- `bun run check` (git add new files first), `bun run test` (only the 2 known bench failures), full `CI=1 bun run test:e2e` once at the end with no edits during it.
- Docs in `docs/server/flows.mdx` for links, the override route, urls, screen, redirect, focus.
- One commit `feat: flow email links, step urls, screens and focus (PRD-150 task 4)` with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `--no-verify` only if the 2 bench tests are the sole hook failures.
- Do not edit `prds/`. Do not push. `HUSKY=0 bun install` if needed; pkill only this worktree path.
- If anything here needs a product decision the brief does not settle, stop and report the question instead of choosing.
- Report: what you built, decisions with reasons, test counts, anything left out.
