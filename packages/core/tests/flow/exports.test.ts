import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as flowEntry from "@fast/core/flow";

const SRC = resolve(import.meta.dir, "../../src");
const transpiler = new Bun.Transpiler({ loader: "tsx" });

function resolveRelative(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  const candidates = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), base];
  return candidates.find((c) => existsSync(c) && /\.(ts|tsx)$/.test(c)) ?? null;
}

/** Every source file reachable from `entry` through relative imports. */
function moduleGraph(entry: string): Set<string> {
  const files = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    for (const imported of transpiler.scanImports(readFileSync(file, "utf8"))) {
      if (!imported.path.startsWith(".")) continue;
      const target = resolveRelative(file, imported.path);
      if (target !== null) queue.push(target);
    }
  }
  return files;
}

describe("@fast/core/flow: public exports", () => {
  it("exports flow, flow.steps, ignore and the store", () => {
    expect(typeof flowEntry.flow).toBe("function");
    expect(typeof flowEntry.flow.steps).toBe("function");
    expect(flowEntry.ignore).toBeDefined();
    expect(typeof flowEntry.createSqliteFlowStore).toBe("function");
    expect(typeof flowEntry.resolveFlowStore).toBe("function");
  });

  for (const entry of ["server.ts", "index.ts", "client.ts"]) {
    it(`@fast/core ${entry} never loads the flow engine`, () => {
      const reached = [...moduleGraph(join(SRC, entry))].filter((file) => file.includes("/flow/"));
      expect(reached).toEqual([]);
    });
  }

  for (const entry of ["index.ts", "client.ts"]) {
    it(`@fast/core ${entry} ships no step focus code; a flow handle brings it`, () => {
      const focus = join(SRC, "dom/step-focus.ts");
      expect(moduleGraph(join(SRC, entry)).has(focus)).toBe(false);
      expect(moduleGraph(join(SRC, "flow/client-handle.ts")).has(focus)).toBe(true);
    });
  }

  it("the browser's flow handle reaches no engine module (PRD-150)", () => {
    const reached = [...moduleGraph(join(SRC, "flow/client-handle.ts"))]
      .filter((file) => file.includes("/flow/"))
      .map((file) => file.slice(SRC.length + 1))
      .sort();
    expect(reached).toEqual([
      "flow/client-handle.ts",
      "flow/handle.ts",
      "flow/ids.ts",
      "flow/payload-key.ts",
    ]);
  });
});
