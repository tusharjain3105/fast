# PRD-74 review: routes are files, exports decide what they serve

Branch `feat/export-routes`. Spec: `prd.md`. Plan: `plan.md`. Record: `solution-note.md`.
Every snippet below is taken from, or matches, code and fixtures on the branch.

**Status:** all 5 tasks built and reviewed; final review fixes applied.
- Unit tests: 2248 pass, 0 fail.
- Browser tests:
  - framework: dev 76, `fast build` + `fast start` 18
  - blog template 20, `apps/blog` 24, riffline 56 dev plus 13 production
- `verify:scaffold`: 214/214.
- Decisions waiting on you are at the end.

---

## 1. One file, one URL, exports decide

**Before:** the folder path gave the URL, and the file *name* decided the role.

```
pages/users/[id]/page.tsx    HTML
pages/users/[id]/route.ts    GET / POST handlers
pages/chat/ws.ts             WebSocket
```

**After:** the file path is the URL; its exports decide what it serves.

```tsx
// pages/users/[id].tsx  ->  /users/:id
import { error, type Ctx, type LoaderArgs, type PageProps } from "@fast/core";

export async function loader({ params }: LoaderArgs<"/users/[id]">) {   // page data, per request
  const user = await findUser(params.id);
  if (user === null) throw error(404, "No such user");
  return { user };
}

export default function UserPage({ data }: PageProps<typeof loader>) {  // HTML
  return <h1>{data.user.name}</h1>;
}

export async function GET({ params }: Ctx<"/users/[id]">) {             // JSON for fetch()
  return findUser(params.id);
}

export async function PUT({ params, body }: Ctx<"/users/[id]">) { ... }
```

