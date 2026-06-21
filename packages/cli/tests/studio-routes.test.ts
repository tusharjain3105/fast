import { describe, expect, it } from "bun:test";

import { collectRoutes, paramNamesFromPath } from "../src/studio/routes";

// ---------------------------------------------------------------------------
// Task 2: Route Explorer data collection
// ---------------------------------------------------------------------------
describe("paramNamesFromPath() — param extraction", () => {
  it("extracts named params and the catch-all slug", () => {
    expect(paramNamesFromPath("/users/:id")).toEqual(["id"]);
    expect(paramNamesFromPath("/users/:id/posts/:postId")).toEqual(["id", "postId"]);
    expect(paramNamesFromPath("/docs/*")).toEqual(["slug"]);
    expect(paramNamesFromPath("/")).toEqual([]);
  });
});

describe("collectRoutes() — normalization", () => {
  it("normalizes a page route with render mode, params, guard, and navigation flag", () => {
    const routes = collectRoutes({
      pages: [{ path: "/users/:id", filePath: "/app/pages/users/[id]/page.tsx" }],
      apiHandlers: [],
      wsRoutes: [],
      pageMeta: {
        "/app/pages/users/[id]/page.tsx": {
          renderMode: "ssr",
          navigation: "server",
          hasGuard: true,
        },
      },
    });

    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      path: "/users/:id",
      kind: "page",
      renderMode: "ssr",
      paramNames: ["id"],
      hasGuard: true,
      serverNav: true,
    });
  });

  it("defaults a page to ssr render mode, no guard, no serverNav when meta is absent", () => {
    const routes = collectRoutes({
      pages: [{ path: "/", filePath: "/app/pages/page.tsx" }],
      apiHandlers: [],
      wsRoutes: [],
    });
    expect(routes[0]).toMatchObject({
      kind: "page",
      renderMode: "ssr",
      hasGuard: false,
      serverNav: false,
    });
  });

  it("groups API handlers sharing a path into one route with sorted methods", () => {
    const routes = collectRoutes({
      pages: [],
      apiHandlers: [
        { path: "/users", method: "POST", filePath: "/app/pages/users/route.ts" },
        { path: "/users", method: "GET", filePath: "/app/pages/users/route.ts" },
      ],
      wsRoutes: [],
    });
    const api = routes.find((r) => r.kind === "api" && r.path === "/users");
    expect(api?.methods).toEqual(["GET", "POST"]);
  });

  it("includes ws routes with live connection counts", () => {
    const routes = collectRoutes({
      pages: [],
      apiHandlers: [],
      wsRoutes: [{ path: "/ws/chat", filePath: "/app/pages/chat/ws.ts" }],
      wsConnectionCounts: { "/ws/chat": 3 },
    });
    const ws = routes.find((r) => r.kind === "ws");
    expect(ws).toMatchObject({ path: "/ws/chat", kind: "ws", wsConnections: 3 });
  });

  it("defaults ws connection count to 0 when none are open", () => {
    const routes = collectRoutes({
      pages: [],
      apiHandlers: [],
      wsRoutes: [{ path: "/ws/chat", filePath: "/app/pages/chat/ws.ts" }],
    });
    expect(routes.find((r) => r.kind === "ws")?.wsConnections).toBe(0);
  });
});
