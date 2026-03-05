#!/usr/bin/env bun
import kleur from "kleur";
import { parseArgs } from "util";

const { positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  strict: false,
});

const command = positionals[0];

if (!command) {
  console.log(kleur.blue("\n⚡ Fast CLI\n"));
  console.log("Usage: fast <command> [options]\n");
  console.log("Commands:");
  console.log("  create   Create a new Fast project");
  console.log("  dev      Start development server");
  console.log("  build    Build for production");
  console.log("  db       Database management");
  console.log("  studio   Open Fast Studio\n");
  process.exit(0);
}

switch (command) {
  // -----------------------------------------------------------------------
  // fast create <name>
  // -----------------------------------------------------------------------
  case "create": {
    const { resolve, join } = await import("node:path");
    const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");

    const projectName = positionals[1];
    if (!projectName) {
      console.log(kleur.red("Error: project name is required."));
      console.log(kleur.dim("Usage: fast create <name>\n"));
      process.exit(1);
    }

    // Resolve the monorepo root (where this CLI lives)
    const monoRoot = resolve(import.meta.dir, "../../..");
    const projectDir = join(monoRoot, "examples", projectName);

    if (existsSync(projectDir)) {
      console.log(kleur.red(`Error: examples/${projectName} already exists.\n`));
      process.exit(1);
    }

    console.log(kleur.blue(`\n⚡ Creating Fast project: ${kleur.bold(projectName)}\n`));

    // Create directory structure
    mkdirSync(join(projectDir, "pages"), { recursive: true });

    // package.json
    writeFileSync(
      join(projectDir, "package.json"),
      JSON.stringify(
        {
          name: projectName,
          version: "0.0.1",
          private: true,
          scripts: {
            dev: "bun run ../../packages/cli/src/index.ts dev",
          },
          dependencies: {
            "@fast/core": "workspace:*",
          },
        },
        null,
        2,
      ) + "\n",
    );

    // tsconfig.json
    writeFileSync(
      join(projectDir, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            jsx: "react-jsx",
            jsxImportSource: "@fast/core",
            moduleResolution: "bundler",
            target: "ESNext",
            module: "ESNext",
            strict: true,
            paths: {
              "@fast/core": ["../../packages/core/src/index.ts"],
              "@fast/core/*": ["../../packages/core/src/*"],
            },
          },
          include: ["pages/**/*.tsx", "pages/**/*.ts"],
        },
        null,
        2,
      ) + "\n",
    );

    // pages/page.tsx — demo page
    writeFileSync(
      join(projectDir, "pages", "page.tsx"),
      `import { state, store, compute } from "@fast/core";

export default function Page() {
  // --- state() demo: simple counter ---
  const count = state(0);

  // --- store() demo: reactive user profile ---
  const user = store({ name: "World", theme: "dark" });

  // --- compute() demo: derived greeting ---
  const greeting = compute(
    () => \`Hello, \${user.name}! Count is \${count.value}\`,
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#0f172a",
        color: "#e2e8f0",
        padding: "2rem",
        gap: "2rem",
      }}
    >
      <h1 style={{ fontSize: "3rem", color: "#38bdf8", margin: "0" }}>
        ⚡ Fast
      </h1>
      <p style={{ fontSize: "1.1rem", color: "#94a3b8", margin: "0" }}>
        Fine-grained reactivity, zero effort.
      </p>

      {/* state() counter */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#38bdf8", marginTop: "0", fontSize: "1.2rem" }}>
          state() — Counter
        </h2>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "1rem",
            marginTop: "1rem",
          }}
        >
          <button
            type="button"
            onClick={() => count.value--}
            style={{
              padding: "0.5rem 1.25rem",
              fontSize: "1.25rem",
              background: "#475569",
              border: "none",
              borderRadius: "0.5rem",
              color: "white",
              cursor: "pointer",
            }}
          >
            −
          </button>
          <span
            style={{ fontSize: "2rem", fontWeight: "bold", minWidth: "3rem" }}
          >
            {count}
          </span>
          <button
            type="button"
            onClick={() => count.value++}
            style={{
              padding: "0.5rem 1.25rem",
              fontSize: "1.25rem",
              background: "#38bdf8",
              border: "none",
              borderRadius: "0.5rem",
              color: "#0f172a",
              fontWeight: "bold",
              cursor: "pointer",
            }}
          >
            +
          </button>
        </div>
      </div>

      {/* store() user profile */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#a78bfa", marginTop: "0", fontSize: "1.2rem" }}>
          store() — User Profile
        </h2>
        <div style={{ marginTop: "1rem" }}>
          <input
            type="text"
            value={user.name}
            onInput={(e: any) => {
              user.name = e.target.value;
            }}
            style={{
              padding: "0.75rem 1rem",
              fontSize: "1rem",
              background: "#334155",
              border: "1px solid #475569",
              borderRadius: "0.5rem",
              color: "white",
              width: "80%",
              outline: "none",
            }}
          />
          <p style={{ color: "#94a3b8", marginTop: "0.75rem" }}>
            Type to update the name — compute() reacts!
          </p>
        </div>
      </div>

      {/* compute() derived value */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#34d399", marginTop: "0", fontSize: "1.2rem" }}>
          compute() — Derived
        </h2>
        <p
          style={{
            fontSize: "1.25rem",
            color: "#fbbf24",
            fontWeight: "bold",
            marginTop: "1rem",
          }}
        >
          {greeting}
        </p>
      </div>
    </div>
  );
}
`,
    );

    console.log(kleur.green("  ✓ Created package.json"));
    console.log(kleur.green("  ✓ Created tsconfig.json"));
    console.log(kleur.green("  ✓ Created pages/page.tsx"));
    console.log();
    console.log(kleur.cyan("Next steps:"));
    console.log(kleur.dim(`  cd examples/${projectName}`));
    console.log(kleur.dim("  bun install"));
    console.log(kleur.dim("  bun dev"));
    console.log();
    break;
  }

  // -----------------------------------------------------------------------
  // fast dev [project-path]
  // -----------------------------------------------------------------------
  case "dev": {
    const { watch } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { scanPages } = await import("../../core/src/router/scanner");
    const { renderToString } = await import("../../core/src/server");

    // Accept optional project path argument (e.g. `fast dev examples/my-app`)
    const projectPath = positionals[1] ? resolve(process.cwd(), positionals[1]) : process.cwd();
    const pagesDir = resolve(projectPath, "pages");
    const coreSrcDir = resolve(import.meta.dir, "../../core/src");
    console.log(kleur.green(`🚀 Starting Fast development server in ${pagesDir}...`));

    let routes = scanPages(pagesDir);
    console.log(
      kleur.dim(`[debug] discovered routes: ${JSON.stringify(routes.map((r) => r.path))}`),
    );

    // ---- Live Reload via WebSocket ----
    const HMR_PATH = "/__fast_hmr";
    const wsClients = new Set<unknown>();

    function broadcastReload() {
      for (const ws of wsClients) {
        try {
          (ws as { send: (msg: string) => void }).send("reload");
        } catch {
          /* client disconnected */
        }
      }
    }

    // Debounce file change events (OS can fire multiple for a single save)
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    function scheduleReload() {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        broadcastReload();
        reloadTimer = null;
      }, 100);
    }

    // Inline script injected into every HTML response
    const LIVE_RELOAD_SCRIPT = `<script>
(function(){
  const ws = new WebSocket("ws://" + location.host + "${HMR_PATH}");
  ws.onmessage = function(e) {
    if (e.data === "reload") location.reload();
  };
  ws.onclose = function() {
    console.log("[fast] live reload disconnected, retrying...");
    setTimeout(function() { location.reload(); }, 1000);
  };
})();
</script>`;

    const server = Bun.serve({
      port: 3000,
      async fetch(req, server) {
        const url = new URL(req.url);

        // WebSocket upgrade for live reload
        if (url.pathname === HMR_PATH) {
          const ok = server.upgrade(req);
          return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }

        const transpiler = new Bun.Transpiler({
          loader: "tsx",
          target: "browser",
        });

        function remapImports(code: string): string {
          let result = code
            .replace(/from\s+["']@fast\/core["']/g, 'from "/@fast/core/index.ts"')
            .replace(/from\s+["']@fast\/core\/client["']/g, 'from "/@fast/core/client.ts"')
            .replace(/from\s+["']@fast\/core\/server["']/g, 'from "/@fast/core/server.ts"')
            .replace(
              /from\s+["']@fast\/core\/jsx-runtime["']/g,
              'from "/@fast/core/jsx-runtime.ts"',
            )
            .replace(
              /from\s+["']@fast\/core\/jsx-dev-runtime["']/g,
              'from "/@fast/core/jsx-dev-runtime.ts"',
            )
            // Handle node: protocol imports — redirect to client stubs
            .replace(/from\s+["']node:path["']/g, 'from "/@fast/core/stubs/node.ts"')
            .replace(/from\s+["']node:fs["']/g, 'from "/@fast/core/stubs/node.ts"')
            .replace(/from\s+["']path["']/g, 'from "/@fast/core/stubs/node.ts"')
            .replace(/from\s+["']fs["']/g, 'from "/@fast/core/stubs/node.ts"');

          // Inject JSX runtime import if Bun transpiler generated jsxDEV_* calls.
          // The transpiler creates a mangled name like jsxDEV_7x81h0kn but doesn't
          // generate the import in browser target mode — we must add it.
          const jsxMatch = result.match(/\b(jsxDEV_[a-z0-9]+)\(/);
          if (jsxMatch && !result.includes("import { jsxDEV")) {
            const fnName = jsxMatch[1];
            result = `import { jsxDEV as ${fnName} } from "/@fast/core/jsx-dev-runtime.ts";\n${result}`;
          }

          return result;
        }

        // Serve @fast/core source for client-side hydration
        if (url.pathname.startsWith("/@fast/core/")) {
          const subPath = url.pathname.replace("/@fast/core/", "");
          const basePath = resolve(import.meta.dir, "../../core/src", subPath);

          // Try the exact path first, then with .ts extension (Bun strips extensions)
          const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];

          for (const filePath of candidates) {
            try {
              const file = Bun.file(filePath);
              if (await file.exists()) {
                const contents = await file.text();
                const loader = filePath.endsWith(".tsx") ? "tsx" : "ts";
                const js = await new Bun.Transpiler({
                  loader,
                  target: "browser",
                }).transform(contents);
                return new Response(remapImports(js), {
                  headers: { "Content-Type": "application/javascript" },
                });
              }
            } catch {
              // Try next candidate
            }
          }

          return new Response(`// Module not found: ${subPath}\nexport default {};`, {
            headers: { "Content-Type": "application/javascript" },
          });
        }

        // Serve page components for client-side hydration
        if (url.pathname.startsWith("/pages/")) {
          const subPath = url.pathname.replace("/pages/", "");
          const filePath = resolve(pagesDir, subPath);
          try {
            const contents = await Bun.file(filePath).text();
            const js = await transpiler.transform(contents);
            return new Response(remapImports(js), {
              headers: { "Content-Type": "application/javascript" },
            });
          } catch {
            return new Response("Not Found", { status: 404 });
          }
        }

        // Serve other project files (like /store.ts)
        // If it looks like a module import (no extension or .ts/.tsx), try resolving it in the project root
        if (!url.pathname.includes(".") || url.pathname.endsWith(".ts") || url.pathname.endsWith(".tsx")) {
          const subPath = url.pathname.replace(/^\//, "");
          const basePath = resolve(projectPath, subPath);
          
          const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];
          for (const filePath of candidates) {
            try {
              const file = Bun.file(filePath);
              if (await file.exists()) {
                const contents = await file.text();
                const loader = filePath.endsWith(".tsx") ? "tsx" : "ts";
                const js = await new Bun.Transpiler({
                  loader,
                  target: "browser",
                }).transform(contents);
                return new Response(remapImports(js), {
                  headers: { "Content-Type": "application/javascript" },
                });
              }
            } catch {
              // Try next candidate
            }
          }
        }

        // Match SSR routes — serve a SPA shell
        const { matchRoute } = await import("../../core/src/router/routes");

        // Populate the private routes array for matching
        const { _routes, registerRoutes } = await import("../../core/src/router/routes");
        _routes.length = 0; // Clear existing
        registerRoutes(routes);

        const match = matchRoute(url.pathname);
        const route = match?.route as
          | import("../../core/src/router/scanner").ScannedRoute
          | undefined;

        if (route) {
          try {
            // SSR: render the Layout wrapping the matched Page
            const layoutPath = resolve(pagesDir, "_layout.tsx");
            const hasLayout = await Bun.file(layoutPath).exists();

            const module = await import(`${route.filePath}?update=${Date.now()}`);
            const Page = module.default;
            if (!Page) {
              return new Response("Page component must be a default export", { status: 500 });
            }

            let ssrContent: string;
            const routeParams = match?.params || {};
            if (hasLayout) {
              const layoutModule = await import(`${layoutPath}?update=${Date.now()}`);
              const Layout = layoutModule.default;
              ssrContent = await renderToString(() => Layout({ children: Page(routeParams) }));
            } else {
              ssrContent = await renderToString(() => Page(routeParams));
            }

            // Generate client-side route registration code.
            // Each page (except _layout.tsx) gets an import + registerRoutes entry.
            const routeImports: string[] = [];
            const routeEntries: string[] = [];
            for (let i = 0; i < routes.length; i++) {
              const r = routes[i];
              const relPath = "pages" + r.filePath.replace(pagesDir, "");
              routeImports.push(`import Route${i} from "/${relPath}";`);
              routeEntries.push(
                `{ path: "${r.path}", page: Route${i}${hasLayout ? ", layout: Layout" : ""} }`,
              );
            }

            const layoutImport = hasLayout ? `import Layout from "/pages/_layout.tsx";` : "";

            const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Fast App</title>
    <style>
      a.active { color: #fbbf24 !important; }
    </style>
</head>
<body style="margin:0">
    <div id="root">${ssrContent}</div>
    <script type="module">
        import { registerRoutes, Outlet } from "/@fast/core/index.ts";
        ${layoutImport}
        ${routeImports.join("\n        ")}

        // Register all file-system routes for client-side navigation
        registerRoutes([${routeEntries.join(", ")}]);

        // Mount SPA: the Outlet subscribes to url.pathname and swaps pages
        const root = document.getElementById("root");
        root.innerHTML = "";
        root.appendChild(Outlet());

        console.log("⚡ Fast: SPA mounted!");
    </script>
    ${LIVE_RELOAD_SCRIPT}
</body>
</html>`;

            return new Response(html, {
              headers: { "Content-Type": "text/html" },
            });
          } catch (err) {
            console.error(err);
            return new Response(`Error rendering page: ${err}`, {
              status: 500,
            });
          }
        }

        return new Response("Not Found", { status: 404 });
      },
      websocket: {
        open(ws) {
          wsClients.add(ws);
        },
        close(ws) {
          wsClients.delete(ws);
        },
        message() {
          /* client doesn't send messages */
        },
      },
    });

    console.log(kleur.cyan(`\n🌍 Server active at http://localhost:${server.port}`));
    console.log(kleur.dim(`   Live reload: ws://localhost:${server.port}${HMR_PATH}\n`));

    // Watch project pages — re-scan routes and trigger reload
    watch(pagesDir, { recursive: true }, (event, filename) => {
      if (filename) {
        console.log(kleur.yellow(`[hmr] ${event}: ${filename}`));
        routes = scanPages(pagesDir);
        scheduleReload();
      }
    });

    // Watch framework core source — trigger reload on core changes
    watch(coreSrcDir, { recursive: true }, (event, filename) => {
      if (filename) {
        console.log(kleur.yellow(`[hmr] core: ${event}: ${filename}`));
        scheduleReload();
      }
    });
    break;
  }
  case "build":
    console.log(kleur.yellow("🏗 Building for production..."));
    break;
  // -----------------------------------------------------------------------
  // fast db:push / db:migrate / db:rollback / db:seed / db:studio
  // -----------------------------------------------------------------------
  case "db:push": {
    const { dbPush, CLIError } = await import("./db");
    try {
      await dbPush({ projectRoot: process.cwd() });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:migrate": {
    const { join } = await import("node:path");
    const { dbMigrate, CLIError } = await import("./db");
    try {
      const projectRoot = process.cwd();
      await dbMigrate({
        dbPath: join(projectRoot, "db.sqlite"),
        migrationsDir: join(projectRoot, "db", "migrations"),
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:rollback": {
    const { join } = await import("node:path");
    const { dbRollback, CLIError } = await import("./db");
    try {
      const projectRoot = process.cwd();
      await dbRollback({
        dbPath: join(projectRoot, "db.sqlite"),
        migrationsDir: join(projectRoot, "db", "migrations"),
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:seed": {
    const { parseArgs: parseDbArgs } = await import("util");
    const { dbSeed, CLIError } = await import("./db");
    const { values: dbValues } = parseDbArgs({
      args: Bun.argv.slice(3),
      options: { reset: { type: "boolean", default: false } },
      strict: false,
    });
    try {
      await dbSeed({
        projectRoot: process.cwd(),
        reset: (dbValues.reset as boolean) ?? false,
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:studio": {
    const { parseArgs: parseStudioArgs } = await import("util");
    const { dbStudio, CLIError } = await import("./db");
    const { values: studioValues } = parseStudioArgs({
      args: Bun.argv.slice(3),
      options: { port: { type: "string", default: "4983" } },
      strict: false,
    });
    try {
      await dbStudio({
        projectRoot: process.cwd(),
        port: parseInt(studioValues.port as string ?? "4983", 10),
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db":
    console.log(kleur.magenta("\n🗄 Fast Database CLI\n"));
    console.log("Commands:");
    console.log("  db:push      Apply schema changes directly (dev only)");
    console.log("  db:migrate   Generate and apply pending migrations");
    console.log("  db:rollback  Revert the most recent migration");
    console.log("  db:seed      Run db/seed.ts (--reset to clear first)");
    console.log("  db:studio    Launch DB Studio UI (--port to set port)\n");
    break;
  case "studio":
    console.log(kleur.cyan("🎨 Opening Fast Studio..."));
    break;
  default:
    console.log(kleur.red(`Unknown command: ${command}`));
    process.exit(1);
}
