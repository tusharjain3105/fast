import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-103: static, ISR and PPR pages boot the client and hydrate, in `fast dev`
// and in `fast build` + `fast start`, and `export const hydrate = false` sends no
// client script.
import { CLIENT_ENTRY_URL } from "./helpers/client-build";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

function page(mode: string, extra = ""): string {
  return `import { state } from "@fast/core";
export const renderMode = "${mode}";
${extra}
export default function Page(): Node {
  const clicks = state(0);
  return <button type="button" data-testid="${mode}" onClick={() => clicks.value++}>{clicks.value}</button>;
}
`;
}

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "cached-page-hydration", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/_layout.tsx": `export default function Layout({ children }: { children?: Node }): Node {
  return <div data-testid="layout"><main>{children}</main></div>;
}
`,
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/static/index.tsx": page("static"),
  "routes/isr/index.tsx": page("isr"),
  "routes/ppr/index.tsx": `import { Dynamic, state } from "@fast/core";
export const renderMode = "ppr";
function Hole(): Node {
  const clicks = state(0);
  return <button type="button" data-testid="hole" onClick={() => clicks.value++}>{clicks.value}</button>;
}
export default function Page(): Node {
  return <section><Dynamic fallback={<p>wait</p>}><Hole /></Dynamic></section>;
}
`,
  "routes/quiet/index.tsx": page("static", "export const hydrate = false;"),
  "routes/quiet-ppr/index.tsx": `import { Dynamic } from "@fast/core";
export const renderMode = "ppr";
export const hydrate = false;
export default function Page(): Node {
  return <section><Dynamic fallback={<p>wait</p>}><p>in the hole</p></Dynamic></section>;
}
`,
  "routes/quiet-ssr/index.tsx": page("ssr", "export const hydrate = false;"),
  "routes/ssr/index.tsx": page("ssr"),
  "routes/ssr-loader/index.tsx": `import { state } from "@fast/core";
export async function loader(): Promise<{ start: number }> { return { start: 1 }; }
export default function Page({ data }: { data: { start: number } }): Node {
  const clicks = state(data.start);
  return <button type="button" onClick={() => clicks.value++}>{clicks.value}</button>;
}
`,
};

let app: string;

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-cached-hydration-")));
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), body);
  }
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
});

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

interface StartedServer {
  html: (path: string) => Promise<string>;
  stop: () => Promise<void>;
}

async function startServer(command: "dev" | "start"): Promise<StartedServer> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const reading = (async (): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  const base = origin;
  return {
    html: async (path) => {
      const response = await fetch(`${base}${path}`);
      expect(response.status).toBe(200);
      return response.text();
    },
    stop,
  };
}

const MODULE_SCRIPT = /<script type="module"/;
// fast dev's mini studio (PRD-85) is a module of Fast's own dev overlay, on every dev page.
const MINI_STUDIO = /<script type="module"[^>]*>import \{ startMiniStudio \}[\s\S]*?<\/script>/;

function describeHydration(command: "dev" | "start"): void {
  describe(`fast ${command}: cached pages hydrate`, () => {
    let server: StartedServer;

    beforeAll(async () => {
      if (command === "start") {
        const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app });
        if (built.exitCode !== 0) {
          throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
        }
      }
      server = await startServer(command);
    }, 120_000);

    afterAll(async () => {
      await server.stop();
    });

    for (const path of ["/static", "/isr", "/ppr"]) {
      it(`${path}: sends the script that hydrates the page`, async () => {
        const html = await server.html(path);
        if (command === "dev") {
          expect(html).toContain("hydrateApp(Outlet)");
        } else {
          // A tag carrying the nonce, or on a hashed page the loader that inserts it (PRD-77).
          expect(html).toMatch(CLIENT_ENTRY_URL);
          // The built client entry mounts unless the server marks the page for hydration.
          expect(html).toContain('<div id="root" data-fast-hydrate>');
        }
      });
    }

    // PRD-111: an SSR page hydrates in start as in dev, on the plain-page fast path and off it.
    for (const path of ["/ssr", "/ssr-loader"]) {
      it(`${path}: an SSR page is marked for hydration`, async () => {
        const html = await server.html(path);
        if (command === "dev") {
          expect(html).toContain("hydrateApp(Outlet)");
        } else {
          // A tag carrying the nonce, or on a hashed page the loader that inserts it (PRD-77).
          expect(html).toMatch(CLIENT_ENTRY_URL);
          expect(html).toContain('<div id="root" data-fast-hydrate>');
        }
      });
    }

    for (const path of ["/quiet", "/quiet-ssr", "/quiet-ppr"]) {
      it(`${path}: hydrate = false sends no module script`, async () => {
        const html = (await server.html(path)).replace(MINI_STUDIO, "");
        expect(html).not.toMatch(MODULE_SCRIPT);
        expect(html).not.toContain("importmap");
        expect(html).not.toContain("data-fast-hydrate");
      });
    }

    it("/quiet-ppr: hydrate = false still patches the holes in", async () => {
      const html = await server.html("/quiet-ppr");
      expect(html).toContain("in the hole");
      expect(html).toContain('data-dynamic-id="d0"');
    });

    if (command === "start") {
      it("the client entry intercepts links and registers server navigation", () => {
        const entry = readFileSync(join(app, ".fast", "dist", "client-entry.ts"), "utf8");
        expect(entry).toContain("initRouter();");
        expect(entry).toContain("serverNav: false");
      });

      it("a pre-rendered static page holds its layout and the Outlet anchors", () => {
        const file = join(app, ".fast", "dist", "static", "static", "index.html");
        const html = readFileSync(file, "utf8");
        expect(html).toContain('data-testid="layout"');
        expect(html).toContain("<!--outlet-0-start-->");
        expect(html).toContain("<!--outlet-1-start-->");
        expect(html).toMatch(CLIENT_ENTRY_URL);
      });

      it("a pre-rendered static page with hydrate = false has its layout and no module script", () => {
        const file = join(app, ".fast", "dist", "static", "quiet", "index.html");
        const html = readFileSync(file, "utf8");
        expect(html).not.toMatch(MODULE_SCRIPT);
        expect(html).toContain('data-testid="layout"');
      });
    }
  });
}

describeHydration("dev");
describeHydration("start");
