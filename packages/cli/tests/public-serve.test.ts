import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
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

import { PUBLIC_CACHE_CONTROL } from "../src/public-dir";

// PRD-106: public/ served by a real `fast dev` and `fast start`.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

const APP: Record<string, string | Uint8Array> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/[slug].tsx": `export default function Slug() { return <p>slug page</p>; }\n`,
  "routes/_middleware.ts":
    `export default async function (ctx, next) {\n` +
    `  const response = await next();\n` +
    `  response.headers.set("X-Mw", "ran");\n` +
    `  return response;\n` +
    `}\n`,
  "public/robots.txt": "User-agent: *\nAllow: /\n",
  "public/img/logo.png": PNG,
  "public/my file.txt": "spaced\n",
  "public/.env": "SECRET=hunter2\n",
  "public/.well-known/security.txt": "Contact: mailto:security@example.com\n",
  "public/.well-known/.env": "SECRET=hunter3\n",
  "public/@npm/shadow": "SHADOW\n",
  "public/@fast/core/index.ts": "SHADOW\n",
  // Over the 256 KB a fast start holds in memory, so it stays a file response.
  "public/big.bin": new Uint8Array(300 * 1024).fill(7),
};

interface RunningApp {
  dir: string;
  origin: string;
  stop: () => Promise<void>;
}

