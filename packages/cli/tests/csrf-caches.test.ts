import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-143 review: a page whose render called csrfToken() holds one visitor's token, so no
// cache may keep it for the next visitor, and it goes out uncompressed and private.
// One app per render mode a page cache serves: static (prerendered or filled at runtime),
// ISR and PPR, with the token read in a loader or in the render itself.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const FILLER = JSON.stringify("Fast compresses what it sends. ".repeat(100));

function formPage(mode: string, where: "loader" | "render"): string {
  const head =
    `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
    `export const renderMode = ${JSON.stringify(mode)};\n`;
  if (Object.is(where, "loader")) {
    return (
      head +
      `export function loader() { return { csrf: csrfToken() }; }\n` +
      `export default function Form({ data }) {\n` +
      `  return <form method="post"><input type="hidden" name={CSRF_FIELD} value={data.csrf} />` +
      `<p>{${FILLER}}</p></form>;\n}\n`
    );
  }
  return (
    head +
    `export default function Form() {\n` +
    `  return <form method="post"><input type="hidden" name={CSRF_FIELD} value={csrfToken()} />` +
    `<p>{${FILLER}}</p></form>;\n}\n`
  );
}

const PAGES: Record<string, string> = {
  "routes/static-loader.tsx": formPage("static", "loader"),
  "routes/static-render.tsx": formPage("static", "render"),
  "routes/isr-loader.tsx": formPage("isr", "loader"),
  "routes/isr-render.tsx": formPage("isr", "render"),
  "routes/ppr-loader.tsx": formPage("ppr", "loader"),
  "routes/ppr-render.tsx": formPage("ppr", "render"),
  "routes/ppr-hole.tsx":
    `import { Dynamic } from "@fast/core";\n` +
    `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
    `export const renderMode = "ppr";\n` +
    `function Field() { return <input type="hidden" name={CSRF_FIELD} value={csrfToken()} />; }\n` +
    `export default function Form() {\n` +
    `  return <form method="post"><p>{${FILLER}}</p>` +
    `<Dynamic fallback={<i>wait</i>}><Field /></Dynamic></form>;\n}\n`,
  "routes/ssr-loader.tsx": formPage("ssr", "loader"),
  // A GET handler fast start might prove constant and serve as a static Response (PRD-68).
  "routes/api/token.ts":
    `import { csrfToken } from "@fast/core/server";\n` +
    `export function GET() { return { csrf: csrfToken(), filler: ${FILLER} }; }\n`,
};

interface StartedApp {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function startApp(): Promise<StartedApp> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-csrf-caches-")));
  function write(rel: string, body: string): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "csrf-caches", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write("fast.config.ts", `export default { validation: "optional" };\n`);
  for (const [rel, body] of Object.entries(PAGES)) write(rel, body);

  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = built.stdout.toString();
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
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast start did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

interface Visit {
  status: number;
  headers: Headers;
  body: string;
  /** The token cookie this visit was given, as `name=value`, or "" when none was set. */
  setCookie: string;
}

async function visit(origin: string, path: string, cookie = ""): Promise<Visit> {
  const headers: Record<string, string> = { "accept-encoding": "br, gzip" };
  if (!Object.is(cookie, "")) headers.cookie = cookie;
  const res = await fetch(`${origin}${path}`, { headers, decompress: false } as RequestInit);
  const pair = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return { status: res.status, headers: res.headers, body: await res.text(), setCookie: pair };
}

function tokenOf(cookiePair: string): string {
  return cookiePair.slice(cookiePair.indexOf("=") + 1);
}

describe("csrfToken() in a cached render mode: each visitor gets their own token", () => {
  let app: StartedApp;
  beforeAll(async () => {
    app = await startApp();
  }, 90_000);
  afterAll(async () => {
    await app.stop();
  });

  for (const path of [
    "/static-loader",
    "/static-render",
    "/isr-loader",
    "/isr-render",
    "/ppr-loader",
    "/ppr-render",
    "/ppr-hole",
    "/ssr-loader",
    "/api/token",
  ]) {
    it(`${path}: never shared, uncompressed, private`, async () => {
      // Twice each, so a cache filled by the first visit would serve the second.
      const ada = await visit(app.origin, path);
      const bob = await visit(app.origin, path);
      for (const first of [ada, bob]) {
        expect(first.status).toBe(200);
        expect(first.setCookie).toContain("csrf");
        expect(first.body).toContain(tokenOf(first.setCookie));
      }
      expect(tokenOf(ada.setCookie)).not.toBe(tokenOf(bob.setCookie));
      expect(bob.body).not.toContain(tokenOf(ada.setCookie));

      // Ada again, with her cookie: her token is read, not written, so no Set-Cookie.
      const again = await visit(app.origin, path, ada.setCookie);
      expect(again.headers.get("set-cookie")).toBeNull();
      expect(again.body).toContain(tokenOf(ada.setCookie));
      expect(again.body).not.toContain(tokenOf(bob.setCookie));

      for (const res of [ada, bob, again]) {
        expect(res.headers.get("content-encoding")).toBeNull();
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        // A PPR page's shell, which holds no token, may be a HIT; its hole is rendered per
        // request, as the token checks above show.
        if (!Object.is(path, "/ppr-hole")) {
          expect(res.headers.get("x-fast-cache") ?? "BYPASS").not.toBe("HIT");
        }
      }
    });
  }
});
