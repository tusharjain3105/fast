# Fast — Product Document

> A complete, end-to-end, fine-grained reactive web framework built on Bun.

---

## 1. Vision

Most web frameworks make you choose: performance or developer experience, flexibility or batteries-included, frontend or full-stack. Fast refuses that tradeoff.

Fast is a **complete e2e framework** — one install, one mental model, everything from reactive UI primitives to database integration to a built-in development studio. It is **performant by default** through fine-grained reactivity, not through manual memoization or virtual DOM diffing. And it is **close to the platform** — native HTML elements, native browser APIs, and Bun's native runtime.

---

## 2. Core Principles

| Principle | Meaning |
|---|---|
| **Fine-grained by default** | Only what changed updates. No unexpected re-renders. No manual optimization. |
| **No virtual DOM** | Direct DOM manipulation driven by reactive signal subscriptions. |
| **Non-reactive component execution** | Components run once. Reactivity lives in primitives, not components. |
| **Close to native** | Native `<a>` tags, native browser events, native APIs. Minimal abstraction over the platform. |
| **Batteries included** | Routing, state, forms, database, auth, real-time, studio — all in one. |
| **Bun-first** | Built for Bun runtime. Uses bun:sqlite, Bun.env, Bun.serve, and Bun's native bundler. |
| **TypeScript-first** | Every primitive, every API is fully typed. Discriminated unions, not optional nulls. |
| **No magic** | Everything is explicit and traceable. The compiler does what you'd write by hand. |

---

## 3. Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Bun |
| Language | TypeScript + TSX |
| Linter / Formatter | oxlint / `bun fmt` |
| Server | Elysia (preferred), Hono, Express (adapters) |
| Database | `createDb` on `bun:sqlite` (`@fast/core/server`) with a typed table API; no bundled ORM, bring your own |
| Auth | Better Auth (wrapped via fast/auth) |
| Bundler | Bun bundler |
| CSS | Bring your own (framework is CSS-agnostic) |

---

## 4. Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                        Fast Framework                       │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Compiler   │  │  Reactivity  │  │   JSX Factory    │  │
│  │  (TSX→DOM)   │  │   Engine     │  │  (real DOM ops)  │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │                   Core Primitives                     │  │
│  │   state()   store()   compute()   query()   form()   │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │    Router    │  │  SSR / SSG   │  │   Real-time      │  │
│  │  Fast.url   │  │  PPR / ISR   │  │  live() + ch()   │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Database   │  │     Auth     │  │  Fast Studio    │  │
│  │   createDb   │  │  fast/auth  │  │  (dev dashboard) │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

---

## 5. Reactivity Engine

### How it works

Components execute **once**. There is no re-render cycle. Reactivity is handled entirely by primitives. The compiler wraps dynamic JSX expressions in `compute()` at build time — when a signal changes, only the DOM nodes that depend on it are updated.

### Primitives

#### `state(initialValue)` — Shallow reactive value
```ts
const count = state(0)
count.value        // read
count.value = 1    // write — notifies all subscribers
count.subscribe((next) => {})  // external subscription — returns unsubscribe fn
```
- Value-level tracking only
- Replacing `.value` triggers updates
- Mutating a nested object property does NOT trigger (use `store()`)
- Works at module level — not tied to component lifecycle
- SSR: value read/write works, subscriptions are no-ops

---

#### `store(initialObject)` — Deep reactive object
```ts
const user = store({ first: 'John', last: 'Doe', address: { city: 'NYC' } })

user.first = 'Jane'         // triggers computes reading user.first only
user.address.city = 'LA'    // triggers computes reading user.address.city only

const list = store(['a', 'b', 'c'])
list[0] = 'z'               // triggers computes reading index 0 only
list.push('d')              // triggers computes reading length/iteration
```
- Returns a Proxy directly — no `.value` wrapper
- Property-level granularity via Proxy get/set traps
- Deep by default — nested objects and arrays recursively proxied
- Opt-out: `store(obj, { shallow: true })`
- WeakMap cache prevents duplicate Proxy creation

---

#### `compute(getter)` — Synchronous derived value
```ts
const fullName = compute(() => user.first + ' ' + user.last)
fullName.value       // read (lazy — only runs when read or deps changed)
fullName.subscribe((next) => {})  // external subscription
```
- Auto-tracks any `state()` or `store()` reads inside getter
- Lazy evaluation — only recomputes when a dependency changes
- Memoized — same result returned until dependencies invalidate
- Nested `compute()` calls track independently
- Only reacts to actual value changes — not object reference changes

**Key distinction:**
```ts
compute(() => user.value.first + user.value.last)
// Reacts to: user.first change, user.last change
// Ignores:   user.age change
```

---

#### `query(asyncGetter)` — Async derived value
```ts
const user = query(() => fetchUser(Fast.url.params.id))

user.data     // T | null
user.error    // Error | null
user.loading  // boolean
user.state    // 'idle' | 'loading' | 'success' | 'error'
user.refetch()         // manual trigger
user.mutate(newData)   // optimistic update with auto-revert on error
```
- Auto-tracks reactive dependencies — re-fetches when deps change
- Discriminated union types — `state === 'success'` narrows `data` to `T` (never null)
- Stale-while-revalidate — previous data remains visible during re-fetch
- AbortController cancellation — in-flight requests cancelled when deps change
- SSR: awaited synchronously, result inlined into HTML — no client re-fetch

