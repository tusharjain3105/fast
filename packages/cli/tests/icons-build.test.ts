import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-131 Task 1: only the icons a page imports reach the client bundle, and an
// icon import that cannot resolve fails `fast build` naming the import.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const LUCIDE = JSON.parse(
  readFileSync(join(REPO, "node_modules", "@iconify-json", "lucide", "icons.json"), "utf8"),
) as { icons: Record<string, { body: string }> };

function firstPath(icon: string): string {
  return /d="([^"]+)"/.exec(LUCIDE.icons[icon]?.body ?? "")?.[1] ?? "";
}

function writeApp(page: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-icons-build-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  mkdirSync(join(dir, "node_modules", "@iconify-json"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  symlinkSync(
    join(REPO, "node_modules", "@iconify-json", "lucide"),
    join(dir, "node_modules", "@iconify-json", "lucide"),
  );
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "icons-build", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    "routes/index.tsx": page,
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function clientJs(dir: string): string {
  const root = join(dir, ".fast", "dist", "client");
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".js")) out.push(readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return out.join("\n");
}

function build(dir: string): { exitCode: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir, timeout: 120_000 });
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` };
}

const PAGES = {
  // Imports from @fast/core like an icon module does, so both split into the same chunks.
  none: `import { state } from "@fast/core";\nexport default function Home() { const n = state(0); return <p>{n.value}</p>; }\n`,
  named: `import { state } from "@fast/core";\nimport { House } from "~icons/lucide";\nexport default function Home() { const n = state(0); return <p>{n.value}<House /></p>; }\n`,
  path: `import { state } from "@fast/core";\nimport House from "~icons/lucide/house";\nexport default function Home() { const n = state(0); return <p>{n.value}<House /></p>; }\n`,
  three: `import { state } from "@fast/core";\nimport { House, Bell, Star } from "~icons/lucide";\nexport default function Home() { const n = state(0); return <p>{n.value}<House /><Bell /><Star /></p>; }\n`,
};

describe("fast build: icon bundle size", () => {
  const dirs: Record<string, string> = {};
  const bundles: Record<string, string> = {};

  beforeAll(() => {
    for (const [name, page] of Object.entries(PAGES)) {
      dirs[name] = writeApp(page);
      const result = build(dirs[name] as string);
      if (result.exitCode !== 0) throw new Error(`build ${name} failed:\n${result.output}`);
      bundles[name] = clientJs(dirs[name] as string);
    }
    const size = (name: string): number => Buffer.byteLength(bundles[name] as string);
    console.log(
      `[icons] client bytes: none ${size("none")}, one icon ${size("named")}, three icons ${size("three")}`,
    );
  }, 300_000);
  afterAll(() => {
    for (const dir of Object.values(dirs)) rmSync(dir, { recursive: true, force: true });
  });

  it("one icon adds its own path data and a small runtime, nothing else", () => {
    const added =
      Buffer.byteLength(bundles.named as string) - Buffer.byteLength(bundles.none as string);
    expect(bundles.named).toContain(firstPath("house"));
    // house's two paths, its attributes and the _icon helper.
    expect(added).toBeLessThan(LUCIDE.icons.house!.body.length + 1500);
  });

  it("no other icon of the set ships", () => {
    for (const other of ["house-plus", "bell", "star", "menu"]) {
      expect(bundles.named?.includes(firstPath(other))).toBe(false);
    }
  });

  it("the named form and the path form ship the same bundle size", () => {
    expect(Buffer.byteLength(bundles.named as string)).toBe(
      Buffer.byteLength(bundles.path as string),
    );
  });

  it("each further icon adds about its own data", () => {
    const perIcon =
      (Buffer.byteLength(bundles.three as string) - Buffer.byteLength(bundles.named as string)) / 2;
    expect(perIcon).toBeLessThan(600);
    expect(bundles.three).toContain(firstPath("star"));
  });
});

describe("fast build: an icon that cannot resolve", () => {
  let dir: string;
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("fails naming the import and the install command", () => {
    dir = writeApp(
      `import Bolt from "~icons/mdi/flash";\nexport default function Home() { return <Bolt />; }\n`,
    );
    const result = build(dir);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain('import Bolt from "~icons/mdi/flash"');
    expect(result.output).toContain("bun add -d @iconify-json/mdi");
  }, 120_000);
});
