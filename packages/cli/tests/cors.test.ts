import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-107: cors() against a real `fast dev` and `fast start`, where the middleware
// is composed into the server's routes rather than called by a test.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

type Command = "dev" | "start";

interface StartedApp {
  origin: string;
  stop: () => Promise<void>;
}

function writeApp(name: string, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  function write(rel: string, body: string): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  write("fast.config.ts", withOptionalValidation(files["fast.config.ts"]));
  return dir;
}

function build(dir: string): void {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
}

// These fixtures post bodies to plain handlers: PRD-145's schema requirement is not under test, so each runs under validation: "optional".
function withOptionalValidation(config = "export default {};\n"): string {
  return config.replace("export default {", 'export default { validation: "optional",');
}

async function startApp(
  name: string,
  files: Record<string, string>,
  command: Command,
): Promise<StartedApp> {
  const dir = writeApp(name, files);
  if (Object.is(command, "start")) build(dir);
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
    rmSync(dir, { recursive: true, force: true });
  };
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

const ALLOWED = "http://app.test";

const API_APP: Record<string, string> = {
  "routes/api/_middleware.ts":
    `import { cors } from "@fast/core/server";\n` +
    `export default cors({ origin: "${ALLOWED}", headers: ["content-type"], ` +
    `exposeHeaders: ["x-total"] });\n`,
  "routes/api/items.ts":
    `export function GET() {\n` +
    `  return Response.json([1, 2], { headers: { "x-total": "2", vary: "Accept" } });\n` +
    `}\n` +
    `export function POST({ body }) { return { got: body }; }\n`,
  "routes/api/boom.ts": `export function GET() { throw new Error("boom"); }\n`,
  "routes/open.ts": `export function GET() { return { open: true }; }\n`,
};

const ROOT_APP: Record<string, string> = {
  "routes/_middleware.ts":
    `import { cors } from "@fast/core/server";\n` + `export default cors({ origin: "*" });\n`,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "server/hello.server.ts":
    `import { rpc } from "@fast/core/server";\n` + `export const hello = rpc(async () => "hi");\n`,
};

function preflightInit(origin: string): RequestInit {
  return {
    method: "OPTIONS",
    headers: {
      origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  };
}

function corsHeaderNames(response: Response): string[] {
  return [...response.headers.keys()].filter((name) => name.startsWith("access-control-"));
}

for (const command of ["dev", "start"] as const) {
  describe(`cors(): under fast ${command}`, () => {
    let api: StartedApp;
    let root: StartedApp;

    beforeAll(async () => {
      [api, root] = await Promise.all([
        startApp(`cors-api-${command}`, API_APP, command),
        startApp(`cors-root-${command}`, ROOT_APP, command),
      ]);
    }, 90_000);

    afterAll(async () => {
      await Promise.all([api?.stop(), root?.stop()]);
    });

    it("a cross-origin GET: echoed origin, Vary added to the route's own, headers kept", async () => {
      const res = await fetch(`${api.origin}/api/items`, { headers: { origin: ALLOWED } });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([1, 2]);
      expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED);
      expect(res.headers.get("access-control-expose-headers")).toBe("x-total");
      expect(res.headers.get("x-total")).toBe("2");
      // fast start compresses JSON, so it varies on Accept-Encoding too (PRD-143).
      expect(res.headers.get("vary")).toBe(
        Object.is(command, "start") ? "Accept, Origin, Accept-Encoding" : "Accept, Origin",
      );
    });

    it("a cross-origin POST: the route answers, with the headers", async () => {
      const res = await fetch(`${api.origin}/api/items`, {
        method: "POST",
        headers: { origin: ALLOWED, "content-type": "application/json" },
        body: JSON.stringify({ a: 1 }),
      });
      expect(await res.json()).toEqual({ got: { a: 1 } });
      expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED);
    });

    it("a preflight on a route with no OPTIONS export: 204 from cors(), not the Allow answer", async () => {
      const res = await fetch(`${api.origin}/api/items`, preflightInit(ALLOWED));
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED);
      expect(res.headers.get("access-control-allow-methods")).toBe(
        "GET,HEAD,PUT,PATCH,POST,DELETE",
      );
      expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
      expect(res.headers.get("access-control-max-age")).toBe("600");
      expect(res.headers.get("allow")).toBeNull();
    });

    it("a disallowed origin: no CORS headers, the request otherwise served", async () => {
      const get = await fetch(`${api.origin}/api/items`, {
        headers: { origin: "http://evil.test" },
      });
      expect(await get.json()).toEqual([1, 2]);
      expect(corsHeaderNames(get)).toEqual([]);
      const preflight = await fetch(`${api.origin}/api/items`, preflightInit("http://evil.test"));
      expect(preflight.status).toBe(204);
      expect(corsHeaderNames(preflight)).toEqual([]);
    });

    it("error and not-found answers under the folder carry the headers", async () => {
      const boom = await fetch(`${api.origin}/api/boom`, { headers: { origin: ALLOWED } });
      expect(boom.status).toBe(500);
      expect(boom.headers.get("access-control-allow-origin")).toBe(ALLOWED);
      const missing = await fetch(`${api.origin}/api/nowhere`, { headers: { origin: ALLOWED } });
      expect(missing.status).toBe(404);
      expect(missing.headers.get("access-control-allow-origin")).toBe(ALLOWED);
    });

    it("folder scoping: a route outside /api gets nothing", async () => {
      const res = await fetch(`${api.origin}/open`, { headers: { origin: ALLOWED } });
      expect(await res.json()).toEqual({ open: true });
      expect(corsHeaderNames(res)).toEqual([]);
      // Only fast start's own Accept-Encoding (PRD-143), never Origin.
      expect(res.headers.get("vary")).toBe(Object.is(command, "start") ? "Accept-Encoding" : null);
    });

    it("a root cors() covers pages, and never the rpc endpoint", async () => {
      const page = await fetch(`${root.origin}/`, { headers: { origin: ALLOWED } });
      expect(await page.text()).toContain("home");
      expect(page.headers.get("access-control-allow-origin")).toBe("*");

      const rpc = await fetch(`${root.origin}/__fast/rpc`, {
        method: "POST",
        headers: { origin: ALLOWED, "content-type": "application/json" },
        body: JSON.stringify({ id: "nope", args: [] }),
      });
      expect(rpc.status).toBe(400);
      expect(corsHeaderNames(rpc)).toEqual([]);
      const preflight = await fetch(`${root.origin}/__fast/rpc`, preflightInit(ALLOWED));
      expect(corsHeaderNames(preflight)).toEqual([]);
    });
  });
}

describe('cors(): credentials with "*" fails at startup', () => {
  const files = {
    "routes/_middleware.ts":
      `import { cors } from "@fast/core/server";\n` +
      `export default cors({ origin: "*", credentials: true });\n`,
    "routes/index.ts": `export function GET() { return { ok: true }; }\n`,
  };

  it("fast start: exits non-zero and names the problem", async () => {
    const dir = writeApp("cors-star-start", files);
    try {
      build(dir);
      const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      const timer = setTimeout(() => proc.kill(), 15_000);
      const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
      clearTimeout(timer);
      expect(code).not.toBe(0);
      expect(stderr).toContain('credentials: true with origin "*"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("fast dev: logs the problem and refuses to serve the app", async () => {
    const app = await startApp("cors-star-dev", files, "dev");
    try {
      const res = await fetch(`${app.origin}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("refuses credentials: true with origin");
    } finally {
      await app.stop();
    }
  }, 60_000);
});