---

#### `form(config)` — Reactive form state
```ts
const login = form({
  validateOn: 'blur+change',  // global default
  fields: {
    email:    { value: '', validate: (v) => isEmail(v) ? null : 'Invalid' },
    password: { value: '', validate: (v) => v.length >= 8 ? null : 'Too short', validateOn: 'change' }
  },
  onSubmit: async (values) => await api.login(values)
})

login.email.value      // reactive field value
login.email.error      // reactive validation error
login.email.touched    // boolean
login.email.dirty      // boolean
login.valid            // computed — true when all fields pass
login.submitting       // true during onSubmit
login.submit()
login.reset()
```

**Two-way binding:**
```tsx
<input bind={login.email} />  // compiler handles value + onValueChange
```

**Nested + array fields:**
```ts
form({
  fields: {
    address: {
      city: { value: '' },
      zip:  { value: '' }
    },
    tags: {
      type:    'array',
      initial: [{ label: '' }],
      fields:  { label: { value: '' } }
    }
  }
})

// Access
form.address.city.value
form.tags.items[0].label.value
form.tags.add({ label: '' })
form.tags.remove(0)
form.tags.move(0, 1)
```

**Validation modes:** `'blur'` | `'change'` | `'submit'` | `'blur+change'` (default)

---

## 6. JSX Compiler

Fast uses a custom TSX compiler configured via `jsxImportSource: 'fast'`.

**Component execution model:**
- Component functions run **once** — not on every state change
- The compiler detects signal reads inside JSX expressions
- Dynamic expressions are wrapped in `compute()` automatically
- Direct conditionals (`{condition && <El/>}`) are wrapped in `compute()` scoped to the nearest parent HTML element

**Example transform:**
```tsx
// Developer writes:
function Counter() {
  const count = state(0)
  return <div>{count.value}</div>
}

// Compiler produces (conceptually):
function Counter() {
  const count = state(0)
  return h('div', null, compute(() => count.value))
}
```

---

## 7. Special Components

Components known to the compiler that enable fine-grained reactive rendering.

| Component | Purpose |
|---|---|
| `<Show when={} fallback={}>` | Conditional rendering — mounts/unmounts on reactive condition |
| `<For each={} key={}>` | List rendering — keyed reconciliation, surgical add/remove/reorder |
| `<Switch> / <Match when={}>` | Multi-branch conditional — evaluates in order |
| `<ErrorBoundary fallback={(err) => <El/>}>` | Catches render errors and query() rejections in subtree |
| `<Portal to="">` | Renders children into a different DOM node (modals, tooltips) |
| `<PortalTarget name="">` | Declares a named portal slot |
| `<Outlet>` | Renders matched route component at current nesting depth |
| `<Lazy component={} fallback={}>` | Renders a lazy-loaded component, shows fallback during chunk fetch |
| `<Dynamic fallback={}>` | PPR dynamic hole — static shell wraps it, filled at request time |

### Inserting HTML: `innerHTML` (PRD-163)

`innerHTML` on any HTML element takes only a `TrustedHtml`, never a plain string:
`trustedHtml(html)` when the app produced the HTML, `sanitizeHtml(html, options?)` (built in, no
dependency, the same output on server and client) for anything a visitor wrote. The HTML is in the
server response, hydration adopts it untouched, and a reactive value rewrites it once per change.
Under the default CSP, scripts in inserted HTML never run. See `docs/components/inserting-html.mdx`.

### Markdown content (PRD-164)

A `.md` file is a component: `import Post, { meta, headings } from "./post.md"` compiles the
file at dev and build time (`Bun.markdown`, CommonMark plus GFM) to static Fast JSX, so no parser
ships and nothing is inserted as a string. `meta` is the YAML frontmatter, `headings` lists
`{ depth, text, id }` with GitHub-style slug ids on the heading elements, and
`<Post components={{ a: Link }} />` renders chosen elements with app components. Under `routes/`
a `.md` file is a page at its path, in its layouts, with `meta.title` and `meta.description` as
its title and SEO, static unless a layout or middleware needs the request. Raw HTML in a file
goes through `sanitizeHtml` with ids dropped; edits hot-update in `fast dev`, and a frontmatter
error shows on the dev overlay with file and line. No footnotes, no MDX. See
`docs/components/markdown.mdx`.

---

## 8. Event System

### DOM Events — root-level delegation
```tsx
<button onClick={handler} />     // camelCase
<button onclick={handler} />     // native casing — both supported
```
Single listener per event type at document root. Compiler routes to correct element via `event.target`.

### Lifecycle Events — scheduler-attached, non-bubbling
```tsx
<div onMount={() => {}} />
<div onUnmount={() => {}} />
<div onRender={() => {}} />
<div onBeforeRender={() => false} />  // return false to cancel update
```

### Synthetic Events
| Event | Mechanism |
|---|---|
| `onValueChange` | Fires only when value differs from previous |
| `onDebouncedChange` | Debounced input, configurable delay via modifier |
| `onTrimmedChange` | Fires with whitespace-stripped value |
| `onClickOutside` | Click detected outside element subtree |
| `onLongPress` | Sustained press, configurable duration |
| `onVisible / onHidden` | IntersectionObserver — viewport enter/leave |
| `onResize` | ResizeObserver — element dimension change |
| `onFocusWithin / onBlurWithin` | Focus enters/leaves element subtree |

