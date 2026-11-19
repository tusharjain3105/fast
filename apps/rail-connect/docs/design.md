# rail-connect: design

Status: draft for review, 2026-10-30. Written against Fast on `main` (PRDs up to 151). Companion page: https://claude.ai/artifact/4oicK5YrEvEZSE61zarE6K

## 1. Intent

rail-connect is an Indian railway ticket booking web app built on Fast. Passengers search trains, book tickets, check PNR and live running status, and use an AI-assisted planner that finds the best way to reach a place when direct trains are full. Operators run their zone's trains and resolve disputes; admins run the platform.

Why it exists: the owner is building it by hand to practise Fast. It must use every Fast feature where that feature is the right tool, and it must be treated as a real product. Mock only what is genuinely blocked (paid APIs, government approval).

Success:
- A passenger can search, book, pay (simulated), get a PNR, cancel, get refunded, and watch WL become CNF live.
- The planner finds direct, split-same-train, connecting and nearby-station-transfer options that a direct search misses, and explains them.
- Operators and admins can run trains, quotas, charting and disputes from the console.
- Every Fast feature in section 17 is used in a place where it fits.
- Gaps found in Fast are logged and, where agreed, fixed in `packages/` (section 18).

Anti-goals (a failure even if it works):
- Features bolted on only to tick a Fast box.
- A planner that invents trains, times or availability.
- Third-party services called directly from domain code.
- A "simulated" payment that skips the async realities (late, duplicate, out-of-order webhooks).

Non-goals for v1: real payments, real IRCTC/NTES integration, mobile apps, multi-instance deployment, Hindi UI (locale `en-IN`, structure i18n-ready), e-catering, hotel/cab booking, ID verification.

## 2. Decisions

All taken as the recommended option on the owner's "continue"; owner may override any.

