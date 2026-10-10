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

Before deploying, set `SESSION_SECRET` to a random 32+ character value (`openssl rand -base64 48`). `bun run start` runs in production mode (`NODE_ENV=production` unless you set it), and there the app refuses to run without it.

## What each part shows

| Where | Fast feature |
|---|---|
| `pages/page.tsx` | Server-rendered list, hydrated in the browser |
| `pages/articles/[slug]/page.tsx` | Dynamic routes, `query()` refetched after a like or a comment |
| `pages/new/page.tsx` | `bind:value` two-way binding, posting to an API route |
| `pages/drafts/page.tsx` | Per-user data behind a session |
| `pages/login/page.tsx` | Sign up and sign in against the auth API routes |
| `pages/api/**/route.ts` | File-based API routes (GET, POST) |
| `session.ts` | Cookie sessions with `@fast/session` |
| `db/` | SQLite schema, migrations and seed through `@fast/core/server` |
| `pages/_ui/` | Tailwind v4 UI kit: Button, Card, Input |

Open Studio's Database panel to browse the tables while you click around.