---

## 9. Router

### `Fast.url` — reactive URL singleton
```ts
Fast.url.href       // full URL — writable, navigation via mutation
Fast.url.pathname   // path only — computed
Fast.url.query      // parsed query object — computed
Fast.url.params     // matched route params — computed
Fast.url.hash       // hash fragment — computed
Fast.url.pending    // true during navigation chunk load
Fast.url.from       // previous route
Fast.url.to         // target route during pending navigation
```

**Navigation:**
```ts
Fast.url.href.value = '/users/2'  // triggers reactive updates everywhere
```

### Route configuration
```ts
// Config-based
{
  path: '/dashboard',
  layout: DashboardLayout,
  render: 'ssr',
  guard: auth.required,
  children: [
    { path: 'users',     page: UsersPage },
    { path: 'users/:id', page: UserDetailPage }
  ]
}
```

### File-based routing (auto-generates config)
```
routes/
  _layout.tsx             →  RootLayout
  index.tsx               →  /
  dashboard/
    _layout.tsx           →  DashboardLayout
    index.tsx             →  /dashboard
    users.tsx             →  /dashboard/users (page, plus GET/POST exports for the API)
    users/
      [id].tsx            →  /dashboard/users/:id (page, plus a socket export for WebSocket)
```

Only `index` adds no URL segment. Any other filename, `page` and `route` included, is a segment; `fast dev` prints a hint for a leftover `page.tsx` or `route.ts`. What a file exports decides what it serves: a default export renders, `GET`/`POST`/... answer, a `socket` export upgrades.

`routes/` is the default; `fast.config.ts` `routesDir` names another directory (`routesDir: "pages"` keeps an older app as it was). A `_`-prefixed file or folder is not a route; a URL starting with `_` is served by `export const path = "/_health"` in a normally named file. Paths starting with `/__` are reserved for Fast's dev tools.

### Links as typed values: `routes` (PRD-161)
```tsx
import { routes } from "@fast/core";

<a href={routes.about}>About</a>                        // "/about"       (routes/about.tsx)
<a href={routes.blogs.index}>Blog</a>                   // "/blogs"       (routes/blogs/index.tsx)
<a href={routes.blogs.slug({ slug })}>Post</a>          // "/blogs/<slug>" (routes/blogs/[slug].tsx), encoded
routes.blogs.slug({ slug }, { query: { ref: "nav" }, hash: "comments" });
```
Keys come from the file path, one camelCase level per file or folder (`contact-me.tsx` is
`routes.contactMe`); groups and `_` files add nothing; a file beside a same-named folder is its
`index`; `export const path` sets the value, not the key. Generated from the same scan as `RouteMap`
into `.fast/routes.d.ts`, so a renamed page is a `tsc` error at every link. Two files with one key
refuse naming both. An app that never imports `routes` ships no map; `routes.typedObject: false`
turns it off. See `docs/routing/linking-with-routes.mdx`.

### Native `<a>` tag — enhanced by compiler
```tsx
<a href="/dashboard" prefetch priority="high" activeClass="active">
  Dashboard
</a>
```
- Compiler intercepts clicks → SPA navigation via `Fast.url`
- `prefetch` — preloads route chunk on hover/focus
- `activeClass`: class added while the link is the current page; Fast also sets `aria-current="page"` (PRD-133)
- `data-*` attributes are always the app's: Fast reserves none

### Layout hierarchy
```
RootLayout     → mounts once, never unmounts
  SubLayout    → mounts per route group
    Page       → mounts per route
```
`<Outlet>` is a reactive compute() on `Fast.url` — only the changed level updates.

### Page titles
```ts
// fast.config.ts
export default defineConfig({ title: "Riffline", titleTemplate: "%s | Riffline" });

// routes/account/_layout.tsx
export const titleTemplate = "%s - Account";   // wraps the titles of pages beneath it
export const title = "Overview";               // default for pages that export none

// routes/account/orders/[id].tsx
export const title = (params, { data }: TitleContext<typeof loader>) => `Order ${data.order.number}`;
```
One resolver, `resolveTitle()` in `@fast/core`, answers for the served HTML (dev, `fast start`, the static build), the server-navigation partial and client navigation. Precedence: page `title`, nearest layout `title`, config `title`, then "Fast App". Layout templates wrap inner to outer, then the config template; the config fallback is never templated, and `titleTemplate: false` turns templating off. Hydration keeps the title the server wrote; every client navigation sets it, so a tab never keeps the last page's title.

### Route guards
```ts
guard: auth.required          // built-in
guard: auth.role('admin')     // role-based
guard: async ({ cookies }) => {
  if (!isAuthorized(cookies)) return redirect('/login')
}
```

---

## 10. Rendering Modes

| Mode | Trigger | Delivery | Use case |
|---|---|---|---|
| `static` | Build time | CDN | Marketing, blog, docs |
| `isr` | Build + revalidate interval | CDN + background regen | Product pages, content that updates periodically |
| `ppr` | Build (shell) + request (holes) | CDN shell + edge fill | Product pages with personalization |
| `ssr` | Every request | Edge/server | Dashboards, auth-gated pages |

