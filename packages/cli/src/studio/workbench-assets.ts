// PRD-154 step 2: the workbench's browser code, served by `fast studio` itself, because the
// dev server Studio 2 compiles through may be down or not started yet. Studio's UI modules
// (written in Fast, under studio/ui) go through the Fast compiler; @fast/core's sources are
// transpiled with their relative imports pinned to one URL each, so no module loads twice.

import { existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { transform } from "../../../compiler/src/index";
import { transpileForBrowser } from "../browser-transpile";
import { injectFastImports } from "./compile";

const UI_DIR = resolve(import.meta.dir, "ui");
const CORE_SRC = resolve(import.meta.dir, "..", "..", "..", "core", "src");

export const CORE_PREFIX = "/@fast/core/";
export const UI_PREFIX = "/_client/";

/** Bare specifiers the UI and @fast/core's browser graph import. */
export const WORKBENCH_IMPORT_MAP = {
  imports: {
    "@fast/core": `${CORE_PREFIX}index.ts`,
    "@fast/core/client": `${CORE_PREFIX}client.ts`,
    "@fast/core/jsx-runtime": `${CORE_PREFIX}jsx-runtime.ts`,
    "@fast/core/jsx-dev-runtime": `${CORE_PREFIX}jsx-dev-runtime.ts`,
    "node:async_hooks": `${CORE_PREFIX}stubs/async-hooks.ts`,
    async_hooks: `${CORE_PREFIX}stubs/async-hooks.ts`,
    "node:path": `${CORE_PREFIX}stubs/node.ts`,
    "node:fs": `${CORE_PREFIX}stubs/node.ts`,
    "node:fs/promises": `${CORE_PREFIX}stubs/node.ts`,
    "fs/promises": `${CORE_PREFIX}stubs/node.ts`,
    path: `${CORE_PREFIX}stubs/node.ts`,
    fs: `${CORE_PREFIX}stubs/node.ts`,
    "bun:sqlite": `${CORE_PREFIX}stubs/bun-sqlite.ts`,
  },
};

export interface WorkbenchAssets {
  /** A UI module by its path under studio/ui, or null when there is none. */
  ui(path: string): Promise<Response | null>;
  /** A @fast/core source module by its path under core/src, or null. */
  core(path: string): Promise<Response | null>;
}

function inside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep) && !rel.includes("\0");
}

function findModule(dir: string, path: string): string | null {
  if (path.includes("\0")) return null;
  const requested = resolve(dir, path);
  if (!inside(dir, requested)) return null;
  for (const candidate of [requested, `${requested}.ts`, `${requested}.tsx`]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** Each relative import in a core module, as the one absolute URL that module has. */
function pinCoreImports(js: string, file: string): string {
  return js.replace(
    /((?:import|export)\b[^'"]*?\bfrom\s*['"]|import\s*\(?\s*['"])(\.\.?\/[^'"]+)(['"])/g,
    (match, head: string, spec: string, tail: string) => {
      const target = resolve(dirname(file), spec);
      if (!inside(CORE_SRC, target) && !Object.is(target, CORE_SRC)) return match;
      let rel = relative(CORE_SRC, target).split(sep).join("/");
      if (!/\.tsx?$/.test(rel)) {
        if (existsSync(`${target}.ts`)) rel += ".ts";
        else if (existsSync(`${target}.tsx`)) rel += ".tsx";
        else if (existsSync(join(target, "index.ts"))) rel += "/index.ts";
      }
      return `${head}${CORE_PREFIX}${rel}${tail}`;
    },
  );
}

const JS_HEADERS = {
  "content-type": "application/javascript; charset=utf-8",
  "cache-control": "no-cache",
  "x-content-type-options": "nosniff",
};

export function createWorkbenchAssets(): WorkbenchAssets {
  const compiled = new Map<string, { mtimeMs: number; js: string }>();

  async function serve(
    file: string,
    build: (source: string) => Promise<string>,
  ): Promise<Response> {
    const { mtimeMs } = statSync(file);
    const hit = compiled.get(file);
    if (hit !== undefined && Object.is(hit.mtimeMs, mtimeMs)) {
      return new Response(hit.js, { headers: JS_HEADERS });
    }
    try {
      const js = await build(await Bun.file(file).text());
      compiled.set(file, { mtimeMs, js });
      return new Response(js, { headers: JS_HEADERS });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      console.error(`[studio] Failed to compile ${relative(UI_DIR, file)}: ${why}`);
      return new Response(`/* studio compile error */`, { status: 500, headers: JS_HEADERS });
    }
  }

  return {
    async ui(path: string): Promise<Response | null> {
      const file = findModule(UI_DIR, path);
      if (file === null) return null;
      return serve(file, async (source) => {
        const tsx = file.endsWith(".tsx");
        const code = tsx ? transform(file, source).code : source;
        return injectFastImports(await transpileForBrowser(code, tsx ? "tsx" : "ts"));
      });
    },
    async core(path: string): Promise<Response | null> {
      const file = findModule(CORE_SRC, path);
      if (file === null) return null;
      return serve(file, async (source) =>
        pinCoreImports(
          await transpileForBrowser(source, file.endsWith(".tsx") ? "tsx" : "ts"),
          file,
        ),
      );
    },
  };
}
