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

import { readTitleConfig, titleTag } from "../src/title-config";

// PRD-125 task 2: fast.config.ts `title` and `titleTemplate`, and the config
// title in the document shell of fast dev, fast start and fast build.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const TRICKY = `Tom & Jerry <Live> "HD"`;
const TRICKY_TAG = `<title>Tom &amp; Jerry &lt;Live&gt; "HD"</title>`;

const PAGES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/loaded.tsx": `export function loader() { return { n: 1 }; }

export default function Loaded() { return <p>loaded</p>; }
`,
  "routes/fixed.tsx": `export const renderMode = "static";

export default function Fixed() { return <p>fixed</p>; }
`,
};

function configFile(body: string): Record<string, string> {
  return { "fast.config.ts": `export default ${body};\n` };
}

function writeApp(name: string, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name, type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    ...PAGES,
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function build(dir: string): { exitCode: number; output: string } {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  return { exitCode: built.exitCode, output: built.stdout.toString() + built.stderr.toString() };
}

interface Server {
  origin: string;
  stop(): Promise<void>;
}

async function serve(dir: string, command: "dev" | "start"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) out += decoder.decode(chunk);
  });
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await Promise.all(reading);
  };
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

/** Runs a command that should refuse to start, and returns its exit code and output. */
async function refused(
  dir: string,
  command: "dev" | "start",
): Promise<{ exitCode: number; output: string }> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 20_000);
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exitCode = await proc.exited;
  clearTimeout(timer);
  return { exitCode, output: stdout + stderr };
}

async function titleOf(origin: string, path: string): Promise<string | undefined> {
  const res = await fetch(`${origin}${path}`);
  expect(res.status).toBe(200);
  return /<title>[^]*?<\/title>/.exec(await res.text())?.[0];
}

// ---------------------------------------------------------------------------
// Task 2: config validation
// ---------------------------------------------------------------------------

describe("readTitleConfig() — fast.config.ts title and titleTemplate", () => {
  it("is empty with no config or neither key", () => {
    expect(readTitleConfig(undefined)).toEqual({});
    expect(readTitleConfig({})).toEqual({});
  });

  it("accepts a string title, a one-%s template and titleTemplate false", () => {
    expect(readTitleConfig({ title: "Riffline", titleTemplate: "%s | Riffline" })).toEqual({
      title: "Riffline",
      titleTemplate: "%s | Riffline",
    });
    expect(readTitleConfig({ titleTemplate: false })).toEqual({ titleTemplate: false });
  });

  it("refuses a title that is not a string, naming the field", () => {
    expect(() => readTitleConfig({ title: 42 })).toThrow("fast.config.ts title must be a string");
    expect(() => readTitleConfig({ title: () => "x" })).toThrow(
      "fast.config.ts title must be a string",
    );
  });

  it("refuses a titleTemplate without exactly one %s, or of another type, naming the field", () => {
    for (const bad of ["Riffline", "%s | %s", true, 3, null]) {
      expect(() => readTitleConfig({ titleTemplate: bad })).toThrow(
        'fast.config.ts titleTemplate must be a string containing exactly one "%s", or false',
      );
    }
  });
});

describe("titleTag() — the shell's <title>", () => {
  it("no title — the byte-for-byte default", () => {
    expect(titleTag(undefined)).toBe("<title>Fast App</title>");
  });

  it("escapes &, < and > in the title text", () => {
    expect(titleTag(TRICKY)).toBe(TRICKY_TAG);
  });
});

// ---------------------------------------------------------------------------
// Task 2: dev, start and build carry the config title
// ---------------------------------------------------------------------------

describe("fast dev — the config title in the shell", () => {
  let dir: string;
  let dev: Server;

  beforeAll(async () => {
    dir = writeApp("title-dev", configFile(JSON.stringify({ title: TRICKY })));
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the escaped config title on a plain page and a page with a loader", async () => {
    expect(await titleOf(dev.origin, "/")).toBe(TRICKY_TAG);
    expect(await titleOf(dev.origin, "/loaded")).toBe(TRICKY_TAG);
  });
});

describe("fast build and fast start — the config title", () => {
  let dir: string;
  let start: Server;

  beforeAll(async () => {
    dir = writeApp(
      "title-start",
      configFile(JSON.stringify({ title: TRICKY, titleTemplate: "%s | Site" })),
    );
    const built = build(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serve(dir, "start");
  });

  afterAll(async () => {
    await start.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the escaped config title, untemplated, into the pre-rendered file", () => {
    const file = join(dir, ".fast", "dist", "static", "fixed", "index.html");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(TRICKY_TAG);
  });

  it("serves the same title for a plain page, a loader page and the static page", async () => {
    expect(await titleOf(start.origin, "/")).toBe(TRICKY_TAG);
    expect(await titleOf(start.origin, "/loaded")).toBe(TRICKY_TAG);
    expect(await titleOf(start.origin, "/fixed")).toBe(TRICKY_TAG);
  });
});

describe("no config title — output unchanged", () => {
  let dir: string;
  let dev: Server;
  let start: Server;

  beforeAll(async () => {
    dir = writeApp("title-none", {});
    const built = build(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serve(dir, "start");
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    await start.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("dev, start and the static file all say Fast App", async () => {
    const file = join(dir, ".fast", "dist", "static", "fixed", "index.html");
    expect(readFileSync(file, "utf8")).toContain("<title>Fast App</title>");
    for (const origin of [dev.origin, start.origin]) {
      for (const path of ["/", "/loaded", "/fixed"]) {
        expect(await titleOf(origin, path)).toBe("<title>Fast App</title>");
      }
    }
  });
});

describe("a bad title config — dev, start and build refuse to run", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("title-bad", configFile(`{ titleTemplate: "Site" }`));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build exits 1 naming titleTemplate", () => {
    const built = build(dir);
    expect(built.exitCode).toBe(1);
    expect(built.output).toContain("fast.config.ts titleTemplate");
  });

  it("fast dev and fast start exit 1 naming titleTemplate", async () => {
    for (const command of ["dev", "start"] as const) {
      const run = await refused(dir, command);
      expect(run.exitCode).toBe(1);
      expect(run.output).toContain("fast.config.ts titleTemplate");
    }
  });

  it("fast dev exits 1 naming title for a non-string title", async () => {
    writeFileSync(join(dir, "fast.config.ts"), `export default { title: 42 };\n`);
    const run = await refused(dir, "dev");
    expect(run.exitCode).toBe(1);
    expect(run.output).toContain("fast.config.ts title must be a string");
  });
});
