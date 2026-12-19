---
title: "Fast documentation"
---

# Fast documentation

Every reference page follows the same five sections:

- **API** the exact signature, and every option
- **Why** the problem it solves and the design decision behind it
- **How to use** the shortest correct usage, then the caveats
- **Compared with** Next.js, Astro, TanStack Start
- **Examples** working code

## Start here

- [Introduction](/docs/introduction)
- [Get started](/docs/getting-started): scaffold, run and break a project, with verified commands
- [The reactivity model](/docs/concepts/reactivity-model), which the rest assumes
- [The server/client boundary](/docs/concepts/server-client-boundary)
- [Server and shared state](/docs/reactivity/server-and-shared-state): which state is per request and which one visitor can see of another's

## Reference

| Area         | Pages                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Concepts     | [reactivity model](/docs/concepts/reactivity-model), [server/client boundary](/docs/concepts/server-client-boundary)                                                                                                                                                                                                                                                                                                     |
| Reactivity   | [state](/docs/reactivity/state), [store](/docs/reactivity/store), [compute](/docs/reactivity/compute), [batch](/docs/reactivity/batch), [query](/docs/reactivity/query), [form](/docs/reactivity/form), [server and shared state](/docs/reactivity/server-and-shared-state)                                                                                                                                              |
| Components   | [control flow](/docs/components/control-flow), [Lazy, Portal and Dynamic](/docs/components/composition), [ErrorBoundary](/docs/components/error-boundary), [icons](/docs/components/icons), [inserting HTML](/docs/components/inserting-html), [Markdown content](/docs/components/markdown)                                                                                                                             |
| Events       | [events, lifecycle and synthetic events](/docs/events/events)                                                                                                                                                                                                                                                                                                                                                            |
| Routing      | [introduction](/docs/routing/introduction), [export-based routing](/docs/routing/export-based-routing), [loaders](/docs/routing/loaders), [layouts and outlets](/docs/routing/layouts-outlets), [navigation, guards and prefetching](/docs/routing/navigation), [linking with routes](/docs/routing/linking-with-routes), [search params](/docs/routing/search-params), [the public folder](/docs/routing/public-folder) |
| Rendering    | [modes and hydration](/docs/rendering/modes-and-hydration), [static by default](/docs/rendering/static-by-default), [ISR, PPR and static](/docs/rendering/isr-ppr-static), [preferences](/docs/rendering/preferences), [SEO](/docs/rendering/seo), [icons and installability](/docs/rendering/icons-and-installability)                                                                                                  |
| Real-time    | [channel, live and sse](/docs/realtime/realtime)                                                                                                                                                                                                                                                                                                                                                                         |
| Server       | [API routes, context and cookies](/docs/server/context-and-api-routes), [server functions](/docs/server/server-functions), [validation](/docs/server/validation), [CORS](/docs/server/cors), [security headers and CSP](/docs/server/security-headers), [flows](/docs/server/flows)                                                                                                                                      |
| Security     | [security patches and autopatch](/docs/security/patches)                                                                                                                                                                                                                                                                                                                                                                 |
| Data         | [database](/docs/data/database), [auth and session](/docs/data/auth-and-session), [cache](/docs/data/cache)                                                                                                                                                                                                                                                                                                              |
| Design notes | [real HMR](/docs/design/hmr)                                                                                                                                                                                                                                                                                                                                                                                             |
| Tooling      | [CLI, compiler and Studio](/docs/tooling/cli-and-compiler), [fast.config.ts](/docs/tooling/config), [environment variables](/docs/tooling/env), [deploying](/docs/tooling/deploying), [fast studio and the MCP server](/docs/tooling/studio), [Studio overview](/docs/studio/overview)                                                                                                                                   |

## Comparison

Each reference page carries its own comparison table. These three are the standalone versions:

- [Fast compared with Next.js](/docs/compare/nextjs)
- [Fast compared with Astro](/docs/compare/astro)
- [Fast compared with TanStack Start](/docs/compare/tanstack-start)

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
  decision and is listed below. See [design/hmr](/docs/design/hmr).

## Known gaps

Recorded here rather than left for you to discover. Each line is closed by a PRD
in [the roadmap](https://github.com/tusharjain3105/fast/blob/main/prds/ROADMAP-gap-closure.md), and a PRD is not done until it
has deleted its own line from here:

- Routes, path params and search params are untyped strings.
- No streaming SSR. A page renders in full before any of it is sent.
- ISR invalidation is TTL-only.
- `fast start` does not check that the build is current.
- `@fast/*` are unpublished, so a project only installs inside this monorepo.
- Roughly fourteen underscore-prefixed internals are exported from the `@fast/core` barrel and are public API in practice.
- No benchmark harness, which is why the comparison material comes with no numbers.
- A component that has only ever been hydrated reloads when edited, rather than hot-swapping. `h()` skips registration while hydrating, so the registry has nothing to swap until that component has rendered client-side at least once. Pages are exempt: they register at the outlet anchors instead. Closing it needs SSR to emit component boundary markers, which positional hydration currently prevents, so it is PRD-58 behind PRD-51.
