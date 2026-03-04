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
  console.log("  dev      Start development server");
  console.log("  build    Build for production");
  console.log("  db       Database management");
  console.log("  studio   Open Fast Studio\n");
  process.exit(0);
}

switch (command) {
  case "dev": {
    const { watch } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { scanPages } = await import("../../core/src/router/scanner");
    const { renderToString } = await import("../../core/src/server");

    const pagesDir = resolve(process.cwd(), "pages");
    console.log(kleur.green(`🚀 Starting Fast development server in ${pagesDir}...`));

    let routes = scanPages(pagesDir);
    console.log(
      kleur.dim(`[debug] discovered routes: ${JSON.stringify(routes.map((r) => r.path))}`),
    );

    const server = Bun.serve({
      port: 3000,
      async fetch(req) {
        const url = new URL(req.url);
        const transpiler = new Bun.Transpiler({
          loader: "tsx",
          target: "browser",
        });

        function remapImports(code: string): string {
          return code
            .replace(/from\s+["']@fast\/core["']/g, 'from "/@fast/core/index.ts"')
            .replace(/from\s+["']@fast\/core\/client["']/g, 'from "/@fast/core/client.ts"');
        }

        // Serve @fast/core source for client-side hydration
        if (url.pathname.startsWith("/@fast/core/")) {
          const subPath = url.pathname.replace("/@fast/core/", "");
          const filePath = resolve(import.meta.dir, "../../core/src", subPath);
          try {
            const contents = await Bun.file(filePath).text();
            const js = await transpiler.transform(contents);
            return new Response(remapImports(js), {
              headers: { "Content-Type": "application/javascript" },
            });
          } catch (e) {
            return new Response("Not Found", { status: 404 });
          }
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
          } catch (e) {
            return new Response("Not Found", { status: 404 });
          }
        }

        const route = routes.find((r) => r.path === url.pathname);

        if (route) {
          try {
            // Dynamically import the page component
            const module = await import(`${route.filePath}?update=${Date.now()}`);
            const Page = module.default;

            if (!Page) {
              return new Response("Page component must be a default export", { status: 500 });
            }

            const ssrContent = await renderToString(() => Page());
            const pageRelativePath = route.filePath.replace(pagesDir, "pages");

            const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Fast App</title>
</head>
<body style="margin:0">
    <div id="root">${ssrContent}</div>
    <script type="module">
        import { hydrateApp } from "/@fast/core/client.ts";
        import Page from "/${pageRelativePath}";
        
        console.log("⚡ Fast: starting hydration...");
        hydrateApp(Page);
        console.log("✨ Fast: hydrated!");
    </script>
</body>
</html>`;

            return new Response(html, {
              headers: { "Content-Type": "text/html" },
            });
          } catch (err) {
            console.error(err);
            return new Response(`Error rendering page: ${err}`, { status: 500 });
          }
        }

        return new Response("Not Found", { status: 404 });
      },
    });

    console.log(kleur.cyan(`\n🌍 Server active at http://localhost:${server.port}\n`));

    // Simple watcher to re-scan routes if files are added/removed
    watch(pagesDir, { recursive: true }, (event, filename) => {
      if (filename) {
        console.log(kleur.dim(`[watch] ${event}: ${filename}`));
        routes = scanPages(pagesDir);
      }
    });
    break;
  }
  case "build":
    console.log(kleur.yellow("🏗 Building for production..."));
    break;
  case "db":
    console.log(kleur.magenta("🗄 Database command:"), positionals[1] || "list");
    break;
  case "studio":
    console.log(kleur.cyan("🎨 Opening Fast Studio..."));
    break;
  default:
    console.log(kleur.red(`Unknown command: ${command}`));
    process.exit(1);
}
