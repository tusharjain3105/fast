// PRD-110: every _layout.tsx from routes/ down to a page's directory wraps the
// page, outermost first, in `fast dev`, `fast start` and the static pre-render,
// for SSR, static, ISR and PPR pages alike.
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

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

function layout(testId: string): string {
  return `export default function Layout({ children }: { children?: Node }): Node {
  return <div data-testid="${testId}">{children}</div>;
}
`;
}

function page(testId: string, extra = ""): string {
  return `${extra}
export default function Page(): Node {
  return <p data-testid="${testId}">${testId}</p>;
}
`;
}

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "nested-layouts", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/_layout.tsx": layout("root-layout"),
  "routes/a/_layout.tsx": layout("a-layout"),
  "routes/a/b/_layout.tsx": layout("b-layout"),
  "routes/a/index.tsx": page("page-a"),
  "routes/a/b/index.tsx": page("page-ssr", 'export const renderMode = "ssr";'),
  "routes/a/b/static.tsx": page("page-static", `export const renderMode = "static";`),
  "routes/a/b/isr.tsx": page("page-isr", `export const renderMode = "isr";`),
  "routes/a/b/ppr.tsx": page("page-ppr", `export const renderMode = "ppr";`),
  "routes/a/b/nav.tsx": page("page-nav", `export const navigation = "server";`),
  "routes/u/[id]/_layout.tsx": layout("user-layout"),
  "routes/u/[id]/index.tsx": page("page-user"),
  "routes/outside.tsx": page("page-outside"),
};

function writeApp(files: Record<string, string>, prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  return dir;
}

let app: string;

beforeAll(() => {
  app = writeApp(FILES, "fast-nested-layouts-");
});

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

interface StartedServer {
  get: (path: string) => Promise<string>;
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
    get: async (path) => {
      const response = await fetch(`${base}${path}`);
      expect(response.status).toBe(200);
      return response.text();
    },
    stop,
  };
}

/** The data-testid values in the markup, in document order. */
function testIds(html: string): string[] {
  return [...html.matchAll(/data-testid="([^"]+)"/g)].map((match) => match[1] as string);
}

const CHAIN = ["root-layout", "a-layout", "b-layout"];

function describeNesting(command: "dev" | "start"): void {
  describe(`fast ${command}: nested layouts`, () => {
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

    for (const [path, testId] of [
      ["/a/b", "page-ssr"],
      ["/a/b/static", "page-static"],
      ["/a/b/isr", "page-isr"],
      ["/a/b/ppr", "page-ppr"],
    ] as const) {
      it(`${path}: the page renders inside every layout above it, outermost first`, async () => {
        const html = await server.get(path);
        expect(testIds(html)).toEqual([...CHAIN, testId]);
        // One Outlet anchor pair per layout plus the page's, so hydration lines up.
        for (const depth of [0, 1, 2, 3]) expect(html).toContain(`<!--outlet-${depth}-start-->`);
        expect(html).not.toContain("<!--outlet-4-start-->");
      });
    }

    it("/a: a page above the deepest layout gets only the layouts above it", async () => {
      expect(testIds(await server.get("/a"))).toEqual(["root-layout", "a-layout", "page-a"]);
    });

    it("/outside: a sibling outside a/ gets only the root layout", async () => {
      expect(testIds(await server.get("/outside"))).toEqual(["root-layout", "page-outside"]);
    });

    it("/u/7: a layout in a dynamic segment directory wraps its page", async () => {
      expect(testIds(await server.get("/u/7"))).toEqual([
        "root-layout",
        "user-layout",
        "page-user",
      ]);
    });

    it("a nav partial holds the page alone, none of the layouts", async () => {
      const partial = JSON.parse(await server.get("/__fast/nav/a/b/nav")) as { html: string };
      expect(testIds(partial.html)).toEqual(["page-nav"]);
    });

    if (command === "dev") {
      it("the boot script registers each route with its layout chain", async () => {
        const html = await server.get("/a/b");
        expect(html).toContain('"/routes/a/_layout.tsx"');
        expect(html).toContain('"/routes/a/b/_layout.tsx"');
        expect(html).toMatch(
          /path: "\/a\/b", page: Route\d+\.default, layouts: \[Layout0\.default, Layout1\.default, Layout2\.default\]/,
        );
      });
    }

    if (command === "start") {
      it("the static pre-render nests the layouts too", () => {
        const file = join(app, ".fast", "dist", "static", "a", "b", "static", "index.html");
        expect(testIds(readFileSync(file, "utf8"))).toEqual([...CHAIN, "page-static"]);
      });

      it("the client entry registers each route with its layout chain", () => {
        const entry = readFileSync(join(app, ".fast", "dist", "client-entry.ts"), "utf8");
        expect(entry).toContain(join(app, "routes", "a", "b", "_layout.tsx"));
        expect(entry).toMatch(
          /path: "\/a\/b", lazy: \(\) => Promise\.all\(\[import\("[^"]+\/a\/b\/index\.tsx"\), import\("[^"]+\/routes\/_layout\.tsx"\), import\("[^"]+\/a\/_layout\.tsx"\), import\("[^"]+\/a\/b\/_layout\.tsx"\)\]\)\.then\(\(\[m0, m1, m2, m3\]\) => \(\{ page: m0\.default, layouts: \[m1\.default, m2\.default, m3\.default\] \}\)\)/,
        );
      });
    }
  });
}

describeNesting("dev");
describeNesting("start");

describe("a layout with no default export", () => {
  let broken: string;

  beforeAll(() => {
    broken = writeApp(
      {
        "package.json": JSON.stringify({ name: "broken-layout", type: "module" }),
        "tsconfig.json": FILES["tsconfig.json"] as string,
        "routes/index.tsx": page("home"),
        "routes/admin/_layout.tsx": `export function Layout({ children }: { children?: Node }): Node {
  return <div>{children}</div>;
}
`,
        "routes/admin/index.tsx": page("admin"),
      },
      "fast-broken-layout-",
    );
  });

  afterAll(() => {
    rmSync(broken, { recursive: true, force: true });
  });

  it("fast dev refuses to start, naming the file", async () => {
    const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
      cwd: broken,
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await Promise.race([proc.exited, Bun.sleep(20_000).then(() => null)]);
    if (exitCode === null) proc.kill();
    const output =
      (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
    expect(exitCode).toBe(1);
    expect(output).toContain(join("admin", "_layout.tsx"));
    expect(output).toContain("default export");
  }, 30_000);

  it("fast build fails, naming the file", () => {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: broken });
    const output = built.stdout.toString() + built.stderr.toString();
    expect(built.exitCode).not.toBe(0);
    expect(output).toContain(join("admin", "_layout.tsx"));
    expect(output).toContain("default export");
  }, 60_000);
});
