# starter-blog

A blog built with [Fast](https://github.com/tusharjain3105/fast): articles,
drafts, comments and likes, with sign-up and sign-in as a flow.

## Run it

```bash
bun run db:migrate   # create the tables
bun run db:seed      # an author and a few articles
bun run dev          # http://localhost:3000, Studio at /__studio
```

To change a table, add the column in `db/index.ts`, run `bun run db:new <name>` for the next
`db/migrations/NNNN_<name>.sql` and `.down.sql` pair, write the `ALTER TABLE` and its reverse in
them, and run `bun run db:migrate`.

The seed creates a demo author: sign in with `demo@fast.dev` / `password123`. The first
sign-in from a browser asks for a code emailed to that address; in development every email is
printed in the terminal and saved in `.fast/outbox/`. `codes@fast.dev` and `otp@fast.dev` always sign in with a
code. Five wrong passwords or codes for an address in 15 minutes pause its sign-in for 15
minutes, and an address gets at most 5 codes in 15 minutes. The limits are per address, not per browser, so
anyone who knows an address can pause its sign-in for 15 minutes; that is the trade-off.

The email step tells whether an account exists (an unknown address goes to "Create your
account"), a choice this starter makes so sign-up needs no page of its own. To hide it, send
every address to the password step in `flows/login.flow.ts` (an unknown one fails like a wrong
password) and move sign-up to its own page.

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

## Mail

`lib/mail.ts` sends every email the sign-in flows write. `MAIL_TRANSPORT` picks how:

| `MAIL_TRANSPORT` | What happens | Default |
|---|---|---|
| `outbox` | Printed in the terminal and saved as `.fast/outbox/<id>.json` | Outside production |
| `none` | Nothing is sent: password sign-in works, sign-in codes and emails are switched off, and `fast start` says so in one line | In production |

To send real mail, add a transport to `lib/mail.ts` and set `MAIL_TRANSPORT` to its name. For
example, for an HTTP mail API that takes an idempotency key (most do):

```ts
const transports: Record<string, Transport> = {
  outbox: writeToOutbox,
  api: async (mail, key) => {
    const res = await fetch("https://mail.example.com/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.MAIL_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({ from: "blog@your.site", ...mail }),
    });
    if (!res.ok) throw new Error(`mail: ${res.status}`);
  },
};
```

`key` stays the same when the flow retries a failed email, so the provider sends it once. A
thrown error is retried with backoff. Emails carry links, so set `server.origin` in
`fast.config.ts` (your site's https address) before turning mail on in production.

## What each part shows

| Where | Fast feature |
|---|---|
| `routes/index.tsx` | Server-rendered list, hydrated in the browser |
| `routes/articles/[slug]/index.tsx` | Dynamic routes, a loader per request |
| `routes/new/index.tsx` | `form()` with a server function as its action and `<Form of>`: validates in the browser and on the server, works without JavaScript |
| `routes/drafts/index.tsx` | Per-user data, the loader reads the session |
| `routes/login/index.tsx` | Sign up and sign in through `login.use()`: the server renders the current step, forms work without JavaScript |
| `flows/login.flow.ts` | Sign-in as a flow: password or emailed code, lockout after 5 tries, a code on a new device, sign-up for an unknown email |
| `flows/new-device.flow.ts` | "Was this you?" email after a new device signs in; No locks the account and signs out every session |
| `flows/onboarding.flow.ts` | Welcome, nudge and follow-up emails on a schedule, cancelled by publishing a first article |
| `lib/mail.ts` | One `send()`, with a transport chosen by `MAIL_TRANSPORT` |
| `routes/api/**/index.ts` | File-based API routes (GET, POST), input checked by `route()` schemas |
| `lib/schemas.ts` | Zod schemas: normalised emails, and the only user fields `/api/auth/me` sends |
| `session.ts` | Cookie sessions with `@fast/session`, signed in from a flow with `signIn()` |
| `env.ts` | Typed environment variables, checked at startup; `.env.example` is generated from it |
| `db/` | SQLite schema, migrations and seed through `@fast/core/server` |
| `routes/_ui/` | Tailwind v4 UI kit: Button, Card, Input |

Open Studio's Database panel to browse the tables while you click around.
