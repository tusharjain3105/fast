# Fast documentation

Every reference page follows the same five sections:

- **API** the exact signature, and every option
- **Why** the problem it solves and the design decision behind it
- **How to use** the shortest correct usage, then the caveats
- **Compared with** Next.js, Astro, TanStack Start
- **Examples** working code

## Start here

- [Introduction](introduction.mdx)
- [Get started](getting-started/index.mdx): scaffold, run and break a project, with verified commands
- [The reactivity model](concepts/reactivity-model.mdx), which the rest assumes
- [The server/client boundary](concepts/server-client-boundary.mdx)
- [Server and shared state](reactivity/server-and-shared-state.mdx): which state is per request and which one visitor can see of another's

## Reference

| Area | Pages |
|---|---|
| Concepts | [reactivity model](concepts/reactivity-model.mdx), [server/client boundary](concepts/server-client-boundary.mdx) |
| Reactivity | [state](reactivity/state.mdx), [store](reactivity/store.mdx), [compute](reactivity/compute.mdx), [batch](reactivity/batch.mdx), [query](reactivity/query.mdx), [form](reactivity/form.mdx), [server and shared state](reactivity/server-and-shared-state.mdx) |
| Components | [control flow](components/control-flow.mdx), [Lazy, Portal and Dynamic](components/composition.mdx), [ErrorBoundary](components/error-boundary.mdx), [icons](components/icons.mdx), [inserting HTML](components/inserting-html.mdx), [Markdown content](components/markdown.mdx) |
| Events | [events, lifecycle and synthetic events](events/events.mdx) |
| Routing | [introduction](routing/introduction.mdx), [export-based routing](routing/export-based-routing.mdx), [loaders](routing/loaders.mdx), [layouts and outlets](routing/layouts-outlets.mdx), [navigation, guards and prefetching](routing/navigation.mdx), [linking with routes](routing/linking-with-routes.mdx), [search params](routing/search-params.mdx), [the public folder](routing/public-folder.mdx) |
| Rendering | [modes and hydration](rendering/modes-and-hydration.mdx), [static by default](rendering/static-by-default.mdx), [ISR, PPR and static](rendering/isr-ppr-static.mdx), [preferences](rendering/preferences.mdx), [SEO](rendering/seo.mdx), [icons and installability](rendering/icons-and-installability.mdx) |
| Real-time | [channel, live and sse](realtime/realtime.mdx) |
| Server | [API routes, context and cookies](server/context-and-api-routes.mdx), [server functions](server/server-functions.mdx), [validation](server/validation.mdx), [CORS](server/cors.mdx), [security headers and CSP](server/security-headers.mdx), [flows](server/flows.mdx) |
| Security | [security patches and autopatch](security/patches.mdx) |
| Data | [database](data/database.mdx), [auth and session](data/auth-and-session.mdx), [cache](data/cache.mdx) |
| Design notes | [real HMR](design/hmr.mdx) |
| Tooling | [CLI, compiler and Studio](tooling/cli-and-compiler.mdx), [fast.config.ts](tooling/config.mdx), [environment variables](tooling/env.mdx), [deploying](tooling/deploying.mdx), [fast studio and the MCP server](tooling/studio.mdx), [Studio overview](studio/overview.mdx) |

## Comparison

Each reference page carries its own comparison table. These three are the standalone versions:

- [Fast compared with Next.js](compare/nextjs.mdx)
- [Fast compared with Astro](compare/astro.mdx)
- [Fast compared with TanStack Start](compare/tanstack-start.mdx)

## Deliberate constraints

Not gaps. These are decisions, and they are not going to change:

- **Bun only.** `Bun.serve`, `Bun.build` and Bun's SQLite and Redis clients are
  load-bearing. Abstracting them costs the speed the framework is named for.
- **A layout edit reloads the page.** Swapping a layout means rebuilding the
  `children` prop that carries the whole page beneath it, and getting that wrong
  empties the screen. So does an edit that changes the number or order of
  `state()` calls, which is the signature guard refusing rather than putting the
  old value in the wrong signal. A component or page edit otherwise hot-swaps in
  place with signal values preserved, with one limit that is a gap rather than a
  decision and is listed below. See [design/hmr](design/hmr.mdx).

## Known gaps

Recorded here rather than left for you to discover. Each line is closed by a PRD
in [the roadmap](../prds/ROADMAP-gap-closure.md), and a PRD is not done until it
has deleted its own line from here:

- Routes, path params and search params are untyped strings.
- No streaming SSR. A page renders in full before any of it is sent.
- ISR invalidation is TTL-only.
- `fast start` does not check that the build is current.
- `@fast/*` are unpublished, so a project only installs inside this monorepo.
- Roughly fourteen underscore-prefixed internals are exported from the `@fast/core` barrel and are public API in practice.
- No benchmark harness, which is why the comparison material comes with no numbers.
- A component that has only ever been hydrated reloads when edited, rather than hot-swapping. `h()` skips registration while hydrating, so the registry has nothing to swap until that component has rendered client-side at least once. Pages are exempt: they register at the outlet anchors instead. Closing it needs SSR to emit component boundary markers, which positional hydration currently prevents, so it is PRD-58 behind PRD-51.
