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

import {
  DEFAULT_DOCUMENT_CONFIG,
  htmlOpenTag,
  readDocumentConfig,
  viewportTag,
} from "../src/document-config";

// PRD-126 task 3: `<html lang>` and the viewport meta in the shells of fast dev,
// fast start and fast build, from fast.config.ts or the defaults, or left out.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const DEFAULT_VIEWPORT_TAG = '<meta name="viewport" content="width=device-width, initial-scale=1">';

const PAGES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/fixed.tsx": `export const renderMode = "static";

export default function Fixed() { return <p>fixed</p>; }
`,
};

function writeApp(name: string, config: string | null): string {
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
    ...(config === null ? {} : { "fast.config.ts": config }),
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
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

async function page(origin: string, path: string): Promise<string> {
  const res = await fetch(`${origin}${path}`);
  expect(res.status).toBe(200);
  return res.text();
}

// ---------------------------------------------------------------------------
// Task 3: lang and viewport
// ---------------------------------------------------------------------------

describe("readDocumentConfig(): lang and viewport", () => {
  it("defaults to en and the device-width viewport", () => {
    expect(readDocumentConfig(undefined)).toEqual({
      lang: "en",
      viewport: "width=device-width, initial-scale=1",
      preferences: [],
      preferenceHead: "",
    });
  });

  it("takes configured strings and false", () => {
    expect(readDocumentConfig({ lang: "fr", viewport: false })).toEqual({
      lang: "fr",
      viewport: false,
      preferences: [],
      preferenceHead: "",
    });
  });

  it("writes the tags, escaped, or leaves them out for false", () => {
    expect(htmlOpenTag({ ...DEFAULT_DOCUMENT_CONFIG, lang: 'a"b', viewport: false })).toBe(
      '<html lang="a&quot;b">',
    );
    expect(htmlOpenTag({ ...DEFAULT_DOCUMENT_CONFIG, lang: false, viewport: false })).toBe(
      "<html>",
    );
    expect(viewportTag({ ...DEFAULT_DOCUMENT_CONFIG, lang: false, viewport: "width=1&2" })).toBe(
      '<meta name="viewport" content="width=1&amp;2">',
    );
    expect(viewportTag({ ...DEFAULT_DOCUMENT_CONFIG, lang: false, viewport: false })).toBe("");
  });
});

const VARIANTS: Array<{
  name: string;
  config: string | null;
  html: string;
  viewport: string | null;
}> = [
  { name: "defaults", config: null, html: '<html lang="en">', viewport: DEFAULT_VIEWPORT_TAG },
  {
    name: "configured",
    config: `import { defineConfig } from "@fast/core/config";

export default defineConfig({ lang: "fr-CA", viewport: "width=500, initial-scale=1" });
`,
    html: '<html lang="fr-CA">',
    viewport: '<meta name="viewport" content="width=500, initial-scale=1">',
  },
  {
    name: "off",
    config: "export default { lang: false, viewport: false };\n",
    html: "<html>",
    viewport: null,
  },
];

for (const variant of VARIANTS) {
  describe(`lang and viewport, ${variant.name}: dev, start and the static file agree`, () => {
    let dir: string;
    let dev: Server;
    let start: Server;

    beforeAll(async () => {
      dir = writeApp(`document-${variant.name}`, variant.config);
      const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
      expect(built.exitCode, built.stdout.toString() + built.stderr.toString()).toBe(0);
      start = await serve(dir, "start");
      dev = await serve(dir, "dev");
    }, 90_000);

    afterAll(async () => {
      await start?.stop();
      await dev?.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    function expectShell(html: string): void {
      expect(html).toContain(variant.html);
      if (variant.viewport === null) expect(html).not.toContain('name="viewport"');
      else expect(html).toContain(variant.viewport);
    }

    it("fast dev writes them on a server-rendered page", async () => {
      expectShell(await page(dev.origin, "/"));
      expectShell(await page(dev.origin, "/fixed"));
    });

    it("fast start writes them on a server-rendered page and the static page", async () => {
      expectShell(await page(start.origin, "/"));
      expectShell(await page(start.origin, "/fixed"));
    });

    it("fast build writes them into the pre-rendered file", () => {
      expectShell(
        readFileSync(join(dir, ".fast", "dist", "static", "fixed", "index.html"), "utf8"),
      );
    });
  });
}
