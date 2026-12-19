---
title: "Auth and session"
---

# Auth and session

`@fast/auth` wraps Better Auth with providers, guards and UI components. `@fast/session` is the lower-level signed-cookie primitive.

## API

**`@fast/session`**:

```ts
import { createSession, deriveSession } from "@fast/session";

interface SessionConfig {
  adapter: "cookie" | "database";
  secret: string;
  maxAge?: number;
  secure?: boolean; // defaults to NODE_ENV === "production"
  sameSite?: "strict" | "lax" | "none"; // defaults to "lax"
  db?: Database | DbInstance; // database adapter only: bun:sqlite or createDb's handle
}

interface SessionInstance<TData> {
  config: ResolvedSessionConfig;
  get(request: Request): Promise<TData | null>;
  set(response: Response, data: TData): Promise<void>;
  destroy(response: Response, request?: Request): Promise<void>;
}
```

`httpOnly` is forced to true and is not configurable. `secure` and `sameSite` come from config.

**`@fast/auth`**:

```ts
import {
  apple,
  createAuth,
  createGuards,
  discord,
  emailPassword,
  github,
  google,
  magicLink,
  microsoft,
  migrateAuth,
  otp,
  twitter,
} from "@fast/auth";

interface CreateAuthConfig {
  providers: AuthProvider[];
  session: { adapter: "cookie"; secret: string }; // at least 32 characters
  callbacks?: { onSignIn?; onSignOut? };
  pages?: { login?: string; dashboard?: string }; // defaults /login and /dashboard
  user?: UserModelConfig; // extra fields on the user model
  telemetry?: boolean; // off unless explicitly true
  db?: Database | DbInstance; // bun:sqlite or createDb's handle; omitted: in-memory, lost on restart
}

function migrateAuth(
  db: Database | DbInstance,
  customFields?: Record<string, ColumnDef>,
): Promise<void>;

interface AuthGuards {
  required: Guard;
  guest: Guard;
  role(role: string): Guard;
  plan(plan: string): Guard;
}
```

Components: `SignIn`, `SignUp`, `OAuthButtons`, `MagicLinkForm`, `OTPForm`, `UserMenu`, `UserAvatar`, `UserName`, `SignOutButton`.

## Why

**Two layers because they answer different questions.** `@fast/session` is "I have a user id and I need it to survive the next request", which is most of what a hand-rolled auth system needs and none of what it usually gets right: signing, `httpOnly`, `secure` in production, a sane `sameSite`. `@fast/auth` is "I want OAuth, magic links, one-time codes and a user table", which is a much larger problem and is delegated to Better Auth rather than reimplemented.

**`secret` is config, and it must come from the environment.** Thirty-two characters minimum, and `AUTH_SECRET` is read automatically. A secret in source is a secret in git history, which is why this repo's rule is that credentials live in environment variables without exception.

**`sameSite` defaults to `lax`**, which blocks the cross-site form POST that carries a session cookie while allowing an inbound link to arrive signed in. This is the default that makes CSRF hard without breaking normal navigation.

**Telemetry is off unless explicitly enabled.** Better Auth ships anonymous usage reporting; a framework should not enrol its users' applications into third-party collection on their behalf. The flag controls sending only, since the telemetry packages are hard dependencies of Better Auth either way.

**Session data is minimal on purpose.** The Riffline session holds a user id and nothing else, so role and ban state are read fresh on every request. Putting a role in the cookie means a ban or a demotion does not take effect until the user happens to sign out, which is the wrong direction for a security decision to fail.

## How to use

Session, the direct path:

```ts
// lib/session.ts
import { createSession } from "@fast/session";

export const session = createSession<{ userId: number }>({
  adapter: "cookie",
  secret: process.env.SESSION_SECRET!,
  maxAge: 60 * 60 * 24 * 30,
});
```

```ts
const data = await session.get(request); // { userId } | null
const response = json({ user });
await session.set(response, { userId: user.id });
await session.destroy(response); // sign out
```

Auth, the full path:

```ts
import { createAuth, emailPassword, google, magicLink } from "@fast/auth";
// lib/auth.ts
import { createDb } from "@fast/core/server";

export const auth = createAuth({
  providers: [emailPassword(), google(), magicLink()],
  session: { adapter: "cookie", secret: process.env.AUTH_SECRET! },
  pages: { login: "/login", dashboard: "/" },
  db: createDb({ url: "auth.db" }), // or a bun:sqlite Database
});
```

