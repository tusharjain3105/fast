import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { clientDefine } from "./build-define";

export type BrowserLoader = "ts" | "tsx";

type BrowserTranspileOptions = {
  verbatimModuleSyntax?: boolean;
};

// transpileForBrowser — one dev-server module, TypeScript to browser JS.
//
// Bun keeps every import by default, so `import { Ctx } from "@fast/core"` with
// `Ctx` a type reached the browser, which then asked @fast/core for an export
// that does not exist. Trimming unused imports is TypeScript's own elision rule:
// type-only and unused bindings go, used values and `import "./x"` stay. An app
// on `verbatimModuleSyntax` has promised to write imports as they should run, so
// they are kept as written. Bun ignores that tsconfig option itself.
export async function transpileForBrowser(
  source: string,
  loader: BrowserLoader,
  options: BrowserTranspileOptions = {},
): Promise<string> {
  const transpiler = new Bun.Transpiler({
    loader,
    target: "browser",
    define: clientDefine("development"),
    trimUnusedImports: options.verbatimModuleSyntax !== true,
  });
  return transpiler.transform(source);
}

// readVerbatimModuleSyntax — whether the app's tsconfig.json sets
// `compilerOptions.verbatimModuleSyntax`, following relative `extends`.
export function readVerbatimModuleSyntax(appDir: string): boolean {
  return readCompilerFlag(resolve(appDir, "tsconfig.json"), new Set()) ?? false;
}

function readCompilerFlag(configPath: string, seen: Set<string>): boolean | undefined {
  if (seen.has(configPath) || !existsSync(configPath)) return undefined;
  seen.add(configPath);

  let config: unknown;
  try {
    config = Bun.JSONC.parse(readFileSync(configPath, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof config !== "object" || config === null) return undefined;

  const { compilerOptions, extends: base } = config as {
    compilerOptions?: { verbatimModuleSyntax?: unknown };
    extends?: unknown;
  };
  const own = compilerOptions?.verbatimModuleSyntax;
  if (typeof own === "boolean") return own;

  // Package-name extends (e.g. "@tsconfig/strictest") are not resolved: those
  // presets live in node_modules and a missed one only costs the old behaviour.
  const bases = (Array.isArray(base) ? base : [base]).filter(
    (entry): entry is string => typeof entry === "string" && entry.startsWith("."),
  );
  // Later entries in an extends array win, as in TypeScript.
  for (const entry of bases.toReversed()) {
    const basePath = resolve(dirname(configPath), entry);
    const candidate = basePath.endsWith(".json") ? basePath : `${basePath}.json`;
    const inherited = readCompilerFlag(candidate, seen);
    if (inherited !== undefined) return inherited;
  }
  return undefined;
}
