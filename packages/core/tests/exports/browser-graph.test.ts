import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SRC = resolve(import.meta.dir, "../../src");
const transpiler = new Bun.Transpiler({ loader: "tsx" });

// The dev server serves only /@fast/core/, so a browser import of the compiler 404s
// and the page never hydrates. Node builtins are import-mapped to stubs.
const FORBIDDEN = /oxc|@fast\/compiler|compiler\/src/;

function resolveRelative(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  const candidates = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), base];
  return candidates.find((c) => existsSync(c) && /\.(ts|tsx|js)$/.test(c)) ?? null;
}

/** Every module and bare specifier a browser reaches from `entry`, dynamic imports included. */
function browserGraph(entry: string): { files: Set<string>; specifiers: Map<string, string> } {
  const files = new Set<string>();
  const specifiers = new Map<string, string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    for (const imported of transpiler.scanImports(readFileSync(file, "utf8"))) {
      if (!imported.path.startsWith(".")) {
        specifiers.set(imported.path, file);
        continue;
      }
      specifiers.set(resolve(dirname(file), imported.path), file);
      const target = resolveRelative(file, imported.path);
      if (target !== null) queue.push(target);
    }
  }
  return { files, specifiers };
}

describe("browser module graph - no compiler or oxc", () => {
  for (const entry of ["server.ts", "index.ts", "client.ts"]) {
    it(`@fast/core ${entry} never reaches the compiler or oxc`, () => {
      const { files, specifiers } = browserGraph(join(SRC, entry));
      const offending = [...specifiers].filter(([specifier]) => FORBIDDEN.test(specifier));
      expect(offending).toEqual([]);
      expect([...files].filter((file) => file.endsWith("router/scanner.ts"))).toEqual([]);
    });
  }
});