> **Your comment:** how will prerendering work?
> **Today:** a page with a `loader` refuses static, ISR and PPR (a URL-keyed cache would share one visitor's data). Pages without a loader prerender as before.
> **Decision:** PRD-89, after this merge. `entries()` lists the param sets and the loader runs at build time for each; ISR reruns it on revalidate. Per your note, a loader may also return a `query()`, so the page renders without waiting and `data` is a query (`value`, `loading`, `refetch()`). Its first task is a design for your approval.
>
> ```tsx
> export const renderMode = "static";
> export async function entries() { return (await allUsers()).map((u) => ({ id: u.id })); }
> export function loader({ params }: LoaderArgs) { return query(() => findUser(params.id)); }
> ```

**File name rules:**

| File | URL |
|---|---|
| `pages/index.tsx` | `/` |
| `pages/blog/index.tsx` | `/blog` |
| `pages/blog.tsx` | `/blog` (the same URL as `blog/index.tsx`; having both is a startup error) |
| `pages/users/[id].tsx` | `/users/:id`, `params.id: string` |
| `pages/files/[...rest].tsx` | `/files/*`, `params.rest: string[]` |
| `pages/_layout.tsx`, `pages/_middleware.ts`, `pages/_ui/*` | not routes |
| a file under `pages/` with no `default`, method, `loader` or `socket` export | not a route (a helper) |
| `pages/users/page.tsx` | **`/users/page`**; dev prints a one-time hint to rename it to `index.tsx` |

Routes are found by **reading exports with oxc, without running the file**. In dev only a changed file is re-read. A module is imported only when a request needs it.

---

## 2. `export const path`: override the URL

```tsx
// pages/legacy-profile.tsx  ->  /u/:id   (not /legacy-profile)
export const path = "/u/:id";

export async function loader({ params }: LoaderArgs<"/u/:id">) {   // params.id: string
  return { profile: await findProfile(params.id) };
}
export default function Profile({ data }: PageProps<typeof loader>) { ... }
```

> **Your comment:** support `"/u/[id]"`, which follows our route pattern.
> **Decision:** PRD-88 FR1. `path` takes `[id]` and `[...rest]`, like file names; `:id` and `*rest` are refused with a hint, so there is one syntax.

**Rules, each one a startup error that names the file:**
- The value must be a string literal starting with `/`. `as const` and `satisfies` are fine; a variable is not.
- Segments are plain, `:name`, or a single trailing `*name`.
- Two files resolving to the same URL may split roles (one the page, one `GET`). Two pages, two handlers for one method, or two spellings of the same params (`/u/:id` and `/u/:uid`) fail.
- A `*` that is not the last segment is refused, including from folders. So `pages/docs/[...slug]/edit.tsx` is refused, because it would match every `/docs/...`.

---

## 3. Typed route map

`fast dev` and `fast build` write `.fast/routes.d.ts`. `Ctx<P>`, `LoaderArgs<P>` and the browser `socket(P)` only accept paths in that map:

```ts
export async function GET({ params }: Ctx<"/users/[id]">) {}   // ok: params.id is string
export async function GET({ params }: Ctx<"/user/[id]">) {}    // type error: no such route
export async function GET({ request }: Ctx) {}                 // ok: no path needed
export async function GET() {}                                 // ok: nothing forced
```

Renaming a file updates the map, so a stale `Ctx<"...">` becomes a type error.

> **Your comment:** can we get rid of `Ctx<"...">`; the path should be self-derived.
> **Decision:** yes, generated `./$types` per route (PRD-88 FR2). `Ctx<"/path">` stays only for shared helpers outside a route file.
>
> ```tsx
> // pages/users/[id].tsx
> import type { Ctx, LoaderArgs } from "./$types";
> export async function GET({ params }: Ctx) {}   // params.id: string, from this file's path
> ```

---

## 4. `loader`: per-request page data

```tsx
// pages/loader/[id].tsx  (e2e fixture)
export async function loader({ params, query }: LoaderArgs<"/loader/[id]">) {
  return { id: params.id, tab: query.tab ?? "", when: new Date(Date.UTC(2026, 0, 2)) };
}

export default function LoaderPage({ data }: PageProps<typeof loader>) {
  return <p>{data.when}</p>;   // typed as string: it arrives as JSON
}
```

**What happens:**

| Situation | Behaviour |
|---|---|
| Full page load | The loader runs, the page renders with `data` on the server, and `data` is serialized for hydration |
| Client navigation | A fetch with `X-Fast-Loader: 1` returns JSON `{ data }`; the page remounts with it |
| Two URLs of one loader route (`/items/1` then `/items/2`, or `?tab=x`) | The page remounts; layouts stay |
| Query-only change on a page **without** a loader | No remount; state and input focus are kept |
| Fast clicking with answers arriving out of order | The newest navigation wins; stale answers (including failures and redirects) are dropped |
| Loader returns a `Response` | It is sent as is (redirects and 404s work on both full load and navigation) |
| Loader throws `error(404)` | Full load: a 404 page. Fetch: `{ error }` JSON with status 404 |
| Loader returns a `Date`, `undefined`, or a string containing `</script>` | It round-trips as JSON on both sides; the state script cannot be broken out of |
| Loader returns a `BigInt` | Error naming the route |
| `loader` together with `renderMode` static, isr or ppr | Startup error: "use ssr, or drop the loader" |
| JSON replies (loader and server-nav) | `Cache-Control: no-store`, `Vary: X-Fast-Nav, X-Fast-Loader` |

**Types:** `PageProps<typeof loader>` gives the JSON shape: `Date` becomes `string`, functions and `undefined` properties are dropped, and `undefined` becomes `null`. `data.when.getTime()` is a type error.

**Root cause fixed (from PRD-69):** on the server, `url` and `url.params` are now scoped to each request (AsyncLocalStorage). Before, they were frozen for the life of the process, which made `/articles/:slug` render "Loading" in the server HTML.

```tsx
// apps/starters/blog/pages/articles/[slug]/index.tsx (shape)
export async function loader({ params, request }: LoaderArgs<"/articles/[slug]">) {
  return articleForRequest(params.slug, request);   // session-aware, drafts only for their author
}
export default function Article({ data }: PageProps<typeof loader>) { ... }
```

---

## 5. `socket`: replaces `ws.ts`

```tsx
// pages/chat.tsx  (e2e fixture): GET /chat is the page, an upgrade on /chat is the socket
import { defineSocket, error, socket as openSocket, type StandardSchemaV1 } from "@fast/core";

export const socket = defineSocket({
  receive: incoming,                                   // optional Standard Schema (zod, valibot...)
  upgrade({ url }) {
    if (url.searchParams.get("token") !== "ok") throw error(401, "Sign in to chat");
    return { name: "guest" };                          // becomes ws.data, typed
  },
  open(ws) {
    ws.join("chat");
  },
  message(ws, message) {                               // message: { text: string }
    ws.broadcastAll("chat", { from: ws.data.name, text: message.text });
  },
});

export default function ChatPage() {
  const chat = openSocket("/chat", { query: { token: "ok" } });   // typed from the route map
  // chat.status.value: "connecting" | "open" | "closed"   (reactive)
  // chat.last.value:   last message received              (reactive)
  return <button onClick={() => chat.send({ text: "hello" })}>Send</button>;
}
```

**From any handler, loader or rpc:**

```ts
import { publish } from "@fast/core/server";
publish("chat", { from: "system", text: "Deploy finished" });
```

> **Your comment:** is `"chat"` typed?
> **Today:** no, any string and `unknown` message.
> **Decision:** generated from sockets (PRD-88 FR3). The scan collects `ws.join("chat")` literals and each socket's `send` type into a `TopicMap`; `publish("chta")` is a type error. Run-time names like `room:${id}` stay accepted, untyped.

**Middleware covers sockets too:**

```ts
// pages/guarded/_middleware.ts: refuses /guarded/* unless ?pass=1, sockets included
const middleware: Middleware = async (ctx, next) => {
  if (ctx.url.searchParams.get("pass") !== "1") return new Response("Forbidden", { status: 403 });
  return next();
};
```

**Behaviour rules:**

| Situation | Behaviour |
|---|---|
| `upgrade` throws `error(401)` | The connection is refused with 401 |
| A message fails the `receive` schema | `{ error: "invalid message", issues }` is sent back; `message` never runs |
| `open`, `message`, or loading the socket module throws | Logged; **that connection** closes with 1011 "Internal error"; the server keeps serving |
| Middleware wraps the response (`new Response(res.body, res)`, e.g. for CORS headers) | The upgrade still happens |
| Browser connection drops | It reconnects with backoff |

---

## 6. Context and errors (FR7)

Every handler, loader and socket upgrade gets the same minimal context:

```ts
{ params, query, url, request, locals }   // handlers also get body
```

> **Your comment:** use `getQuery`, `getBody` to make things faster?
> **Today:** every non-GET body is parsed as JSON up front, which also consumes the stream and breaks `request.formData()`.
> **Decision:** parse only if used (PRD-88 FR4). The route scan sees whether a handler reads `body`; unused, it is never parsed; used, it is parsed by Content-Type. `query` becomes a lazy getter. Same API, Elysia's trick.

- `locals` is `{}` for now; PRD-70 fills it from middleware.
- `error(status, message?)` is a throwable `HttpError`. It answers with its status from handlers, loaders and `upgrade`. Unknown throws stay 500.

```ts
export async function GET({ params }: Ctx<"/orders/[id]">) {
  const order = await findOrder(params.id);
  if (order === null) throw error(404, "No such order");   // 404 { error: "No such order" }
  return order;
}
```

---

## 7. Breaking changes (no users yet, so no shims)

| Change | Migration |
|---|---|
| `page.tsx` / `route.ts` no longer map to their folder | Rename to `index.tsx` / `index.ts` (all apps, templates and docs done) |
| `ws.ts` removed | `export const socket = defineSocket({...})` in the route file |
| Catch-all params are `string[]` named after the file (`[...rest]` gives `params.rest`) | Was a joined string always called `slug` |
| `url.params` values can be `string \| string[]` | Four app call sites wrap the value in `String(...)` |
| `matchPattern` removed from `@fast/core` | Use `matchPath(pattern, pathname)` |
| `scanRouteHandlers` moved from `@fast/core/server` to `@fast/core/elysia` | Server-only; it kept the compiler out of the browser |
| Build manifest version 3 | Rebuild; an old build is refused by name |

---

## 8. Decisions waiting on you

**A. One leftover regression from the last fix round** (the process allows one final fix round, so it comes to you):
- **Medium:** pages with `navigation = "server"` no longer refetch their server-rendered part when only the query string changes. Content the server filtered by the query goes stale.
- **Low:** in riffline, the quote button on a thread's own page no longer enters quote mode, because it reads `url.query` once.
- Options:
  - **A1.** I fix both now with tests, then merge. **Chosen and done:** a server-nav or middleware-covered page now refetches on a query-only change (2 unit tests, 1 e2e that fails on the old code). Riffline was removed on `main`, so its fix is moot.
  - **A2.** Merge as is and track both.

**B. `main` has moved, and the merge will conflict:**
- Studio 2 changed the dev server file, `packages/cli/src/index.ts`, which this branch also changes heavily.
- `main` deleted the blog, playground and riffline apps, while this branch edited files inside them.
- Options:
  - **B1.** Merge `main` into this branch, resolve the conflicts, rerun everything, then merge locally. **Chosen and done:** Studio 2 tracing ported into the new request path; `main`'s new fixtures moved to `index` files and a `socket` export.
  - **B2.** Push and open a PR after resolving.
  - **B3.** Keep the branch as is.

---

## 9. Decisions I made on your behalf

| # | Decision | Cost if wrong |
|---|---|---|
| 1 | The segment helper moved to its own file; the scanner re-exports it | one extra line |
| 2 | Left the stray `apps/verify-plain-full/` and `bun.lock` change alone (another session's) | a leftover folder until someone deletes it |
| 3 | `navigation` / `path` are read through `as const` and `satisfies`; anything else is a startup error | stricter errors for odd forms |
| 4-5 | Fixed the Elysia adapter's catch-alls, reversing an earlier "accept the break" call | a few lines in a file PRD-68 deletes |
| 6 | A crashing socket handler closes that connection with 1011 | none |
| 7 | Build manifest bumped to version 3 | one rebuild |
| 8 | The compiler was leaking into the browser bundle: fixed by keeping it out, not by serving it | one more module split |
| 9 | FR7 (`url`, `error()`) folded into task 4 | none |
| 10 | `loader` with static, ISR or PPR caching is refused (a URL-keyed cache would share one visitor's data) | loader pages can't be cached until a later PRD |
| 11 | A loader page whose server-nav request fails does a full page load | none |
| 12 | Deferred: dev and start disagree when a page, a loader and handlers in one file share module variables | a dev-only difference until fixed |
| 13 | Socket upgrades work through middleware that wraps responses | none |

---

## 10. Follow-ups (recorded in `solution-note.md`)

- **Dev vs start module state:** the case in decision 12 needs its own task and a dev e2e.
- **Socket module state re-runs on each dev edit.** Riffline's live bridge subscribes twice in dev.
- **`url` outside page requests** falls back to the last page request's value. This predates PRD-74.
- **Export forms the parser rejects:** `export type * from`, `export default interface`, and template literals without `${}`.
- **`fast build <dir>` from another folder** puts the client bundle in the wrong place.
- **A compiler bug:** injecting `__fastDevName` into a multi-line `@fast/core` import that ends with a trailing comma produces invalid code.
- **About 20 minor items from the task reviews:** see the ledger triage in the final review.

---

## How to try it

```bash
git checkout feat/export-routes
bun install
bun run test                       # unit
bun run test:e2e                   # every browser suite, dev and build+start
cd tests/e2e/fixture-app && bun ../../../packages/cli/src/index.ts dev
#   /loader/1, /loader/1?tab=x, /chat, /http-error/missing, /guarded/live?pass=1
```