### Static by default
A page that declares no `renderMode` is resolved by `fast build` and `fast dev` (PRD-160):
`static` when it provably needs nothing from the request, `ssr` otherwise. Auto never chooses
ISR or PPR; those trade freshness for speed and are declared. "Never wrong beats sometimes
useful", so a page is static only when all of these hold:
- No guard, and route params only with a `params()` export (each listed path resolves alone)
- The page, its layouts, the middleware above it and every app module they import (through
  tsconfig paths and aliases, no depth cap) load no data: no `loader`, `query()`, `rpc()`,
  `fetch`, `Fast.server`, `.server` import or `createDb` read, and no database, cache or
  network client import (`bun:sqlite`, `pg`, `ioredis`, `@fast/session`, ...)
- Every middleware above it is pure (`cors()`, `compose()` of pure ones, or
  `export const pure = true`); middleware is never run to find out
- Importing those modules and one tracked render of the layouts and the page read nothing from
  the request: no header, cookie, session, `Fast.server` field, query string, `request.url`,
  route param or `preference()`

Pages that load data stay `ssr` until the data cache can prove their data fresh. `Date.now()`,
`new Date()`, `Math.random()` and `crypto.randomUUID()` in a static render are frozen at build,
with a warning naming each call's `file:line`.

`fast build` prints a route table (route, mode, `declared` or `auto` with the reason and
`file:line`) and pre-renders the static pages; `fast start` serves them as files. In dev the
resolved mode is in `X-Fast-Render-Mode`, `X-Fast-Render-Mode-Source`, the mini studio and
Studio's Speed report. A declared `renderMode` always wins; `render: { default: "ssr" }` in
`fast.config.ts` turns auto off for the whole app.

### PPR — `<Dynamic>` boundary
```tsx
function ProductPage() {
  return (
    <div>
      <ProductDetails />      {/* pre-rendered at build */}
      <Dynamic fallback={<Skeleton />}>
        <PersonalizedPrice /> {/* filled at request time */}
      </Dynamic>
      <Dynamic client>
        <HeavyChart />        {/* client-only, never SSR'd */}
      </Dynamic>
    </div>
  )
}
```

---

## 11. API Routes

### Dual-response GET
The same URL serves both HTML and JSON based on request headers:

| Request type | Detection | Response |
|---|---|---|
| `html` | `Accept: text/html` | Full SSR HTML |
| `nav` | fetched at `/__fast/nav/<path>` (the server reads it as `X-Fast-Nav: 1`) | JSON partial (layout stays mounted) |
| `api` | `Accept: application/json` | Raw JSON from route handler |

### File structure
```
routes/
  users.tsx  →  GET /users → HTML (default export), JSON (GET export), POST /users → create (POST export)
```

### Route handler
```ts
// routes/users.tsx
const User = z.object({ id: z.number(), name: z.string() })

// No input read: no schema needed. The response schema sends only id and name.
export const GET = route({ response: z.array(User) }, () => db.select().from(users))

export const POST = route(
  { body: z.object({ name: z.string().trim().min(1).max(80) }), response: User },
  ({ body }) => db.insert(users).values(body).returning().get(),
)
```

`route({ params, query, headers, body, response }, handler)` checks each part against any Standard Schema (Zod 4, Valibot, ArkType) before the handler runs, and hands it the typed output. Bad input is a 422 `application/problem+json` with `issues`; an unreadable body a 400. A plain `export function GET` still works for a handler that reads no input.

### Server functions
```ts
// server/riffs.server.ts
export const createRiff = rpc(z.tuple([Draft]), async (draft) => insertRiff(draft))
export const getMe = rpc(async () => currentUserRow(), { response: PublicUser })
```

`rpc(argsSchema, fn)` checks the argument tuple on every call, browser or server; a failed call rejects in the browser with a `ValidationError` (`isValidationError(e)`, `e.issues`). `{ response }` sends the return value as the schema's output, so a `passwordHash` in the row never leaves the server.

### Validation by default
`validation: "required"` (the default) fails `fast build`, and shows an overlay in `fast dev`, for any route handler or `rpc()` that takes input without a schema. `"optional"` requires none; `false` ignores schemas. A JSON body guard runs before every schema: prototype keys are refused, and nesting depth, keys per object and string length are limited under `security.json`.

### Server adapters
```ts
import { fast } from 'fast/elysia'   // preferred (Bun-native)
import { fast } from 'fast/hono'
import { fast } from 'fast/express'
```

---

## 12. Server State

### Cookies
```ts
export async function GET({ cookies }) {
  cookies.get('theme')
  cookies.set('theme', 'dark', { httpOnly: true, maxAge: 86400 * 30 })
  cookies.delete('theme')
}
```

### Session
```ts
// session.config.ts
export const session = createSession({
  adapter: 'cookie',   // or 'database' | 'redis'
  secret:  Bun.env.SESSION_SECRET,
  maxAge:  60 * 60 * 24 * 7
})

// route handler
const { userId } = await session.get(cookies)
await session.set(cookies, { userId, role })
await session.destroy(cookies)
```

### `Fast.server` — SSR context
```ts
// Available during SSR only, null on client
Fast.server?.cookies
Fast.server?.headers
Fast.server?.session
Fast.server?.user
```

