import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-112 Task 2: a compiler error is never served untransformed.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

// bind: on a plain local const is a compile error on line 3.
const BROKEN = `const fixed = "x";
export default function Broken() {
  return <input bind:value={fixed} />;
}
`;

function writeApp(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-compile-error-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name: "compile-error", type: "module" }),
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

const MESSAGE = /broken\.tsx:3:\d+: bind:value needs something it can write to/;

describe("fast dev - a compile error", () => {
  let dir: string;
  let origin: string;
  let proc: ReturnType<typeof Bun.spawn>;
  let out = "";
  let reading: Promise<void>[] = [];

  beforeAll(async () => {
    dir = writeApp({
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "routes/broken.tsx": BROKEN,
      "components/broken.tsx": BROKEN,
      "routes/_unparsable.ts": `export const SECRET_KEY = "SECRET";\nexport const x = ;\n`,
    });
    proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const decoder = new TextDecoder();
    reading = [proc.stdout, proc.stderr].map(async (stream) => {
      for await (const chunk of stream as ReadableStream<Uint8Array>) {
        out += decoder.decode(chunk);
      }
    });
    const deadline = Date.now() + 20_000;
    let found: string | undefined;
    while (found === undefined && Date.now() < deadline) {
      found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
      if (found === undefined) await Bun.sleep(25);
    }
    if (found === undefined) throw new Error(`fast dev did not come up:\n${out}`);
    origin = found;
  });

  afterAll(async () => {
    proc.kill();
    await proc.exited;
    await Promise.all(reading);
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers the page with the dev error page naming file, line and message", async () => {
    const res = await fetch(`${origin}/broken`);
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("<!doctype html>");
    expect(body).toMatch(MESSAGE);
  });

  it("says the same in the terminal", async () => {
    await fetch(`${origin}/broken`);
    expect(out).toMatch(MESSAGE);
    expect(out).not.toContain("serving it untransformed");
  });

  it("other pages still render", async () => {
    const res = await fetch(`${origin}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("home");
  });

  it("never serves a route module unstripped when stripping its exports fails", async () => {
    const res = await fetch(`${origin}/routes/_unparsable.ts`);
    const body = await res.text();
    expect(body).not.toContain("SECRET");
    expect(body).toMatch(/throw new Error\(/);
    expect(body).toMatch(/unparsable\.ts:2:\d+/);
  });

  for (const path of ["/routes/broken.tsx", "/components/broken.tsx"]) {
    it(`never serves ${path} untransformed to the browser`, async () => {
      const res = await fetch(`${origin}${path}`);
      const body = await res.text();
      // The untransformed module would carry the JSX, transpiled or not.
      expect(body).not.toContain("bind:value={fixed}");
      expect(body).not.toMatch(/"bind:value":\s*fixed/);
      expect(body).toMatch(/throw new Error\(/);
      expect(body).toMatch(MESSAGE);
    });
  }
});

describe("fast build - a compile error", () => {
  it("exits non-zero with the message", () => {
    const dir = writeApp({
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "routes/broken.tsx": BROKEN,
    });
    try {
      const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir, timeout: 60_000 });
      const output = `${result.stdout.toString()}${result.stderr.toString()}`;
      expect(result.exitCode).not.toBe(0);
      expect(output).toMatch(MESSAGE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 70_000);
});
