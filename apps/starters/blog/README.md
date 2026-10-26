# starter-blog

A blog built with [Fast](https://github.com/tusharjain3105/fast): articles,
drafts, comments and likes, with sign-up and sign-in.

## Run it

```bash
bun run db:migrate   # create the tables
bun run db:seed      # an author and a few articles
bun run dev          # http://localhost:3000, Studio at /__studio
```

The seed creates a demo author: sign in with `demo@fast.dev` / `password123`.

## Run it in production

```bash
echo "SESSION_SECRET=$(openssl rand -base64 48)" > .env
bun run build
bun run start        # http://localhost:3000
```

`bun run start` runs in production mode (`NODE_ENV=production` unless you set it). Sessions are
signed with `SESSION_SECRET`, and in production the app refuses to start without a random value
of 32+ characters. In development it may stay unset.

Bun reads `.env` from the app folder. If you copied `.env.example` instead, put the value on its
existing `SESSION_SECRET=` line: when a name appears twice, the last line wins, so a value above
an empty `SESSION_SECRET=` is ignored. On a host, set `SESSION_SECRET` in its environment
settings instead of shipping a `.env`.

## What each part shows

| Where | Fast feature |
|---|---|
| `routes/index.tsx` | Server-rendered list, hydrated in the browser |
| `routes/articles/[slug]/index.tsx` | Dynamic routes, a loader per request |
| `routes/new/index.tsx` | `bind:value` two-way binding, posting to an API route |
| `routes/drafts/index.tsx` | Per-user data, the loader reads the session |
| `routes/login/index.tsx` | Sign up and sign in against the auth API routes |
| `routes/api/**/index.ts` | File-based API routes (GET, POST), input checked by `route()` schemas |
| `lib/schemas.ts` | Zod schemas: normalised emails, and the only user fields `/api/auth/me` sends |
| `session.ts` | Cookie sessions with `@fast/session` |
| `db/` | SQLite schema, migrations and seed through `@fast/core/server` |
| `routes/_ui/` | Tailwind v4 UI kit: Button, Card, Input |

Open Studio's Database panel to browse the tables while you click around.
