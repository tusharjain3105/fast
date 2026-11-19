# rail-connect: a guide to the code

How the app is put together, where to start reading, and how one request travels through it.
The spec is `docs/design.md`; this guide is the map of the code that implements it.

## Read in this order

1. `configs/rail.config.ts`: the railway itself (classes, quotas, coach layouts, Tatkal, cancellation rules). Everything else reads from here.
2. `server/domain/segments.ts` and `server/domain/inventory.server.ts`: how seats are sold. The one idea the app rests on (below).
3. `flows/booking.flow.ts` and `flows/payment.flow.ts`: a booking's life from held seats to a PNR.
4. `routes/(app)/search.tsx`, then `routes/(app)/(account)/book/[train].tsx`: the two pages a passenger uses most.
5. `routes/_middleware.ts`: what runs on every request.

After that, follow whichever journey below you care about.

## Folders

| Folder | What lives there |
|---|---|
| `routes/` | Pages and endpoints. The file path is the URL; groups in parentheses add no URL segment |
| `routes/(app)/` | The public site: home, search, planner, PNR, train and station pages, live status |
| `routes/(app)/(account)/` | Signed-in pages (booking, my bookings, trips, disputes); its `_middleware.ts` sends visitors to sign in |
| `routes/(auth)/` | Sign-in and sign-up |
| `routes/(admin)/admin/` | The operations console; its `_middleware.ts` admits operators and admins only |
| `routes/api/` | JSON API (`v1`), the payment webhook, sign-out, and development-only tools (`dev/`) |
| `routes/gateway/` | The simulated payment page |
| `flows/` | Fast flows: long-running processes with states, timers and effects (booking, payment, refund, dispute, login, clock) |
| `server/` | Server-only code. A `*.server.ts` file never reaches the browser; its `rpc()` exports are callable from pages |
| `server/domain/` | The railway logic: search, inventory, fares, refunds, Tatkal, charting, PNR, running status, planner |
| `server/adapters/` | Every outside service behind an interface: payments, SMS and email, timetable data, the AI planner |
| `server/admin/` | Console access rules, audit log, dashboard, lists and admin actions |
| `server/auth/` | Accounts, sessions, sign-in limits, codes |
| `stores/` | Client state kept across reloads (`persist`): recent searches, the passenger draft |
| `ui/primitives/` | Buttons, cards, fields, dialog |
| `ui/rail/` | Railway components: station picker, train card, availability strip, passenger form, live line |
| `configs/` | App, rail, fares, limits and dispute settings |
| `db/` | `index.ts` (the database), `migrations/`, `seed.ts`, `import/` (the datameet timetable importer) |
| `tests/` | `bun test`: domain, flows (`testFlow`), server functions through the real middleware (`tests/rpc`) |
| `e2e/` | Playwright journeys; `playwright.prod.config.ts` runs them on a production build or the binary |
| `docs/` | Spec, plans, the framework gaps found, performance notes, screenshots |

## Two ideas the app rests on

**A berth is sold per segment, not per train.** A train with stops A, B, C, D has segments A-B, B-C, C-D. Each berth on a run holds a bitmask of occupied segments (`server/domain/segments.ts`). Selling A-C sets two bits; the same berth can still be sold C-D. `allocate()` in `inventory.server.ts` finds a berth whose bits are free for the journey, else a half of a side-lower berth (RAC), else a waitlist number. Each passenger is a holder (`<pnr>/<seq>`), so a cancellation frees exactly that passenger's bits and `promote()` moves RAC and waitlisted holders up.

**Anything that waits is a flow.** A booking waits for money, a payment waits for a webhook, a refund may wait for an admin, a dispute waits for an operator. Each is a Fast flow in `flows/`: named states, events that move between them, `after` timers (a hold lapses after 10 minutes, a dispute escalates after 24 hours), and effects that talk to the outside world. The run lives in the database, so a restart loses nothing, and a page can watch a run live with `use()`.

## Journey 1: search, book, pay, PNR

1. **Search.** `routes/(app)/search.tsx` (rendered per request) calls `searchWithSeats()` in `server/domain/search.server.ts`: trains between two stations from `train_stops`, then seats and fares per class (`inventory.server.ts`, `fares.ts`). Filters and sort live in the URL with `searchParam()`.
2. **Book.** `routes/(app)/(account)/book/[train].tsx` shows `ui/rail/passenger-form.tsx` (Fast `form()`). Submitting calls the `holdBooking` rpc in `server/booking.server.ts`, which checks the date window, Tatkal and limits, then starts the booking flow.
3. **Hold.** `flows/booking.flow.ts`, event `hold`: allocates berths in one transaction (`allocate()`), writes the booking and passengers, and moves to `held` with a 10 minute timer.
4. **Pay.** The booking opens a payment (`flows/payment.flow.ts`) through the payments adapter (`server/adapters/payments/`). The browser goes to `routes/gateway/[intent].tsx`, a plain HTML form, so it works without JavaScript.
5. **Webhook.** The simulator posts a signed webhook to `routes/api/v1/webhooks/payments.ts` (twice, to prove it is idempotent). The payment flow checks the amount and confirms the booking; money that arrives after a lapse is refunded.
6. **PNR.** `routes/(app)/(account)/bookings/[pnr].tsx` watches the booking run live. The public view, `routes/(app)/pnr/[pnr].tsx`, shows no names (as IRCTC does) and is rate limited.