Storage is Better Auth's built-in `bun:sqlite` support, and so is the schema. The `user`, `session`, `account` and `verification` tables, plus a column per custom user field, are created by Better Auth's own migrator when the plugin mounts, and the first auth request waits for it. `migrateAuth(db)` runs the same migration by hand, for a script or a test. It knows the base tables and custom fields, not provider plugins, which add no tables today.

Without `db`, Better Auth keeps users and sessions in its in-memory store, and they are lost on restart. That suits a quick try-out, not an app.

A custom user field added after the `user` table has rows must be nullable: SQLite cannot add a `NOT NULL` column without a default. That migration fails, `@fast/auth: auth table migration failed` is logged with the cause, and auth requests answer 500 until it is fixed.

Guards protect navigation; handlers protect data:

```ts
const guards = createGuards(auth);
// guards.required, guards.guest, guards.role("admin"), guards.plan("pro")
```

A guard improves the experience. It does not secure anything, because it runs in the browser. Every handler that touches protected data authenticates independently.

## Compared with

|                   | Fast                                                | Next.js                                              | Astro                         | TanStack Start                |
| ----------------- | --------------------------------------------------- | ---------------------------------------------------- | ----------------------------- | ----------------------------- |
| Bundled auth      | Yes, `@fast/auth` over Better Auth                  | No. Auth.js, Clerk, Lucia, or your own               | No. Better Auth, Lucia, Clerk | No. Better Auth or Clerk      |
| Session primitive | Yes, `@fast/session`                                | `cookies()` plus your own signing, or `iron-session` | `Astro.cookies` plus your own | Yours                         |
| Prebuilt UI       | Yes, `SignIn`, `SignUp`, `OAuthButtons`, `UserMenu` | Clerk provides them; Auth.js does not                | No                            | No                            |
| OAuth providers   | 7 built in                                          | Auth.js has ~80                                      | Whatever the library provides | Whatever the library provides |
| Guards            | `createGuards`, four kinds                          | `middleware.ts`                                      | Middleware                    | `beforeLoad`                  |
| RBAC              | `guards.role(name)`                                 | Yours                                                | Yours                         | Yours                         |

Auth.js has far more providers, and Clerk has a more complete product around the problem, including an admin UI, organisations and billing. What Fast has is that the pieces already fit: the session, the guards, the components and the database layer are the same install, and a new project has sign-in working without choosing a library first.

The prebuilt components are the differentiator against Auth.js specifically. Auth.js gives you the protocol handling and leaves the UI entirely to you, which means every Auth.js project writes the same sign-in form. Fast ships `<SignIn />` and lets you replace it when the design demands.

Middleware is again the gap. Next's `middleware.ts` protects routes on the server for every request including the first; Fast's guards are client-side and the server check has to be written per handler.

## Examples

Reading the current user, with role read fresh rather than from the cookie:

```ts
// lib/auth.server.ts
export async function currentUser(request: Request): Promise<User | null> {
  const data = await session.get(request);
  if (data === null) return null;
  return findUserById(db, data.userId); // role and ban state come from the row
}

export async function requireUser(request: Request): Promise<User> {
  const user = await currentUser(request);
  if (user === null) throw new RiffError("unauthenticated", "Sign in to do that.");
  return user;
}
```

Signing in and setting the cookie in one response:

```ts
const SignIn = z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1) });

export const POST = route({ body: SignIn }, async ({ body }) => {
  const user = await signIn(db, body);
  // A Response skips any response schema, so name the user fields sent by hand.
  const response = json({ user: { id: user.id, name: user.name } });
  await session.set(response, { userId: user.id });
  return response;
});
```

Role-gated handler:

```ts
export const DELETE = route(
  { params: z.object({ id: z.coerce.number().int() }) },
  async ({ params, request }) => {
    const user = await requireUser(request);
    if (user.role !== "admin") throw new RiffError("forbidden", "Admins only.");
    await removeRiff(db, params.id);
    return new Response(null, { status: 204 });
  },
);
```

Prebuilt UI with a custom shell around it:

```tsx
export default function LoginPage() {
  return (
    <div className="auth-card">
      <h1>Welcome back</h1>
      <SignIn />
      <OAuthButtons providers={["google", "github"]} />
    </div>
  );
}
```

Passwords are hashed with argon2id through `Bun.password`. It is deliberately slow, which is the point, and it is why the test suites in this repo run with a raised timeout rather than a weakened cost factor.