### Custom request state — Elysia derive
```ts
app.derive(async ({ cookies }) => ({
  user:   await auth.getUser(cookies),
  locale: detectLocale(cookies)
}))
// Available in all route handlers: { user, locale }
```

---

## 13. Database

### Setup
```ts
// db/index.ts
import { join } from 'node:path'
import { column, createDb, table } from '@fast/core/server'

const users = table('users', {
  id:        column.uuid().primaryKey(),
  email:     column.text().unique().notNull(),
  role:      column.enum(['reader', 'admin']).notNull().default('reader'),
  createdAt: column.timestamp().notNull().defaultNow()
})

const posts = table('posts', {
  id:        column.integer().primaryKey().autoIncrement(),
  authorId:  column.uuid().notNull().references(users.id, { onDelete: 'cascade' }),
  title:     column.text().notNull(),
  meta:      column.json<{ tags: string[] }>(),
  published: column.boolean().notNull().default(false),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow()
})

export default createDb({ url: join(import.meta.dir, 'app.db'), schema: { users, posts } })
```

`createDb` wraps a `bun:sqlite` `Database` (`db._db`) and keeps the schema beside
it for the CLI and the Studio database panel. Beyond SQLite's four storage types
the schema knows `uuid`, `boolean`, `timestamp`, `json<T>` and `enum`, each stored
in a plain SQLite type with a `CHECK` where one applies, plus foreign keys
(`.references()`), expression defaults (`.default(sql\`...\`)`) and checks.
`createDb` turns SQLite's foreign key enforcement on.

### Typed table API
```ts
import db from '../db'

const post = db.posts.insert({ authorId, title: 'Hello' })   // id, published, updatedAt filled in
const drafts = db.posts.find({ authorId, published: false }, { orderBy: { updatedAt: 'desc' }, limit: 20 })
db.posts.update({ id: post.id }, { published: true })        // updatedAt set to now
const n = db.users.count({ role: 'admin' })
const rows = db.sql`SELECT count(*) AS n FROM posts WHERE title LIKE ${'%fast%'}`   // bound
```

`db.<table>` exists for every table in the schema: `insert`, `insertMany`, `find`,
`findOne`, `update`, `updateAll`, `delete`, `deleteAll` and `count`, with object
`where` clauses (equality, arrays as `IN`, `null` as `IS NULL`). It is synchronous,
like `bun:sqlite`, so it runs inside `db._db.transaction()`. Values map both ways
(booleans, JSON, ISO timestamps, enums checked); constraint failures throw a
`DbError` naming the table and column. `RowOf`, `InsertOf` and `UpdateOf` are
inferred from the schema with no codegen. Joins and aggregates are SQL, through
`db.sql` (bound parameters) or `db._db`.

### Bring your own ORM
Fast ships no ORM. An app that wants Drizzle, Kysely or Prisma installs it and
points it at the same database (`drizzle(db._db)`). Postgres and other databases
use `Bun.sql` or any driver; a first-party Postgres option for `createDb` may
come later as its own PRD.

### CLI
```bash
bun fast db:new <name> # create the next db/migrations/NNNN_<name>.sql and .down.sql pair
bun fast db:push       # dev: apply db/index.ts, creating missing tables and columns
bun fast db:migrate    # run pending db/migrations/*.sql, and nothing else
bun fast db:rollback   # revert last migration with its .down.sql
bun fast db:seed       # run db/seed.ts
```

`db:migrate` runs only the SQL files; a table or column added to `db/index.ts`
reaches the database through `db:push` or a migration, and `db:migrate` says when
the schema has something the database lacks. `db:push` refuses what SQLite cannot
do in place (a foreign key on an existing table, an expression default on a new
column of one) and points to a migration instead of rebuilding the table.

The Studio database panel (`/__studio`) is the database UI.

---

## 14. Authentication

### Setup
```ts
// auth.config.ts
export const auth = createAuth({
  providers: [
    email({ verification: true, passwordReset: true }),
    google({ clientId: Bun.env.GOOGLE_CLIENT_ID, clientSecret: Bun.env.GOOGLE_CLIENT_SECRET }),
    github({ clientId: Bun.env.GITHUB_CLIENT_ID, clientSecret: Bun.env.GITHUB_CLIENT_SECRET }),
    magicLink(),
    otp({ via: 'email' })
  ],
  session: { adapter: 'cookie', maxAge: 60 * 60 * 24 * 7 },
  user: {
    fields: {
      role: text().default('user'),
      plan: text().default('free')
    }
  }
})
```

### Auto-generated routes
```
POST  /auth/sign-up/email
POST  /auth/sign-in/email
POST  /auth/sign-out
GET   /auth/session
GET   /auth/callback/:provider
POST  /auth/magic-link/send
POST  /auth/otp/send
POST  /auth/otp/verify
POST  /auth/password/reset
POST  /auth/password/reset/confirm
```

### Reactive auth state
```ts
auth.user       // store() — current user or null
auth.session    // store() — current session or null
auth.signedIn   // compute() — boolean
auth.loading    // state() — true during initial check
```

### Route guards
```ts
auth.required         // must be signed in
auth.guest            // must be signed out
auth.role('admin')    // must have role
auth.plan('pro')      // must have plan
```

