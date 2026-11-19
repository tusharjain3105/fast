// A throwaway app on disk, and `fast build`, `fast dev` and `fast start` run against it,
// for tests that check what a real server sends.

import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const REPO = resolve(import.meta.dir, "..", "..", "..", "..");
export const CLI = join(REPO, "packages", "cli", "src", "index.ts");

/** Writes `files` into a fresh temp app that resolves `@fast/core` to this checkout. */
export function writeApp(name: string, files: Record<string, string>): string {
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
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

export function buildApp(dir: string): { exitCode: number; output: string } {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  return { exitCode: built.exitCode, output: built.stdout.toString() + built.stderr.toString() };
}

export interface AppServer {
  origin: string;
  /** Everything the server printed so far. */
  output(): string;
  stop(): Promise<void>;
  /** Sends a signal and leaves the process to exit on its own; `exited` has its code. */
  signal(name: "SIGTERM" | "SIGINT"): void;
  exited: Promise<number>;
}

export async function serveApp(
  dir: string,
  command: "dev" | "start",
  env: Record<string, string> = {},
): Promise<AppServer> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    env: { ...process.env, ...env },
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
  return {
    origin: found,
    output: () => out,
    stop,
    signal: (name) => proc.kill(name),
    exited: proc.exited,
  };
}