| # | Decision | Taken |
|---|---|---|
| 1 | Location | `apps/rail-connect` in the Fast monorepo, `workspace:*` deps, branched from `main` |
| 2 | `flows/` | Fast flows (`@fast/core/flow`): durable `*.flow.ts` runs for sign-in, booking, payment, refund, dispute, run lifecycle |
| 3 | Database | SQLite via Fast `createDb`, typed SQL repositories, WAL; flows share the same database |
| 4 | Auth | The blog starter's pattern: `@fast/session` + a `login.flow` (phone OTP or password). `@fast/auth` deferred until PRD-100 |
| 5 | Operator scope | Zone-scoped |
| 6 | AI | A language model behind the `ai` adapter over any OpenAI-compatible endpoint (owner uses OpenRouter, 2026-11-01: "no vendor lock in"); rules-only adapter works without it and is the fallback |
| 7 | Timetable | datameet seed now, Trains at a Glance 2026 importer later |
| 8 | Cache | `@fast/cache` memory adapter, Redis by config |
| 9 | Background work | Flow timers and effects; a gap PRD for absolute-time and recurring timers (section 11) |
| 10 | UI | Tailwind + own `ui/` kit, own visual identity (designed in M0) |
| 11 | Framework gaps | Log each; fix in `packages/` in its own PR with a PRD; app uses a workaround meanwhile |
| 12 | Collaboration | Claude writes spec and plan; owner builds each task; Claude reviews and pairs |
| 13 | Browser persistence | `preference()` (shipped, PRD-144) for theme, density, font scale; PRD-140 `persist` for recent searches and drafts, built in the framework (done 2026-11-01, PR #21) |
| 14 | Schema library | Zod 4 for `route()`, `rpc()`, flow `data` and `input` schemas (what the blog starter uses) |

## 3. Users and roles

- **Passenger**: search, plan, book, cancel, view own bookings, saved passenger list (max 20), raise and chat on disputes.
- **Operator**: belongs to one zone (e.g. WR, CR, NR). Manages runs, coach composition, quota splits and charting for that zone's trains; handles disputes on them; zone dashboard. Cannot see other zones' bookings.
- **Admin**: everything; fares and rules config, users and roles, refunds above the operator limit (default INR 5,000), escalated disputes, audit log, mail outbox.

A train belongs to exactly one zone. Seed creates one admin, one operator per seeded zone, and demo passengers.

Sign-in: `flows/login.flow.ts` modelled on the blog starter: identify by mobile number (primary, unique) or email (optional, unique when set); OTP (sent by an effect through the `notify` adapter) or password; lockout after 5 failures in 15 min; new-device check. Session via `@fast/session` (database adapter). In dev, SMS goes through `devMail` with `to: "<mobile>@sms.local"` and subject `SMS`, so OTPs are read in Studio and by the e2e mailbox helper. Login lockout and rate-limit counters live in a DB table, as the blog starter's `sign-in-limits` does (the cache has no atomic increment). Role and zone live on the user row and are put on `Fast.server` by root middleware.

## 4. Repository layout

Owner-mandated: `routes/(app)`, `routes/(auth)`, `routes/(admin)`, `configs/`, `stores/`, `ui/`, `server/`, `flows/`. Added because Fast tooling expects them: `db/`, `public/`, `e2e/`, `tests/`.

```
apps/rail-connect/
  fast.config.ts             title, security, preferences, icons, flows, studio
  routes/
    _layout.tsx  _middleware.ts  global.css
    (app)/
      _layout.tsx  index.tsx  search.tsx  plan.tsx
      trains/[number]/index.tsx  trains/[number]/live.tsx
      stations/[code].tsx  pnr/[pnr].tsx  about.tsx  help/[...slug].tsx
      (account)/
        _middleware.ts
        book/[run].tsx  pay/[intent].tsx
        bookings/index.tsx  bookings/[pnr].tsx
        disputes/index.tsx  disputes/[id].tsx  profile.tsx
    (auth)/  login.tsx (renders login.flow, urls: true)  logout.tsx
    (admin)/
      _middleware.ts
      admin/_layout.tsx  admin/index.tsx
      admin/trains/...  admin/runs/...  admin/quotas/...  admin/fares/...
      admin/bookings/...  admin/refunds/...  admin/disputes/...  admin/users/...  admin/audit.tsx
    api/v1/...               public read API + payment webhook
  configs/   app.config.ts rail.config.ts fares.config.ts providers.config.ts features.config.ts
  stores/    search.store.ts recent.store.ts booking-draft.store.ts ui.store.ts
  ui/        primitives/  rail/  screens/ (flow screen components)
  server/    *.server.ts  domain/  repo/  adapters/  schemas/
  flows/     login.flow.ts booking.flow.ts payment.flow.ts refund.flow.ts dispute.flow.ts run.flow.ts clock.flow.ts
  db/        index.ts seed.ts import/ migrations/
  public/  e2e/  tests/
```

Admin pages live under `(admin)/admin/` because a group adds no URL segment. A `_middleware.ts` inside a group covers the routes filed under that group.

Layer rules:
- `routes/` never imports `db/` directly. Every module that runs SQL is named `*.server.ts` (`server/repo/*.server.ts`, server-only domain modules), so Fast's client build stubs it and its bundle audit proves no SQL reaches the browser. Loaders call them; components call `rpc()` functions or a flow's `use()`.
- `flows/` holds Fast flow definitions only. Business rules they call live in `server/domain`; flow `screen` components live in `ui/screens` (a screen defined in the flow file fails the build).
- `stores/` is browser state only. Per-request data comes from loaders, `query()`, flow `use()` or props.
- `ui/` never fetches.
- `configs/` holds business rules as typed `as const` data; `fast.config.ts` is framework config.
- Only `server/adapters/*` may import a third-party SDK.
- Every `rpc()` with arguments and every `route()` handler that reads input has a Zod schema (Fast's default `validation: "required"` enforces this at build). Every rpc returning a user or booking row has a `response` schema.

## 5. Data

### Sources

| Data | Source | Notes |
|---|---|---|
| Stations (code, name, state, zone, lat/lng) | datameet/railways `stations.json` (CC0) | `db/import/stations.ts` |
| Trains, stops, timings | datameet `trains.json` + `schedules.json` | ~2016 snapshot; train pages say "Timetable: 2016 snapshot" |
| Coach composition | Generated from train type using templates in `rail.config.ts` | |
| Inventory, bookings, PNR | Ours | Real data |
| Running status | Simulator behind `rail-data` adapter | No official API |
| Current timetable | Trains at a Glance 2026 importer | After M7 |

Import is idempotent: `bun run db/import/index.ts` then `fast db:seed`. Raw files cached in `db/import/.cache/` (gitignored).

### Schema (core tables)

- `stations(code PK, name, state, zone, lat, lng)`, `station_neighbours(a, b, km)` for transfers within the configured distance
- `trains(number PK, name, type, zone, runs_on bitmask, from_code, to_code)`
- `train_stops(train, seq, station, arr_min, dep_min, day_offset, distance_km)` PK (train, seq)
- `train_coaches(train, coach_code, class, berth_count, layout)`
- `runs(id PK, train, date, departs_at, charts_at, status scheduled|charted|departed|cancelled)`
- `berth_inventory(run, coach, berth_no, berth_type, quota, occupied BLOB bitset over segments)` PK (run, coach, berth_no)
- `bookings(pnr PK, user, trip_id, run, from_seq, to_seq, class, quota, status, fare_paise, created_at)`; the booking-level lifecycle lives in the booking flow run and is mirrored to `bookings.status` in the same commit via `db.write` (for lists and filters). Per-passenger statuses (CNF/B1/23, RAC 4, GNWL 12, promotions, partial cancellation) live only in `passengers`
- `passengers(id, pnr, name, age, gender, berth_pref, current_status, booking_status)`
- `waitlist(run, class, quota, position, passenger)`
- `payments(intent PK, trip_id, amount_paise, provider, provider_ref)`
- `refunds(id, pnr, amount_paise, reason, approved_by)`
- `disputes(id, pnr, user, category, assignee)`, `dispute_messages(id, dispute, author, body, created_at)`
- `saved_passengers(user, name, age, gender, berth_pref)`
- `outbox(id, channel, to, template, payload, created_at)` (production notify path; dev uses `devMail`)
- `audit_log(id, actor, action, entity, entity_id, before, after, at)`
- `users(id, mobile, email, name, password_hash, role, zone)`, sessions, devices (as in the blog starter)
- Fast flow tables (created by the engine in the same database)

Money is integer paise. Schedule times are minutes from midnight plus day offset; timestamps UTC, shown in `Asia/Kolkata`.

Runs and inventory are materialised for a rolling window: today to today + 120 days (ARP, `rail.config.ts`).

## 6. Booking engine

A berth is sold per segment. A run with stops 0..N has N segments; a booking from stop i to stop j occupies segments i..j-1. `occupied` is a bitset per berth.

- **Availability** for (run, class, quota, i, j) = berths with no bit set in i..j-1. SQL function or TS over a prefetched coach; builder benchmarks on a 24-coach, 60-stop run.
- **Allocation** is computed inside the booking flow's `db.write` callback, never in the handler: handlers may run twice and the step transaction only checks the run's own revision, so availability must be read and bits set in the same synchronous transaction. `server/domain/allocation` is therefore a pure synchronous function taking `tx`. Pick by preference, then same coach as co-passengers, then lowest coach/berth; set bits; insert rows. Allocation and the move to `held` commit together.
- **Hold**: 10 minutes, as the booking flow's `after: { "10m": "expired" }`. Expiry frees bits in the same commit.
- **RAC**: side-lower berths sold as two RAC halves after confirmed berths run out (count per class in config).
- **Waitlist**: positions per (run, class, quota), max per class in config, beyond that REGRET.
- **Promotion**: a cancellation that frees segments promotes RAC to CNF first, then WL to RAC, where the freed segments cover the passenger's range. Each promoted booking gets a `promoted` server event; pages following it update live.
- **Charting**: 4 hours before departure from origin. Remaining WL dropped and auto-refunded; no new GN bookings.
- **Quotas**: GN, TQ, PT (as TQ with a fare multiplier), LD, SS. Splits per train class from config, editable by operator. Tatkal opens 10:00 IST (AC) / 11:00 (non-AC) one day before; max 4 passengers; no refund on confirmed Tatkal.
- **Limits**: 6 passengers per PNR (4 Tatkal); children under 5 recorded without a berth.
- **PNR**: 10 random digits, unique.

### Fares (`fares.config.ts`)

Approximation, labelled as such: distance-slab base fare per class, reservation charge, superfast surcharge, Tatkal charge (percentage with min/max), GST 5% on AC classes, senior concession flag off. Structure fixed, numbers approximate.

### Cancellation and refund (`rail.config.ts`)

- Confirmed, more than 48 h before departure: flat per class (1A/EC 240, 2A/FC 200, 3A/CC/3E 180, SL 120, 2S 60) + GST where applicable.
- 48 to 12 h: 25% (min flat). 12 to 4 h: 50%. After charting: no refund (TDR via dispute).
- RAC/WL up to 30 min before departure: clerkage 60 per passenger.
- Tatkal confirmed: none. WL dropped at charting: full minus clerkage.
- Partial cancellation supported.

## 7. Flows

All in `flows/`, Fast flows with Zod `data` schemas, `testFlow` tests, visible in Studio's Flows panel and `fast flows`.

| Flow | `per` | States (summary) | Timers and external events |
|---|---|---|---|
| `login` | visitor | identify, password, otp, create, locked, done | `after 10m` back to identify on otp; `15m` lock; `cooldown` on resend; starts `onboarding`-style follow-ups if wanted |
| `booking` | `({ pnr }) => pnr` | held, paying, confirmed, rac, waitlisted, expired, cancelled, dropped, refunded | `held after 10m -> expired`; external `paid`, `payment_failed` handled or `ignore`d in every state; `promoted` and `charted` server events |
| `payment` | `({ intent }) => intent` | created, pending, succeeded, failed, timed_out, refunded | external webhook events with the provider's `eventId` for once-only apply; `pending after 15m -> timed_out`; a payment that lands after timeout queues a refund effect |
| `refund` | `({ refundId })` | requested, auto_approved, needs_approval, approved, rejected, paid | needs_approval `after 48h` escalate effect |
| `dispute` | `({ disputeId })` | opened, awaiting_operator, awaiting_passenger, escalated, resolved, rejected | awaiting_operator `after 24h -> escalated`; resolved allows `reopen` for 7 days (`after 7d -> closed`) |
| `run` | `({ runId })` | scheduled, charted, departed, completed, cancelled | `chart` and `depart` events sent by the clock (see section 11) |
| `clock` | fixed key | two states ping-ponging every 1 min | each entry queues effects: chart due runs, mark departed, materialise next ARP day, simulator tick |

Pages: `book/[run].tsx` and `pay/[intent].tsx` render their run with `use()` (real step on first paint, works without JavaScript for plain forms, live updates); `bookings/[pnr].tsx` follows the booking run live; `disputes/[id].tsx` follows the dispute run. `view` exposes only what the passenger may see; `access` checks the run belongs to the session user (or operator zone). Flow pages are `ssr` or a `<Dynamic>` hole in `ppr`, never static (Fast forces BYPASS).

Planner trips: one payment run covers several booking runs (one per leg) linked by `trip_id`; if any leg fails allocation before payment, the trip's holds are released together.

## 8. Route planner

Engine (`server/domain/planner/`), inputs: from, to, date, window (+/- 1 day), classes, max changes (2), layover (45 min to 8 h), max transfer km (5), sort.
- Direct; split same train (partition at an intermediate stop with availability on both legs, prefer same berth then coach); connecting (RAPTOR-style rounds); nearby transfer (B1 to B2 within max km, road time = km / 15 km/h + 30 min).
- Each itinerary: legs, times, duration, fare, availability per leg, risk flags, score.
- Delivered in three batches (direct, split, connecting/transfer) so the page fills progressively.

AI (`server/adapters/ai`): one `judge()` that ranks and explains a batch. Implementations `llm` (any OpenAI-compatible chat-completions endpoint: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`; 10 s timeout) and `rules`. Output validated against engine ids; unknown ids dropped, missing ones appended in the rules' order; any failure falls back to `rules`. Free-text trip queries (`parseTripQuery`) were not built.

## 9. Adapters

`server/adapters/<name>/index.ts` exports the interface and `get<Name>()` reading `providers.config.ts`.

| Adapter | Interface | v1 |
|---|---|---|
| payments | `createIntent`, `getIntent`, `refund`, `verifyWebhook` | `simulated`: hosted `/pay/[intent]` page with Succeed / Fail / Abandon; HMAC-signed webhook to `/api/v1/webhooks/payments` (`export const csrf = false`, signature checked instead), forwarded as an external event to the payment flow with the provider's event id; dev chaos (delay, duplicate, reorder) |
| ai | section 8 | `claude`, `rules` |
| notify | `sms`, `email` | dev: `devMail` (read in Studio); production path: `outbox` table + admin view. Called only from flow effects |
| rail-data | `stations`, `trains`, `schedule`, `runningStatus(run)` | `datameet` + `simulator` |

Running-status simulator: delay per run evolves by a seeded random walk per segment; position interpolated from schedule plus delay; advanced by the clock flow's tick effect; published to SSE topic `run:<id>`. Seeded so e2e can assert.

## 10. Rendering, routing and server

| Route | Mode | Notes |
|---|---|---|
| `/about`, `/help/*` | static, `hydrate = false` | zero JS |
| `/stations/[code]` | static, `params()` top 500 | departures board, nearby stations |
| `/trains/[number]` | isr, `revalidate = 86400` | schedule, classes, fares |
| `/` | ppr | `<Dynamic>`: greeting, recent searches |
| `/search` | ppr | train list cached; availability per class in `<Dynamic>` |
| `/trains/[number]/live` | ssr + `live()` | |
| `/pnr/[pnr]` | ssr; also exports `GET = route(...)` for JSON | rate limited |
| `/login`, `(account)/*`, `admin/*` | ssr | flow pages and per-user pages |
| `/plan` | ssr shell + client batches | |

- Cached pages stay cached: everything user-specific in the shared `(app)/_layout.tsx` (account menu, logout form with its CSRF token, recent searches) sits in `<Dynamic>` holes, so static, ISR and PPR fills never read the session (Fast would otherwise BYPASS them). The theme toggle uses `preference()`, which keeps cached pages cached (PRD-144).
- Loaders with `LoaderArgs<...>` and `PageProps<typeof loader>`; function `title` exports; root `titleTemplate`.
- `searchParam()` for every filter and list state: search (from, to, date, class, quota, sort, departure window), planner query, admin lists (page, status, zone, q).
- Middleware: root (session to `Fast.server`, request id, PNR/OTP rate limits in a DB table until PRD-146; writes no cookie for anonymous visitors), `(account)` (signed in), `(admin)` (operator or admin, zone injected), `api/v1` (`cors()` for GET, no credentials).
- `rpc(schema, fn, { response })` in `server/*.server.ts` for client reads and non-flow mutations. Each admin rpc re-checks role and zone.
- `route({ params, query, body, response }, handler)` for every API handler.
- **PNR privacy (owner, 2026-10-30: IRCTC style).** The public PNR page and `GET /api/v1/pnr/:pnr` show train number and name, journey date, from/to, class, chart status, and per passenger only "Passenger n: booking status / current status" (e.g. "CNF B2/34"). No names, ages, gender, mobile or fare. The signed-in owner (and operators of that zone, admins) see the full booking at `bookings/[pnr]`. Enforced by the `response` schema of the public route and rpc, not by the template.
- Public API: `GET /api/v1/pnr/:pnr`, `/trains/:number`, `/stations/:code`, `/availability`.

## 11. Background work

Flow timers cover everything relative to a run's own state (hold expiry, payment timeout, dispute SLA, refund escalation, OTP expiry). Fast flows have fixed-duration timers only, so work due at an absolute time (charting at departure minus 4 h, marking departed) and recurring work (simulator ticks, nightly ARP materialisation) run from `clock.flow`: two states that move to each other every minute, each entry queueing the due work as effects, which send `chart`/`depart` events to `run` flows. Effects are idempotent (keyed by the engine).

The clock run is started by an idempotent `clock.start()` from root middleware once per process (a live run for the fixed key is returned as is) and by `fast db:seed`. To keep history bounded, each clock run counts its ticks in `data` and after 60 ticks moves to a final state whose `enter` starts the next clock run; `retain: "1d"` turns ended clock runs into stubs.

Gap logged for a framework PRD: absolute-time timers (`at`) and recurring schedules in flows. When it lands, `clock.flow` is replaced by `run.flow` timers at `charts_at` and `departs_at` plus a recurring schedule.

## 12. Real-time

- Flow `use()` live updates: booking status (held, paying, confirmed, WL to RAC to CNF), payment page, dispute status.
- `sse()` + `live()`: running status (`run:<id>`), seat counts on open search pages (`avail:<run>:<class>`).
- `defineSocket` + `socket()`: dispute chat messages and typing (`dispute:<id>`, Zod-validated `receive`/`send`), operator dashboard (`zone:<code>`).
- `publish()` from domain code and flow effects. Single instance assumed.
- Connections opened inside a `<Show>`/`<Switch>`/`For` part close when it goes (PRD-141); e.g. the chat panel's socket closes with the panel.

## 13. Client state

- `searchParam()` as in section 10.
- `form()` for booking passengers (array field 1..6), dispute form, admin edit forms. Flow-driven steps (login, booking review, pay) use the flow handle's forms (`run.event(...)`, work without JavaScript).
- `store()`: booking draft, berth-map selection. `compute()`: fare breakdown. `batch()`: swap from/to. `query()` with stable keys for availability, PNR, planner batches; component queries stop when their part of the page goes.
- `preference()` (configured in `fast.config.ts`): `theme` (light/dark/system), `density` (comfortable/compact, admin tables), `fontScale`. Correct on first paint in every render mode.
- PRD-140 `persist` (built): `stores/recent-searches.ts` keeps the last 5 searches (`persist: "recent-searches"`, listed on the home page); `stores/booking-draft.ts` keeps the passenger form per journey (`storage: "session"`, cleared once seats are held, never payment data). Not built: recent stations and last class/quota.
- Components: `Show`, `For` (keyed), `Switch on/is` for statuses, `ErrorBoundary` per panel, `lazy()` for berth map and admin charts, `Portal` for dialogs/toasts/pickers, `Dynamic` in PPR pages, `~icons/lucide`, flow `run.Screen` with screens from `ui/screens`.
- Events: `onDebouncedChange` (station autocomplete), `onClickOutside`, `onVisible` (more results), `onResize` (berth map), `onFocusWithin`; `onMount` on SSR'd rows works (PRD-87).

## 14. Security and privacy

Fast defaults kept on: strict CSP with nonces/hashes, HSTS, nosniff, referrer and permissions policies, COOP/CORP, CSRF tokens, 1 MB body limit, hidden errors in production, required input schemas. App adds:
- `connectSrc` only if a real external API is ever called from the browser (none in v1).
- Role and zone checks in middleware and in every admin rpc; flow `access` for every run a page opens by key.
- Payment webhook HMAC-verified; once-only via flow event ids.
- Passenger data: name, age, gender, berth preference only; Tatkal ID type + last 4 digits. Flow `secret` masks OTPs and passwords in history.
- Audit log on every operator/admin write. Rate limits in a DB table (PNR, OTP send, login) until PRD-146; flow `cooldown` on resend events.
- Secrets from env (`SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `LLM_API_KEY`); production refuses to start with missing or default values (the LLM key is optional: without it the rules planner ranks).

## 15. UI quality bar

The owner wants it good looking. Concretely:
- **Own identity, not a template.** Grounded in Indian rail: the coach-number and berth vocabulary, departure-board typography, zone colours as an accent system. No generic gradient hero, no stock three-card features row.
- **Mobile first.** Most Indian rail users book on phones: search, berth map and payment designed at 360 px first, then scaled up. Desktop gets denser layouts (search results as a timetable grid), not stretched phone screens.
- **Both themes** through `preference("theme")`, designed separately, not inverted.
- **Feels fast.** Skeletons shaped like the real content for every `query()` and `<Dynamic>` hole; optimistic UI where the flow allows; no layout shift when availability fills in; `tabular-nums` for times, fares and seat counts.
- **Accessible.** WCAG 2.2 AA: contrast, visible focus, keyboard berth map, labelled forms, status changes announced (flow `title` announcements, live regions for WL to CNF).
- **Restrained motion.** One signature moment (e.g. the running-status line moving along the route); everything else quiet; respects reduced motion.
- **Every state designed:** empty, loading, error, offline (`run.error === "offline"`), REGRET, WL, chart prepared.

M0 process: Claude produces 2 to 3 visual directions as clickable mockups of the search results and booking screens; the owner picks one; it becomes `ui/` tokens and primitives before any feature UI is built. Each milestone's PR includes phone and desktop screenshots in both themes.

## 16. Testing

- TDD. `bun test`: domain (allocation, fares, refunds, planner on a ~30-station fixture network), adapters.
- `testFlow` for every flow: fake clock for timers, recorded effects, late/duplicate external events.
- `createRpcTester` with `rollback` for every `*.server.ts`, through real middleware.
- Playwright e2e on the app's own port: sign in by OTP; book-pay-PNR; WL promoted live after a cancellation; planner split journey as one trip; payment failure and late/duplicate webhook; dispute raised, chatted, SLA escalation (via `fast flows advance`), resolved; operator blocked from another zone; Tatkal window; booking step survives reload and works with JavaScript off.
- App tests run from the app's scripts, not the framework's root `bun run test`.
- `bun run check` clean before every PR.

## 17. Fast feature coverage

state, store, compute, batch, snapshot/peek, query (with dispose), form, bind, searchParam, preference, persist (PRD-140); Show, For, Switch/Match, ErrorBoundary, lazy, Portal, Dynamic, icons, cleanup on unmount; DOM, lifecycle and synthetic events; file routing, groups, group middleware, layouts, dynamic and catch-all params; export-based routing and `getRequestType`; loaders, route types, titles; middleware, compose, cors; `route()` and `rpc()` with schemas; the `.server.ts` boundary and bundle audit; static, isr, ppr, ssr, hydrate=false; security headers, CSP, CSRF, body limit; createDb, migrations, seed; @fast/cache, @fast/session; flows (engine, `use()`, screens, step URLs, external events, effects, timers, devMail, `fast flows`, Studio Flows, testFlow); sse/live, defineSocket/socket, publish; Studio (Requests, Speed, Playground, Signals, Database, Flows); HMR; `fast build --compile`; createRpcTester.

## 18. Framework gaps

| Gap | App workaround | Framework action |
|---|---|---|
| No absolute-time or recurring flow timers | `clock.flow` ping-pong | New PRD |
| `persist` not built | built it first | PRD-140 (done, PR #21) |
| No rate limiting, no client address | DB-table counters; addresses from trusted proxies only | PRD-146 |
| No ORM / query builder | typed repositories | PRD-54 |
| `query()` no cross-page freshness / sharing | refetch after mutations | PRD-80, PRD-139 |
| loader `locals` empty | read `Fast.server` | PRD-70 |
| No streaming SSR | client batches for planner | PRD-52, 102 |
| `form()` needs JS | flow forms where no-JS matters | PRD-49 |
| `@fast/auth` on Fast's own server | session + login flow | PRD-100 |
| In-process publish | single instance | none yet |

Each gap hit gets a line in `apps/rail-connect/docs/gaps.md` (date, symptom, workaround, PRD link).

## 19. Milestones

| # | Scope | Done when |
|---|---|---|
| M0 | Visual identity, `ui/` primitives, `fast.config.ts` (security, preferences); PRD-140 built in `packages/core` through the PRD workflow in its own PR; flow-timer PRD written (not built) | Owner approves the design direction; theme correct on first paint |
| M1 | Skeleton, importers, station/train pages, search with searchParam and persisted recents | NDLS to BCT search shows real trains; static and ISR pages build |
| M2 | Login flow, roles, inventory, allocation, booking and payment flows, PNR | Passenger signs in by OTP and books end to end; PNR page + JSON |
| M3 | RAC, WL, cancellation, refund flow, run and clock flows, charting | WL promoted live after a cancellation; charting drops leftover WL |
| M4 | Running-status simulator, live pages | Delays stream to open pages |
| M5 | Planner engine, then AI layer, trips | Split, connecting, transfer options found, ranked, explained, booked as one trip |
| M6 | Operator/admin console, dispute flow with chat, audit | Dispute resolved over chat; SLA escalates; zone dashboard live |
| M7 | Hardening: rate limits, perf on Studio Speed, compiled binary | All e2e green against `fast build --compile` |

## 20. Calls made by Claude after the builder check (owner may override)

- Mobile number is the primary sign-in identifier; email optional.
- Dev SMS through `devMail`; rate-limit counters in a DB table.
- Allocation inside `db.write`, synchronous.
- Passenger statuses in `passengers`; booking-level state in the flow, mirrored to `bookings.status`.
- Clock run recycled every 60 ticks, started by middleware and seed.
- User-specific layout chrome in `<Dynamic>` holes; no cookie for anonymous visitors.
- PRD-140 built as framework work in M0; if it slips, M1 ships without persisted recents.

### Calls made during M0 and M1 (Claude, owner away)

- Visual direction A, "departure board" (`docs/identity.md`; both directions: https://claude.ai/artifact/665EW37eArVqTMe9ngkPrt).
- In dark theme, action buttons are amber: the navy band is too close to the dark surface.
- Every module that runs SQL is `*.server.ts`, so Fast's bundle audit proves no SQL reaches the browser.
- Runs daily for every train (datameet has no running days); trains untimed at either end are dropped (69).
- Inventory is materialised lazily per run on first booking, not as a 120-day window (about 400M rows otherwise).
- Home and search are ISR until M2 adds per-request availability holes (then PPR).
- PRD-140 `persist` deferred past M1; recent searches wait for it.
- Station picker suggests exact code first ("ndl" is Nandyal), then name prefix, then busiest.
- Station pages show the first 25 departures with the rest behind "Show all".

### Calls made during M2 (Claude, owner away)

- Session is `@fast/session`'s signed cookie (as the blog starter), not the database adapter; `sessions_valid_after` on the user row gives sign-out-everywhere.
- The header learns who is signed in after hydration (a `whoAmI()` call), so every page type stays cacheable.
- Search is `ssr` with availability and fares in its loader: a `<Dynamic>` hole cannot load server data (docs/gaps.md). PPR waits for a page whose hole needs none.
- Booking URL is `/book/<train>?date&from&to&cls&quota`; runs are created lazily, so there is no run id to link to.
- One `booked` booking state; per-passenger CNF/RAC/WL lives in `passengers` (db.write runs at commit).
- The payment run opens with an explicit `open` event (start() does not arm initial timers).
- SimPay's buttons are plain POST forms on `/gateway/<intent>` so they work before hydration.
- Fares are rounded up to the next 5 rupees; catering on Rajdhani, Shatabdi and Duronto.
- RAC is offered on the general quota only. Ladies and senior quotas take lower berths first; Tatkal takes places from the end of the train.
- A public PNR exists only once ticketed (confirmed, RAC, waitlisted, cancelled).
- PNR lookups: 30 per 10 minutes per client address. Production assumption: rail-connect runs behind one trusted proxy that sets `x-forwarded-for`; without one every visitor shares a bucket. PRD-146 (client IP behind a proxy) replaces this.
- Sign-up creates the account only after the SMS code proves the number; the login step never shows the account's name.
- At most 2 unpaid bookings per passenger at a time; a train that already left the boarding station is neither listed nor bookable.
- A payment of the wrong amount or for another booking, or money after a decline or timeout, is refunded, never accepted or dropped.
- Zod runs `jitless` in the browser to stay inside Fast's default CSP.

### Calls made during M3 (Claude, owner away)

- Each passenger holds their own places (`<pnr>/<seq>`); promotion stays within the quota until charting.
- GST applies to the flat cancellation charge on AC classes only; the 25% and 50% bands never charge less than the flat charge.
- Cancellation is timed by the server clock (flow handlers have no engine clock).
- Refunds above INR 5,000 wait in `needs_approval` with no automatic escalation until M6 adds one.
- The clock is an hour of one-minute `flow.steps` per run, keyed by the hour, started from the root middleware's first request.
- A step that promotes other bookings notes them in `booking_updates`; an effect sends each a `promoted` event so open pages refresh.
- The cancel dialog is a fixed overlay, not a `<Portal>` (handlers inside portal content do not fire).

### Calls made during M4 (Claude, owner away)

- Running status is a pure, seeded simulation (`server/domain/running.ts`) behind the `rail-data` adapter; no clock ticks are needed, so any process answers the same.
- The live page is PPR: the schedule shell is cached, the status is a `<Dynamic>` hole computed with the server clock, then an SSE stream (`sse()` / `live()`) moves it every 30 seconds.
- `?at=` replays the simulation from any moment, open in production (it is a simulation); `?every=` and `?once=` shape the stream for tests.
- Station pages stay static; no "arriving soon" there.

### Calls made during M5 (Claude, owner away)

- The Claude planner is not built: it needs an API key only the owner can give. The rules planner (score by preference plus risk penalties, template explanations) is the real fallback the spec describes, and is what ships.
- One change of train in v1 (two later); layover 45 minutes to 8 hours; nearby stations within 5 km, road time = km at 15 km/h plus 30 minutes.
- One split per train: the halt with the most seats on its tighter leg; an RAC second leg is a flagged fallback, a waitlisted one is not offered.
- Connections are priced earliest-arrival first, at most 20.
- A trip's payment carries the trip id; a leg that lapses before the money lands gets its share refunded.

### Calls made during M6 (Claude, owner away)

- "Prepare chart now" is offered in the 24 hours before departure (the scheduled chart already runs at 4 hours).
- A dispute is a flow per dispute id. The 24-hour operator SLA applies on every entry into the operator's turn, not only before the first reply; escalation emails the admins once.
- Resolved and rejected disputes can be reopened for 7 days, then close (a timer, since flow handlers have no clock). One open dispute per booking.
- Chat messages go through rpcs (stored, then announced on the socket topic); the socket carries typing. One socket at `/disputes/[id]`, which the console page dials too. Strangers and other zones are refused at the upgrade.
- Refund approval uses one event id per refund and decision, so a double click is a duplicate. Admin decisions and role changes are audited in the same transaction as the write.
- An admin cannot change their own role; an operator's zone must run trains.

### Calls made during M7 (Claude, owner away)

- Limits per signed-in user, else per address; addresses come from `X-Forwarded-For` only as far as `RAIL_TRUSTED_PROXY_HOPS` says, and production refuses to serve until that is set (0 accepts one shared bucket). Payment webhooks are never limited.
- Limits: public API 120/min, planner 90 batches/min, suggestions 240/min, PNR 30 per 10 min (always per address), sign-in codes 10 per 15 min per address (on top of 5 per number), disputes 5/day and 30 messages per 10 min.
- The server refuses a database that is missing its schema or behind the build (503 with the reason).
- The e2e suite runs against a production build (`bun run test:e2e:prod`) and the `--compile` binary (`bun run test:e2e:bin`), which starts since PRD-152 (PR #22).
- Dev endpoints under production need `RAIL_DEV_TOOLS_IN_PRODUCTION=1` as well; only the production e2e sets it.

### Calls made after M7 (owner back, 2026-11-01 to 11-03)

- The planner's model: any OpenAI-compatible endpoint, configured by `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (owner: OpenRouter, no vendor lock-in). The key comes from the owner's trip-planner `.env`; the model is `openrouter/free` for testing (slow, so most plans fall back to the rules ranking), to be upgraded after the MVP.
- PRD-152 (Fast): the binary starts and runs from any folder; it carries the app's config, flows, db module and `.server` modules, and reads built output and `public/` from its app folder.
- PRD-140 (Fast): `persist` built; its code ships only with apps whose source uses `persist:` (landing-v2 pays 1.3 KB gzip for the hook, from 2.8 KB). Owner chose this over accepting the cost.
- Persisted state written in `onMount` is replaced by the stored value restored after hydration: the app writes a tick later (gaps.md).
- Merge order: PRD-140 (#21), PRD-152 (#22), rail-connect (#23).

## 21. Left to the builder

- Tailwind setup and component APIs in `ui/`, within the M0 identity.
- Availability computation strategy after benchmark.
- Fare slab numbers, simulator parameters, planner scoring weights.
- Admin page layouts, copy, empty states.