### Built-in UI components
```tsx
<SignIn providers={['google', 'github', 'email']} redirectTo="/dashboard" />
<SignUp providers={['google', 'email']} redirectTo="/onboarding" />
<OAuthButtons providers={['google', 'github']} />
<UserMenu>
  <UserAvatar /><UserName /><SignOutButton />
</UserMenu>
<MagicLinkForm />
<OTPForm />
```

---

## 15. Real-time

### `live()` — Server-Sent Events (server → client)
```ts
// Client
const feed = live('/api/feed', {
  reconnect: { maxAttempts: 10, backoff: 'exponential', maxDelay: 30_000, jitter: true }
})
feed.data      // reactive, updates on SSE event
feed.state     // 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
feed.on('update', (data) => {})
feed.close()
feed.reconnect()

// Server (a GET export)
export async function GET({ sse }) {
  return sse(async (emit, { lastEventId }) => {
    if (lastEventId) {
      const missed = await db.getEventsSince(lastEventId)
      missed.forEach(e => emit('update', e.data, { id: e.id }))
    }
    const unsub = db.subscribe('feed', (change) => emit('update', change, { id: change.id }))
    return unsub
  })
}
```

**Reliability:** Last-Event-ID replay, 25s heartbeat, exponential backoff, HTTP/2 multiplexing.

---

### `channel()` — WebSocket (bidirectional)
```ts
// Client
type ChatEvents = {
  message:  { text: string; userId: string }
  typing:   { userId: string }
  presence: { users: string[] }
}
const ws = channel<ChatEvents>('/chat/room-1', {
  queue: { enabled: true, maxSize: 100, strategy: 'drop-old' }
})
ws.send('message', { text: 'Hello', userId: '1' })
ws.on('message', (msg) => messages.push(msg))
ws.on('presence', (data) => onlineUsers.set(data.users))

// Server (a socket export in routes/chat/[roomId].tsx)
export const socket = defineSocket({
  open(ws) {
    ws.join(ws.params.roomId)
    ws.broadcast(ws.params.roomId, { type: 'presence', users: getOnlineUsers() })
  },
  message(ws, event) {
    ws.broadcast(ws.params.roomId, event)
  },
  close(ws) {
    ws.leave(ws.params.roomId)
  }
})
```

**Reliability:** Message queue during disconnect, ping/pong heartbeat, exponential backoff reconnect.

### Decision guide
```
Server pushes only       →  live()    (SSE)
Bidirectional low-freq   →  live() + fetch POST
Bidirectional high-freq  →  channel() (WebSocket)
```

---

## 16. Flows

A multi-step activity a person thinks of as one thing (sign in, check out, verify a seller) is one `flow()`: states, the events each state accepts, timers and named effects. Runs live in the app's database (or `.fast/flows.db`), so they survive restarts, deploys and retries. Full reference: `docs/server/flows.mdx`.

```ts
// flows/onboarding.flow.ts
export const onboarding = flow("onboarding", {
  data: z.object({ userId: z.string() }),
  per: "user",
  userKey: "userId",
  effects: {
    welcome: ({ userId }: { userId: string }, { key }) => mail.welcome(userId, { idempotencyKey: key }),
    nudge: ({ userId }: { userId: string }) => mail.nudge(userId),
  },
  initial: "welcome",
  on: { finished: "done" },
  states: {
    welcome: { enter: ({ data, effect }) => effect("welcome", data), after: { "1h": "nudge" } },
    nudge: { enter: ({ data, effect }) => effect("nudge", data) },
    done: { final: true },
  },
});

await onboarding.start({ userId });                   // idempotent per user
await onboarding.send({ user: userId }, "finished");  // leaving the state cancels the nudge
```

| Guarantee | How |
|---|---|
| An event applies once | Event ids; a retry gets the first result back, marked `duplicate: true` |
| A step is atomic | State, data, event, timers, effects and `db.write()` commit in one SQLite transaction |
| Effects run at least once | Queued with the step, run after commit with a stable `key`, retried 1 s doubling to 1 h for 24 h |
| Timers fire after downtime | Timer rows; the runner in `fast dev` / `fast start` fires overdue ones on start |
| Old runs keep their code | Each run is pinned to its bundled version; `fast flows upgrade` moves runs on purpose |
| Privacy | `password`, `code`, `otp`, `token` and `secret` fields masked in history; `retain` (30 days) after a run ends; `erase()` |

Server API: `start`, `send`, `get`, `list`, `erase`, addressed by the per key or `{ id: "run_..." }`. Tests use `testFlow(flow)` from `@fast/core/testing`: the real engine on an in-memory store with a fake clock and recorded effects. Opt-in: no flow files means no tables, no runner and no engine import; `flows: false` turns them off. SQLite only; no parallel states. The page side (`use()`, cookies, forms, live updates) is PRD-150; Studio and more `fast flows` commands are PRD-151.

---

## 17. Fast Studio

Built into the framework. Starts automatically on port 3001 in dev. Tree-shaken from production builds.

```bash
bun fast dev
# App:    http://localhost:3000
# Studio: http://localhost:3001
```

### Panels

