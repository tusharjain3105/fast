# Riffline

A social app built to put Fast through everything at once: auth, role-based
access control, a normalised SQLite schema, a cache with Redis behind it,
Server-Sent Events, WebSockets, file-based API routes, SSR and hydration.

The unit of content is a **riff**. You post a riff, you *riff on* someone else's
(which is what the quote feature is), and you reply underneath. That verb is the
reason for the name: quoting needed a word that already existed.

## Running it

```bash
bun install
bun run --cwd apps/riffline db:seed     # five accounts, a spread of riffs
bun run --cwd apps/riffline dev         # http://localhost:3000
```

Sign in as `ada` (admin), `kavi` (moderator), or `juno`, `tomas`, `wren`
(members). The password for all of them is `riffline-demo-password`.

Set `REDIS_URL` to move the cache and the realtime fanout onto Redis. Without
it both run in-process, which is enough for one server and needs nothing
installed. Bun ships its own Redis client, so this adds no npm dependency.

## What is where

```
domain/     Pure logic and repositories. Every function takes a Database, so
            tests run against :memory: with no globals.
  rbac.ts       roles, permissions, ownership
  ranking.ts    scoring and feed assembly, both pure
  hashtags.ts   extraction
  riffs.ts      create/edit/delete, replies, quotes, tag links
  reactions.ts  extensible reaction kinds
  follows.ts    people and hashtags
  feed.ts       candidate loading, caching, hydration
  users.ts      sign-up, sign-in, roles, bans
lib/        Server wiring: the database, the cache, sessions, the event bus.
pages/      Routes. A default export renders, GET/POST/... serve, a socket export upgrades.
  _ui/          components, shared by pages
  api/          the JSON API
  live.ts       presence and typing
  api/stream    the SSE feed
db/         Schema, migrations, seed.
```

## Ranking

Two mechanisms, deliberately separate.

`scoreRiff()` decides what is good and lets it decay: engagement is weighted per
reaction kind (a dislike outweighs a like, a quote outweighs a reply), dampened
logarithmically so the hundredth like matters far less than the second, then
divided by age with a gravity exponent. A small freshness term keeps brand-new
riffs from scoring zero.

`buildFeed()` guarantees recent riffs a share of the page regardless. Leaving
discovery to the score alone does not work: whatever weight freshness gets is
either too small for a new account's first riff to be seen or large enough that
the feed collapses into reverse-chronological. Reserving slots separates the two
questions. The reserved slots never include position zero, so a page still opens
with the best riff available.

Both are pure and take `now` as an argument, so the tests read as statements
about behaviour rather than clock mocking.

## Realtime

SSE carries server-to-client events (`/api/stream`): new riffs, deletions,
reaction counts. One-way traffic, so it costs one HTTP response, reconnects on
its own, and survives proxies that mangle upgrades. New riffs are announced, not
spliced in; the reader decides when the list moves.

The WebSocket at `/live` carries what genuinely needs two directions: who is
connected and who is typing. These are per-connection facts the server cannot
derive from a database write.

## Testing

```bash
bun test ./apps/riffline/tests/                              # 254 unit tests
bunx playwright test --config apps/riffline/playwright.config.ts   # 43 e2e
```

The unit tests own the domain: RBAC boundaries, hashtag edge cases, ranking
properties, SQL behaviour including cascades. The e2e tests own hydration and
the things only a browser shows.

Every edge case found while building this, and every decision taken about one,
is recorded in [EDGE-CASES.md](./EDGE-CASES.md), including the framework bugs
this app surfaced and how they were fixed.