function writeApp(name: string, files: Record<string, string | Uint8Array>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const all: Record<string, string | Uint8Array> = {
    "package.json": JSON.stringify({ name, type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function runCli(args: string[], cwd: string): { code: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd, timeout: 60_000 });
  return {
    code: result.exitCode ?? -1,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

async function serve(dir: string, command: "dev" | "start"): Promise<RunningApp> {
  if (command === "start") {
    const built = runCli(["build"], dir);
    if (built.code !== 0) throw new Error(`fast build failed:\n${built.output}`);
  }
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { dir, origin: found, stop };
}

/** A request sent as written: fetch would normalise `..` away before it left. */
function rawGet(origin: string, path: string): { status: number; body: string } {
  const result = Bun.spawnSync([
    "curl",
    "-s",
    "--path-as-is",
    "-o",
    "-",
    "-w",
    "\n%{http_code}",
    `${origin}${path}`,
  ]);
  const text = result.stdout.toString();
  const cut = text.lastIndexOf("\n");
  return { status: Number(text.slice(cut + 1)), body: text.slice(0, cut) };
}

const apps: RunningApp[] = [];
const dirs: string[] = [];

afterAll(async () => {
  for (const app of apps) await app.stop();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command} - public/ files`, () => {
    let app: RunningApp;

    beforeAll(async () => {
      const dir = writeApp(`public-${command}`, APP);
      dirs.push(dir);
      // A folder link out of public/, made before the server starts.
      const outside = realpathSync(mkdtempSync(join(tmpdir(), "fast-public-outside-")));
      dirs.push(outside);
      writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
      symlinkSync(outside, join(dir, "public", "linked"));
      app = await serve(dir, command);
      apps.push(app);
    }, 90_000);

    // -------------------------------------------------------------------------
    // Task 1: served at the site root with the right MIME type
    // -------------------------------------------------------------------------

    it("serves a file at the site root with its MIME type", async () => {
      const robots = await fetch(`${app.origin}/robots.txt`);
      expect(robots.status).toBe(200);
      expect(robots.headers.get("content-type")).toStartWith("text/plain");
      expect(await robots.text()).toBe("User-agent: *\nAllow: /\n");

      const logo = await fetch(`${app.origin}/img/logo.png`);
      expect(logo.status).toBe(200);
      expect(logo.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await logo.arrayBuffer())).toEqual(PNG);

      const spaced = await fetch(`${app.origin}/my%20file.txt`);
      expect(await spaced.text()).toBe("spaced\n");
    });

    it("serves public/.well-known/, the one dot folder served", async () => {
      const response = await fetch(`${app.origin}/.well-known/security.txt`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toStartWith("text/plain");
      expect(await response.text()).toBe("Contact: mailto:security@example.com\n");
    });

    it("wins over a pattern route, and pages still render", async () => {
      expect(await (await fetch(`${app.origin}/robots.txt`)).text()).not.toContain("slug page");
      expect(await (await fetch(`${app.origin}/other`)).text()).toContain("slug page");
    });

    // -------------------------------------------------------------------------
    // Task 2: caching
    // -------------------------------------------------------------------------

    it("carries Cache-Control and an ETag, and a matching If-None-Match gets 304", async () => {
      const first = await fetch(`${app.origin}/robots.txt`);
      await first.text();
      const etag = first.headers.get("etag");
      expect(first.headers.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
      expect(etag).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
      const again = await fetch(`${app.origin}/robots.txt`, {
        headers: { "If-None-Match": etag ?? "" },
      });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");
    });

    it("answers HEAD with the headers and no body", async () => {
      const head = await fetch(`${app.origin}/robots.txt`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("etag")).not.toBeNull();
      expect(await head.text()).toBe("");
    });

    // -------------------------------------------------------------------------
    // Task 3: no middleware for a public file
    // -------------------------------------------------------------------------

    it("runs no middleware for a public file, while a page still runs it", async () => {
      expect((await fetch(`${app.origin}/robots.txt`)).headers.get("x-mw")).toBeNull();
      expect((await fetch(`${app.origin}/`)).headers.get("x-mw")).toBe("ran");
    });

    // -------------------------------------------------------------------------
    // Task 2: refused paths
    // -------------------------------------------------------------------------

    it("never serves a dotfile, a traversal or an encoded slash", () => {
      for (const path of [
        "/.env",
        "/%2eenv",
        "/.well-known/.env",
        "/.well-known/%2eenv",
        "/.well-known/../.env",
        "/img/../.env",
        "/img/%2e%2e/.env",
        "/../package.json",
        "/img%2flogo.png",
        "/img%2Flogo.png",
        "/img%5clogo.png",
        "/img%5C..%5C..%5C.env",
        "/..%5c..%5cpackage.json",
        "/robots.txt%00",
        "/robots.txt%00.png",
        "/%252e%252e/package.json",
        "/img/%252e%252e/%252e%252e/package.json",
        "/%252e%252e%252fpackage.json",
        "/%252eenv",
        "/linked/secret.txt",
        "/linked/../package.json",
      ]) {
        const answer = rawGet(app.origin, path);
        expect(answer.body, path).not.toContain("SECRET");
        expect(answer.body, path).not.toContain("OUTSIDE-SECRET");
        expect(answer.body, path).not.toContain('"name"');
        expect(answer.body.startsWith("\u0089PNG"), path).toBe(false);
      }
    });

    it("matches a name in its exact case", async () => {
      for (const path of ["/ROBOTS.TXT", "/Robots.txt", "/IMG/logo.png"]) {
        const response = await fetch(`${app.origin}${path}`);
        const body = await response.text();
        expect(body, path).not.toBe("User-agent: *\nAllow: /\n");
        expect(response.headers.get("etag"), path).toBeNull();
      }
    });

    it("answers If-None-Match with 304 for a file too large to hold in memory", async () => {
      const first = await fetch(`${app.origin}/big.bin`);
      expect((await first.arrayBuffer()).byteLength).toBe(300 * 1024);
      const etag = first.headers.get("etag") ?? "";
      expect(etag).not.toBe("");
      const again = await fetch(`${app.origin}/big.bin`, { headers: { "If-None-Match": etag } });
      expect(again.status).toBe(304);
      expect((await again.arrayBuffer()).byteLength).toBe(0);
    });

    it("does not answer POST with the file", async () => {
      const post = await fetch(`${app.origin}/robots.txt`, { method: "POST" });
      expect(await post.text()).not.toContain("User-agent");
    });
  });
}

describe("fast dev - framework paths come first", () => {
  it("public/@npm and public/@fast/core do not shadow the dev module paths", async () => {
    const dir = writeApp("public-shadow", {
      "routes/index.tsx": APP["routes/index.tsx"] as string,
      "public/@npm/shadow": "SHADOW\n",
      "public/@fast/core/index.ts": "SHADOW\n",
      "public/routes/index.tsx": "SHADOW\n",
    });
    dirs.push(dir);
    const app = await serve(dir, "dev");
    apps.push(app);
    for (const path of ["/@npm/shadow", "/@fast/core/index.ts", "/routes/index.tsx"]) {
      const response = await fetch(`${app.origin}${path}`);
      expect(await response.text(), path).not.toContain("SHADOW");
      expect(response.headers.get("content-type"), path).toContain("javascript");
    }
  }, 60_000);
});

describe("fast dev - public/ is read per request", () => {
  it("serves a file added after startup", async () => {
    const dir = writeApp("public-live", { "routes/index.tsx": APP["routes/index.tsx"] as string });
    dirs.push(dir);
    const app = await serve(dir, "dev");
    apps.push(app);
    expect((await fetch(`${app.origin}/late.txt`)).status).toBe(404);
    mkdirSync(join(dir, "public"), { recursive: true });
    writeFileSync(join(dir, "public", "late.txt"), "late\n");
    const late = await fetch(`${app.origin}/late.txt`);
    expect(late.status).toBe(200);
    expect(await late.text()).toBe("late\n");
  }, 60_000);

  it("never follows a symlink made after startup out of the folder", async () => {
    const dir = writeApp("public-late-link", {
      "routes/index.tsx": APP["routes/index.tsx"] as string,
      "public/inside.txt": "inside\n",
      "secret.txt": "LATE-SECRET\n",
    });
    dirs.push(dir);
    const app = await serve(dir, "dev");
    apps.push(app);
    symlinkSync(join(dir, "secret.txt"), join(dir, "public", "late-link.txt"));
    symlinkSync(dir, join(dir, "public", "late-dir"));
    symlinkSync(join(dir, "public", "inside.txt"), join(dir, "public", "late-inside.txt"));
    for (const path of ["/late-link.txt", "/late-dir/secret.txt", "/late-dir/package.json"]) {
      const response = await fetch(`${app.origin}${path}`);
      const body = await response.text();
      expect(body, path).not.toContain("LATE-SECRET");
      expect(body, path).not.toContain('"name"');
    }
    // A link that stays inside the folder is served like the file it names.
    expect(await (await fetch(`${app.origin}/late-inside.txt`)).text()).toBe("inside\n");
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 3: fast start holds small public files in memory
// ---------------------------------------------------------------------------

describe("fast start - public files in memory", () => {
  for (const [label, config, held] of [
    ["by default, a small file", undefined, true],
    ["publicMaxMemoryBytes: 0, no file", "export default { publicMaxMemoryBytes: 0 };\n", false],
  ] as const) {
    it(`${label} is read once at startup`, async () => {
      const dir = writeApp(`public-memory-${String(held)}`, {
        "routes/index.tsx": APP["routes/index.tsx"] as string,
        "public/robots.txt": "User-agent: *\n",
        ...(config === undefined ? {} : { "fast.config.ts": config }),
      });
      dirs.push(dir);
      const app = await serve(dir, "start");
      apps.push(app);
      const first = await fetch(`${app.origin}/robots.txt`);
      const etag = first.headers.get("etag") ?? "";
      expect(await first.text()).toBe("User-agent: *\n");
      rmSync(join(dir, ".fast", "dist", "public", "robots.txt"));
      const after = await fetch(`${app.origin}/robots.txt`);
      const body = await after.text();
      expect(after.status === 200 && Object.is(body, "User-agent: *\n")).toBe(held);
      if (held) {
        expect(after.headers.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
        const again = await fetch(`${app.origin}/robots.txt`, {
          headers: { "If-None-Match": etag },
        });
        expect(again.status).toBe(304);
        const head = await fetch(`${app.origin}/robots.txt`, { method: "HEAD" });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
      }
    }, 90_000);
  }

  it("an invalid publicMaxMemoryBytes stops fast start naming the setting", () => {
    const dir = writeApp("public-memory-bad", {
      "routes/index.tsx": APP["routes/index.tsx"] as string,
      "public/robots.txt": "x\n",
    });
    dirs.push(dir);
    expect(runCli(["build"], dir).code).toBe(0);
    writeFileSync(join(dir, "fast.config.ts"), 'export default { publicMaxMemoryBytes: "1mb" };\n');
    const result = runCli(["start", "--port", "39794"], dir);
    expect(result.code).toBe(1);
    expect(result.output).toContain("publicMaxMemoryBytes");
  }, 90_000);

  it("an invalid publicMaxMemoryBytes stops fast build naming the setting", () => {
    const dir = writeApp("public-memory-bad-build", {
      "routes/index.tsx": APP["routes/index.tsx"] as string,
      "public/robots.txt": "x\n",
      "fast.config.ts": "export default { publicMaxMemoryBytes: -1 };\n",
    });
    dirs.push(dir);
    const result = runCli(["build"], dir);
    expect(result.code).toBe(1);
    expect(result.output).toContain("publicMaxMemoryBytes");
  }, 90_000);
});

// ---------------------------------------------------------------------------
// Task 1: publicDir config and the build copy
// ---------------------------------------------------------------------------

describe("fast build - the public/ copy", () => {
  it("copies servable files into .fast/dist/public and leaves dotfiles out", () => {
    const dir = writeApp("public-build", APP);
    dirs.push(dir);
    const built = runCli(["build"], dir);
    expect(built.code, built.output).toBe(0);
    const out = join(dir, ".fast", "dist", "public");
    expect(readFileSync(join(out, "robots.txt"), "utf8")).toBe("User-agent: *\nAllow: /\n");
    expect(existsSync(join(out, "img", "logo.png"))).toBe(true);
    expect(existsSync(join(out, ".env"))).toBe(false);
    expect(existsSync(join(out, ".well-known", "security.txt"))).toBe(true);
    expect(existsSync(join(out, ".well-known", ".env"))).toBe(false);
  }, 90_000);
});

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command} - publicDir`, () => {
    it('publicDir: "static" serves that folder instead', async () => {
      const dir = writeApp(`public-static-${command}`, {
        "routes/index.tsx": APP["routes/index.tsx"] as string,
        "fast.config.ts": 'export default { publicDir: "static" };\n',
        "static/hello.txt": "from static\n",
        "public/robots.txt": "unused\n",
      });
      dirs.push(dir);
      const app = await serve(dir, command);
      apps.push(app);
      expect(await (await fetch(`${app.origin}/hello.txt`)).text()).toBe("from static\n");
      expect((await fetch(`${app.origin}/robots.txt`)).status).toBe(404);
    }, 90_000);

    it("publicDir: false serves nothing from public/", async () => {
      const dir = writeApp(`public-off-${command}`, {
        "routes/index.tsx": APP["routes/index.tsx"] as string,
        "fast.config.ts": "export default { publicDir: false };\n",
        "public/robots.txt": "off\n",
      });
      dirs.push(dir);
      const app = await serve(dir, command);
      apps.push(app);
      expect((await fetch(`${app.origin}/robots.txt`)).status).toBe(404);
      if (command === "start") {
        expect(existsSync(join(dir, ".fast", "dist", "public"))).toBe(false);
      }
    }, 90_000);
  });
}

describe("fast dev and fast build - an invalid publicDir", () => {
  for (const command of ["dev", "build"]) {
    it(`${command} stops naming the setting`, () => {
      const dir = writeApp(`public-bad-${command}`, {
        "routes/index.tsx": APP["routes/index.tsx"] as string,
        "fast.config.ts": 'export default { publicDir: "../outside" };\n',
      });
      dirs.push(dir);
      const result = runCli([command, "--port", "39795"], dir);
      expect(result.code).toBe(1);
      expect(result.output).toContain("publicDir");
    }, 90_000);
  }
});

// ---------------------------------------------------------------------------
// Task 2: a route and a public file at one URL
// ---------------------------------------------------------------------------

describe("fast dev and fast build - a route and a public file at one URL", () => {
  for (const command of ["dev", "build"]) {
    it(`${command} fails naming both paths`, () => {
      const dir = writeApp(`public-clash-${command}`, {
        "routes/index.tsx": APP["routes/index.tsx"] as string,
        "routes/robots.txt.ts": `export function GET() { return new Response("route"); }\n`,
        "public/robots.txt": "file\n",
      });
      dirs.push(dir);
      // A port nothing binds: were the check missing, dev would serve until the timeout.
      const result = runCli([command, "--port", "39796"], dir);
      expect(result.code).toBe(1);
      expect(result.output).toContain("public/robots.txt");
      expect(result.output).toContain("routes/robots.txt.ts");
      expect(result.output).toContain("/robots.txt");
      expect(result.output).not.toContain("Server active");
    }, 90_000);
  }
});