| Panel | Features |
|---|---|
| **Route Explorer** | All routes, render mode, HTTP methods, guard status, active SSE/WS counts |
| **API Playground** | Request builder, send as html/nav/api type, response viewer, curl/fetch snippet |
| **Reactivity Graph** | Live signal dependency tree, highlight dependents, circular dep detection |
| **Real-time Monitor** | Live SSE/WS event stream, pause/replay, manual emit for testing |
| **Component Inspector** | Component tree, props, signal subscriptions, re-render count, PPR boundaries |
| **Form Inspector** | Active form() instances, live field state, validation rules, submit history |
| **Session & Auth Inspector** | Active sessions, force expire, auth event log |
| **Database Viewer** | Table browser and row editor, migration history, query runner, seed runner, ER diagram |
| **Server Logs** | Structured request log, SSR errors, hydration mismatch warnings |
| **Build Analyzer** | Bundle sizes, static/dynamic distribution, PPR boundary visualization |

### The mini studio and the Live view (PRD-85)

Every page `fast dev` serves with Studio on carries the **mini studio**, which replaces the old
"Studio" launcher pill: an overlay in a shadow root with the route, render mode and server time,
what the last click did (patches, time, the rpc, SQL and signal chain), hot updates, server error
and hydration mismatch cards, X-ray inspect with `file:line`, and the page's Speed. ⌥F hides it per
browser, ⌥X toggles X-ray, `studio: { mini: false }` drops it and keeps Studio. Open in editor runs
`$FAST_EDITOR`, else `$EDITOR`. Dev pages map nodes to source through compiler tags
(`data-fast-src`, `data-fast-c`) and report actions over a two-way bridge socket.

`fast studio` shows the same app live in its App area: a live tree of component instances, X-ray
and Boundaries over the framed app, an Inspecting panel and the last 10 seconds of events. The
mini studio is not injected there. A build has none of it: no tags, no bridge, no overlay, no
`/__studio`. With Studio on and X-ray off a click costs at most 1 ms more than with
`studio: false`. See `docs/studio/overview.mdx`.

---

### Fast Studio as the development environment (PRD-154)

Fast is a framework with an AI-native Studio: the framework stays the product, Studio is its edge.
`fast studio` is a separate local process (127.0.0.1, a per-run token) that supervises `fast dev`
and works before the app exists. It runs the user's own Claude Code, with their own login, so
Studio holds no API key and nothing is hosted.

- **Generators first.** Fast's tested generators write the standard parts (config, entities,
  routes, sign-in, sockets, flows, SEO, deploy) as MCP tools Claude calls; Claude writes the
  domain code. Every Studio build runs `check`, `build` and the app's tests itself.
- **Entry.** `bun create fast` asks "Build in Studio or in the terminal?" (`--studio`,
  `--terminal`); the terminal path is unchanged.
- **Onboarding.** One description, a conversation beside a live blueprint, Build it on its own git
  branch, try it as each role, then keep or discard.
- **Project settings.** Add to the description; Claude proposes only what is new and Build it adds
  it on a new branch. Nothing existing is removed; turning a capability off deletes no code.
- **Off switch.** Dev-only and opt-in: an app created in the terminal never starts it, and nothing
  of it reaches a production build.

See `docs/tooling/studio.mdx`.

---

## 18. Project Structure (recommended)

```
fast-app/
  routes/
    _layout.tsx             → RootLayout
    index.tsx               → Home page
    dashboard/
      _layout.tsx           → DashboardLayout
      index.tsx             → Dashboard page
      users.tsx             → Users list, GET/POST /dashboard/users
      users/
        [id].tsx            → User detail, GET/PUT/DELETE /dashboard/users/:id, socket export if needed
  db/
    index.ts                → createDb() config
    schema.ts               → table definitions
    seed.ts                 → seed data
  auth.config.ts            → createAuth() config
  session.config.ts         → createSession() config
  server.ts                 → Elysia app entry point
  fast.config.ts            → defineConfig(): title, lang, folders, server and dev switches
  env.ts                    → defineEnv(): typed environment variables, checked at startup
```

### `fast.config.ts`
```ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  title: "My App",
  titleTemplate: "%s | My App",
  lang: "en",
  publicDir: "public",
});
```
The file and every key are optional. `FastConfig` types every key Fast reads, each with its default in the hover docs; `defineConfig` is an identity function that exists for the type. Loading checks the file against the same key list: an unknown key at any depth stops `fast dev`, `fast start` and `fast build` with the closest known key (`unknown key "publicdir". Did you mean "publicDir"?`), and a wrong type names the key path. Every shell writes `<html lang="en">` and a `width=device-width, initial-scale=1` viewport meta unless `lang` or `viewport` says otherwise; `false` leaves either out. `fast config` prints each resolved key, its value and whether it came from the file or a default; `--json` prints the object. create-fast writes the file above with the app's name, plus a commented `security` example.

### `env.ts`
```ts
import { defineEnv, number, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: { DATABASE_URL: url(), SESSION_SECRET: string(), PORT: number().default(3000) },
  client: { PUBLIC_API_URL: url().optional() },
});
```
Opt-in: without `env.ts` nothing is checked or inlined and `process.env` works as before. With it, app code imports `env` instead of reading `process.env`: values are coerced (`env.PORT` is a `number`), the object is frozen, and the built-in `string()`, `number()`, `boolean()`, `url()` and `oneOf([...])` take `.optional()` and `.default(v)`; any Standard Schema validator (zod, valibot) works too. `fast dev` and `fast start` check every key before any route loads, list each missing or invalid one with what it expected, and exit 1; in dev an edit to `.env` or `env.ts` re-runs the check into the error overlay. Values are never printed. Only `client` keys reach the browser: each starts with `PUBLIC_`, `fast build` validates and inlines them, and a server key read in browser-bound code fails the build and the dev compile with its file, line and key (reads in loaders, handlers, `rpc()` bodies and `_middleware` are server-only). `fast env example` writes `.env.example` (each key, its type, whether it is required, no values); `--check` fails when it is stale. create-fast writes both files. See `docs/tooling/env.mdx`.