## Journey 2: cancel, refund, waitlist promotion

- `cancel` on the booking flow frees the passengers' segments and calls `promote()`, which moves RAC and waitlisted holders up and notes the bookings it changed in `booking_updates`; their pages refresh live.
- The refund amount follows Indian Railways' rules in `server/domain/refunds.ts`. `flows/refund.flow.ts` pays it at once up to INR 5,000; above that it waits for an admin (`/admin/refunds`).
- `flows/clock.flow.ts` ticks every minute: it prepares charts 4 hours before departure (`server/domain/charting.server.ts`), drops whoever is still waitlisted, starts their refunds, and sweeps old rate-limit rows. Fast has no recurring timers, so the clock is a flow that starts its own next hour.

## Journey 3: the trip planner

`routes/(app)/plan.tsx` asks three rpcs in `server/planner.server.ts` in parallel, so the fast answers show first:

- `planDirect`: direct trains;
- `planSplit`: the same train on two tickets, changing seat at a halt (`server/domain/planner/split.server.ts`);
- `planConnections`: two trains, with a change at the same station or a short road transfer to a nearby one (`connections.server.ts`).

Each batch is ranked and explained by `server/adapters/ai/`. With `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` set (any OpenAI-compatible endpoint), `llm.server.ts` asks the model; it may only reorder and explain the options it was given, and any failure falls back to `rules.ts`. A trip of several legs is held and paid as one (`holdTrip`, `routes/(app)/(account)/trip/book.tsx`).

## Journey 4: the operations console

- `routes/(admin)/_middleware.ts` admits staff; every server function checks again with `requireStaff()` / `requireAdmin()` and `canSeeZone()` (`server/admin/access.server.ts`), because an rpc can be called directly.
- Every operator or admin write records an audit row in the same transaction (`server/admin/audit.server.ts`).
- Disputes: `flows/dispute.flow.ts` (turns, a 24 hour SLA that escalates to admins, reopen within 7 days). The chat is a WebSocket: `routes/(app)/(account)/disputes/[id].tsx` exports `socket = defineSocket(...)`, and the console page joins the same topic. Messages are saved through rpcs and announced to the topic (`server/dispute-chat.server.ts`); the socket carries typing.
- The dashboard streams its numbers over SSE (`routes/(admin)/admin/live.ts`).

## Every request

`routes/_middleware.ts` runs first: it refuses to serve a database that is missing migrations or a production deploy without `RAIL_TRUSTED_PROXY_HOPS`, starts the clock flow on the first request, and puts the signed-in account on the request (`server/auth/session.server.ts`). Group middleware then adds sign-in or staff checks. Rate limits are in `server/limits.server.ts`, configured in `configs/limits.config.ts`.

## Where each Fast feature is used

| Feature | Example |
|---|---|
| `state`, `compute`, `store` | `ui/rail/passenger-form.tsx`, `routes/(app)/search.tsx` |
| `form()` | `ui/rail/passenger-form.tsx`, `routes/(app)/(account)/disputes/new.tsx` |
| `searchParam()` | search filters, console filters (`routes/(admin)/admin/bookings/index.tsx`) |
| `persist` (PRD-140) | `stores/recent-searches.ts`, `stores/booking-draft.ts` |
| `preference()` | the theme, `fast.config.ts` |
| `rpc()` | every `server/*.server.ts` |
| `route()` with schemas | `routes/api/v1/*` |
| Render modes | home `isr`, search `ssr`, station pages `static` with `hydrate = false`, live train page `ppr` |
| Flows | `flows/*`, watched with `use()` on the booking page |
| SSE and WebSockets | live running status, the console dashboard, dispute chat |
| `@fast/session`, `@fast/cache` | `server/auth/session.server.ts`, `server/cache.server.ts` (planner cache) |
| `createDb`, migrations, seed | `db/` |
| `testFlow`, `createRpcTester` | `tests/flows`, `tests/rpc` |
| `fast build --compile` | `bun run test:e2e:bin` |

## Run it, test it

```bash
bun run dev               # http://localhost:3000, dev tools on
bun run test              # unit, flows and server functions
bun run test:e2e          # Playwright against fast dev
bun run test:e2e:prod     # against a production build
bun run test:e2e:bin      # against the compiled binary
```

Demo accounts (password `password123`): `9000000001` admin, `9000000002` WR operator, `9000000003` NR operator, `9000000010` to `9000000012` passengers. Studio is at `/__studio` under `fast dev`: requests, the database, flows and their runs.

## Conventions and traps

- No classes; factory functions and explicit return types. `Object.is` for equality.
- A `*.server.ts` module is replaced in the browser by stubs that throw. Never import a config or a `.server` value into a page for use outside its loader.
- A flow file stays on the server too: pages import shared constants from `configs/`, not from `flows/`.
- Props arrive compute-wrapped: read strings through `ui/read.ts`.
- Writes to a persisted state in `onMount` are applied a tick later (`setTimeout`), or the stored value restored after hydration replaces them.
- `docs/gaps.md` lists every Fast problem the app ran into, with the workaround in use.
