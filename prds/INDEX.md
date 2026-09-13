# PRD Index

Progress: **41 / 45 complete** (website PRDs 40–44 pending SPECs)

| # | PRD | Title | Status |
|---|-----|-------|--------|
| 01 | [prd-01-state-primitive](./prd-01-state-primitive/) | state() Primitive | ✅ Complete |
| 02 | [prd-02-store-primitive](./prd-02-store-primitive/) | store() Primitive | ✅ Complete |
| 03 | [prd-03-compute-primitive](./prd-03-compute-primitive/) | compute() Primitive | ✅ Complete |
| 04 | [prd-04-jsx-compiler](./prd-04-jsx-compiler/) | JSX Compiler | ✅ Complete |
| 05 | [prd-05-control-flow](./prd-05-control-flow/) | Control Flow Components | ✅ Complete |
| 06 | [prd-06-dom-events](./prd-06-dom-events/) | DOM Event System | ✅ Complete |
| 07 | [prd-07-synthetic-events](./prd-07-synthetic-events/) | Synthetic Events | ✅ Complete |
| 08 | [prd-08-router-core](./prd-08-router-core/) | Router Core — Fast.url | ✅ Complete |
| 09 | [prd-09-routing](./prd-09-routing/) | File-based + Config Routing | ✅ Complete |
| 10 | [prd-10-layout-outlet](./prd-10-layout-outlet/) | Layout + Outlet System | ✅ Complete |
| 11 | [prd-11-ssr-pipeline](./prd-11-ssr-pipeline/) | SSR Pipeline | ✅ Complete |
| 12 | [prd-12-rendering-modes](./prd-12-rendering-modes/) | Rendering Modes | ✅ Complete |
| 13 | [prd-13-query-primitive](./prd-13-query-primitive/) | query() Primitive | ✅ Complete |
| 14 | [prd-14-form-core](./prd-14-form-core/) | form() Primitive — Core | ✅ Complete |
| 15 | [prd-15-form-nested](./prd-15-form-nested/) | form() Primitive — Nested + Array Fields | ✅ Complete |
| 16 | [prd-16-portals](./prd-16-portals/) | Portal Components | ✅ Complete |
| 17 | [prd-17-lazy-loading](./prd-17-lazy-loading/) | Lazy Loading + Code Splitting | ✅ Complete |
| 18 | [prd-18-database](./prd-18-database/) | Database Integration | ✅ Complete |
| 19 | [prd-19-database-cli](./prd-19-database-cli/) | Database CLI | ✅ Complete |
| 20 | [prd-20-session](./prd-20-session/) | Session Management | ✅ Complete |
| 21 | [prd-21-server-state](./prd-21-server-state/) | Server State | ✅ Complete |
| 22 | [prd-22-auth-core](./prd-22-auth-core/) | Authentication Core | ✅ Complete |
| 23 | [prd-23-auth-oauth](./prd-23-auth-oauth/) | Auth OAuth + Guards | ✅ Complete |
| 24 | [prd-24-auth-ui](./prd-24-auth-ui/) | Auth UI Components | ✅ Complete |
| 25 | [prd-25-api-routes](./prd-25-api-routes/) | API Routes + Dual-Response GET | ✅ Complete |
| 26 | [prd-26-sse-live](./prd-26-sse-live/) | live() SSE Primitive | ✅ Complete |
| 27 | [prd-27-websocket](./prd-27-websocket/) | channel() WebSocket Primitive | ✅ Complete |
| 28 | [prd-28-studio-core](./prd-28-studio-core/) | Fast Studio Core (Tier 1 MVP) | ✅ Complete |
| 29 | [prd-29-studio-advanced](./prd-29-studio-advanced/) | Fast Studio Advanced — Reactivity Graph | ✅ Complete |
| 30 | [prd-30-studio-database](./prd-30-studio-database/) | Fast Studio Database | ✅ Complete |
| 31 | [prd-31-example-project](./prd-31-example-project/) | Example Project | ✅ Complete |
| 32 | [prd-32-hydration-lifecycle](./prd-32-hydration-lifecycle/) | Hydration Lifecycle | ✅ Complete |
| 33 | [prd-33-client-bootstrap](./prd-33-client-bootstrap/) | Client Bootstrap | ✅ Complete |
| 34 | [prd-34-dev-server](./prd-34-dev-server/) | Dev Server | ✅ Complete |
| 35 | [prd-35-build-pipeline](./prd-35-build-pipeline/) | Build Pipeline | ✅ Complete |
| 36 | [prd-36-framework-integration](./prd-36-framework-integration/) | Framework Integration | ✅ Complete |
| 37 | [prd-37-style-string-prop](./prd-37-style-string-prop/) | String-based `style` Prop Support | ✅ Complete |
| 38 | [prd-38-ppr-stability](./prd-38-ppr-stability/) | PPR Stability Tests | ✅ Complete |
| 45 | [prd-45-oxc-migration](./prd-45-oxc-migration/) | Biome → oxc Migration | ✅ Complete |

## In-Progress (1)

| # | PRD | Title | Status |
|---|-----|-------|--------|
| 46 | [prd-46-hot-module-replacement](./prd-46-hot-module-replacement/) | Hot Module Replacement | 📝 Awaiting approval |
| 47 | [prd-47-server-functions](./prd-47-server-functions/) | Server Functions | 🚧 In progress |

## Pending (0)

> The entire Fast Studio set (PRD-28/29/30) is complete. Studio is served same-origin at
> `/__studio` with Route Explorer, Server Logs, API Playground, a live Reactivity Graph
> (engine-instrumented), and a Database panel (schema/migrations/query/seed).
>
> Note: PRD-29 was reimagined to focus on the Reactivity Graph + engine instrumentation
> (the framework-unique, high-risk part). The other originally-bundled inspectors
> (Real-time Monitor, Session/Auth, Component, Form) are deferred to a later Studio tier
> — they introspect existing infra and carry no engine-instrumentation risk. Remaining
> repo work is the website PRDs 40–44 (pending SPECs).