### Deploying
```ts
export default defineConfig({ server: { health: "/healthz" } });
```
Opt-in: `server.health` answers `200 {"status":"ok"}` with `Cache-Control: no-store` ahead of middleware, routes, the page cache, compression and Studio, and `503 {"status":"stopping"}` once `fast start` gets SIGTERM or SIGINT, while requests in flight finish (capped at 5 seconds). A route file at the same path stops startup naming both. create-fast asks "Add deployment files (Dockerfile, CI)?" (default yes, `--deploy` / `--no-deploy`): yes writes a multi-stage `Dockerfile` on `oven/bun` pinned to the app's Bun version (frozen-lockfile install and `fast build`, then a slim runtime running `fast start` as a non-root user, with a `HEALTHCHECK` on the route), a `.dockerignore` that keeps `.env*` out of the image, a GitHub Actions workflow (install, lint, build, type-check, test) with read-only permissions and SHA-pinned actions, and sets `server.health`. Environment variables come from `docker run` and are checked by `env.ts` at startup. See `docs/tooling/deploying.mdx`.

### Security headers and CSP
Every app serves a strict Content-Security-Policy and the recommended security headers with no configuration, in `fast dev` and `fast start` alike: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` denying camera, microphone, geolocation and payment, `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy` `same-origin`, and HSTS from `fast start` only. The policy has no `'unsafe-inline'`: Fast owns the HTML, so it seals every inline script and style it emits with a per-response nonce (`ssr`, `client`) or a sha256 hash of the served bytes (`static`, `isr`, `ppr`), and `'strict-dynamic'` trusts what those load. A `<script src>` written in JSX is trusted when it is same-origin or its origin is in `security.csp.scriptSrc`; inline `<script>` and `<style>` in app code and raw HTML stay blocked. The `security` block in `fast.config.ts` only adds sources to the baseline, is typed so `'unsafe-inline'` is an error, and turns things off by name (`csp: false`, `headers: false`, a header set to `false`); `csp.reportOnly` reports without blocking. Violations in `fast dev` appear in the overlay and the terminal. See `docs/server/security-headers.mdx`.

---

## 19. Developer Experience Summary

### One install
```bash
bun create fast my-app
cd my-app
bun fast dev
```

### Consistent mental model

| Need | Primitive |
|---|---|
| Reactive value | `state()` |
| Reactive object | `store()` |
| Derived sync value | `compute()` |
| Derived async value | `query()` |
| Form state | `form()` |
| Global state | module-level `state()` / `store()` |
| Current URL | `Fast.url` |
| Server push | `live()` |
| Bidirectional real-time | `channel()` |

### No framework-specific patterns
- No hooks
- No context providers
- No HOCs
- No render props
- No manual memoization
- No virtual DOM keys (except `<For>`)

---

## 20. V1 Scope

### Included in V1
- Complete reactivity engine (`state`, `store`, `compute`, `query`, `form`)
- JSX compiler with fine-grained transform
- All special components
- Full event system (DOM + lifecycle + synthetic)
- Router with file-based + config routing
- Layout + Outlet system
- SSR pipeline + selective hydration
- All four rendering modes (static, isr, ppr, ssr)
- API routes + dual-response GET
- Database integration (SQLite via `createDb`; other databases through your own driver or ORM)
- Database CLI
- Session management
- Server state (`Fast.server`, cookies, headers)
- Authentication (email, OAuth, magic link, OTP)
- Auth UI components
- SSE (`live()`)
- WebSocket (`channel()`)
- Lazy loading + code splitting
- Portal components
- Error boundaries
- Fast Studio (core + advanced + database panels)
- Security headers and a strict CSP by default (nonces and hashes per render mode)
- Flows: durable multi-step activities with timers, effects, pinned versions and `testFlow` (server engine; the page side follows)

### Deferred to V2
- Transitions + animations (`<Transition>`, `<TransitionGroup>`)
- Suspense boundaries
- i18n built-in
- Official CSS-in-JS integration
- Edge runtime adapters (Cloudflare Workers, Deno Deploy)
- Native mobile (exploratory)

---

## 21. Positioning

| | React + Next.js | SolidJS | Fast |
|---|---|---|---|
| Rendering model | Virtual DOM | Fine-grained | Fine-grained |
| Component execution | Re-runs on state change | Runs once | Runs once |
| Full-stack | Yes (Next.js) | No | Yes |
| Database built-in | No | No | Yes |
| Auth built-in | No | No | Yes |
| Real-time built-in | No | No | Yes |
| Dev studio built-in | No | No | Yes |
| Runtime | Node/Edge | Browser | Bun |
| Manual memoization | Required | Not needed | Not needed |

**Fast's unique proposition:** The only framework where fine-grained reactivity, full-stack capabilities, and a built-in development studio ship together as a single coherent product.
