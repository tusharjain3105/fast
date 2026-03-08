#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import kleur from "kleur";

function findMonoRoot(startDir: string): string {
  let curr = startDir;
  while (curr !== "/" && curr !== ".") {
    if (existsSync(join(curr, "bun.lock")) || existsSync(join(curr, "bun.lockb"))) {
      return curr;
    }
    const parent = dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  // Fallback to searching for packages/core if lockfile missing
  curr = startDir;
  while (curr !== "/" && curr !== ".") {
    if (existsSync(join(curr, "packages", "core"))) {
      return curr;
    }
    const parent = dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return startDir;
}

const monoRoot = findMonoRoot(import.meta.dir);
const pkgCoreDir = join(monoRoot, "packages", "core");
const pkgCompilerDir = join(monoRoot, "packages", "compiler");

const { positionals, values: globalValues } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  strict: false,
  options: {
    port: { type: "string", short: "p" },
  },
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
    const { join } = await import("node:path");
    const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");

    const projectName = positionals[1];
    if (!projectName) {
      console.log(kleur.red("Error: project name is required."));
      console.log(kleur.dim("Usage: fast create <name>\n"));
      process.exit(1);
    }

    // Resolve the project directory relative to current working directory
    const projectDir = join(process.cwd(), projectName);

    if (existsSync(projectDir)) {
      console.log(kleur.red(`Error: ${projectName} already exists.\n`));
      process.exit(1);
    }

    console.log(kleur.blue(`\n⚡ Creating Fast project: ${kleur.bold(projectName)}\n`));

    // Create directory structure
    mkdirSync(join(projectDir, "pages"), { recursive: true });

    // package.json
    writeFileSync(
      join(projectDir, "package.json"),
      `${JSON.stringify(
        {
          name: projectName,
          version: "0.0.1",
          private: true,
          scripts: {
            dev: "bun run ../../packages/cli/src/index.ts dev",
          },
          dependencies: {
            "@fast/core": "workspace:*",
            "@fast/compiler": "workspace:*",
            "@fast/cli": "workspace:*",
          },
        },
        null,
        2,
      )}\n`,
    );

    // tsconfig.json
    writeFileSync(
      join(projectDir, "tsconfig.json"),
      `${JSON.stringify(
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
              "@fast/compiler": ["../../packages/compiler/src/index.ts"],
              "@fast/compiler/*": ["../../packages/compiler/src/*"],
            },
          },
          include: ["pages/**/*.tsx", "pages/**/*.ts"],
        },
        null,
        2,
      )}\n`,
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
    console.log(kleur.dim(`  cd ${projectName}`));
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
    const { resolve: pathResolve } = await import("node:path");
    const { scanPages } = await import(join(pkgCoreDir, "src/router/scanner"));
    const { renderForMode } = await import("./render-modes");
    const { _clearISRCache } = await import(join(pkgCoreDir, "src/ssr/isr"));

    // Accept optional project path argument (e.g. `fast dev examples/my-app`)
    const projectPath = positionals[1] ? pathResolve(process.cwd(), positionals[1]) : process.cwd();
    const pagesDir = pathResolve(projectPath, "pages");
    const coreSrcDir = join(pkgCoreDir, "src");
    console.log(kleur.green(`🚀 Starting Fast development server in ${pagesDir}...`));

    let routes = scanPages(pagesDir);
    console.log(
      kleur.dim(
        `[debug] discovered routes: ${JSON.stringify(
          // biome-ignore lint/suspicious/noExplicitAny: ScannedRoute type is internal
          routes.map((r: any) => r.path),
        )}`,
      ),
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

    const port = parseInt(
      (globalValues.port as string | undefined) ?? process.env.PORT ?? "3000",
      10,
    );

    // Cache for static-mode pages. Keyed by route pathname.
    // Cleared on every HMR event so edits always produce fresh HTML.
    const _staticCache = new Map<string, string>();
    const npmCache = new Map<string, string>();
    const cssCache = new Map<string, string>();

    async function processCSS(filePath: string): Promise<string> {
      try {
        const file = Bun.file(filePath);
        if (!(await file.exists())) return "";
        let css = await file.text();

        // Optional PostCSS/Tailwind processing
        if (css.includes('@import "tailwindcss"') || css.includes("@tailwind")) {
          const cached = cssCache.get(filePath);
          if (cached) {
            css = cached;
          } else {
            try {
              // Resolve PostCSS and Tailwind relative to the project being served
              const postcssPath = Bun.resolveSync("postcss", projectPath);
              const tailwindPath = Bun.resolveSync("@tailwindcss/postcss", projectPath);

              const postcss = (await import(postcssPath)).default;
              const tailwind = (await import(tailwindPath)).default;
              const result = await postcss([tailwind]).process(css, { from: filePath });
              css = result.css;
              cssCache.set(filePath, css);
            } catch {
              // Fallback to raw CSS if tools are missing
              console.warn(
                kleur.yellow(
                  `[css] Tailwind detected but postcss/@tailwindcss/postcss not found in ${projectPath}. Serving raw CSS.`,
                ),
              );
            }
          }
        }
        return css;
      } catch (e) {
        console.error(kleur.red(`[css] Failed to process CSS ${filePath}: ${e}`));
        return "";
      }
    }

    const server = Bun.serve({
      port,
      async fetch(req, server) {
        const url = new URL(req.url);

        // WebSocket upgrade for live reload
        if (url.pathname === HMR_PATH) {
          const ok = server.upgrade(req);
          return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }

        // Unused transpiler removed (handled in specific loaders)

        function remapImports(code: string): string {
          let result = code;

          // Rewrite .css imports to .css?import
          // Simple regex to find "import ... from '...css'" or "import '...css'"
          result = result.replace(
            /(import\s+.*from\s+['"])(.*\.css)(['"])/g,
            (_match, p1, p2, p3) => `${p1}${p2}?import${p3}`,
          );
          result = result.replace(
            /(import\s*)(['"])(.*\.css)(['"])/g,
            (_match, p1, p2, p3, p4) => `${p1}${p2}${p3}?import${p4}`,
          );

          // Note: we no longer use regex to rewrite bare specifiers or node: stubs.
          // This is now handled elegantly and natively by the injected <script type="importmap">.

          // Inject JSX runtime import if Bun transpiler generated jsxDEV_* calls.
          // The transpiler creates a mangled name like jsxDEV_7x81h0kn but doesn't
          // generate the import in browser target mode — we must add it.
          const jsxMatch = result.match(/\b(jsxDEV_[a-z0-9]+)\(/);
          if (jsxMatch && !result.includes("import { jsxDEV")) {
            const fnName = jsxMatch[1];
            result = `import { jsxDEV as ${fnName} } from "@fast/core/jsx-dev-runtime";\n${result}`;
          }

          // Auto-inject compiler-generated symbol imports (compute, registerEvent, etc.)
          {
            // All symbols the compiler may emit — checked against the transformed output.
            const AUTO_INJECT_SYMBOLS = [
              "compute",
              "registerEvent",
              "registerLifecycle",
              "registerValueChange",
              "registerDebouncedChange",
              "registerDebouncedClick",
              "registerClickOutside",
              "registerVisible",
              "registerHidden",
              "registerResize",
              "registerFocusWithin",
              "registerBlurWithin",
            ];

            const needed = AUTO_INJECT_SYMBOLS.filter(
              (sym) =>
                new RegExp(`\\b${sym}\\(`).test(result) &&
                !new RegExp(`\\bimport\\b[^;]*\\b${sym}\\b`).test(result) &&
                !new RegExp(`\\bfunction\\s+${sym}\\b`).test(result),
            );

            if (needed.length > 0) {
              result = `import { ${needed.join(", ")} } from "@fast/core";\n${result}`;
            }
          }

          return result;
        }

        // Serve @fast/core source for client-side hydration
        if (url.pathname.startsWith("/@fast/core/")) {
          const subPath = url.pathname.replace("/@fast/core/", "");
          const basePath = pathResolve(pkgCoreDir, "src", subPath);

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

        // In-memory cache for built NPM modules (moved to dev scope)
        // In-memory cache for processed CSS (moved to dev scope)

        // Serve CSS files and CSS imports
        if (
          url.pathname.endsWith(".css") ||
          (url.searchParams.has("import") && url.pathname.endsWith(".css"))
        ) {
          const isImport = url.searchParams.has("import");
          const filePath = resolve(projectPath, url.pathname.slice(1));

          try {
            const file = Bun.file(filePath);
            if (await file.exists()) {
              const css = await processCSS(filePath);

              if (isImport) {
                // Return as JS module that injects CSS
                const escapedCss = css
                  .replace(/\\/g, "\\\\")
                  .replace(/`/g, "\\`")
                  .replace(/\$/g, "\\$");
                const js = `
const id = "${url.pathname}";
let el = document.getElementById(id);
if (!el) {
  el = document.createElement('style');
  el.id = id;
  document.head.appendChild(el);
}
el.textContent = \`${escapedCss}\`;
export default undefined;
`;
                return new Response(js, {
                  headers: { "Content-Type": "application/javascript" },
                });
              } else {
                return new Response(css, {
                  headers: { "Content-Type": "text/css" },
                });
              }
            }
          } catch (e) {
            console.error(kleur.red(`[css] Failed to serve CSS ${url.pathname}: ${e}`));
          }
        }

        // Serve NPM modules
        if (url.pathname.startsWith("/@npm/")) {
          const pkgPath = url.pathname.replace("/@npm/", "");
          if (npmCache.has(pkgPath)) {
            return new Response(npmCache.get(pkgPath), {
              headers: { "Content-Type": "application/javascript" },
            });
          }

          try {
            // Resolve the package entry point or specific file
            const resolvedPath = Bun.resolveSync(pkgPath, projectPath);

            // Use Bun.build to convert to ESM for the browser
            // This handles CJS -> ESM and resolves internal dependencies.
            // By NOT marking everything external, we bundle the package's
            // internal files together, making standard requires work.
            const build = await Bun.build({
              entrypoints: [resolvedPath],
              target: "browser",
              format: "esm",
            });

            if (build.success && build.outputs.length > 0) {
              const output = build.outputs[0];
              const contents = await output.text();
              const js = remapImports(contents);

              npmCache.set(pkgPath, js);
              console.log(kleur.dim(`[@npm] built & served: ${pkgPath} -> ${resolvedPath}`));
              return new Response(js, {
                headers: { "Content-Type": "application/javascript" },
              });
            }

            console.log(
              kleur.yellow(
                `[@npm] Build failed for ${pkgPath}: ${build.logs.map((l) => l.message).join(", ")}`,
              ),
            );
          } catch (e) {
            console.error(
              kleur.red(`[@npm] Failed to resolve/build "${pkgPath}" in ${projectPath}: ${e}`),
            );
          }
          return new Response(`// NPM module not found or build failed: ${pkgPath}`, {
            status: 404,
            headers: { "Content-Type": "application/javascript" },
          });
        }

        // Serve page components for client-side hydration
        if (url.pathname.startsWith("/pages/")) {
          const subPath = url.pathname.replace("/pages/", "");
          const basePath = resolve(pagesDir, subPath);

          // Try exact path first, then .ts/.tsx extensions for extensionless imports
          const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];
          let resolved: string | null = null;
          let contents: string | null = null;
          for (const candidate of candidates) {
            try {
              const file = Bun.file(candidate);
              if (await file.exists()) {
                resolved = candidate;
                contents = await file.text();
                break;
              }
            } catch {
              // Try next candidate
            }
          }

          if (resolved && contents) {
            try {
              // Run compiler reactive transform on TSX source before Bun transpilation.
              // This wraps store/state reads in JSX children with compute().
              let source = contents;
              if (resolved.endsWith(".tsx")) {
                try {
                  const { transform: compilerTransform } = await import(
                    join(pkgCompilerDir, "src/index")
                  );
                  const { code } = compilerTransform(resolved, source);
                  source = code;
                } catch {
                  // Fall through to raw transpilation if compiler fails
                }
              }
              const loader = resolved.endsWith(".tsx") ? "tsx" : "ts";
              const js = await new Bun.Transpiler({ loader, target: "browser" }).transform(source);
              return new Response(remapImports(js), {
                headers: { "Content-Type": "application/javascript" },
              });
            } catch {
              return new Response("Not Found", { status: 404 });
            }
          }
        }

        // Serve other project files (like /store.ts)
        // If it looks like a module import (no extension or .ts/.tsx), try resolving it in the project root
        if (
          !url.pathname.includes(".") ||
          url.pathname.endsWith(".ts") ||
          url.pathname.endsWith(".tsx")
        ) {
          const subPath = url.pathname.replace(/^\//, "");
          const basePath = resolve(projectPath, subPath);

          const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];
          for (const filePath of candidates) {
            try {
              const file = Bun.file(filePath);
              if (await file.exists()) {
                let source = await file.text();
                const loader = filePath.endsWith(".tsx") ? "tsx" : "ts";
                // Run compiler reactive transform on TSX files
                if (loader === "tsx") {
                  try {
                    const { transform: compilerTransform } = await import(
                      join(pkgCompilerDir, "src/index")
                    );
                    const { code } = compilerTransform(filePath, source);
                    source = code;
                  } catch {
                    // Fall through to raw transpilation
                  }
                }
                const js = await new Bun.Transpiler({
                  loader,
                  target: "browser",
                }).transform(source);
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
        const { matchRoute } = await import(join(pkgCoreDir, "src/router/routes"));

        // Populate the private routes array for matching
        const { _routes, registerRoutes } = await import(join(pkgCoreDir, "src/router/routes"));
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

            // In development mode inside the monorepo, we must help Bun resolve '@fast/core'
            // because apps are in a subfolder and node_modules are at the root.
            const { plugin } = await import("bun");
            const { Fast } = await import(join(pkgCoreDir, "src/server/context"));
            plugin({
              name: "monorepo-resolver",
              setup(build) {
                build.onResolve({ filter: /^@fast\/core(\/.*)?$/ }, (args) => {
                  const subpath = args.path.replace(/^@fast\/core/, "");
                  return { path: join(pkgCoreDir, "src", subpath || "index.ts") };
                });
                build.onResolve({ filter: /^@fast\/compiler(\/.*)?$/ }, (args) => {
                  const subpath = args.path.replace(/^@fast\/compiler/, "");
                  return { path: join(pkgCompilerDir, "src", subpath || "index.ts") };
                });
                // Collect CSS imports during SSR
                build.onLoad({ filter: /\.css$/ }, (args) => {
                  if (Fast.server) {
                    Fast.server.styles.add(args.path);
                  }
                  return { contents: "export default {};", loader: "js" };
                });
              },
            });

            // Metadata import (cached)
            const metaModule = await import(route.filePath);
            const pageRenderMode = metaModule.renderMode || "ssr";
            const patchDelay = metaModule.pprPatchDelay || 0;
            const revalidate = metaModule.revalidate || 60;

            const routeParams = match?.params || {};
            const renderFactory = async () => {
              const module = await import(`${route.filePath}?update=${Date.now()}`);
              const Page = module.default;
              if (!Page) throw new Error("Default export missing in page");

              if (hasLayout) {
                const layoutModule = await import(`${layoutPath}?update=${Date.now()}`);
                const Layout = layoutModule.default;
                return Layout({ children: Page(routeParams) });
              }
              return Page(routeParams);
            };

            const collectedStyles = new Set<string>();
            const { content: ssrContent } = await renderForMode(
              renderFactory,
              pageRenderMode,
              _staticCache,
              url.pathname,
              pkgCoreDir,
              collectedStyles,
              patchDelay,
              revalidate,
            );

            // Generate client-side route registration code.
            // Each page (except _layout.tsx) gets an import + registerRoutes entry.
            const routeImports: string[] = [];
            const routeEntries: string[] = [];
            for (let i = 0; i < routes.length; i++) {
              const r = routes[i];
              const relPath = `pages${r.filePath.replace(pagesDir, "")}`;
              routeImports.push(`import Route${i} from "/${relPath}";`);
              routeEntries.push(
                `{ path: "${r.path}", page: Route${i}${hasLayout ? ", layout: Layout" : ""} }`,
              );
            }

            const layoutImport = hasLayout ? `import Layout from "/pages/_layout.tsx";` : "";

            // --- Generate Native Import Map ---
            const importMap: { imports: Record<string, string> } = {
              imports: {
                // Framework internals
                "@fast/core": "/@fast/core/index.ts",
                "@fast/core/client": "/@fast/core/client.ts",
                "@fast/core/server": "/@fast/core/server.ts",
                "@fast/core/jsx-runtime": "/@fast/core/jsx-runtime.ts",
                "@fast/core/jsx-dev-runtime": "/@fast/core/jsx-dev-runtime.ts",

                // Node sub stubs
                "node:async_hooks": "/@fast/core/stubs/async-hooks.ts",
                async_hooks: "/@fast/core/stubs/async-hooks.ts",
                "node:path": "/@fast/core/stubs/node.ts",
                "node:fs": "/@fast/core/stubs/node.ts",
                "node:fs/promises": "/@fast/core/stubs/node.ts",
                "fs/promises": "/@fast/core/stubs/node.ts",
                path: "/@fast/core/stubs/node.ts",
                fs: "/@fast/core/stubs/node.ts",
              },
            };

            // Dynamically load project dependencies
            try {
              const pkgJsonStr = await Bun.file(resolve(projectPath, "package.json")).text();
              const pkgJson = JSON.parse(pkgJsonStr);
              const allDeps = {
                ...(pkgJson.dependencies || {}),
                ...(pkgJson.devDependencies || {}),
              };

              for (const dep of Object.keys(allDeps)) {
                if (importMap.imports[dep]) continue; // Skip if manually mapped (e.g. @fast/core)
                // Map the exact package name
                importMap.imports[dep] = `/@npm/${dep}`;
                // Map subpaths (deep imports like "prismjs/components/...")
                importMap.imports[`${dep}/`] = `/@npm/${dep}/`;
              }
            } catch (e) {
              console.warn(`[fast] Failed to read package.json for import map generation: ${e}`);
            }
            // --- End Import Map ---

            // Static and ISR pages must not boot the SPA — the client-side Outlet
            // re-invokes the component with new Date(), overwriting the
            // cached server HTML and defeating the static/ISR render demo.
            // Serve the pre-built HTML as-is; navigation is via full page loads.
            const spaBootScript =
              pageRenderMode === "static" || pageRenderMode === "ppr" || pageRenderMode === "isr"
                ? ""
                : `<script type="module">
        import { registerRoutes, Outlet } from "@fast/core";
        ${layoutImport}
        ${routeImports.join("\n        ")}

        // Register all file-system routes for client-side navigation
        registerRoutes([${routeEntries.join(", ")}]);

        // Mount SPA: the Outlet subscribes to url.pathname and swaps pages
        const root = document.getElementById("root");
        root.innerHTML = "";
        root.appendChild(Outlet());

        console.log("⚡ Fast: SPA mounted!");
    </script>`;

            // Process all CSS files collected during SSR
            const stylePromises = Array.from(collectedStyles).map((path) => processCSS(path));
            const contents = await Promise.all(stylePromises);
            const ssrStyles = contents
              .filter(Boolean)
              .map((css) => `<style data-ssr-style>${css}</style>`)
              .join("\n");

            const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Fast App</title>
    ${ssrStyles}
    <style>
      a.active { color: #fbbf24 !important; }
    </style>
    <script type="importmap">${JSON.stringify(importMap, null, 2)}</script>
</head>
<body style="margin:0">
    <div id="root">${ssrContent}</div>
    ${spaBootScript}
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
    console.log(kleur.dim(`   Live reload: ws://localhost:${server.port}${HMR_PATH}`));
    console.log(kleur.dim(`   --port / -p to change (current: ${server.port})\n`));

    // Watch project pages — re-scan routes, bust static/ISR caches, trigger reload
    watch(pagesDir, { recursive: true }, (event, filename) => {
      if (filename) {
        console.log(kleur.yellow(`[hmr] ${event}: ${filename}`));
        routes = scanPages(pagesDir);
        // Invalidate static-page and ISR caches so edited pages re-render on next request.
        _staticCache.clear();
        _clearISRCache();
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
    const { parseArgs: parseDbArgs } = await import("node:util");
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
    const { parseArgs: parseStudioArgs } = await import("node:util");
    const { dbStudio, CLIError } = await import("./db");
    const { values: studioValues } = parseStudioArgs({
      args: Bun.argv.slice(3),
      options: { port: { type: "string", default: "4983" } },
      strict: false,
    });
    try {
      await dbStudio({
        projectRoot: process.cwd(),
        port: parseInt((studioValues.port as string) ?? "4983", 10),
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
