import { resolve } from "node:path";
import type { Elysia } from "elysia";
import type { RouteConfig } from "../router/routes";

/**
 * An Elysia plugin that registers a list of Fast RouteConfigs.
 * It iterates over the provided config-based routes and assigns them
 * an `app.get(...)` handler.
 *
 * Supports both dynamic rendering (SSR logic stubbed for PRD-11)
 * and serving pre-built HTML for static routes.
 */
export function fastElysiaPlugin(routes: RouteConfig[]) {
  return (app: Elysia) => {
    // 1. Register all mapped explicit routes
    for (const route of routes) {
      // Elysia router path syntax conversion.
      // Currently Elysia also supports :param and * (wildcard)
      const elysiaPath = route.path;

      app.get(elysiaPath, async (context) => {
        const { set } = context;

        // PRD-09 Stub: If guard returns a redirect, forward it
        if (route.guard) {
          const guardCtx = {
            pathname: context.request.url ? new URL(context.request.url).pathname : route.path,
            query: context.query as Record<string, string>,
            params: context.params as Record<string, string>,
            request: context.request,
          };
          // Handle redirect result immediately
          const result = await route.guard(guardCtx);
          if (result?._isRedirect) {
            return Response.redirect(result.url, 302);
          }
        }

        // If rendering mode is static, serve a pre-built HTML file from the conceptual /dist directory
        if (route.render === "static") {
          set.headers["Content-Type"] = "text/html; charset=utf-8";
          const pathSuffix =
            route.path === "/" || elysiaPath === "/"
              ? "index.html"
              : `${elysiaPath.replace(/^\//, "")}.html`;

          // This relies on the Bun runtime fs. For the purpose of the PRD-09 stub,
          // we mock this behavior as it natively reads from `dist` when built.
          try {
            const file = Bun.file(resolve(process.cwd(), "dist", pathSuffix));
            if (await file.exists()) {
              return file;
            }
          } catch {
            // fallback below
          }

          return `<html><body>Static Fallback for ${route.path}</body></html>`;
        }

        // Otherwise, dynamic rendering (SSR/ISR) - this integrates with the PRD-11 pipeline eventually
        set.headers["Content-Type"] = "text/html; charset=utf-8";
        return `<html><body>SSR Output for ${route.path}</body></html>`;
      });
    }

    // 2. Add fallback wildcard for Client-Side Routing (SPA mode)
    //    All unhandled GET requests will receive a generic index.html / SPA shell
    app.get("/*", (context) => {
      context.set.headers["Content-Type"] = "text/html; charset=utf-8";
      return `<html><body>SPA Fallback for ${context.request.url ? new URL(context.request.url).pathname : "/"}</body></html>`;
    });

    return app;
  };
}
