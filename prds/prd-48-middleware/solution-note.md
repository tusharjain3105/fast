# Solution note: PRD-48 middleware

## What shipped

`_middleware.ts` beside routes. One default-exported function per file,
composed by directory depth with the root outermost, covering pages, `route.ts`
verb handlers, pre-rendered pages, the 404 under a prefix, and `rpc()` calls.

```ts
// pages/admin/_middleware.ts
import { type Middleware, redirectResponse } from "@fast/core/server";

const middleware: Middleware = async (ctx, next) => {
  if (ctx.session === null) return redirectResponse("/login");
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;
```

| Module | Does |
|---|---|
| `middleware/scan.ts` | Finds every `_middleware.ts`, loads it, refuses what cannot be used |
| `middleware/resolve.ts` | Pathname to chain, covered prefixes, `isCoveredPath` for the client |
| `middleware/run.ts` | The onion and the `next()` contract |
| `middleware/redirect.ts` | `redirectResponse`, redirect-by-shape, the nav rewrite |
| `middleware/dispatch.ts` | The wrapper the server puts around an app response |
| `middleware/rpc-chain.ts` | Which directory an rpc function was written in |
| `middleware/prefixes.ts` | The covered prefixes the server ships to the client |
| `@fast/auth` guards | `requireAuth`, `requireGuest`, `requireRole`, `requirePlan` as middleware |

## Decisions

**Each app branch is wrapped where it answers, not the whole tail in one thunk.**
The plan moved everything from the `pages/api.ts` hook down into one thunk. The
asset branches sit in that tail, between `route.ts` and the page render: dev
module serving (`/@fast/core`, `/@npm`, `/pages/*`, project files, CSS) and the
production client bundle. Inside the chain, a root `requireAuth` refuses the
modules the login page hydrates from. The plan's own fallback applies: the
chain wraps the `route.ts` answer (handler, 405, OPTIONS), the pre-rendered page,
the SSR page and the final 404, and nothing else. Order of the fetch is
unchanged.

**The deprecated `pages/api.ts` hook runs ahead of the chain**, as it always ran
ahead of everything. Putting it inside would have meant choosing its behaviour
for asset requests, for a hook this PRD deprecates. It now warns once, naming
`_middleware.ts`.

**A built server reads middleware from the manifest.** The plan scanned `pages/`
in both modes. `fast build --compile` produces a binary with no source tree, and
there a filesystem scan finds nothing and serves every protected path
unguarded. `manifest.ts` now carries `middleware` entries with static imports,
beside routes and sockets, and both paths go through one loader that refuses
the same things in the same words. A manifest without the field (an older
build) falls back to the scan.

**Fail closed, per mode.** `fast start` exits 1 on a middleware that will not
load. `fast dev` keeps running, answers every app path and every rpc call with
the error page until the file is fixed, and leaves Studio, HMR and assets up so
the fix can be seen. A rescan runs on every non-CSS change under `pages/`.

**The page render inherits the request scope.** `renderToString` used to build
a fresh context with `session: null` and a placeholder request. Inside a chain
it now takes session, user, cookies, headers, locale and request from the
scope it runs in, explicit options still winning. Without it, a root middleware
assigning `ctx.session` was invisible to the page, which is the most useful
thing middleware does.

**rpc chain selection works on project-relative paths.** The registry records
`server/riffs.server.ts`, not an absolute path, so the CLI passes `pages` in the
same form. `pathnameForModule` is plain segment comparison rather than
`node:path`: the server barrel is bundled by client builds against a stubbed
`node:path`, and Riffline's build failed on the first version.

**A covered path is nav-fetched and answered as a partial.** The client forces
nav-fetch in the Outlet (where navigation renders, not in `url.ts` where the
plan put it), and the server's nav branch answers a covered path with a partial
whatever the page's `navigation` export says. Otherwise the forced request got
a full HTML document back.

**A refusal on a covered path loads the page for real.** A 401 or 500 from a
middleware carries no partial. Rendering the page client-side, which is the
existing fallback for opted-in routes, would show the page the middleware just
refused. Covered paths do a full load instead so the browser shows the server's
own answer. Uncovered opted-in routes keep the old fallback.

**`requireAuth(pages?)` and `requireGuest(pages?)` take the paths**, defaulting
to createAuth's own `/login` and `/dashboard`. `createGuards` wraps the same
decision functions and is not deprecated; the PRD deprecates only `route.guard`
and the `pages/api.ts` hook.

**Reserved paths match by segment**, so a user route `/__studious` is not handed
a bypass for sharing letters with `/__studio`.

## Found by running it

**A `.server.ts` module still cannot live under `pages/`.** An rpc in
`pages/admin/actions.server.ts` runs the `pages/admin` chain correctly (checked
against a live server), and the route table then refuses to build, 500ing every
page. PRD-47 raised this as an open question. Until it is answered, directory
selection is correct and unreachable: every real rpc function lives outside
`pages/` and gets the root chain only.

**The production client never saw the prefixes.** The production boot script
client-mounts with `root.innerHTML = ""`, which deletes the state script inside
`#root` before the first navigation reads it. Every covered navigation
rendered client-side, with no request for the middleware to see. The dev suite
could not catch it because dev hydrates. The prefixes are now read when the
Outlet module loads.

**Reading `Fast.server` in page JSX is not hydration-stable.** A page printing
the session renders it on the server and replaces it with the client's `null`
on hydration, full load or nav partial alike. Existing behaviour, unrelated to
middleware, but a demo that prints the session looks like middleware failing.
The playground example shows the session through a route handler instead.

## Verification

- `bun run check` green. `bun run test`: 1942 pass, 0 fail, 15 skip (1876 at the
  start of Task 3).
- Dev and start on the playground, driven by curl: short-circuit, 302 for a
  browser and `{"redirect"}` for `X-Fast-Nav`, ctx shared from root to child to
  page and route handler, 404 under a prefix covered, rpc refused and allowed
  by the root chain with the session reaching the function, unknown rpc id 400
  with no middleware entered, a payload `path` ignored. A deny-all root left
  Studio, HMR, `/@fast/core`, page modules and CSS reachable. A broken
  middleware made dev refuse app paths and recover on fix, and made start exit 1.
- Playwright, dev and start: a covered route is nav-fetched with no reload and
  the partial carries the middleware's session; an anonymous visit follows the
  redirect as a full load; an uncovered route makes no request.

## Open questions

- Should `.server` modules be allowed under `pages/` (PRD-47's open question)?
  Until then, per-directory rpc protection has no way to be used.
- An HMR edit to a `_middleware.ts` is planned as a hot module update, like any
  module. The server rescans, so the next request is right, but a reload would
  be the more honest client signal.
- No reference page for middleware yet. The server docs page carries an example
  and the rules; a page of its own belongs with the docs pass.
