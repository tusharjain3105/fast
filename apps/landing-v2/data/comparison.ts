// The comparison, cell by cell. Every competitor cell was checked against that project's own
// current docs on CHECKED, and links the page it was checked against. A cell that could not be
// confirmed there is "unverified", not guessed. Fast cells link the doc (or PRD) that proves them.
// npm cells cite the registry, which is where a release is.
import type { Competitor, CompetitorId, Group } from "./types";

export const CHECKED = "2026-10-24";

export const COMPETITORS: Competitor[] = [
  { id: "nextjs", name: "Next.js", kind: "React framework", home: "https://nextjs.org/docs" },
  { id: "elysia", name: "Elysia", kind: "Bun server framework", home: "https://elysiajs.com/" },
  {
    id: "tanstackStart",
    name: "TanStack Start",
    kind: "React or Solid framework",
    home: "https://tanstack.com/start/latest",
  },
  { id: "vite", name: "Vite", kind: "Build tool", home: "https://vite.dev/guide/" },
  {
    id: "solidStart",
    name: "SolidStart",
    kind: "Solid framework",
    home: "https://docs.solidjs.com/solid-start",
  },
];

export const GROUPS: Group[] = [
  {
    title: "How the page updates",
    rows: [
      {
        id: "fine-grained",
        label: "A change updates only the DOM nodes that read it",
        fast: {
          value: "yes",
          note: "Components run once; a write reaches the node that reads it",
          href: "docs/concepts/reactivity-model.mdx",
        },
        others: {
          nextjs: {
            value: "no",
            note: "React Client Components use useState and re-render",
            href: "https://nextjs.org/docs/app/getting-started/server-and-client-components",
          },
          elysia: {
            value: "n/a",
            note: "Server framework, no UI layer",
            href: "https://elysiajs.com/",
          },
          tanstackStart: {
            value: "partial",
            note: "Solid variant is fine-grained, React variant re-renders",
            href: "https://tanstack.com/start/latest/docs/framework/solid/overview",
          },
          vite: {
            value: "n/a",
            note: "Build tool, no component model",
            href: "https://vite.dev/guide/",
          },
          solidStart: {
            value: "yes",
            note: "Components run once, signals update only dependents",
            href: "https://docs.solidjs.com/concepts/intro-to-reactivity",
          },
        },
      },
    ],
  },
  {
    title: "Routing and data",
    rows: [
      {
        id: "file-routing",
        label: "File-based routing with nested layouts",
        fast: {
          value: "yes",
          note: "routes folder, _layout files nest",
          href: "docs/routing/layouts-outlets.mdx",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "app folder with nested layout files",
            href: "https://nextjs.org/docs/app/getting-started/layouts-and-pages",
          },
          elysia: {
            value: "via plugin",
            note: "Community Elysia FSR or Autoload plugins",
            href: "https://elysiajs.com/plugins/overview.html",
          },
          tanstackStart: {
            value: "yes",
            note: "Directory routes, route.tsx layouts, pathless layouts",
            href: "https://tanstack.com/router/latest/docs/framework/react/routing/file-based-routing",
          },
          vite: {
            value: "n/a",
            note: "No routing, HTML files are entry points",
            href: "https://vite.dev/guide/features.html",
          },
          solidStart: {
            value: "yes",
            note: "routes folder, same-name file is the layout",
            href: "https://docs.solidjs.com/solid-start/building-your-application/routing",
          },
        },
      },
      {
        id: "loaders",
        label: "Route data loaders",
        fast: {
          value: "yes",
          note: "export async function loader, run on the server per route",
          href: "docs/routing/loaders.mdx",
        },
        others: {
          nextjs: {
            value: "partial",
            note: "Async server components fetch per route, no loader API",
            href: "https://nextjs.org/docs/app/getting-started/fetching-data",
          },
          elysia: { value: "n/a", note: "No route rendering", href: "https://elysiajs.com/" },
          tanstackStart: {
            value: "yes",
            note: "Route loaders run before render, server side under SSR",
            href: "https://tanstack.com/router/latest/docs/framework/react/guide/data-loading",
          },
          vite: {
            value: "n/a",
            note: "No routes or server data layer",
            href: "https://vite.dev/guide/ssr.html",
          },
          solidStart: {
            value: "partial",
            note: "query and createAsync with preload, blocking behavior not stated",
            href: "https://docs.solidjs.com/solid-router/data-fetching/queries",
          },
        },
      },
      {
        id: "typed-search",
        label: "Typed, writable URL search params",
        fast: {
          value: "yes",
          note: "searchParam(): typed by default or parse, writable",
          href: "docs/routing/search-params.mdx",
        },
        others: {
          nextjs: {
            value: "no",
            note: "searchParams is an untyped string record",
            href: "https://nextjs.org/docs/app/getting-started/layouts-and-pages",
          },
          elysia: {
            value: "partial",
            note: "Typed, validated query schema, no client writable state",
            href: "https://elysiajs.com/essential/validation.html",
          },
          tanstackStart: {
            value: "yes",
            note: "validateSearch gives typed, validated, writable search state",
            href: "https://tanstack.com/router/latest/docs/framework/react/guide/search-params",
          },
          vite: { value: "n/a", note: "No routing", href: "https://vite.dev/guide/features.html" },
          solidStart: {
            value: "partial",
            note: "Writable useSearchParams setter, typing not documented",
            href: "https://docs.solidjs.com/solid-router/concepts/search-parameters",
          },
        },
      },
      {
        id: "typed-routes",
        label: "Typed route paths and params",
        fast: {
          value: "no",
          note: "Paths and params are strings today; PRD-88 planned",
          href: "prds/prd-88-route-types/prd.md",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "typedRoutes stable, plus PageProps and LayoutProps helpers",
            href: "https://nextjs.org/docs/app/api-reference/config/next-config-js/typedRoutes",
          },
          elysia: {
            value: "partial",
            note: "Eden Treaty types route calls, no UI links",
            href: "https://elysiajs.com/eden/overview.html",
          },
          tanstackStart: {
            value: "yes",
            note: "Registered router types Link, params and navigate",
            href: "https://tanstack.com/router/latest/docs/framework/react/guide/type-safety",
          },
          vite: { value: "n/a", note: "No routing", href: "https://vite.dev/guide/features.html" },
          solidStart: {
            value: "unverified",
            note: "Docs fetched do not cover typed route paths",
            href: "https://docs.solidjs.com/solid-start/building-your-application/routing",
          },
        },
      },
      {
        id: "server-functions",
        label: "Typed server functions, no endpoint to write",
        fast: {
          value: "yes",
          note: "rpc() in a .server.ts file, types kept, arguments checked by a schema",
          href: "docs/server/server-functions.mdx",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "Server Functions with use server, called from client",
            href: "https://nextjs.org/docs/app/getting-started/mutating-data",
          },
          elysia: {
            value: "partial",
            note: "End-to-end typed client for routes you write",
            href: "https://elysiajs.com/eden/overview.html",
          },
          tanstackStart: {
            value: "yes",
            note: "createServerFn with validator, RPC stubs in client bundle",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/server-functions",
          },
          vite: {
            value: "n/a",
            note: "No server runtime layer",
            href: "https://vite.dev/guide/ssr.html",
          },
          solidStart: {
            value: "yes",
            note: "use server functions, type safety across boundary not stated",
            href: "https://docs.solidjs.com/solid-start/v2/reference/server/use-server",
          },
        },
      },
      {
        id: "forms-no-js",
        label: "Forms that submit without JavaScript",
        fast: {
          value: "soon",
          note: "PRD-49: form() posts a real form",
          href: "prds/prd-49-form-progressive-enhancement/prd.md",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "Server Component forms submit with JS disabled",
            href: "https://nextjs.org/docs/app/getting-started/mutating-data",
          },
          elysia: { value: "n/a", note: "No UI layer", href: "https://elysiajs.com/" },
          tanstackStart: {
            value: "partial",
            note: "Docs mention server function url for forms, no example",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/server-functions",
          },
          vite: { value: "n/a", note: "Build tool", href: "https://vite.dev/guide/" },
          solidStart: {
            value: "unverified",
            note: "Docs show post forms, no explicit no-JS claim",
            href: "https://docs.solidjs.com/solid-start/v2/building-your-application/data-mutation",
          },
        },
      },
    ],
  },
  {
    title: "Rendering",
    rows: [
      {
        id: "render-modes",
        label: "Render mode chosen per route",
        fast: {
          value: "yes",
          note: "renderMode ssr, static, isr or ppr per route; client rendering on navigation; hydrate = false sends no JS",
          href: "docs/rendering/isr-ppr-static.mdx",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "SSR, static, ISR, PPR via Cache Components",
            href: "https://nextjs.org/docs/app/getting-started/caching",
          },
          elysia: { value: "n/a", note: "No rendering modes", href: "https://elysiajs.com/" },
          tanstackStart: {
            value: "partial",
            note: "SSR, per-route ssr false or data-only, SPA, prerender, no ISR or PPR",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr",
          },
          vite: {
            value: "n/a",
            note: "SSR is low-level API for framework authors",
            href: "https://vite.dev/guide/ssr.html",
          },
          solidStart: {
            value: "partial",
            note: "SSR stream or async, ssr false SPA, prerender routes, no ISR",
            href: "https://docs.solidjs.com/solid-start/v1/building-your-application/route-prerendering",
          },
        },
      },
      {
        id: "streaming",
        label: "Streaming SSR",
        fast: {
          value: "no",
          note: "A page renders in full before sending; PRD-102 is a design draft",
          href: "prds/prd-102-async-components/prd.md",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "Suspense streaming works without extra configuration",
            href: "https://nextjs.org/docs/app/guides/streaming",
          },
          elysia: {
            value: "partial",
            note: "Streams responses and SSE via generators, no SSR",
            href: "https://elysiajs.com/essential/handler.html",
          },
          tanstackStart: {
            value: "yes",
            note: "Streaming SSR automatic with defaultStreamHandler",
            href: "https://tanstack.com/router/latest/docs/guide/ssr",
          },
          vite: {
            value: "n/a",
            note: "Low-level SSR only, no streaming layer",
            href: "https://vite.dev/guide/ssr.html",
          },
          solidStart: {
            value: "yes",
            note: "Stream mode is the default render mode",
            href: "https://docs.solidjs.com/solid-start/v2/reference/server/create-handler",
          },
        },
      },
    ],
  },
  {
    title: "Security",
    rows: [
      {
        id: "strict-csp",
        label: "Strict CSP with nonces or hashes, no setup",
        fast: {
          value: "yes",
          note: "Nonce or hash by render mode, no setup; style attributes allowed unless styleAttributes: false",
          href: "docs/server/security-headers.mdx",
        },
        others: {
          nextjs: {
            value: "partial",
            note: "Manual nonce via proxy, forces dynamic rendering; experimental SRI hashes",
            href: "https://nextjs.org/docs/app/guides/content-security-policy",
          },
          elysia: {
            value: "unverified",
            note: "Nonce CSP not documented, community Helmet sets headers",
            href: "https://elysiajs.com/plugins/overview.html",
          },
          tanstackStart: {
            value: "partial",
            note: "Manual: CSP is yours to set in middleware",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/middleware",
          },
          vite: {
            value: "partial",
            note: "html.cspNonce is a placeholder you must replace per request",
            href: "https://vite.dev/config/shared-options.html",
          },
          solidStart: {
            value: "partial",
            note: "Manual: nonce in middleware and createHandler option",
            href: "https://docs.solidjs.com/solid-start/v2/guides/security",
          },
        },
      },
      {
        id: "security-headers",
        label: "Security headers on by default",
        fast: {
          value: "yes",
          note: "Seven headers; HSTS under fast start",
          href: "docs/server/security-headers.mdx",
        },
        others: {
          nextjs: {
            value: "no",
            note: "Headers are set manually via headers config",
            href: "https://nextjs.org/docs/app/api-reference/config/next-config-js/headers",
          },
          elysia: {
            value: "via plugin",
            note: "Community Elysia Helmet plugin",
            href: "https://elysiajs.com/plugins/overview.html",
          },
          tanstackStart: {
            value: "no",
            note: "Only default CSRF middleware, headers via custom middleware",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/middleware",
          },
          vite: {
            value: "n/a",
            note: "Build tool, not a deployed server",
            href: "https://vite.dev/guide/",
          },
          solidStart: {
            value: "no",
            note: "No automatic headers, CSP via middleware",
            href: "https://docs.solidjs.com/solid-start/v2/guides/security",
          },
        },
      },
    ],
  },
  {
    title: "In the box",
    rows: [
      {
        id: "config",
        label: "One typed config; a misspelt key fails",
        fast: {
          value: "yes",
          note: "fast.config.ts; an unknown key stops the command",
          href: "docs/tooling/config.mdx",
        },
        others: {
          nextjs: {
            value: "unverified",
            note: "next.config.ts is typed, unknown key behavior undocumented",
            href: "https://nextjs.org/docs/app/api-reference/config/next-config-js",
          },
          elysia: {
            value: "no",
            note: "No config file, options passed to constructor",
            href: "https://elysiajs.com/patterns/configuration.html",
          },
          tanstackStart: {
            value: "unverified",
            note: "Typed vite.config.ts, unknown key behavior undocumented",
            href: "https://tanstack.com/start/latest/docs/framework/react/build-from-scratch",
          },
          vite: {
            value: "partial",
            note: "Typed via defineConfig, unknown key failure not documented",
            href: "https://vite.dev/config/",
          },
          solidStart: {
            value: "unverified",
            note: "Typed solidStart options, unknown key behavior undocumented",
            href: "https://docs.solidjs.com/solid-start/v2/reference/config/solid-start",
          },
        },
      },
      {
        id: "devtools",
        label: "In-app dev dashboard",
        fast: {
          value: "yes",
          note: "Studio: requests, speed, endpoints, signal graph, database",
          href: "docs/studio/overview.mdx",
        },
        others: {
          nextjs: {
            value: "partial",
            note: "Dev indicator and error overlay, no state or database panel",
            href: "https://nextjs.org/docs/app/api-reference/config/next-config-js/devIndicators",
          },
          elysia: {
            value: "no",
            note: "No devtools plugin listed, only Server Timing",
            href: "https://elysiajs.com/plugins/overview.html",
          },
          tanstackStart: {
            value: "partial",
            note: "Router devtools exist, unified TanStack Devtools is alpha",
            href: "https://tanstack.com/devtools/latest/docs/overview",
          },
          vite: {
            value: "partial",
            note: "Vite DevTools v0.8 shows plugin pipeline and transforms",
            href: "https://devtools.vite.dev/vite/",
          },
          solidStart: {
            value: "unverified",
            note: "Solid devtools not found in official docs",
            href: "https://docs.solidjs.com/solid-start/v2",
          },
        },
      },
      {
        id: "realtime",
        label: "WebSocket and server-sent events",
        fast: {
          value: "yes",
          note: "WebSocket routes, socket(), sse() and live()",
          href: "docs/realtime/realtime.mdx",
        },
        others: {
          nextjs: {
            value: "partial",
            note: "Streamed route handlers for SSE, no built-in WebSocket documented",
            href: "https://nextjs.org/docs/app/guides/streaming",
          },
          elysia: {
            value: "yes",
            note: "Typed WebSocket through Elysia.ws",
            href: "https://elysiajs.com/patterns/websocket.html",
          },
          tanstackStart: {
            value: "unverified",
            note: "Server routes docs mention neither WebSocket nor SSE",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/server-routes",
          },
          vite: { value: "n/a", note: "No server routes", href: "https://vite.dev/guide/" },
          solidStart: {
            value: "yes",
            note: "WebSocket endpoints via Nitro v3 feature flag",
            href: "https://docs.solidjs.com/solid-start/v2/advanced/websocket",
          },
        },
      },
      {
        id: "database",
        label: "Database layer with migration commands",
        fast: {
          value: "yes",
          note: "SQLite, migrations, seed and rollback commands; no ORM",
          href: "docs/data/database.mdx",
        },
        others: {
          nextjs: {
            value: "no",
            note: "Query any ORM or database yourself, no CLI",
            href: "https://nextjs.org/docs/app/getting-started/fetching-data",
          },
          elysia: {
            value: "no",
            note: "Only community plugins listed",
            href: "https://elysiajs.com/plugins/overview.html",
          },
          tanstackStart: {
            value: "no",
            note: "Bring your own provider, integration docs coming soon",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/databases",
          },
          vite: { value: "n/a", note: "Build tool", href: "https://vite.dev/guide/" },
          solidStart: {
            value: "unverified",
            note: "No database layer found in the v2 docs",
            href: "https://docs.solidjs.com/solid-start/v2",
          },
        },
      },
      {
        id: "auth",
        label: "Auth and sessions built in",
        fast: {
          value: "partial",
          note: "Signed-cookie sessions; @fast/auth on Fast's server is PRD-100",
          href: "docs/data/auth-and-session.mdx",
        },
        others: {
          nextjs: {
            value: "no",
            note: "Docs recommend auth libraries, DIY cookie sessions",
            href: "https://nextjs.org/docs/app/guides/authentication",
          },
          elysia: {
            value: "via plugin",
            note: "Official JWT and Bearer plugins, Better Auth integration",
            href: "https://elysiajs.com/integrations/better-auth.html",
          },
          tanstackStart: {
            value: "no",
            note: "No session API, use iron-session, Clerk, Better Auth",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/authentication",
          },
          vite: { value: "n/a", note: "Build tool", href: "https://vite.dev/guide/" },
          solidStart: {
            value: "partial",
            note: "Built-in useSession cookie sessions, auth is custom code",
            href: "https://docs.solidjs.com/solid-start/v2/advanced/session",
          },
        },
      },
      {
        id: "hmr",
        label: "Hot reload that keeps state",
        fast: {
          value: "yes",
          note: "Keeps signal values; a layout edit reloads, and so does a nested component edit on a freshly loaded page",
          href: "docs/design/hmr.mdx",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "Fast Refresh keeps function component state",
            href: "https://nextjs.org/docs/architecture/fast-refresh",
          },
          elysia: {
            value: "partial",
            note: "Frontend HMR via Bun dev server, state retention not stated",
            href: "https://elysiajs.com/patterns/fullstack-dev-server.html",
          },
          tanstackStart: {
            value: "partial",
            note: "Vite HMR in dev, state retention not stated",
            href: "https://tanstack.com/start/latest/docs/framework/react/overview",
          },
          vite: {
            value: "yes",
            note: "HMR API, React Fast Refresh keeps state",
            href: "https://vite.dev/guide/features.html",
          },
          solidStart: {
            value: "unverified",
            note: "Not confirmed in official docs fetched",
            href: "https://docs.solidjs.com/solid-start/v2",
          },
        },
      },
    ],
  },
  {
    title: "Runtime and release",
    rows: [
      {
        id: "runtime",
        label: "Runs on",
        fast: { value: "text", note: "Bun only, by design", href: "docs/README.md" },
        others: {
          nextjs: {
            value: "text",
            note: "Node.js, Docker, Bun adapter, Deno Deploy, Cloudflare via integrations",
            href: "https://nextjs.org/docs/app/getting-started/deploying",
          },
          elysia: {
            value: "text",
            note: "Bun first, plus Node adapter, Deno, experimental Cloudflare Workers",
            href: "https://elysiajs.com/integrations/node.html",
          },
          tanstackStart: {
            value: "text",
            note: "Node, Bun (React 19+), Cloudflare Workers via hosting guide",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/hosting",
          },
          vite: {
            value: "text",
            note: "Node 20.19+ or 22.12+, Bun and Deno commands shown",
            href: "https://vite.dev/guide/",
          },
          solidStart: {
            value: "text",
            note: "Node 24+, Nitro v3, Cloudflare Workers plugin",
            href: "https://docs.solidjs.com/solid-start/v2/getting-started",
          },
        },
      },
      {
        id: "deploy",
        label: "Deploy targets",
        fast: {
          value: "soon",
          note: "Bun server today; Dockerfile and health check in PRD-130",
          href: "prds/prd-130-deploy-kit/prd.md",
        },
        others: {
          nextjs: {
            value: "text",
            note: "Node, Docker, static export, Vercel and Bun adapters, others",
            href: "https://nextjs.org/docs/app/getting-started/deploying",
          },
          elysia: {
            value: "partial",
            note: "Docs cover Docker, binary, cluster, Railway, plus integrations",
            href: "https://elysiajs.com/patterns/deploy.html",
          },
          tanstackStart: {
            value: "text",
            note: "Cloudflare, Netlify, Railway, Nitro, Vercel, Node, Bun, Appwrite",
            href: "https://tanstack.com/start/latest/docs/framework/react/guide/hosting",
          },
          vite: {
            value: "text",
            note: "Static deploy guide: Netlify, Vercel, Cloudflare, GitHub Pages and more",
            href: "https://vite.dev/guide/static-deploy.html",
          },
          solidStart: {
            value: "text",
            note: "Nitro v3 presets, Netlify plugin, Cloudflare plugin",
            href: "https://docs.solidjs.com/solid-start/v2/guides/deployment-plugins",
          },
        },
      },
      {
        id: "npm",
        label: "Published on npm",
        fast: {
          value: "no",
          note: "Not on npm yet; apps live inside the repo",
          href: "docs/getting-started/index.mdx",
        },
        others: {
          nextjs: {
            value: "yes",
            note: "next 16.4.3 latest, major 16",
            href: "https://registry.npmjs.org/next",
          },
          elysia: {
            value: "yes",
            note: "elysia 1.4.30 latest, major 1, 2.0 is rc",
            href: "https://registry.npmjs.org/elysia",
          },
          tanstackStart: {
            value: "yes",
            note: "@tanstack/react-start 1.169.4 latest, major 1, stable",
            href: "https://registry.npmjs.org/@tanstack/react-start",
          },
          vite: {
            value: "yes",
            note: "vite 8.3.5 latest, major 8",
            href: "https://registry.npmjs.org/vite",
          },
          solidStart: {
            value: "yes",
            note: "@solidjs/start 2.1.0 latest, major 2",
            href: "https://registry.npmjs.org/@solidjs/start",
          },
        },
      },
    ],
  },
];

// One real strength per competitor, from its own docs, for "where the others win".
export const STRENGTHS: Record<CompetitorId, { text: string; href: string }> = {
  nextjs: {
    text: "Broadest rendering model: ISR, PPR via Cache Components, server actions with no-JS forms, and many deploy targets.",
    href: "https://nextjs.org/docs/app/getting-started/caching",
  },
  elysia: {
    text: "End-to-end typed client (Eden Treaty) with no codegen, plus built-in WebSocket and SSE, on Bun, Node, Deno or Workers.",
    href: "https://elysiajs.com/eden/overview.html",
  },
  tanstackStart: {
    text: "Best-in-class typed router: typed paths, params and validated search state, plus per-route selective SSR and official host partners.",
    href: "https://tanstack.com/router/latest/docs/framework/react/guide/search-params",
  },
  vite: {
    text: "Instant dev server with framework HMR that keeps state, and a huge plugin ecosystem every other framework here builds on.",
    href: "https://vite.dev/guide/features.html",
  },
  solidStart: {
    text: "Fine-grained Solid reactivity plus built-in sessions, WebSocket endpoints and streaming by default, deployable through Nitro v3.",
    href: "https://docs.solidjs.com/solid-start/v2",
  },
};
