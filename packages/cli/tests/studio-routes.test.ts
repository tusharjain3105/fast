import { describe, expect, it } from "bun:test";

import { _rememberRenderMode, forgetRenderMode } from "../src/resolved-render-mode";
import { collectRoutes, paramNamesFromPath } from "../src/studio/routes";

// ---------------------------------------------------------------------------
// Task 2: Route Explorer data collection
// ---------------------------------------------------------------------------
describe("paramNamesFromPath(): param extraction", () => {
  it("extracts named params and the catch-all slug", () => {
    expect(paramNamesFromPath("/users/:id")).toEqual(["id"]);
    expect(paramNamesFromPath("/users/:id/posts/:postId")).toEqual(["id", "postId"]);
    expect(paramNamesFromPath("/docs/*")).toEqual(["slug"]);
    expect(paramNamesFromPath("/")).toEqual([]);
  });
});

describe("collectRoutes(): normalization", () => {
  it("normalizes a page route with render mode, params, guard, and navigation flag", () => {
    const routes = collectRoutes({
      pages: [{ path: "/users/:id", filePath: "/app/routes/users/[id]/page.tsx" }],
      apiHandlers: [],
      wsRoutes: [],
      pageMeta: {
        "/app/routes/users/[id]/page.tsx": {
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
      pages: [{ path: "/", filePath: "/app/routes/page.tsx" }],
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
        { path: "/users", method: "POST", filePath: "/app/routes/users/route.ts" },
        { path: "/users", method: "GET", filePath: "/app/routes/users/route.ts" },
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
      wsRoutes: [{ path: "/chat", filePath: "/app/routes/chat.tsx" }],
      wsConnectionCounts: { "/chat": 3 },
    });
    const ws = routes.find((r) => r.kind === "ws");
    expect(ws).toMatchObject({ path: "/chat", kind: "ws", wsConnections: 3 });
  });

  it("defaults ws connection count to 0 when none are open", () => {
    const routes = collectRoutes({
      pages: [],
      apiHandlers: [],
      wsRoutes: [{ path: "/chat", filePath: "/app/routes/chat.tsx" }],
    });
    expect(routes.find((r) => r.kind === "ws")?.wsConnections).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// PRD-160 task 3: the routes list names the resolved mode
// ---------------------------------------------------------------------------
describe("collectRoutes(): resolved modes", () => {
  it("auto, declared and not yet resolved, each with its label and reason", () => {
    _rememberRenderMode("/app/routes/cookie.tsx", {
      mode: "ssr",
      source: "auto",
      reason: 'reads cookie "theme"',
      at: "routes/cookie.tsx:3",
    });
    _rememberRenderMode("/app/routes/about.tsx", { mode: "static", source: "auto" });
    try {
      const routes = collectRoutes({
        pages: [
          { path: "/cookie", filePath: "/app/routes/cookie.tsx" },
          { path: "/about", filePath: "/app/routes/about.tsx" },
          { path: "/admin", filePath: "/app/routes/admin.tsx" },
        ],
        apiHandlers: [],
        wsRoutes: [],
        pageMeta: { "/app/routes/admin.tsx": { renderMode: "isr" } },
      });
      expect(routes[0]).toMatchObject({
        renderMode: "ssr",
        renderModeDeclared: false,
        renderModeSource: "auto",
        renderModeLabel: "ssr (auto)",
        renderModeReason: 'reads cookie "theme"',
        renderModeAt: "routes/cookie.tsx:3",
      });
      expect(routes[1]).toMatchObject({ renderMode: "static", renderModeLabel: "static (auto)" });
      expect(routes[2]).toMatchObject({
        renderMode: "isr",
        renderModeSource: "declared",
        renderModeLabel: "isr (declared)",
      });
    } finally {
      forgetRenderMode();
    }
  });
});
