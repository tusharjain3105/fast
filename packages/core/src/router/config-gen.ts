// router/config-gen.ts — generates a TypeScript route config file with
// dynamic imports so Bun's bundler can split each route into a separate chunk.
//
// Usage at build time:
//   const routes = scanPages("./routes");
//   const src = generateRouteConfig(routes, "./routes");
//   await Bun.write("./src/routes.generated.ts", src);
//
// The generated file uses lazy() for each route page, enabling Bun's
// --splitting flag to emit one JS chunk per route automatically.

import path from "node:path";

import type { ScannedRoute } from "./scanner";

// generateRouteConfig — converts a list of ScannedRoute objects into a
// TypeScript source string where each page is a dynamic import wrapped in
// lazy(). The `outputRelativeTo` parameter controls how relative import
// paths are computed (pass the directory that will contain the generated
// file so paths like "./routes/about.tsx" are correct from that location).
export function generateRouteConfig(routes: ScannedRoute[], outputRelativeTo: string): string {
  if (routes.length === 0) {
    return [`import { registerRoutes } from "@fast/core";`, ``, `registerRoutes([]);`, ``].join(
      "\n",
    );
  }

  const routeEntries = routes
    .map((route) => {
      // Compute path relative to the output file location.
      let rel = path.relative(outputRelativeTo, route.filePath);
      // Always use forward slashes and a leading ./ for explicitness.
      rel = rel.split(path.sep).join("/");
      if (!rel.startsWith(".")) rel = `./${rel}`;

      const layoutLine = route.layout
        ? `    layout: lazy(() => import("${rel.replace(/\/[^/]+$/, "/_layout.tsx")}")),\n`
        : "";

      return [
        `  {`,
        `    path: "${route.path}",`,
        `    page: lazy(() => import("${rel}")),`,
        layoutLine
          ? `    layout: lazy(() => import("${rel.replace(/\/[^/]+$/, "/_layout.tsx")}")),`
          : "",
        `  }`,
      ]
        .filter((line) => line !== "")
        .join("\n");
    })
    .join(",\n");

  return [
    `import { lazy, registerRoutes } from "@fast/core";`,
    ``,
    `registerRoutes([`,
    routeEntries,
    `]);`,
    ``,
  ].join("\n");
}
