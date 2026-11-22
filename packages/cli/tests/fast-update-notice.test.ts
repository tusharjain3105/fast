import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { fastUpdateNoticeEnabled } from "../src/dev-config";
import { fastPackageRoots, fastUpdateNotice, watchFastUpdates } from "../src/fast-update-notice";
import { inlineBlocks } from "./helpers/inline-blocks";

// PRD-122: fast dev loads Fast's own server code once, so it says when that code
// changed underneath it instead of quietly running the old copy.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const NOTICE = "Fast was updated";

function writeApp(config?: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-update-notice-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "update-notice", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    // ssr: the notice carries a per-request nonce, which a static page's sealed blocks do not (PRD-160).
    "routes/index.tsx": `export const renderMode = "ssr";\nexport default function Home() { return <p>home</p>; }\n`,
    // A stand-in for an installed Fast package, so the test edits a copy rather
    // than the framework source every other suite is running.
    "node_modules/@fast/session/package.json": JSON.stringify({ name: "@fast/session" }),
    "node_modules/@fast/session/src/index.ts": "export const version = 1;\n",
    ...(config === undefined ? {} : { "fast.config.ts": config }),
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

interface DevServer {
  origin: string;
  output(): string;
  stop(): Promise<void>;
}

async function startDev(dir: string): Promise<DevServer> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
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
  if (found === undefined) {
    proc.kill();
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  // The file watchers start once the server is up, and an OS watcher can miss a
  // write made the instant it opens.
  await Bun.sleep(500);
  return {
    origin: found,
    output: () => out,
    stop: async () => {
      proc.kill();
      await proc.exited;
      await Promise.all(reading);
    },
  };
}

/** Resolves once `seen` has not grown for 400ms, or after 3s. */
async function quiet(seen: readonly string[]): Promise<void> {
  const deadline = Date.now() + 3_000;
  let length = -1;
  while (length !== seen.length && Date.now() < deadline) {
    length = seen.length;
    await Bun.sleep(400);
  }
}

/** Polls `done` every 25ms for up to 5s, so a slow watcher fails on the assertion, not a sleep. */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!done() && Date.now() < deadline) await Bun.sleep(25);
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

// ---------------------------------------------------------------------------
// Task 1: the config switch and the pieces
// ---------------------------------------------------------------------------

describe("fastUpdateNoticeEnabled() - fast.config.ts dev.fastUpdateNotice", () => {
  it("is on with no config, no dev key, or anything but false", () => {
    expect(fastUpdateNoticeEnabled(undefined)).toBe(true);
    expect(fastUpdateNoticeEnabled({})).toBe(true);
    expect(fastUpdateNoticeEnabled({ dev: {} })).toBe(true);
    expect(fastUpdateNoticeEnabled({ dev: { fastUpdateNotice: true } })).toBe(true);
  });

  it("is off for dev: { fastUpdateNotice: false }", () => {
    expect(fastUpdateNoticeEnabled({ dev: { fastUpdateNotice: false } })).toBe(false);
  });
});

describe("fastUpdateNotice() - the message", () => {
  it("names the file and says to restart", () => {
    expect(fastUpdateNotice("@fast/core/src/index.ts")).toBe(
      "Fast was updated (@fast/core/src/index.ts); restart `fast dev` to use it.",
    );
  });
});

describe("fastPackageRoots() - where Fast's server code was loaded from", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp();
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("lists the CLI's own packages and the app's @fast/* once each, through symlinks", () => {
    const roots = fastPackageRoots(join(REPO, "packages", "cli"), dir);
    const names = roots.map((root) => root.name).toSorted();
    expect(names).toEqual(["@fast/cli", "@fast/compiler", "@fast/core", "@fast/session"]);
    const core = roots.find((root) => root.name === "@fast/core");
    expect(core?.dir).toBe(realpathSync(join(REPO, "packages", "core", "src")));
  });
});

describe("watchFastUpdates() - stop()", () => {
  let dir: string;

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-update-watch-")));
    writeFileSync(join(dir, "index.ts"), "export const version = 1;\n");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports a change while watching and nothing once stopped", async () => {
    const seen: string[] = [];
    const stop = watchFastUpdates([{ name: "@fast/fake", dir }], (label) => seen.push(label), 50);
    // macOS FSEvents can deliver the write beforeAll made just before the watcher opened,
    // so wait for the watcher to go quiet before counting.
    await quiet(seen);
    const before = seen.length;
    writeFileSync(join(dir, "changed.ts"), "export const version = 2;\n");
    await until(() => seen.length > before);
    expect(seen.slice(before)).toEqual([`@fast/fake/${basename(dir)}/changed.ts`]);

    stop();
    const reported = seen.length;
    writeFileSync(join(dir, "changed.ts"), "export const version = 3;\n");
    await Bun.sleep(500);
    expect(seen).toHaveLength(reported);
  });

  it("drops a burst still waiting on its debounce", async () => {
    const seen: string[] = [];
    const stop = watchFastUpdates([{ name: "@fast/fake", dir }], (label) => seen.push(label), 300);
    await Bun.sleep(300);
    writeFileSync(join(dir, "index.ts"), "export const version = 4;\n");
    await Bun.sleep(100);
    stop();
    await Bun.sleep(500);
    expect(seen).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: fast dev
// ---------------------------------------------------------------------------

describe("fast dev - a Fast package changes under a running server", () => {
  let dir: string;
  let dev: DevServer;

  beforeAll(async () => {
    dir = writeApp();
    dev = await startDev(dir);
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("an app edit never prints the notice", async () => {
    writeFileSync(
      join(dir, "routes", "index.tsx"),
      `export const renderMode = "ssr";\nexport default function Home() { return <p>home 2</p>; }\n`,
    );
    await Bun.sleep(1000);
    expect(dev.output()).toContain("[hmr]");
    expect(dev.output()).not.toContain(NOTICE);
  });

  it("prints one notice naming the file for a burst of writes", async () => {
    const file = join(dir, "node_modules", "@fast", "session", "src", "index.ts");
    writeFileSync(file, "export const version = 2;\n");
    writeFileSync(file, "export const version = 3;\n");
    await Bun.sleep(1000);
    const out = dev.output();
    expect(count(out, NOTICE)).toBe(1);
    expect(out).toContain(
      "Fast was updated (@fast/session/src/index.ts); restart `fast dev` to use it.",
    );
  });

  it("tells the browser too, on every page served after the change", async () => {
    const html = await (await fetch(`${dev.origin}/`)).text();
    expect(html).toContain("console.warn");
    expect(html).toContain("Fast was updated (@fast/session/src/index.ts)");
    // PRD-77: the notice carries the page's nonce, as every other inline block does.
    const notice = inlineBlocks(html).find((block) => block.content.includes("Fast was updated"));
    const nonces = new Set(inlineBlocks(html).map((block) => block.nonce));
    expect(notice?.nonce).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(nonces.size).toBe(1);
  });
});

describe("fast dev - dev: { fastUpdateNotice: false }", () => {
  let dir: string;
  let dev: DevServer;

  beforeAll(async () => {
    dir = writeApp("export default { dev: { fastUpdateNotice: false } };\n");
    dev = await startDev(dir);
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("stays quiet when a Fast package changes", async () => {
    writeFileSync(
      join(dir, "node_modules", "@fast", "session", "src", "index.ts"),
      "export const version = 2;\n",
    );
    await Bun.sleep(1000);
    expect(dev.output()).not.toContain(NOTICE);
    const html = await (await fetch(`${dev.origin}/`)).text();
    expect(html).not.toContain(NOTICE);
  });
});
