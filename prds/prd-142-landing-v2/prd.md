# PRD - PRD-142: A second landing page, built on the latest Fast, that makes a developer want to try it

**Type:** feature (app)
**Services:** `apps/landing-v2` (new), built with `@fast/core` and `@fast/cli` from the workspace
**Depends on:** PRD-77 (strict CSP: the page itself is proof); PRD-79 numbers where they exist
**Approved:** 2026-10-24 (user: "Leave existing, develop a new one using latest fast. I wanted multiple versions of landing page, so it's just v2." Questions answered: new app; honest comparison with "where the others win" (a); only measured numbers with method linked (a); a new identity built around a live fine-grained update demo (a); keep every exclusive feature, "I'll review how they look as highlights"). Rows marked *PM* were decided by the PM on those answers.

## Overview

The user wants several landing page versions to review side by side. `apps/website` keeps its current landing page (PRD-41) and compare page (PRD-44) untouched. v2 is a separate app that compares Fast with Next.js, Elysia, TanStack Start, Vite and SolidStart feature by feature, headlines Fast's exclusive features, lists what is coming soon, and is persuasive enough that a developer reading it wants to try Fast, without a claim it cannot back.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where | A new app, `apps/landing-v2`, built with the workspace's latest Fast (user) | Replace `/` in `apps/website` |
| Honesty | Every ✓ links to the doc that proves it; "Soon" rows carry a label and the PRD; a short "where the others win" section; categories stated plainly (Elysia is a server framework, Vite a build tool: their rows read "n/a" or "via plugin", not ✗) (user: a) | Strengths only |
| Competitor facts | Each competitor cell is checked against that project's own current docs, with the URL and the date checked recorded in a data file in the app (`data/comparison.ts`) (*PM*) | From memory |
| Numbers | Only numbers Fast measures, each with its method linked (bundle size, SSR render time, cold start, per-node update). No row-swap number until PRD-94 (user: a) | No numbers |
| Identity | A new, distinct visual identity, chosen per the `marketing-design` skill (type, colour, layout, one signature element each with a written reason), dark by default with a light toggle. The signature element is a live demo: change a value and only the one changed DOM node flashes, beside a "re-render the tree" view of the same change (user: a) | The existing site's look |
| Exclusive features | All of them (user): fine-grained reactivity with components that run once; one typed `fast.config.ts`; strict CSP and headers with zero config (nonce or hash by render mode); five render modes per route; typed URL state (`searchParam()`); Fast Studio; typed server functions (`rpc()`); Bun-first with its own server (speed claim only once benchmarked, PRD-68) | A shortlist |
| Coming soon | Forms without JavaScript (PRD-49), shared queries (PRD-139), persisted state (PRD-140), cleanup on unmount (PRD-141), typed env (PRD-129), SEO (PRD-127), web manifest (PRD-128), deploy kit (PRD-130), request boundary (PRD-78) (user) | Hide unshipped work |
| Name | "Fast" lives in one constant so a rename (Phase 0) is one change (*PM*) | |
| Proof | Real screenshots of Fast running (Studio, the dev overlay), captured with Playwright; no drawn mockups, invented users or quotes (marketing-design rule) (*PM*) | |
| Publishing | Not deployed or linked anywhere public until the user says so (*PM*) | |
| Off switch | A separate app: nothing else changes | |

## Functional requirements

**FR1 The page.** Hero with the live fine-grained demo; exclusive features; the comparison matrix (Fast, Next.js, Elysia, TanStack Start, Vite, SolidStart); measured numbers with methods; where the others win; coming soon; a get-started block with the real `bun create fast` command.

**FR2 Honest data.** Every matrix cell comes from `data/comparison.ts` with a source URL and check date; every Fast ✓ links to its doc; "Soon" cells link their PRD.

**FR3 Built with Fast, proved by it.** Runs on `fast dev` and `fast start`; serves PRD-77's strict CSP with no violation; ships a measured, stated amount of JavaScript.

**FR4 Quality bar.** Desktop and mobile with no horizontal scroll; Lighthouse and the a11y check from the marketing skill pass; the default-fingerprint scan and a blind review (marketing-design) recorded in the solution note.

## Testing

- e2e (dev and start): page loads with no CSP violation; the demo updates only the changed node (assert the other nodes are the same objects); every matrix link resolves; mobile width has no horizontal scroll.

## Out of scope

- Changing `apps/website`.
- Publishing, domains, analytics.
